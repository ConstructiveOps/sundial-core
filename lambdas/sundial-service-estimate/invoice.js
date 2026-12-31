// invoice.js — issuing the job's invoice and recording money against it (D-072.6 / .1).
//
//   POST /service/jobs/{id}/invoice            issue: the estimate's lines frozen, one per job
//   GET  /service/jobs/{id}/invoice            the job's current invoice + payments (or canIssue)
//   GET  /service/invoices/{id}                one invoice + payments + job/estimate summary
//   GET  /service/invoices/{id}/preview        the document (HTML) — same model as the PDF
//   POST /service/invoices/{id}/payments       record a check / ACH / partner remittance / refund
//   POST /service/jobs/{id}/payments           a check / ACH deposit BEFORE the invoice exists (2026-10-27)
//   POST /service/invoices/{id}/send           email the PDF to the payer
//   POST /service/invoices/{id}/void           void (reason required); a reissue is "-2"
//
// Rules the code holds, never bypass them:
//   - ONE live invoice per job. Issue refuses (409 INVOICE_EXISTS) while one is not Void.
//   - The invoice is FROZEN: money is copied from the estimate at issue and never
//     recomputed; the estimate goes Invoiced and locks (patchEstimate refuses it).
//   - Paid_Amount__c is written HERE from Succeeded payment rows (Payment + Deposit +
//     Adjustment − Refund) — the design's roll-up Flow is not built; this is the truth.
//   - Job Payment_Status__c and the Invoiced → Paid job status follow the money in one
//     function (settleMoney), the way settleJobStatus owns the schedule states.
//   - Deposits taken before the invoice existed (Invoice__c blank) are back-filled onto
//     the invoice at issue and count toward it — card deposits (stripe.js) and the office's
//     check / ACH deposits (recordJobDeposit) alike: one row shape, one adoption.
//   - TAX CATEGORIES ARE FROZEN TOO (D-083): issue writes each line's EFFECTIVE category
//     (after the job-level warranty rule) onto the line, and the invoiced estimate ignores
//     the job's Bill To from then on — a later Bill To change never re-taxes an issued
//     invoice. What each line held before is kept in the invoice_issued activity row, and a
//     void puts it back so the reissue is taxed by the job as it is then.
//   - Stripe rows are written by stripe.js (the webhook + the off-session charge) through
//     the SAME settleMoney — createMoneyCore() below is what both modules share. Manual
//     rows here are Succeeded the moment the office records them — a check in hand is
//     money received.
//
// This module is deployed INSIDE sundial-service-estimate (one Lambda, one wire script)
// and receives that handler's helpers, so tenant scoping, activity, staleness, brand
// and the PDF pipe are the same code paths the estimate uses.

import { soqlEscapeString } from "../../lib/salesforce.js";
import { DEFAULT_JOB_WORDS, jobWords } from "../../lib/job-noun.js";
import { buildInvoiceModel, renderEstimateDocument } from "../../lib/estimate-document.js";
import { buildKey, publicUrlForKey, registerFileMetadata, findFileMetadataByKey } from "../../lib/file-access.js";
import { EVENTS, listActivity } from "../../lib/service-activity.js";
import { validTaxCategory, lineTaxable, effectiveTaxCategory, TAX_CATEGORIES } from "../../lib/tax-zones.js";

import { LINE_SF_OBJECT } from "./pricebook.js";
import { ESTIMATE_SF_OBJECT, JOB_SF_OBJECT } from "./fields.js";
import { billToCustomerLoader, BILL_TO_SELF } from "../../lib/bill-to.js";
import { customerDisplayName, customerAddressLine } from "../../lib/customer-name.js";
import { sendDefaults, resolveRecipients, viaFrom, needsEmail, needsPhone } from "../../lib/send-to.js";

export const INVOICE_SF_OBJECT = "Sundial_Service_Invoice__c";
export const PAYMENT_SF_OBJECT = "Sundial_Service_Payment__c";

// D-081: Bill_To_Customer__c / Bill_To_Address__c are the PAYER snapshot taken at issue —
// who was billed and where, as they stood then.
export const INVOICE_SELECT =
  "Id, Name, Service_Job__c, Client__c, Status__c, Bill_To_Type__c, Bill_To_Name__c, Bill_To_Customer__c, Bill_To_Address__c, Billing_Reference__c, " +
  "Subtotal__c, Discount_Amount__c, Tax_Rate__c, Tax_Amount__c, Total__c, Paid_Amount__c, Issued_At__c, Sent_At__c, " +
  "Due_Date__c, Paid_At__c, PDF_S3_Key__c, Acumatica_Ref__c, Acumatica_Entered_At__c, Voided_At__c, Void_Reason__c, Invoice_Date__c, CreatedDate";

/**
 * The INVOICE DATE (Harmon, 2026-11-02): `Invoice_Date__c`, a Date the office may set before
 * issuing and change afterwards — the date the document carries and the one accounting
 * reports by. `Issued_At__c` stays the instant the invoice was made and never moves. An
 * invoice from before the field existed has none; it is read as the local day of its issue
 * (`scripts/backfill-invoice-date.mjs` writes that day onto the old rows).
 */
export const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export function realDay(v) {
  return typeof v === "string" && DAY_RE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);
}
/** YYYY-MM-DD of an instant in the tenant's timezone. */
export function localDayOf(iso, tz) {
  if (!iso) return null;
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return null;
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(t).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
/** The invoice date as the documents and the report use it: the field, else the issue's local day. */
export function invoiceDateOf(inv, tz) {
  return (typeof inv?.Invoice_Date__c === "string" && inv.Invoice_Date__c.slice(0, 10)) || localDayOf(inv?.Issued_At__c, tz);
}
export const PAYMENT_SELECT =
  "Id, Name, Service_Job__c, Invoice__c, Client__c, Type__c, Method__c, Amount__c, Status__c, Received_At__c, " +
  "Reference__c, Recorded_By__c, Notes__c, Stripe_Payment_Intent_Id__c, Stripe_Charge_Id__c, Stripe_Refund_Id__c, Failure_Reason__c, CreatedDate";
export const INVOICE_JOB_SELECT =
  "Id, Name, Sundial_Customer__c, Estimate__c, Client__c, Status__c, Payment_Status__c, Bill_To_Type__c, Bill_To_Name__c, " +
  "Bill_To_Customer__c, Billing_Reference__c, Customer_Name_at_Creation__c, Address_at_Creation__c, Primary_Phone_at_Creation__c, " +
  "Primary_Email_at_Creation__c, Customer_Summary__c, Customer_Card_on_File__c, First_Scheduled_Start__c, Tax_Zone_Code__c, Tax_Zone_Label__c";

export const PAYMENT_TYPES = ["Deposit", "Payment", "Refund", "Adjustment"];
export const PAYMENT_METHODS = ["Card", "Check", "ACH", "Partner Remittance", "Other"];
const SF_ID_RE = /^[a-zA-Z0-9]{15,18}$/;
const cents = (n) => Math.round((Number(n) || 0) * 100) / 100;

// --- pure helpers (tested directly) ------------------------------------------------

/** The invoice's PDF lives in the JOB's folder under the invoice number (data model §5.5). */
export function invoicePdfKey(jobId, invoiceName) {
  return buildKey(jobId, `${String(invoiceName).replace(/[^A-Za-z0-9._-]+/g, "-")}.pdf`);
}

/** "SVC-00012" for the first invoice, "SVC-00012-2" after a void, and so on. */
export function nextInvoiceName(jobName, existingCount) {
  const n = Number(existingCount) || 0;
  return n === 0 ? String(jobName) : `${jobName}-${n + 1}`;
}

/** Money received, from Succeeded rows: Payment + Deposit + Adjustment − Refund. */
export function paidSummary(payments) {
  let paid = 0;
  let deposits = 0;
  let refunds = 0;
  for (const p of payments || []) {
    if (p.Status__c !== "Succeeded") continue;
    const amt = cents(p.Amount__c);
    if (p.Type__c === "Refund") {
      refunds += amt;
      paid -= amt;
    } else {
      paid += amt;
      if (p.Type__c === "Deposit") deposits += amt;
    }
  }
  return { paid: cents(paid), deposits: cents(deposits), refunds: cents(refunds) };
}

/** Invoice Status__c from the money. Void and Draft are never touched by money. */
export function invoiceStatusFor(current, total, paid) {
  if (current === "Void" || current === "Draft") return current;
  if (paid >= cents(total) - 0.004 && cents(total) > 0) return "Paid";
  if (cents(total) === 0) return paid > 0 ? "Paid" : current;
  if (paid > 0) return "Partially Paid";
  return current === "Paid" || current === "Partially Paid" ? "Issued" : current;
}

/** Job Payment_Status__c from the money against the invoice total. */
export function jobPaymentStatusFor(summary, total, hasInvoice) {
  const { paid, deposits, refunds } = summary;
  if (refunds > 0 && paid <= 0) return "Refunded";
  if (paid <= 0) return "None";
  if (hasInvoice && paid >= cents(total) - 0.004) return "Paid";
  if (!hasInvoice && deposits > 0 && paid === deposits) return "Deposit Paid";
  return "Partially Paid";
}

/** Validate + translate a manual payment body. */
export function paymentFieldsFromBody(body, { jobId, invoiceId, tenantId, userId, now }) {
  const problems = [];
  const type = body?.type || "Payment";
  const method = body?.method || "Check";
  const amount = Number(body?.amount);
  if (!PAYMENT_TYPES.includes(type)) problems.push(`type must be one of ${PAYMENT_TYPES.join(", ")}`);
  if (!PAYMENT_METHODS.includes(method)) problems.push(`method must be one of ${PAYMENT_METHODS.join(", ")}`);
  if (!Number.isFinite(amount) || amount <= 0) problems.push("amount must be a positive number (Refund rows are positive too — the type says the direction)");
  let receivedAt = now.toISOString();
  if (body?.receivedAt) {
    const t = Date.parse(body.receivedAt);
    if (Number.isNaN(t)) problems.push("receivedAt must be a date");
    else receivedAt = new Date(t).toISOString();
  }
  if (problems.length) return { problems };
  const fields = {
    Service_Job__c: jobId,
    Invoice__c: invoiceId,
    Client__c: tenantId,
    Type__c: type,
    Method__c: method,
    Amount__c: cents(amount),
    Status__c: "Succeeded",
    Received_At__c: receivedAt,
    Reference__c: body?.reference ? String(body.reference).slice(0, 100) : null,
    Notes__c: body?.notes ? String(body.notes).slice(0, 255) : null,
    Recorded_By__c: userId || null,
  };
  for (const k of Object.keys(fields)) if (fields[k] === null) delete fields[k];
  return { fields };
}

/**
 * A deposit the office records on the JOB before any invoice exists (2026-10-27, Harmon):
 * the invoice route's validation, held to Type Deposit and a non-card method (a card is
 * taken through Stripe — Charge card — never typed in as money received).
 */
export const DEPOSIT_METHODS = ["Check", "ACH", "Partner Remittance", "Other"];
export function depositFieldsFromBody(body, { jobId, tenantId, userId, now }) {
  const extra = [];
  if (body?.type && body.type !== "Deposit") extra.push("type must be Deposit (money before the invoice is a deposit)");
  if (body?.method && !DEPOSIT_METHODS.includes(body.method)) extra.push(`method must be one of ${DEPOSIT_METHODS.join(", ")} (a card deposit goes through Charge card)`);
  const { fields, problems } = paymentFieldsFromBody({ ...body, type: "Deposit" }, { jobId, invoiceId: null, tenantId, userId, now });
  const all = [...extra, ...(problems || [])];
  return all.length ? { problems: all } : { fields };
}

/** Where the invoice's estimate goes back to when the invoice is voided. */
export function estimateStatusAfterVoid(est) {
  if ((Number(est?.Approved_Version__c) || 0) > 0) return "Approved";
  if ((Number(est?.Version__c) || 0) > 0) return "Sent";
  return "Draft";
}

export function buildInvoiceEmail({ invoice, job, brandName, balance, pdfAttached, payUrl = null }) {
  const number = invoice.Name || "Invoice";
  const who = brandName ? ` from ${brandName}` : "";
  const money = (n) => Number(n).toLocaleString("en-US", { style: "currency", currency: "USD" });
  const paidInFull = balance <= 0;
  const subject = paidInFull ? `Receipt for ${number}${who}` : `Invoice ${number}${who} — ${money(balance)} due`;
  const name = job?.Customer_Name_at_Creation__c;
  const lines = [
    `Hello${name ? ` ${name}` : ""},`,
    "",
    paidInFull
      ? `Thank you — invoice ${number}${who} is paid in full (${money(invoice.Total__c)}).`
      : `Your invoice ${number}${who} is ready. Total ${money(invoice.Total__c)}${Number(invoice.Paid_Amount__c) > 0 ? `, ${money(invoice.Paid_Amount__c)} received` : ""} — balance due ${money(balance)}${invoice.Due_Date__c ? ` by ${invoice.Due_Date__c}` : ""}.`,
    pdfAttached ? "The invoice is attached as a PDF." : "",
    invoice.Billing_Reference__c ? `Your reference: ${invoice.Billing_Reference__c}` : "",
    "",
    "Questions? Just reply to this email.",
  ].filter((l) => l !== "");
  const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  // The pay link (amendment 11): a button in the HTML, a plain line in the text — only while money is owed.
  const showPay = !paidInFull && !!payUrl;
  const payButton = showPay ? `<p style="margin:20px 0"><a href="${esc(payUrl)}" style="background:#1F3864;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600;display:inline-block">Pay ${esc(money(balance))} online</a></p><p style="color:#a1a1aa;font-size:12px">Your card goes straight to Stripe — we never see the number. If the button doesn't work, copy this link: ${esc(payUrl)}</p>` : "";
  const html = `<div style="font:15px/1.5 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;max-width:560px">${lines
    .map((l, i) => (i === 0 ? `<p>${esc(l)}</p>` : `<p style="color:${i > 2 ? "#52525b" : "#18181b"}">${esc(l)}</p>`))
    .join("")}${payButton}</div>`;
  const text = showPay ? [...lines.slice(0, -1), `Pay online (card): ${payUrl}`, "", lines[lines.length - 1]].join("\n") : lines.join("\n");
  return { subject, text, html };
}

/**
 * The text that carries an invoice (D-072 amendment 12). The pay link while the homeowner
 * owes money; a partner's invoice has no customer page, so its text says the PDF is on its
 * way by email (the office sends Both, or emails it).
 */
export function buildInvoiceText({ invoice, brandName, balance, payUrl = null }) {
  const number = invoice?.Name || "your invoice";
  const who = brandName ? ` from ${brandName}` : "";
  const money = (n) => Number(n).toLocaleString("en-US", { style: "currency", currency: "USD" });
  if (!(balance > 0)) return `Invoice ${number}${who} is paid in full — thank you.`;
  const due = `Invoice ${number}${who}: ${money(balance)} due${invoice?.Due_Date__c ? ` by ${invoice.Due_Date__c}` : ""}.`;
  return (payUrl ? `${due} Pay online: ${payUrl}` : `${due} The invoice PDF comes by email.`).slice(0, 1600);
}

/** The payer an invoice (else, before one is issued, the job) sends to: its Bill_To_Customer__c when a partner pays. */
export function invoicePayerId(invoice, job) {
  const src = invoice || job;
  return src?.Bill_To_Type__c && src.Bill_To_Type__c !== BILL_TO_SELF ? src.Bill_To_Customer__c || null : null;
}
const jobSnapshot = (job) => ({ email: job?.Primary_Email_at_Creation__c, phone: job?.Primary_Phone_at_Creation__c, name: job?.Customer_Name_at_Creation__c });

// --- handler factory ---------------------------------------------------------------
/**
 * @param {object} d        the estimate handler's deps (sfQuery, sfCreateRecord, ...)
 * @param {object} h        helpers from index.js: { loadEstimate, loadLines, act, markStale,
 *                          brandFor, jsonResponse, bad, notFound, sfError, CACHE,
 *                          customerEmailFor }
 */
/**
 * The money core, shared by the invoice routes and stripe.js: the tenant-scoped loaders
 * and settleMoney — the ONE function that turns payment rows into invoice / job status.
 */
export function createMoneyCore(d, h) {
  const { CACHE } = h;

  async function loadJob(id, tenantId) {
    if (!SF_ID_RE.test(id || "")) return null;
    const rows = await d.sfQuery(
      `SELECT ${INVOICE_JOB_SELECT} FROM ${JOB_SF_OBJECT} WHERE Id = '${soqlEscapeString(id)}' AND Client__c = '${soqlEscapeString(tenantId)}' LIMIT 1`
    );
    return rows?.[0] ?? null;
  }
  async function loadInvoice(id, tenantId) {
    if (!SF_ID_RE.test(id || "")) return null;
    const rows = await d.sfQuery(
      `SELECT ${INVOICE_SELECT} FROM ${INVOICE_SF_OBJECT} WHERE Id = '${soqlEscapeString(id)}' AND Client__c = '${soqlEscapeString(tenantId)}' LIMIT 1`
    );
    return rows?.[0] ?? null;
  }
  async function loadJobInvoices(jobId, tenantId) {
    return (
      (await d.sfQuery(
        `SELECT ${INVOICE_SELECT} FROM ${INVOICE_SF_OBJECT} WHERE Service_Job__c = '${soqlEscapeString(jobId)}' ` +
          `AND Client__c = '${soqlEscapeString(tenantId)}' ORDER BY CreatedDate`
      )) || []
    );
  }
  async function loadJobPayments(jobId, tenantId) {
    return (
      (await d.sfQuery(
        `SELECT ${PAYMENT_SELECT} FROM ${PAYMENT_SF_OBJECT} WHERE Service_Job__c = '${soqlEscapeString(jobId)}' ` +
          `AND Client__c = '${soqlEscapeString(tenantId)}' ORDER BY Received_At__c NULLS LAST, CreatedDate`
      )) || []
    );
  }
  /** The live invoice (not Void), else the latest one, else null. */
  const currentOf = (invoices) => invoices.find((i) => i.Status__c !== "Void") ?? invoices[invoices.length - 1] ?? null;
  const balanceOf = (inv) => cents((Number(inv.Total__c) || 0) - (Number(inv.Paid_Amount__c) || 0));

  /**
   * THE money function: re-sum the payments on the invoice, write Paid_Amount / Status /
   * Paid_At on the invoice, and Payment_Status (+ Invoiced → Paid, Paid → Invoiced) on
   * the job. Called after every payment row and at issue.
   */
  async function settleMoney({ invoice, job, tenantId, ctx }) {
    const payments = (await loadJobPayments(job.Id, tenantId)).filter((p) => p.Invoice__c === invoice.Id);
    const summary = paidSummary(payments);
    const total = cents(invoice.Total__c);
    const status = invoiceStatusFor(invoice.Status__c, total, summary.paid);
    const invFields = { Paid_Amount__c: summary.paid };
    if (status !== invoice.Status__c) invFields.Status__c = status;
    if (status === "Paid" && !invoice.Paid_At__c) invFields.Paid_At__c = d.now().toISOString();
    if (status !== "Paid" && invoice.Paid_At__c) invFields.Paid_At__c = null;
    await d.sfUpdateRecord(INVOICE_SF_OBJECT, invoice.Id, invFields);
    Object.assign(invoice, invFields);

    const jobFields = {};
    const payStatus = jobPaymentStatusFor(summary, total, true);
    if (payStatus !== job.Payment_Status__c) jobFields.Payment_Status__c = payStatus;
    if (status === "Paid" && job.Status__c === "Invoiced") jobFields.Status__c = "Paid";
    if (status !== "Paid" && job.Status__c === "Paid") jobFields.Status__c = "Invoiced";
    if (jobFields.Status__c) jobFields.Status_Changed_At__c = d.now().toISOString();
    if (Object.keys(jobFields).length) {
      await d.sfUpdateRecord(JOB_SF_OBJECT, job.Id, jobFields);
      if (jobFields.Status__c) {
        await h.act(ctx, { event: EVENTS.JOB_UPDATED, recordType: "job", recordSfId: job.Id, jobSfId: job.Id, estimateSfId: job.Estimate__c ?? null, details: { fields: { Status__c: { from: job.Status__c, to: jobFields.Status__c } }, via: "invoice" } });
      }
      Object.assign(job, jobFields);
    }
    await h.markStale(CACHE.job, [job.Id], tenantId);
    await h.markStale(CACHE.invoice, [invoice.Id], tenantId);
    return { payments, summary, balance: balanceOf(invoice) };
  }

  /**
   * Money on a job that has NO invoice yet (a deposit): the job's Payment_Status follows
   * the rows alone. The invoice, when issued, adopts the rows and settleMoney takes over.
   */
  async function settleJobWithoutInvoice({ job, tenantId }) {
    const payments = (await loadJobPayments(job.Id, tenantId)).filter((p) => !p.Invoice__c);
    const summary = paidSummary(payments);
    const payStatus = jobPaymentStatusFor(summary, 0, false);
    if (payStatus !== job.Payment_Status__c) {
      await d.sfUpdateRecord(JOB_SF_OBJECT, job.Id, { Payment_Status__c: payStatus });
      job.Payment_Status__c = payStatus;
      await h.markStale(CACHE.job, [job.Id], tenantId);
    }
    return { payments, summary };
  }

  /**
   * The customer's page for the job's estimate — where a card is added or a bill paid
   * (amendment 11): `{base}/estimate/{token}`, the token minted on first use so an invoice
   * or a card link can be sent before the estimate ever was. Null when there is no
   * estimate or no SERVICE_PUBLIC_BASE_URL. `ctx` says WHOSE page it is (D-078): the
   * address is the tenant's own, so every caller passes the request's ctx.
   */
  async function customerLinkFor(job, tenantId, ctx) {
    if (!job?.Estimate__c || !h.publicEstimateUrl) return { url: null, token: null };
    const rows = await d.sfQuery(`SELECT Id, Public_Token__c FROM ${ESTIMATE_SF_OBJECT} WHERE Id = '${soqlEscapeString(job.Estimate__c)}' AND Client__c = '${soqlEscapeString(tenantId)}' LIMIT 1`);
    const est = rows?.[0];
    if (!est) return { url: null, token: null };
    let token = est.Public_Token__c || null;
    if (!token && h.randomToken) {
      token = h.randomToken();
      await d.sfUpdateRecord(ESTIMATE_SF_OBJECT, est.Id, { Public_Token__c: token });
      await h.markStale(CACHE.estimate, [est.Id], tenantId);
    }
    return { url: token ? h.publicEstimateUrl(token, ctx) : null, token };
  }

  return { loadJob, loadInvoice, loadJobInvoices, loadJobPayments, currentOf, balanceOf, settleMoney, settleJobWithoutInvoice, customerLinkFor };
}

/**
 * D-081 — the payer an invoice is issued to, and the snapshot fields it freezes.
 * The payer is the job's Bill_To_Customer__c, or the job's own customer when Bill To is
 * Customer. A partner job imported before D-081 may name a payer with no record yet
 * (Bill_To_Name__c only, until scripts/backfill-bill-to-customers.mjs runs): it still
 * issues, under that name, with no address, and says so in `warning`.
 */
/**
 * An instant → its calendar day in the tenant's timezone (YYYY-MM-DD), so a call finished
 * at 6 pm in Phoenix is not printed as the next day (it is already tomorrow in UTC).
 */
export function localDay(instant, timeZone = "America/Phoenix") {
  if (!instant) return null;
  const t = new Date(instant);
  if (Number.isNaN(t.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || "America/Phoenix", year: "numeric", month: "2-digit", day: "2-digit" }).format(t);
}

export function payerIdFor(job) {
  const partner = job?.Bill_To_Type__c && job.Bill_To_Type__c !== BILL_TO_SELF;
  return partner ? job.Bill_To_Customer__c || null : job?.Sundial_Customer__c || null;
}
export function payerSnapshot(job, payer) {
  const partner = job?.Bill_To_Type__c && job.Bill_To_Type__c !== BILL_TO_SELF;
  if (!payer) {
    return {
      fields: { Bill_To_Customer__c: null, Bill_To_Name__c: job?.Bill_To_Name__c || (partner ? null : job?.Customer_Name_at_Creation__c) || null, Bill_To_Address__c: null },
      warning: partner ? `This job bills ${job.Bill_To_Name__c || job.Bill_To_Type__c} but names no paying customer record — the invoice carries the name only. Pick the company on the job and reissue if it needs the address.` : null,
    };
  }
  return {
    fields: {
      Bill_To_Customer__c: payer.Id,
      Bill_To_Name__c: (customerDisplayName(payer) || job?.Bill_To_Name__c || "").slice(0, 255) || null,
      Bill_To_Address__c: (customerAddressLine(payer) || "").slice(0, 255) || null,
    },
    warning: null,
  };
}

export function createInvoiceHandlers(d, h) {
  const { jsonResponse, bad, notFound, sfError, CACHE } = h;
  const money = h.money || createMoneyCore(d, h);
  const { loadJob, loadInvoice, loadJobInvoices, loadJobPayments, currentOf, balanceOf, settleMoney, settleJobWithoutInvoice } = money;

  /**
   * The job's money with no invoice to hang it on: the unattached rows (card and office
   * deposits alike) and what they come to — net of any refund, which is what issue adopts.
   */
  function unattachedView(payments) {
    const rows = (payments || []).filter((p) => !p.Invoice__c);
    return { invoice: null, payments: rows, depositsTotal: paidSummary(rows).paid, balance: null, pdfUrl: null };
  }

  /**
   * What the invoice DOCUMENT needs beyond the records (D-081): the payer record (only for
   * the live "Attn:" contact line — the name and address print from the invoice's own
   * snapshot) and the service date (the job's latest Complete call, else its first
   * scheduled start). Best-effort: a failed read prints the document without them.
   */
  async function documentExtras({ invoice, job, tenantId }) {
    let payer = null;
    let serviceDate = null;
    try {
      if (invoice?.Bill_To_Customer__c) payer = await billToCustomerLoader({ sfQuery: d.sfQuery, soqlEscapeString, tenantId })(invoice.Bill_To_Customer__c);
    } catch (e) {
      console.error("invoice payer read:", e?.message || e);
    }
    try {
      if (job?.Id) {
        const rows = await d.sfQuery(
          `SELECT Id, Actual_End__c, Actual_Start__c FROM Sundial_Service_Call__c WHERE Sundial_Service_Job__c = '${soqlEscapeString(job.Id)}' ` +
            `AND Client__c = '${soqlEscapeString(tenantId)}' AND Status__c = 'Complete' ORDER BY Actual_End__c DESC NULLS LAST LIMIT 1`
        );
        serviceDate = rows?.[0]?.Actual_End__c || rows?.[0]?.Actual_Start__c || null;
      }
    } catch (e) {
      console.error("invoice service date read:", e?.message || e);
    }
    return { payer, serviceDate: localDay(serviceDate || job?.First_Scheduled_Start__c || null, d.env?.SERVICE_TIMEZONE) };
  }

  /**
   * The send box's prefill for an invoice (D-072 amendment 12): its frozen payer, else —
   * before one is issued — the job's Bill To, else the job's customer. Best-effort.
   */
  async function invoiceSendDefaults(invoice, job, tenantId) {
    if (!job || !h.recipientRecords) return null;
    try {
      const recs = await h.recipientRecords({ payerId: invoicePayerId(invoice, job), customerId: job.Sundial_Customer__c, tenantId });
      return sendDefaults({ ...recs, snapshot: jobSnapshot(job) });
    } catch (e) {
      console.error("invoice send defaults:", e?.message || e);
      return null;
    }
  }

  /** Render + store the PDF for an invoice (best-effort; returns { key, bytes } or nulls). */
  /** The "Pay this invoice" link: the customer's page, only while the customer owes money (amendment 11). */
  async function payUrlFor({ invoice, job, tenantId, ctx }) {
    if (invoice.Status__c === "Void" || balanceOf(invoice) <= 0) return null;
    if (job.Bill_To_Type__c && job.Bill_To_Type__c !== "Customer") return null; // a partner gets the document, not a card page
    try {
      return (await money.customerLinkFor(job, tenantId, ctx)).url;
    } catch (e) {
      console.error("invoice pay link:", e?.sfBody || e?.message || e, e?.stack);
      return null;
    }
  }
  async function renderAndStorePdf({ invoice, job, est, lines, payments, ctx, tenantId }) {
    try {
      const payUrl = await payUrlFor({ invoice, job, tenantId, ctx });
      const extras = await documentExtras({ invoice, job, tenantId });
      const model = buildInvoiceModel({ invoice, job, estimate: est, lines, payments, ...extras, brand: h.brandFor(ctx), options: { mode: "pdf", payUrl } });
      const bytes = await d.renderPdf(model);
      const key = invoicePdfKey(job.Id, invoice.Name);
      await d.putObject({ key, body: bytes, contentType: "application/pdf" });
      if (invoice.PDF_S3_Key__c !== key) {
        await d.sfUpdateRecord(INVOICE_SF_OBJECT, invoice.Id, { PDF_S3_Key__c: key });
        invoice.PDF_S3_Key__c = key;
      }
      try {
        const supabase = await d.getSupabaseClient();
        if (!(await findFileMetadataByKey(supabase, key))) {
          await registerFileMetadata(supabase, {
            s3Key: key,
            fileName: `${invoice.Name}.pdf`,
            tenantId,
            sfRecordId: job.Id,
            sfObjectType: JOB_SF_OBJECT,
            uploadedByUserId: ctx.userId ?? null,
            uploadedByUserName: "Sundial (invoice)",
            fileSizeBytes: bytes?.byteLength ?? null,
            mimeType: "application/pdf",
            category: "Invoice",
            subfolder: null,
          });
        }
      } catch (e) {
        console.error(`invoice: file metadata register failed for ${key}: ${e?.message || e}`);
      }
      return { key, bytes, error: null };
    } catch (e) {
      console.error(`invoice: PDF failed for ${invoice.Id}: ${e?.message || e}`);
      return { key: invoice.PDF_S3_Key__c || null, bytes: null, error: e?.message || String(e) };
    }
  }

  function present(invoice, payments) {
    return {
      invoice,
      payments,
      balance: balanceOf(invoice),
      pdfUrl: invoice.PDF_S3_Key__c ? publicUrlForKey(invoice.PDF_S3_Key__c) : null,
    };
  }

  /** Put back the line categories an issue froze (D-083). { ok, count } — ok false when the record of them is unreadable. */
  async function restoreFrozenCategories({ inv, job, tenantId }) {
    let rows;
    try {
      const r = await listActivity(d.getSupabaseClient, { tenantId, jobSfId: job.Id, limit: 500 });
      if (r.error) throw new Error(r.error);
      rows = r.rows;
    } catch (e) {
      console.error("void: frozen-category read failed:", e?.message || e);
      return { ok: false, count: 0 };
    }
    const issued = rows.find((a) => a.event === EVENTS.INVOICE_ISSUED && a.record_sf_id === inv.Id);
    if (!issued) return { ok: false, count: 0 };
    const frozen = Array.isArray(issued.details?.frozenCategories) ? issued.details.frozenCategories : [];
    let count = 0;
    for (const f of frozen) {
      try {
        // Taxable__c follows the restored category (blank = the kind's default).
        const fields = { Tax_Category__c: f.from ?? null, Taxable__c: lineTaxable({ kind: f.kind, taxCategory: f.from }) };
        await d.sfUpdateRecord(LINE_SF_OBJECT, f.lineId, fields);
        count += 1;
      } catch (e) {
        console.error("void: category restore failed:", f.lineId, e?.message || e);
      }
    }
    if (count) await h.markStale(CACHE.line, frozen.map((f) => f.lineId), tenantId);
    return { ok: count === frozen.length, count };
  }

  /** Why the job cannot be invoiced right now, or null. */
  function issueBlocker(job, invoices, w = DEFAULT_JOB_WORDS) {
    const live = invoices.find((i) => i.Status__c !== "Void");
    if (live) return { code: "INVOICE_EXISTS", message: `${live.Name} is already issued. Void it to reissue.`, invoiceId: live.Id };
    if (!job.Estimate__c) return { code: "NO_ESTIMATE", message: `This ${w.lower} has no estimate to invoice from.` };
    // D-083: a wrong guess is a wrong remittance — the office picks the zone on the job page.
    if (!job.Tax_Zone_Code__c) return { code: "TAX_ZONE_REQUIRED", field: "Tax_Zone_Code__c", message: `This ${w.lower} has no tax zone. Pick the zone on the ${w.lower} before invoicing — Sundial never guesses one.` };
    return null;
  }

  return {
    async getJobInvoice({ ctx, params }) {
      const { tenantId, cors } = ctx;
      const job = await loadJob(params[0], tenantId);
      if (!job) return notFound(cors);
      const invoices = await loadJobInvoices(job.Id, tenantId);
      const inv = currentOf(invoices);
      const payments = await loadJobPayments(job.Id, tenantId);
      const blocker = issueBlocker(job, invoices, jobWords(h.brandFor(ctx)));
      const unattached = unattachedView(payments);
      return jsonResponse(200, cors, {
        sendDefaults: await invoiceSendDefaults(inv, job, tenantId),
        jobId: job.Id,
        jobStatus: job.Status__c,
        paymentStatus: job.Payment_Status__c,
        canIssue: !blocker,
        issueBlocker: blocker,
        cardOnFile: job.Customer_Card_on_File__c === true, // Stripe (amendment 8): the office may charge it
        billToType: job.Bill_To_Type__c || "Customer",
        history: invoices.map((i) => ({ id: i.Id, name: i.Name, status: i.Status__c, total: i.Total__c, issuedAt: i.Issued_At__c, voidedAt: i.Voided_At__c })),
        // A void invoice holds no money (void unhooks it), so its view lists what is on the job
        // waiting for the reissue. depositsTotal is always the unattached money, net of refunds.
        ...(!inv ? unattached : present(inv, inv.Status__c === "Void" ? unattached.payments : payments.filter((p) => p.Invoice__c === inv.Id))),
        depositsTotal: unattached.depositsTotal,
      });
    },

    /**
     * Reopen an invoiced estimate for editing (2026-09-30, Harmon). The lock was the rule
     * since amendment 5 ("the invoice's frozen source"); Harmon wants to keep working the
     * estimate after the bill went out. So: a copy of the live invoice AS IT STANDS NOW is
     * rendered and kept in the job's Files (`{INV}-before-edit-{stamp}.pdf`, category
     * Invoice) — the office's proof of what the customer was sent — then the estimate goes
     * back to Approved / Sent / Draft (the same rule a void uses) and every edit route works
     * again. The invoice itself is untouched: its amounts stay what they were, the job stays
     * Invoiced; if the total changes the office voids and re-issues (`-2`) as before.
     */
    async unlockEstimate({ ctx, params }) {
      const { tenantId, cors } = ctx;
      const est = await h.loadEstimate(params[0], tenantId);
      if (!est) return notFound(cors);
      if (est.Status__c !== "Invoiced") return jsonResponse(200, cors, { success: true, unchanged: true, status: est.Status__c ?? null, invoice: null, snapshot: null });
      const job = est.Service_Job__c ? await loadJob(est.Service_Job__c, tenantId) : null;
      const invoices = job ? await loadJobInvoices(job.Id, tenantId) : [];
      const inv = invoices.find((i) => i.Status__c !== "Void") ?? null;
      let snapshot = null;
      if (inv && job) {
        try {
          const lines = (await h.loadLines(est.Id, tenantId)).filter((l) => l.Stage__c !== "Removed");
          const payments = (await loadJobPayments(job.Id, tenantId)).filter((p) => p.Invoice__c === inv.Id);
          const payUrl = await payUrlFor({ invoice: inv, job, tenantId, ctx });
          const extras = await documentExtras({ invoice: inv, job, tenantId });
          const model = buildInvoiceModel({ invoice: inv, job, estimate: est, lines, payments, ...extras, brand: h.brandFor(ctx), options: { mode: "pdf", payUrl } });
          const bytes = await d.renderPdf(model);
          const stamp = d.now().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
          const key = buildKey(job.Id, `${String(inv.Name).replace(/[^A-Za-z0-9._-]+/g, "-")}-before-edit-${stamp}.pdf`);
          await d.putObject({ key, body: bytes, contentType: "application/pdf" });
          try {
            const supabase = await d.getSupabaseClient();
            await registerFileMetadata(supabase, {
              s3Key: key,
              fileName: key.split("/").pop(),
              tenantId,
              sfRecordId: job.Id,
              sfObjectType: JOB_SF_OBJECT,
              uploadedByUserId: ctx.userId ?? null,
              uploadedByUserName: "Sundial (invoice)",
              fileSizeBytes: bytes?.byteLength ?? null,
              mimeType: "application/pdf",
              category: "Invoice",
              description: `${inv.Name} as it stood when the estimate was reopened for editing`,
              subfolder: null,
            });
          } catch (e) {
            console.error(`invoice snapshot: file metadata register failed for ${key}: ${e?.message || e}`);
          }
          snapshot = { key, url: publicUrlForKey(key), fileName: key.split("/").pop() };
        } catch (e) {
          console.error("invoice snapshot failed:", e?.message || e);
          return jsonResponse(502, cors, { error: "snapshot_failed", code: "INVOICE_SNAPSHOT_FAILED", message: `The copy of the invoice could not be saved to the ${jobWords(h.brandFor(ctx)).lower}'s Files, so the estimate stays locked. Try again.` });
        }
      }
      const status = estimateStatusAfterVoid(est);
      try {
        await d.sfUpdateRecord(ESTIMATE_SF_OBJECT, est.Id, { Status__c: status });
      } catch (e) {
        return sfError(cors, e, "estimate unlock");
      }
      await h.markStale(CACHE.estimate, [est.Id], tenantId);
      await h.act(ctx, {
        event: EVENTS.ESTIMATE_UPDATED, recordType: "estimate", recordSfId: est.Id, jobSfId: job?.Id ?? null, estimateSfId: est.Id,
        details: { fields: { Status__c: { from: "Invoiced", to: status } }, unlocked: true, invoice: inv?.Name ?? null, snapshotKey: snapshot?.key ?? null, via: "office" },
      });
      return jsonResponse(200, cors, { success: true, status, invoice: inv ? { id: inv.Id, number: inv.Name ?? null, status: inv.Status__c ?? null, total: inv.Total__c ?? null } : null, snapshot });
    },

    /**
     * The week's invoices for accounting (2026-10-01, Harmon): every invoice ISSUED in
     * [from, to] (inclusive dates, the tenant's timezone), void ones included and marked, with
     * the job's number, customer, address and the bill-to, as rows the portal turns into a CSV.
     * A stop-gap until the Acumatica integration carries invoices across. Read-only.
     *
     * Acumatica readiness (D-081): the invoice's Bill_To_Customer__c points at the record
     * whose Acumatica_Customer_ID__c the future invoice push will use. Not built yet.
     *
     * For the GL (Heather, 2026-10-30): each invoice carries the job's TAX ZONE and its
     * amount per TAX CATEGORY (LABSERV / RETAIL / SOLAR / WARRANTY / RESALE — the sum of its
     * lines' totals under the category each line was frozen in at issue, pre-discount, so
     * the five add up to the subtotal), and the totals carry the same per category. The
     * range is any span of dates up to 92 days — the portal used to send one week.
     */
    async invoiceReport({ ctx, query }) {
      const { tenantId, cors } = ctx;
      const dayRe = /^\d{4}-\d{2}-\d{2}$/;
      const str = (v) => (v == null ? null : String(v).trim() || null);
      const from = str(query?.from);
      const to = str(query?.to) ?? from;
      const realDay = (v) => dayRe.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);
      if (!from || !realDay(from) || !realDay(to)) return bad(cors, "RANGE_INVALID", "from and to must be dates (YYYY-MM-DD).");
      const tz = d.env?.SERVICE_TIMEZONE || "America/Phoenix";
      // Local midnight at the start of `from` and the end of `to`, as UTC instants.
      const localStart = (day) => {
        const guess = new Date(`${day}T00:00:00Z`);
        const f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
        const p = Object.fromEntries(f.formatToParts(guess).map((x) => [x.type, x.value]));
        const localAsUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
        return new Date(guess.getTime() - (localAsUtc - guess.getTime()));
      };
      const start = localStart(from);
      const end = new Date(localStart(to).getTime() + 86400000);
      if (end <= start) return bad(cors, "RANGE_INVALID", "to must not be before from.");
      if (end - start > 92 * 86400000) return bad(cors, "RANGE_TOO_WIDE", "The report covers at most 92 days at a time.");
      // By INVOICE DATE (2026-11-02), the date the office set — not the instant of issue. An
      // invoice from before the field existed (no Invoice_Date__c) is placed by its issue's
      // local day until the backfill stamps it.
      let rows;
      try {
        rows =
          (await d.sfQuery(
            `SELECT ${INVOICE_SELECT}, Service_Job__r.Name, Service_Job__r.Customer_Name_at_Creation__c, Service_Job__r.Address_at_Creation__c, ` +
              `Service_Job__r.Primary_Email_at_Creation__c, Service_Job__r.Service_Type__c, Service_Job__r.Status__c, Service_Job__r.Payment_Status__c, ` +
              `Service_Job__r.Estimate__c, Service_Job__r.Tax_Zone_Code__c, Service_Job__r.Tax_Zone_Label__c ` +
              `FROM ${INVOICE_SF_OBJECT} WHERE Client__c = '${soqlEscapeString(tenantId)}' ` +
              `AND ((Invoice_Date__c >= ${from} AND Invoice_Date__c <= ${to}) OR (Invoice_Date__c = null AND Issued_At__c >= ${start.toISOString()} AND Issued_At__c < ${end.toISOString()})) ` +
              `ORDER BY Invoice_Date__c NULLS LAST, Issued_At__c, Name LIMIT 2000`
          )) || [];
      } catch (e) {
        return sfError(cors, e, "invoice report");
      }
      const num = (v) => (v == null || v === "" ? 0 : Number(v) || 0);
      const cents = (n) => Math.round(n * 100) / 100;
      // The lines behind every invoice in the range, one query per 200 estimates: the invoice
      // IS the estimate's lines (Removed ones never issued), so the category split is their
      // Line_Total__c grouped by the category each was taxed under.
      const linesByEstimate = new Map();
      const estimateIds = [...new Set(rows.map((r) => r.Service_Job__r?.Estimate__c).filter(Boolean))];
      try {
        for (let i = 0; i < estimateIds.length; i += 200) {
          const ids = estimateIds.slice(i, i + 200).map((id) => `'${soqlEscapeString(id)}'`).join(", ");
          const lines = (await d.sfQuery(
            `SELECT Estimate__c, Kind__c, Tax_Category__c, Line_Total__c, Quantity__c, Unit_Price__c, Stage__c FROM ${LINE_SF_OBJECT} ` +
              `WHERE Client__c = '${soqlEscapeString(tenantId)}' AND Estimate__c IN (${ids}) AND Stage__c != 'Removed'`
          )) || [];
          for (const l of lines) {
            if (!linesByEstimate.has(l.Estimate__c)) linesByEstimate.set(l.Estimate__c, []);
            linesByEstimate.get(l.Estimate__c).push(l);
          }
        }
      } catch (e) {
        return sfError(cors, e, "invoice report lines");
      }
      const emptyCategories = () => Object.fromEntries(TAX_CATEGORIES.map((c) => [c, 0]));
      const categoriesFor = (r) => {
        const out = emptyCategories();
        for (const l of linesByEstimate.get(r.Service_Job__r?.Estimate__c) || []) {
          const cat = effectiveTaxCategory({ kind: l.Kind__c, taxCategory: l.Tax_Category__c }, { billToType: r.Bill_To_Type__c ?? null });
          // Line_Total__c is the org's formula (qty × unit price); the product stands in where it is unset.
          const lineTotal = l.Line_Total__c == null ? num(l.Quantity__c) * num(l.Unit_Price__c) : num(l.Line_Total__c);
          out[cat] = cents((out[cat] ?? 0) + lineTotal);
        }
        return out;
      };
      const invoices = rows.map((r) => {
        const j = r.Service_Job__r ?? {};
        const paid = num(r.Paid_Amount__c);
        const total = num(r.Total__c);
        return {
          id: r.Id,
          number: r.Name ?? null,
          status: r.Status__c ?? null,
          invoiceDate: invoiceDateOf(r, tz),
          issuedAt: r.Issued_At__c ?? null,
          dueDate: r.Due_Date__c ?? null,
          sentAt: r.Sent_At__c ?? null,
          paidAt: r.Paid_At__c ?? null,
          voidedAt: r.Voided_At__c ?? null,
          voidReason: r.Void_Reason__c ?? null,
          jobId: r.Service_Job__c ?? null,
          jobNumber: j.Name ?? null,
          jobStatus: j.Status__c ?? null,
          customer: j.Customer_Name_at_Creation__c ?? null,
          customerEmail: j.Primary_Email_at_Creation__c ?? null,
          address: j.Address_at_Creation__c ?? null,
          serviceType: j.Service_Type__c ?? null,
          billToType: r.Bill_To_Type__c ?? null,
          billToName: r.Bill_To_Name__c ?? null,
          billToCustomerId: r.Bill_To_Customer__c ?? null,
          billToAddress: r.Bill_To_Address__c ?? null,
          billingReference: r.Billing_Reference__c ?? null,
          taxZoneCode: j.Tax_Zone_Code__c ?? null,
          taxZoneLabel: j.Tax_Zone_Label__c ?? null,
          taxCategories: categoriesFor(r),
          subtotal: num(r.Subtotal__c),
          discount: num(r.Discount_Amount__c),
          taxRate: num(r.Tax_Rate__c),
          tax: num(r.Tax_Amount__c),
          total,
          paid,
          balance: r.Status__c === "Void" ? 0 : Math.round((total - paid) * 100) / 100,
          acumaticaRef: r.Acumatica_Ref__c ?? null,
        };
      });
      invoices.sort((a, b) => (a.invoiceDate ?? "").localeCompare(b.invoiceDate ?? "") || (a.issuedAt ?? "").localeCompare(b.issuedAt ?? "") || (a.number ?? "").localeCompare(b.number ?? ""));
      const live = invoices.filter((i) => i.status !== "Void");
      const sum = (k) => Math.round(live.reduce((a, i) => a + i[k], 0) * 100) / 100;
      const categoryTotals = emptyCategories();
      for (const i of live) for (const c of TAX_CATEGORIES) categoryTotals[c] = cents(categoryTotals[c] + i.taxCategories[c]);
      return jsonResponse(200, cors, {
        from, to, timeZone: tz, count: invoices.length,
        taxCategories: [...TAX_CATEGORIES],
        totals: { invoices: live.length, void: invoices.length - live.length, subtotal: sum("subtotal"), discount: sum("discount"), tax: sum("tax"), total: sum("total"), paid: sum("paid"), balance: sum("balance"), taxCategories: categoryTotals },
        invoices,
        truncated: rows.length >= 2000,
      });
    },

    async issueInvoice({ ctx, params, body }) {
      const { tenantId, userId, cors } = ctx;
      const job = await loadJob(params[0], tenantId);
      if (!job) return notFound(cors);
      const invoices = await loadJobInvoices(job.Id, tenantId);
      const blocker = issueBlocker(job, invoices, jobWords(h.brandFor(ctx)));
      if (blocker) return jsonResponse(blocker.code === "INVOICE_EXISTS" ? 409 : 400, cors, { error: "cannot_issue", ...blocker });
      const est = await h.loadEstimate(job.Estimate__c, tenantId);
      if (!est) return bad(cors, "NO_ESTIMATE", `The ${jobWords(h.brandFor(ctx)).lower}'s estimate could not be loaded.`);
      const lines = (await h.loadLines(est.Id, tenantId)).filter((l) => l.Stage__c !== "Removed");
      if (!lines.length) return bad(cors, "NO_LINES", "The estimate has no lines to invoice.");
      const now = d.now();
      // D-083: taxed by the JOB's zone at the rates in force on the issue date.
      const totals = await h.estimateTotals({ ...est, Service_Job__c: job.Id }, lines, { tenantId, date: now, job, live: true });
      if (!totals.tax.matched) return bad(cors, "TAX_ZONE_REQUIRED", `The job's tax zone ${job.Tax_Zone_Code__c} is not in the tax tables — pick the zone again on the job.`, { field: "Tax_Zone_Code__c" });
      const proposed = lines.filter((l) => l.Stage__c === "Proposed").length;
      // The invoice date (2026-11-02): typed on the card, else today in the tenant's timezone.
      // "Due in N days" counts from IT, so a back-dated invoice is due when its date says.
      const tz = d.env?.SERVICE_TIMEZONE || "America/Phoenix";
      if (body?.invoiceDate != null && body.invoiceDate !== "" && !realDay(body.invoiceDate)) return bad(cors, "INVOICE_DATE_INVALID", "invoiceDate must be a date (YYYY-MM-DD).");
      const invoiceDate = body?.invoiceDate ? body.invoiceDate : localDayOf(now.toISOString(), tz);
      let dueDate = null;
      if (body?.dueDate) {
        const t = Date.parse(body.dueDate);
        if (Number.isNaN(t)) return bad(cors, "DUE_DATE_INVALID", "dueDate must be a date (YYYY-MM-DD).");
        dueDate = new Date(t).toISOString().slice(0, 10);
      } else if (Number(body?.netDays) > 0) {
        dueDate = new Date(Date.parse(`${invoiceDate}T00:00:00Z`) + Number(body.netDays) * 86400000).toISOString().slice(0, 10);
      }
      // D-081: freeze WHO is billed and WHERE — re-snapshotted on a reissue (-2), never
      // rewritten on a void. A failed payer read issues with the job's name only.
      let payer = null;
      try {
        const pid = payerIdFor(job);
        if (pid) payer = await billToCustomerLoader({ sfQuery: d.sfQuery, soqlEscapeString, tenantId })(pid);
      } catch (e) {
        console.error("invoice issue: payer read failed:", e?.message || e);
      }
      const billTo = payerSnapshot(job, payer);
      const fields = {
        Name: nextInvoiceName(job.Name, invoices.length),
        Service_Job__c: job.Id,
        Client__c: tenantId,
        Status__c: "Issued",
        Bill_To_Type__c: job.Bill_To_Type__c || "Customer",
        ...billTo.fields,
        Billing_Reference__c: job.Billing_Reference__c || null,
        Subtotal__c: totals.subtotal,
        Discount_Amount__c: totals.discountAmount,
        Tax_Rate__c: totals.tax.rate ?? 0,
        Tax_Amount__c: totals.taxAmount,
        Total__c: totals.total,
        Paid_Amount__c: 0,
        Issued_At__c: now.toISOString(),
        Invoice_Date__c: invoiceDate,
        Due_Date__c: dueDate,
      };
      for (const k of Object.keys(fields)) if (fields[k] === null) delete fields[k];
      let created;
      try {
        created = await d.sfCreateRecord(INVOICE_SF_OBJECT, fields);
      } catch (e) {
        return sfError(cors, e, "invoice create");
      }
      const invoice = { Id: created.id, ...fields };

      // Money already on the job with no invoice (a deposit) now belongs to this one.
      const orphans = (await loadJobPayments(job.Id, tenantId)).filter((p) => !p.Invoice__c && p.Status__c === "Succeeded");
      for (const p of orphans) await d.sfUpdateRecord(PAYMENT_SF_OBJECT, p.Id, { Invoice__c: invoice.Id });

      // The estimate is now the invoice's frozen source: lock it; the job moves on.
      // …with the totals, rate and jurisdiction the invoice froze, so the two documents agree.
      await d.sfUpdateRecord(ESTIMATE_SF_OBJECT, est.Id, { Status__c: "Invoiced", ...totals.fields, Tax_Rate__c: totals.tax.rate, Tax_Jurisdiction__c: totals.tax.label });
      // The markup too: the invoice PDF spreads it only when the estimate has one (D-072 am. 24).
      Object.assign(est, { Tax_Rate__c: totals.tax.rate, Tax_Jurisdiction__c: totals.tax.label, Markup_Amount__c: totals.markupAmount });
      // …and each line's EFFECTIVE tax category (D-083), so the job's Bill To no longer moves it.
      const frozenCategories = [];
      for (const lt of totals.lineTotals) {
        const line = lines.find((l) => l.Id === lt.id);
        if (!line || !lt.taxCategory || validTaxCategory(line.Tax_Category__c) === lt.taxCategory) continue;
        await d.sfUpdateRecord(LINE_SF_OBJECT, line.Id, { Tax_Category__c: lt.taxCategory, Taxable__c: lt.taxCategory === "RETAIL" });
        frozenCategories.push({ lineId: line.Id, kind: line.Kind__c ?? null, from: validTaxCategory(line.Tax_Category__c), to: lt.taxCategory });
        line.Tax_Category__c = lt.taxCategory;
      }
      if (frozenCategories.length) await h.markStale(CACHE.line, frozenCategories.map((f) => f.lineId), tenantId);
      await d.sfUpdateRecord(JOB_SF_OBJECT, job.Id, { Status__c: "Invoiced", Status_Changed_At__c: now.toISOString() });
      await h.act(ctx, { event: EVENTS.JOB_UPDATED, recordType: "job", recordSfId: job.Id, jobSfId: job.Id, estimateSfId: est.Id, details: { fields: { Status__c: { from: job.Status__c, to: "Invoiced" } }, via: "invoice" } });
      job.Status__c = "Invoiced";
      await h.markStale(CACHE.estimate, [est.Id], tenantId);

      const money = await settleMoney({ invoice, job, tenantId, ctx });
      const pdf = await renderAndStorePdf({ invoice, job, est, lines, payments: money.payments, ctx, tenantId });
      await h.markStale(CACHE.invoice, [invoice.Id], tenantId);
      await h.act(ctx, {
        event: EVENTS.INVOICE_ISSUED, recordType: "serviceinvoice", recordSfId: invoice.Id, jobSfId: job.Id, estimateSfId: est.Id,
        details: { number: invoice.Name, total: totals.total, lineCount: lines.length, proposedLines: proposed, billTo: invoice.Bill_To_Type__c, dueDate, depositsApplied: orphans.length, paid: money.summary.paid, pdfKey: pdf.key, taxZone: totals.tax.zoneCode, taxRate: totals.tax.rate, frozenCategories },
      });
      // ISSUING NEVER CHARGES THE CARD (Harmon, 2026-10-19). Until today `chargeCard: true`
      // charged the stored card's balance in the same request — and the portal ticked that box
      // by default, so invoices were charging cards the office never meant to charge. Money
      // moves only when someone records a payment: the office's own "Charge card" button
      // (`POST /service/jobs/{id}/charge`, level-gated), a manual payment, or the customer
      // paying on the hosted page. A caller still sending the old flag gets the invoice
      // issued, nothing charged, and is told so in `charge` + a warning.
      const charge = body?.chargeCard === true
        ? { ok: false, code: "NOT_AT_ISSUE", message: `Issuing an invoice never charges the card on file — use Charge card on the ${jobWords(h.brandFor(ctx)).lower} page when the customer has agreed.` }
        : null;
      return jsonResponse(201, cors, {
        success: true,
        id: invoice.Id,
        ...present(invoice, money.payments),
        jobStatus: job.Status__c,
        paymentStatus: job.Payment_Status__c,
        charge,
        warnings: [
          proposed ? `${proposed} line${proposed === 1 ? "" : "s"} the customer never approved ${proposed === 1 ? "is" : "are"} on this invoice.` : null,
          pdf.error ? "The PDF could not be generated (the invoice is issued; try Send again later)." : null,
          billTo.warning,
          charge && !charge.ok ? `The card on file was not charged: ${charge.message}` : null,
        ].filter(Boolean),
      });
    },

    async getInvoice({ ctx, params }) {
      const { tenantId, cors } = ctx;
      const inv = await loadInvoice(params[0], tenantId);
      if (!inv) return notFound(cors);
      const job = await loadJob(inv.Service_Job__c, tenantId);
      const payments = (await loadJobPayments(inv.Service_Job__c, tenantId)).filter((p) => p.Invoice__c === inv.Id);
      return jsonResponse(200, cors, { ...present(inv, payments), sendDefaults: await invoiceSendDefaults(inv, job, tenantId), job: job ? { id: job.Id, name: job.Name, status: job.Status__c, paymentStatus: job.Payment_Status__c, customerId: job.Sundial_Customer__c, customerName: job.Customer_Name_at_Creation__c, estimateId: job.Estimate__c } : null });
    },

    async previewInvoice({ ctx, params }) {
      const { tenantId, cors } = ctx;
      const inv = await loadInvoice(params[0], tenantId);
      if (!inv) return notFound(cors);
      const job = await loadJob(inv.Service_Job__c, tenantId);
      const est = job?.Estimate__c ? await h.loadEstimate(job.Estimate__c, tenantId) : null;
      const lines = est ? await h.loadLines(est.Id, tenantId) : [];
      const payments = (await loadJobPayments(inv.Service_Job__c, tenantId)).filter((p) => p.Invoice__c === inv.Id);
      const extras = await documentExtras({ invoice: inv, job, tenantId });
      const model = buildInvoiceModel({ invoice: inv, job, estimate: est, lines, payments, ...extras, brand: h.brandFor(ctx), options: { mode: "preview", payUrl: await payUrlFor({ invoice: inv, job, tenantId, ctx }) } });
      const { html, title } = renderEstimateDocument({ model });
      return jsonResponse(200, cors, { html, title, number: inv.Name, status: inv.Status__c, total: inv.Total__c, balance: balanceOf(inv) });
    },

    async recordPayment({ ctx, params, body }) {
      const { tenantId, userId, cors } = ctx;
      const inv = await loadInvoice(params[0], tenantId);
      if (!inv) return notFound(cors);
      if (inv.Status__c === "Void") return jsonResponse(409, cors, { error: "invoice_void", code: "INVOICE_VOID", message: "This invoice is void — record the payment on its reissue." });
      const job = await loadJob(inv.Service_Job__c, tenantId);
      if (!job) return notFound(cors);
      const { fields, problems } = paymentFieldsFromBody(body, { jobId: job.Id, invoiceId: inv.Id, tenantId, userId, now: d.now() });
      if (problems) return bad(cors, "PAYMENT_INVALID", problems.join("; "));
      let created;
      try {
        created = await d.sfCreateRecord(PAYMENT_SF_OBJECT, fields);
      } catch (e) {
        return sfError(cors, e, "payment create");
      }
      await h.markStale(CACHE.payment, [created.id], tenantId);
      const money = await settleMoney({ invoice: inv, job, tenantId, ctx });
      await h.act(ctx, {
        event: EVENTS.PAYMENT_RECORDED, recordType: "servicepayment", recordSfId: created.id, jobSfId: job.Id, estimateSfId: job.Estimate__c ?? null,
        details: { invoice: inv.Name, type: fields.Type__c, method: fields.Method__c, amount: fields.Amount__c, reference: fields.Reference__c ?? null, paid: money.summary.paid, balance: money.balance, invoiceStatus: inv.Status__c },
      });
      return jsonResponse(201, cors, { success: true, id: created.id, ...present(inv, money.payments), jobStatus: job.Status__c, paymentStatus: job.Payment_Status__c });
    },

    /**
     * POST /service/jobs/{id}/payments — a check / ACH / remittance DEPOSIT before the bill
     * (2026-10-27, Harmon). The office used to issue an invoice just to have somewhere to put
     * the money, then void it. Now the row lands on the job with no invoice — exactly the row
     * a card deposit is (stripe.js) — and issue adopts it like any other. Once a live invoice
     * exists the money goes on the invoice instead (409 INVOICE_EXISTS; the portal routes there).
     */
    async recordJobDeposit({ ctx, params, body }) {
      const { tenantId, userId, cors } = ctx;
      const job = await loadJob(params[0], tenantId);
      if (!job) return notFound(cors);
      const live = (await loadJobInvoices(job.Id, tenantId)).find((i) => i.Status__c !== "Void");
      if (live) return jsonResponse(409, cors, { error: "invoice_exists", code: "INVOICE_EXISTS", message: `${live.Name} is issued — record the payment on the invoice.`, invoiceId: live.Id });
      const { fields, problems } = depositFieldsFromBody(body, { jobId: job.Id, tenantId, userId, now: d.now() });
      if (problems) return bad(cors, "PAYMENT_INVALID", problems.join("; "));
      let created;
      try {
        created = await d.sfCreateRecord(PAYMENT_SF_OBJECT, fields);
      } catch (e) {
        return sfError(cors, e, "payment create");
      }
      await h.markStale(CACHE.payment, [created.id], tenantId);
      const settled = await settleJobWithoutInvoice({ job, tenantId });
      const view = unattachedView(settled.payments);
      // The customer's page offers the deposit step until Deposit_Paid_At__c is stamped — the
      // card path stamps it, so a check that covers the deposit must too, or the customer is
      // asked to pay it twice. A partial check leaves it unstamped (the page still asks).
      const warnings = [];
      const est = job.Estimate__c ? await h.loadEstimate(job.Estimate__c, tenantId) : null;
      if (est && !est.Deposit_Paid_At__c && est.Deposit_Required__c === true) {
        if (view.depositsTotal >= cents(est.Deposit_Amount__c) - 0.004) {
          await d.sfUpdateRecord(ESTIMATE_SF_OBJECT, est.Id, { Deposit_Paid_At__c: fields.Received_At__c });
          await h.markStale(CACHE.estimate, [est.Id], tenantId);
        } else {
          warnings.push(`The estimate asks for a $${cents(est.Deposit_Amount__c).toFixed(2)} deposit; $${view.depositsTotal.toFixed(2)} is recorded, so the customer's page still offers the deposit.`);
        }
      }
      await h.act(ctx, {
        event: EVENTS.PAYMENT_RECORDED, recordType: "servicepayment", recordSfId: created.id, jobSfId: job.Id, estimateSfId: job.Estimate__c ?? null,
        details: { invoice: null, type: "Deposit", method: fields.Method__c, amount: fields.Amount__c, reference: fields.Reference__c ?? null, paid: settled.summary.paid, depositsTotal: view.depositsTotal, via: "office-deposit" },
      });
      return jsonResponse(201, cors, { success: true, id: created.id, payments: view.payments, depositsTotal: view.depositsTotal, jobStatus: job.Status__c, paymentStatus: job.Payment_Status__c, warnings });
    },

    async sendInvoice({ ctx, params, body }) {
      const { tenantId, cors } = ctx;
      const inv = await loadInvoice(params[0], tenantId);
      if (!inv) return notFound(cors);
      if (inv.Status__c === "Void") return jsonResponse(409, cors, { error: "invoice_void", code: "INVOICE_VOID", message: "This invoice is void." });
      const job = await loadJob(inv.Service_Job__c, tenantId);
      if (!job) return notFound(cors);
      // Who it goes to (lib/send-to.js, D-072 amendment 12): the box, else the payer frozen at
      // issue, else the job's customer — decided before the PDF is rendered or anything stored.
      const via = viaFrom(body);
      const recs = await h.recipientRecords({ payerId: invoicePayerId(inv, job), customerId: job.Sundial_Customer__c, tenantId });
      const who = resolveRecipients({ via, to: body?.to, toPhone: body?.toPhone, ...recs, snapshot: jobSnapshot(job) });
      if (!who.ok) return jsonResponse(who.status, cors, { error: "bad_request", code: who.code, message: who.message, ...(who.missing ? { missing: who.missing } : {}), ...(who.invalid ? { invalid: who.invalid } : {}) });
      const est = job.Estimate__c ? await h.loadEstimate(job.Estimate__c, tenantId) : null;
      const lines = est ? (await h.loadLines(est.Id, tenantId)).filter((l) => l.Stage__c !== "Removed") : [];
      const payments = (await loadJobPayments(job.Id, tenantId)).filter((p) => p.Invoice__c === inv.Id);
      // Always a fresh PDF: the balance / PAID watermark reflect the money as of now.
      const pdf = await renderAndStorePdf({ invoice: inv, job, est, lines, payments, ctx, tenantId });
      const balance = balanceOf(inv);
      const payUrl = await payUrlFor({ invoice: inv, job, tenantId, ctx });
      const brandName = h.brandFor(ctx).companyName;

      // Email and / or text; `Both` reports each half on its own and one failing never undoes the other.
      let delivery = "recorded";
      const detail = [];
      let recipient = null;
      let textedTo = null;
      if (needsEmail(via)) {
        if (!d.isEmailConfigured()) detail.push("EMAIL_FROM is not set on this Lambda (SES not wired).");
        else {
          const msg = buildInvoiceEmail({ invoice: inv, job, brandName, balance, pdfAttached: Boolean(pdf.bytes), payUrl });
          const attachments = pdf.bytes ? [{ fileName: `${inv.Name}.pdf`, contentType: "application/pdf", content: pdf.bytes }] : [];
          const sent = await d.sendEmail({ to: who.email, subject: msg.subject, html: msg.html, text: msg.text, attachments });
          if (sent.ok) {
            delivery = "email";
            recipient = who.email;
          } else detail.push(`Email failed: ${sent.error}`);
        }
      }
      if (needsPhone(via)) {
        if (!d.sms) detail.push("Texting is not wired on this Lambda.");
        else {
          const r = await d.sms.sendText({ tenantId, tenantSlug: ctx.tenantSlug, job, to: who.phone, body: buildInvoiceText({ invoice: inv, brandName, balance, payUrl }), sentBy: { id: ctx.userId ?? null, name: ctx.actor?.name ?? null }, words: jobWords(h.brandFor(ctx)) });
          if (r.ok) {
            textedTo = r.to ?? who.phone;
            delivery = delivery === "email" ? "both" : "sms";
          } else detail.push(r.code === "NO_PHONE" ? "There is no mobile number to text." : `Text failed: ${r.error || r.code}`);
        }
      }
      if (pdf.error) detail.push("The PDF could not be generated.");
      const deliveryDetail = detail.join(" ") || null;
      const used = { email: recipient, phone: textedTo };
      if (delivery !== "recorded") {
        const upd = { Sent_At__c: d.now().toISOString() };
        if (inv.Status__c === "Issued") upd.Status__c = "Sent";
        await d.sfUpdateRecord(INVOICE_SF_OBJECT, inv.Id, upd);
        Object.assign(inv, upd);
        await h.markStale(CACHE.invoice, [inv.Id], tenantId);
      }
      await h.act(ctx, { event: EVENTS.INVOICE_SENT, recordType: "serviceinvoice", recordSfId: inv.Id, jobSfId: job.Id, estimateSfId: job.Estimate__c ?? null, details: { number: inv.Name, via, delivery, recipient, textedTo, recipients: used, deliveryDetail, balance: balanceOf(inv), pdfKey: pdf.key } });
      return jsonResponse(200, cors, { success: true, id: inv.Id, via, delivery, recipient, textedTo, recipients: used, deliveryDetail, ...present(inv, payments) });
    },

    /**
     * PATCH /service/invoices/{id} { invoiceDate } (Harmon, 2026-11-02): the office changes the
     * date on an issued invoice. The stored PDF is re-rendered so the document carries the new
     * date (a send re-renders anyway). A void invoice is left alone. Only this field for now —
     * the money fields are settleMoney's, the payer is the issue's snapshot.
     */
    async updateInvoice({ ctx, params, body }) {
      const { tenantId, cors } = ctx;
      const inv = await loadInvoice(params[0], tenantId);
      if (!inv) return notFound(cors);
      if (inv.Status__c === "Void") return jsonResponse(409, cors, { error: "invoice_void", code: "INVOICE_VOID", message: "A void invoice cannot be changed — issue again instead." });
      if (!realDay(body?.invoiceDate)) return bad(cors, "INVOICE_DATE_INVALID", "invoiceDate must be a date (YYYY-MM-DD).");
      const tz = d.env?.SERVICE_TIMEZONE || "America/Phoenix";
      const from = invoiceDateOf(inv, tz);
      if (from === body.invoiceDate && inv.Invoice_Date__c) return jsonResponse(200, cors, { success: true, id: inv.Id, unchanged: true, invoice: inv, pdfUrl: inv.PDF_S3_Key__c ? publicUrlForKey(inv.PDF_S3_Key__c) : null });
      try {
        await d.sfUpdateRecord(INVOICE_SF_OBJECT, inv.Id, { Invoice_Date__c: body.invoiceDate });
      } catch (e) {
        return sfError(cors, e, "invoice update");
      }
      inv.Invoice_Date__c = body.invoiceDate;
      await h.markStale(CACHE.invoice, [inv.Id], tenantId);
      const job = await loadJob(inv.Service_Job__c, tenantId);
      let pdf = { key: inv.PDF_S3_Key__c || null, error: null };
      if (job) {
        const est = job.Estimate__c ? await h.loadEstimate(job.Estimate__c, tenantId) : null;
        const lines = est ? (await h.loadLines(est.Id, tenantId)).filter((l) => l.Stage__c !== "Removed") : [];
        const payments = (await loadJobPayments(job.Id, tenantId)).filter((p) => p.Invoice__c === inv.Id);
        pdf = await renderAndStorePdf({ invoice: inv, job, est, lines, payments, ctx, tenantId });
        await h.act(ctx, { event: EVENTS.INVOICE_UPDATED, recordType: "serviceinvoice", recordSfId: inv.Id, jobSfId: job.Id, estimateSfId: job.Estimate__c ?? null, details: { number: inv.Name, fields: { Invoice_Date__c: { from, to: body.invoiceDate } } } });
      }
      return jsonResponse(200, cors, {
        success: true,
        id: inv.Id,
        unchanged: false,
        invoice: inv,
        pdfUrl: pdf.key ? publicUrlForKey(pdf.key) : null,
        warnings: [pdf.error ? "The PDF could not be re-rendered (the date is saved; Send builds a fresh one)." : null].filter(Boolean),
      });
    },

    async voidInvoice({ ctx, params, body }) {
      const { tenantId, cors } = ctx;
      const inv = await loadInvoice(params[0], tenantId);
      if (!inv) return notFound(cors);
      if (inv.Status__c === "Void") return jsonResponse(200, cors, { success: true, id: inv.Id, unchanged: true });
      const reason = body?.reason ? String(body.reason).trim().slice(0, 255) : "";
      if (!reason) return bad(cors, "REASON_REQUIRED", "A void reason is required.");
      const job = await loadJob(inv.Service_Job__c, tenantId);
      if (!job) return notFound(cors);
      const now = d.now().toISOString();
      try {
        await d.sfUpdateRecord(INVOICE_SF_OBJECT, inv.Id, { Status__c: "Void", Voided_At__c: now, Void_Reason__c: reason });
      } catch (e) {
        return sfError(cors, e, "invoice void");
      }
      // Money stays on the job; the rows unhook so the reissue picks them up.
      const payments = (await loadJobPayments(job.Id, tenantId)).filter((p) => p.Invoice__c === inv.Id);
      for (const p of payments) await d.sfUpdateRecord(PAYMENT_SF_OBJECT, p.Id, { Invoice__c: null });
      // The estimate reopens; the job goes back to billing.
      const est = job.Estimate__c ? await h.loadEstimate(job.Estimate__c, tenantId) : null;
      if (est && est.Status__c === "Invoiced") {
        await d.sfUpdateRecord(ESTIMATE_SF_OBJECT, est.Id, { Status__c: estimateStatusAfterVoid(est) });
        await h.markStale(CACHE.estimate, [est.Id], tenantId);
      }
      // D-083: the categories issue froze go back to what they were, so the reissue is taxed by
      // the job as it is now (a corrected Bill To included). From the issue's activity row;
      // if that row cannot be read, the frozen categories stay and the response says so.
      const restored = await restoreFrozenCategories({ inv, job, tenantId });
      const summary = paidSummary(payments);
      const jobFields = { Payment_Status__c: jobPaymentStatusFor(summary, 0, false) };
      if (["Invoiced", "Paid"].includes(job.Status__c)) {
        jobFields.Status__c = "Ready to Bill";
        jobFields.Status_Changed_At__c = now;
      }
      await d.sfUpdateRecord(JOB_SF_OBJECT, job.Id, jobFields);
      if (jobFields.Status__c) {
        await h.act(ctx, { event: EVENTS.JOB_UPDATED, recordType: "job", recordSfId: job.Id, jobSfId: job.Id, estimateSfId: job.Estimate__c ?? null, details: { fields: { Status__c: { from: job.Status__c, to: jobFields.Status__c } }, via: "invoice" } });
      }
      await h.markStale(CACHE.job, [job.Id], tenantId);
      await h.markStale(CACHE.invoice, [inv.Id], tenantId);
      await h.act(ctx, { event: EVENTS.INVOICE_VOIDED, recordType: "serviceinvoice", recordSfId: inv.Id, jobSfId: job.Id, estimateSfId: job.Estimate__c ?? null, details: { number: inv.Name, reason, paymentsUnhooked: payments.length } });
      return jsonResponse(200, cors, {
        success: true, id: inv.Id, status: "Void", jobStatus: jobFields.Status__c ?? job.Status__c, categoriesRestored: restored.count,
        warnings: restored.ok ? [] : ["The line tax categories frozen at issue could not be restored automatically — check each line's Tax Category before reissuing."],
      });
    },
  };
}
