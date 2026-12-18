// report.js — the customer's job report + receipt (D-072 amendment 10, 2026-09-19).
//
//   GET  /service/jobs/{id}/report           the saved sections + the photos to pick from + send state
//   PUT  /service/jobs/{id}/report           { sections:[{ id?, photoKey?, caption }], receipt?, intro? } — save (stamps Report_Updated_At__c)
//   GET  /service/jobs/{id}/report/preview   the document (HTML), PREVIEW watermark
//   POST /service/jobs/{id}/report/send      { to?, via?: "Email"|"Both"|"SMS", message? } — render the PDF, email the link + PDF, text the link
//   (public)  GET /public/reports/{token}    lives in sundial-service-public — the hosted page
//
// The office builds the report one section at a time in the portal (a photo on the job +
// a description) and the JSON lives on the job (`Report_Sections__c`) — the report is a
// document ABOUT the job, edited after sending and sent again as often as needed; there is
// no separate report record and no version log (the send count and last-sent stamp are the
// history; every send's PDF is kept in the job's Files). The header merges the customer /
// job details and the job's Summary of work; the receipt is the invoice document's own rows
// (lib/job-report-document.js decides what shows — never here).
//
// Send is best-effort past the write: the PDF failing, the email failing, the text failing
// are each reported in `deliveryDetail`, never a reason to lose the sections. The hosted
// link is the document of record; the PDF is a convenience (attached when it is under
// EMAIL_ATTACH_MAX_BYTES, linked otherwise — a report with ten phone photos is big).

import { soqlEscapeString } from "../../lib/salesforce.js";
import { DEFAULT_JOB_WORDS, jobWords } from "../../lib/job-noun.js";
import { EVENTS } from "../../lib/service-activity.js";
import { buildKey, publicUrlForKey, registerFileMetadata } from "../../lib/file-access.js";
import { buildJobReportModel, normalizeReportSections, renderJobReportDocument, reportPhotoChoices } from "../../lib/job-report-document.js";
import { INVOICE_JOB_SELECT } from "./invoice.js";
import { JOB_SF_OBJECT } from "./fields.js";
import { createHash } from "node:crypto";
import { REPORT_MAX_EDGE, cachedCopyNeedsRemake } from "../../lib/image-resize.js";

export const REPORT_JOB_SELECT =
  INVOICE_JOB_SELECT +
  ", Service_Type__c, Report_Sections__c, Report_Public_Token__c, Report_Token_Expires_At__c, Report_Updated_At__c, Report_Sent_At__c, Report_Sent_Count__c, Report_PDF_S3_Key__c";
export const REPORT_TOKEN_DAYS = 365; // a report is kept, not acted on; the link lives a year and is renewed on every send
export const EMAIL_ATTACH_MAX_BYTES = 8 * 1024 * 1024; // SES tops out at 10 MB per message; over this the email links the PDF instead
// The PDF's photos (2026-10-12, Harmon's "internal server error" / "timeout" on a photo report):
// each section's photo is shrunk for the page (lib/image-resize.js) and the shrunk copy kept in
// S3 so a re-send never shrinks it twice. Shrinking is ~2 s per phone photo on one vCPU, so a
// send spends at most RESIZE_BUDGET_MS on it (API Gateway cuts the request at 29 s); a photo
// past the budget is embedded as it is when it is small enough, else left to the hosted page.
export const REPORT_IMAGE_CACHE_PREFIX = "SUNDIAL/_cache/report-images"; // outside every record's folder: not a job file, not an XFiles path
export const RESIZE_BUDGET_MS = 16000;
/** `POST …/report/prepare` shrinks as many photos as fit in this; the portal calls it until nothing is pending. */
export const PREPARE_BUDGET_MS = 21000;
export const EMBED_ORIGINAL_MAX_BYTES = 3 * 1024 * 1024;
/** Where the shrunk copy of a job's photo lives. */
export function reportImageCacheKey(jobId, photoKey) {
  return `${REPORT_IMAGE_CACHE_PREFIX}/${jobId}/${createHash("sha1").update(photoKey).digest("hex").slice(0, 16)}-${REPORT_MAX_EDGE}.jpg`;
}
const SF_ID_RE = /^[a-zA-Z0-9]{15,18}$/;
const MAX_TEXT_CHARS = 320;

const strOrNull = (v) => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
};

/** The hosted report page: the portal's public /report/{token} route. */
export function publicReportUrl(token, baseUrl) {
  const base = (baseUrl || "").replace(/\/+$/, "");
  return base && token ? `${base}/report/${encodeURIComponent(token)}` : null;
}

/** SUNDIAL/{jobId}/job-report-{n}.pdf — one file per send, all kept in the job's Files. */
export const reportPdfKey = (jobId, n) => buildKey(jobId, `job-report-${n}.pdf`);

export function buildReportEmail({ job, brandName, url, paid, pdfAttached, pdfUrl, message, words = DEFAULT_JOB_WORDS }) {
  const who = brandName ? ` from ${brandName}` : "";
  const name = job?.Customer_Name_at_Creation__c;
  const subject = `${paid ? `Receipt and ${words.lower} report` : `${words.sentence} report`} for ${job?.Name || "your service"}${who}`;
  const lines = [
    `Hello${name ? ` ${name}` : ""},`,
    "",
    message ? String(message).trim() : `Here is the report from our visit${job?.Address_at_Creation__c ? ` at ${job.Address_at_Creation__c}` : ""}${paid ? ", with your receipt" : ""}.`,
    url ? `View it online: ${url}` : "",
    pdfAttached ? "A PDF copy is attached." : pdfUrl ? `PDF copy: ${pdfUrl}` : "",
    "",
    "Questions? Just reply to this email.",
  ].filter((l) => l !== "");
  const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const html = `<div style="font:15px/1.5 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;max-width:560px">${lines
    .map((l) => {
      const m = l.match(/^(View it online|PDF copy): (https?:\/\/\S+)$/);
      return m ? `<p><a href="${esc(m[2])}" style="display:inline-block;background:#1F3864;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">${esc(m[1] === "View it online" ? "View the report" : "Download the PDF")}</a></p>` : `<p>${esc(l)}</p>`;
    })
    .join("")}</div>`;
  return { subject, text: lines.join("\n"), html };
}

export function buildReportText({ job, brandName, url, paid, words = DEFAULT_JOB_WORDS }) {
  const who = brandName ? ` from ${brandName}` : "";
  return `${paid ? `Your receipt and ${words.lower} report` : `Your ${words.lower} report`}${who} for ${job?.Name || "your service"}: ${url}`.slice(0, MAX_TEXT_CHARS);
}

/**
 * @param d  the estimate handler's deps (sfQuery, sfUpdateRecord, listFiles, getObject, putObject,
 *           sendEmail, isEmailConfigured, publicBaseUrl, now, randomToken, getSupabaseClient, sms?)
 * @param h  { publicBaseFor(ctx), noPublicUrlDetail(ctx)  ← the TENANT'S customer-page address (D-078), never d.publicBaseUrl directly
 *             loadEstimate, loadLines, act, markStale, brandFor, jsonResponse, bad, notFound, sfError,
 *             CACHE, customerEmailFor, money, loadJobCalls }
 */
export function createReportHandlers(d, h) {
  const { jsonResponse, bad, notFound, sfError, CACHE, money } = h;

  async function loadJob(id, tenantId) {
    if (!SF_ID_RE.test(id || "")) return null;
    const rows = await d.sfQuery(`SELECT ${REPORT_JOB_SELECT} FROM ${JOB_SF_OBJECT} WHERE Id = '${soqlEscapeString(id)}' AND Client__c = '${soqlEscapeString(tenantId)}' LIMIT 1`);
    return rows?.[0] ?? null;
  }

  /**
   * One photo for the PDF (2026-10-12): the shrunk copy from the cache when it exists, else
   * the original shrunk now (and cached) while the time budget lasts, else — past the budget,
   * or not a JPEG — the original when it is small enough, else nothing (the painter draws a
   * placeholder; the hosted page still shows it). `wantBytes: false` (the prepare step) only
   * makes sure the cache is warm. Returns { status: cached | resized | original | pending |
   * skipped | failed, image? }.
   */
  async function reportImage({ jobId, key, startedAt, budgetMs, wantBytes = true }) {
    const cacheKey = reportImageCacheKey(jobId, key);
    try {
      const cached = await d.getObject({ key: cacheKey }).catch(() => null);
      // A copy made before the orientation fix is re-made when the original is turned (2026-11-05):
      // treated as missing, so it goes down the shrink path below like an uncached photo.
      const stale = cached?.bytes?.length && d.getObjectHead ? await cachedCopyNeedsRemake(cached.lastModified, () => d.getObjectHead({ key })) : false;
      if (cached?.bytes?.length && !stale) return { status: "cached", image: { bytes: cached.bytes, contentType: "image/jpeg" } };
      if (Date.now() - startedAt >= budgetMs) {
        if (!wantBytes) return { status: "pending" };
      } else {
        const obj = await d.getObject({ key });
        if (!obj?.bytes) return { status: "failed" };
        const r = d.resizeImage ? d.resizeImage(obj.bytes, { contentType: obj.contentType }) : null;
        if (r?.resized) {
          await d.putObject({ key: cacheKey, body: r.bytes, contentType: "image/jpeg" }).catch((e) => console.error("report: image cache write failed:", cacheKey, e?.message || e));
          return { status: "resized", image: { bytes: r.bytes, contentType: "image/jpeg" } };
        }
        // small already, or not a JPEG: nothing to cache — embed it when it fits
        if (obj.bytes.length <= EMBED_ORIGINAL_MAX_BYTES) return { status: "original", image: obj };
        console.error(`report: photo left to the hosted page (${obj.bytes.length} bytes, could not be shrunk):`, key);
        return { status: "skipped" };
      }
      // past the budget and the bytes are needed now (a send): the original when it is small enough
      const obj = await d.getObject({ key });
      if (obj?.bytes && obj.bytes.length <= EMBED_ORIGINAL_MAX_BYTES) return { status: "original", image: obj };
      console.error(`report: photo left to the hosted page (past the time budget):`, key);
      return { status: "pending" };
    } catch (e) {
      console.error("report: photo fetch failed:", key, e?.message || e);
      return { status: "failed" };
    }
  }

  const photoKeysOf = (sections) => [...new Set(sections.filter((s) => s.photoKey).map((s) => s.photoKey))];

  /** The bytes the PDF embeds, keyed by photoKey. */
  async function reportImages({ jobId, sections, startedAt }) {
    const images = new Map();
    for (const key of photoKeysOf(sections)) {
      const r = await reportImage({ jobId, key, startedAt, budgetMs: RESIZE_BUDGET_MS, wantBytes: true });
      if (r.image) images.set(key, r.image);
    }
    return images;
  }

  /** Everything the document needs, loaded once: photos, the live invoice + its lines + payments. */
  async function gather(job, tenantId) {
    const [files, calls, invoices, payments] = await Promise.all([
      d.listFiles(job.Id).catch((e) => (console.error("report: photo list failed:", e?.message || e), [])),
      h.loadJobCalls ? h.loadJobCalls(job.Id, tenantId).catch(() => []) : [],
      money.loadJobInvoices(job.Id, tenantId),
      money.loadJobPayments(job.Id, tenantId),
    ]);
    const photos = reportPhotoChoices(files, job.Id, calls);
    const invoice = money.currentOf(invoices);
    const live = invoice && invoice.Status__c !== "Void" ? invoice : null;
    const estimate = job.Estimate__c ? await h.loadEstimate(job.Estimate__c, tenantId) : null;
    const lines = live && estimate ? (await h.loadLines(estimate.Id, tenantId)).filter((l) => l.Stage__c !== "Removed") : [];
    return { photos, invoice: live, lines, payments: (payments || []).filter((p) => !live || !p.Invoice__c || p.Invoice__c === live.Id), estimate };
  }

  function reportState(job, report, ctx) {
    const updated = job.Report_Updated_At__c ?? null;
    const sent = job.Report_Sent_At__c ?? null;
    return {
      sections: report.sections,
      receipt: report.receipt,
      intro: report.intro,
      sectionCount: report.sections.length,
      updatedAt: updated,
      sentAt: sent,
      sentCount: Number(job.Report_Sent_Count__c) || 0,
      editedSinceSent: !!(sent && updated && updated > sent),
      publicUrl: job.Report_Public_Token__c ? publicReportUrl(job.Report_Public_Token__c, h.publicBaseFor(ctx)) : null, // the tenant's own address (D-078)
      pdfUrl: job.Report_PDF_S3_Key__c ? publicUrlForKey(job.Report_PDF_S3_Key__c) : null,
      partnerBilled: !!(job.Bill_To_Type__c && job.Bill_To_Type__c !== "Customer"),
    };
  }

  async function modelFor(job, report, ctx, tenantId, options) {
    const g = await gather(job, tenantId);
    const model = buildJobReportModel({ job, report, photos: g.photos, invoice: g.invoice, lines: g.lines, payments: g.payments, estimate: g.estimate, brand: h.brandFor(ctx), options });
    return { model, ...g };
  }

  return {
    async getReport({ ctx, params }) {
      const { tenantId, cors } = ctx;
      const job = await loadJob(params[0], tenantId);
      if (!job) return notFound(cors);
      const norm = normalizeReportSections(job.Report_Sections__c);
      const report = norm.ok ? norm.value : { version: 1, sections: [], receipt: true, intro: "" };
      const g = await gather(job, tenantId);
      return jsonResponse(200, cors, {
        jobId: job.Id,
        jobNumber: job.Name ?? null,
        ...reportState(job, report, ctx),
        summary: job.Customer_Summary__c ?? null,
        photos: g.photos,
        invoice: g.invoice ? { number: g.invoice.Name ?? null, status: g.invoice.Status__c ?? null, total: Number(g.invoice.Total__c) || 0, paid: Number(g.invoice.Paid_Amount__c) || 0 } : null,
        ...(norm.ok ? {} : { warning: norm.error }),
      });
    },

    async saveReport({ ctx, params, body }) {
      const { tenantId, cors } = ctx;
      const job = await loadJob(params[0], tenantId);
      if (!job) return notFound(cors);
      const norm = normalizeReportSections(body, { words: jobWords(h.brandFor(ctx)) });
      if (!norm.ok) return bad(cors, "REPORT_INVALID", norm.error);
      // Every photo must be one of the job's own (the key check in normalize is shape-only).
      const files = await d.listFiles(job.Id).catch(() => []);
      const known = new Set(reportPhotoChoices(files, job.Id).map((p) => p.key));
      const strangers = norm.value.sections.filter((s) => s.photoKey && !known.has(s.photoKey));
      if (strangers.length) return bad(cors, "PHOTO_NOT_ON_JOB", `${strangers.length} photo(s) are not on this ${jobWords(h.brandFor(ctx)).lower}.`, { keys: strangers.map((s) => s.photoKey) });
      const now = d.now().toISOString();
      const fields = { Report_Sections__c: JSON.stringify(norm.value), Report_Updated_At__c: now };
      try {
        await d.sfUpdateRecord(JOB_SF_OBJECT, job.Id, fields);
      } catch (e) {
        return sfError(cors, e, "report save");
      }
      Object.assign(job, fields);
      await h.markStale(CACHE.job, [job.Id], tenantId);
      await h.act(ctx, { event: EVENTS.JOB_UPDATED, recordType: "job", recordSfId: job.Id, jobSfId: job.Id, estimateSfId: job.Estimate__c ?? null, details: { report: "saved", sections: norm.value.sections.length, receipt: norm.value.receipt } });
      return jsonResponse(200, cors, { success: true, jobId: job.Id, ...reportState(job, norm.value, ctx) });
    },

    async previewReport({ ctx, params }) {
      const { tenantId, cors } = ctx;
      const job = await loadJob(params[0], tenantId);
      if (!job) return notFound(cors);
      const norm = normalizeReportSections(job.Report_Sections__c);
      const report = norm.ok ? norm.value : { sections: [], receipt: true, intro: "" };
      const { model } = await modelFor(job, report, ctx, tenantId, { mode: "preview", pdfUrl: job.Report_PDF_S3_Key__c ? publicUrlForKey(job.Report_PDF_S3_Key__c) : null });
      const { html, title } = renderJobReportDocument({ model });
      return jsonResponse(200, cors, { html, title, sections: model.sections.length, receipt: !!model.receipt });
    },

    /**
     * POST /service/jobs/{id}/report/prepare (2026-10-12 evening) — warm the PDF's photo cache
     * ahead of a send: shrink as many of the report's photos as fit in PREPARE_BUDGET_MS and
     * say how many are still pending. The portal calls it until `pending` is 0, then sends —
     * so a 20-photo report is three short requests and one quick send, never one request
     * that outlives API Gateway (Harmon's 11-photo report lost its last five to the send's
     * own budget). Idempotent; a photo that cannot be shrunk counts as ready (the send will
     * embed or placeholder it).
     */
    async prepareReport({ ctx, params }) {
      const { tenantId, cors } = ctx;
      const startedAt = Date.now();
      const job = await loadJob(params[0], tenantId);
      if (!job) return notFound(cors);
      const norm = normalizeReportSections(job.Report_Sections__c);
      if (!norm.ok) return bad(cors, "REPORT_INVALID", norm.error);
      const keys = photoKeysOf(norm.value.sections);
      let ready = 0;
      let pending = 0;
      let shrunk = 0;
      for (const key of keys) {
        const r = await reportImage({ jobId: job.Id, key, startedAt, budgetMs: PREPARE_BUDGET_MS, wantBytes: false });
        if (r.status === "pending") pending++;
        else {
          ready++;
          if (r.status === "resized") shrunk++;
        }
      }
      return jsonResponse(200, cors, { total: keys.length, ready, pending, shrunk, done: pending === 0 });
    },

    async sendReport({ ctx, params, body }) {
      const { tenantId, cors } = ctx;
      const startedAt = Date.now(); // the photo-shrink budget counts from the request, not from the first photo
      const job = await loadJob(params[0], tenantId);
      if (!job) return notFound(cors);
      const norm = normalizeReportSections(job.Report_Sections__c);
      if (!norm.ok) return bad(cors, "REPORT_INVALID", norm.error);
      const report = norm.value;
      if (!report.sections.length && !strOrNull(job.Customer_Summary__c)) return bad(cors, "REPORT_EMPTY", "Add at least one section (or a Summary of work) before sending.");
      const via = ["Email", "SMS", "Both"].includes(body?.via) ? body.via : "Email";
      const now = d.now();
      const token = job.Report_Public_Token__c || d.randomToken();
      const url = publicReportUrl(token, h.publicBaseFor(ctx));
      const sentCount = (Number(job.Report_Sent_Count__c) || 0) + 1;
      const pdfKey = reportPdfKey(job.Id, sentCount);
      const pdfUrl = publicUrlForKey(pdfKey);
      const brand = h.brandFor(ctx);

      // The document as of now (the sections, the Summary, the money) → the PDF of this send.
      const docJob = { ...job, Report_Sent_At__c: now.toISOString() };
      const { model, invoice } = await modelFor(docJob, report, ctx, tenantId, { mode: "customer", pdfUrl });
      const paid = !!model.receipt && invoice?.Status__c === "Paid"; // "receipt" only when the document carries one (never for a partner payer)
      let pdfBytes = null;
      let pdfError = null;
      try {
        const images = await reportImages({ jobId: job.Id, sections: model.sections, startedAt });
        pdfBytes = await d.renderReportPdf(model, images);
        await d.putObject({ key: pdfKey, body: pdfBytes, contentType: "application/pdf" });
        try {
          // The key names lib/file-access.js reads (the invoice PDF's call is the model). Until
          // 2026-11-05 this passed objectKey / size / uploadedBy / uploadedByName, no tenant, and
          // did not await the client — every insert failed (TASKS: backfill-job-report-files).
          const supabase = await d.getSupabaseClient();
          await registerFileMetadata(supabase, {
            s3Key: pdfKey,
            fileName: `job-report-${sentCount}.pdf`,
            tenantId,
            sfRecordId: job.Id,
            sfObjectType: JOB_SF_OBJECT,
            uploadedByUserName: ctx.actor?.name ?? "Sundial (job report)",
            fileSizeBytes: pdfBytes.byteLength,
            mimeType: "application/pdf",
            category: "Job Report",
            subfolder: null,
          });
        } catch (e) {
          console.error(`report: file metadata register failed for ${pdfKey}: ${e?.message || e}`);
        }
      } catch (e) {
        pdfError = e?.message || String(e);
        pdfBytes = null;
        console.error(`report: PDF failed for ${job.Id}: ${pdfError}`);
      }

      // Delivery: email (link + PDF attached when it fits), text (link).
      let delivery = "recorded";
      const detail = [];
      let recipient = null;
      let textedTo = null;
      if (!url) detail.push(h.noPublicUrlDetail(ctx));
      if (via === "Email" || via === "Both") {
        if (!url) {
          /* said above */
        } else if (!d.isEmailConfigured()) detail.push("EMAIL_FROM is not set on this Lambda (SES not wired).");
        else {
          const email = strOrNull(body?.to) || (await h.customerEmailFor(job, tenantId));
          if (!email) detail.push("The customer has no email address on file.");
          else {
            const attach = !!pdfBytes && pdfBytes.byteLength <= EMAIL_ATTACH_MAX_BYTES;
            const msg = buildReportEmail({ job, brandName: brand.companyName, url, paid, pdfAttached: attach, pdfUrl: pdfBytes ? pdfUrl : null, message: strOrNull(body?.message), words: jobWords(brand) });
            const attachments = attach ? [{ fileName: `${job.Name || "job"}-report.pdf`, contentType: "application/pdf", content: pdfBytes }] : [];
            const sent = await d.sendEmail({ to: email, subject: msg.subject, html: msg.html, text: msg.text, attachments });
            if (sent.ok) {
              delivery = "email";
              recipient = email;
            } else detail.push(`Email failed: ${sent.error}`);
          }
        }
      }
      if ((via === "SMS" || via === "Both") && url) {
        if (!d.sms) detail.push("Texting is not wired on this Lambda.");
        else {
          const r = await d.sms.sendText({ tenantId, tenantSlug: ctx.tenantSlug, job, to: strOrNull(body?.toPhone), body: buildReportText({ job, brandName: brand.companyName, url, paid, words: jobWords(brand) }), sentBy: { id: ctx.userId ?? null, name: ctx.actor?.name ?? null }, words: jobWords(brand) });
          if (r.ok) {
            textedTo = r.to ?? null;
            if (delivery !== "email") delivery = "sms";
            else delivery = "both";
          } else detail.push(r.code === "NO_PHONE" ? "The customer has no mobile number on file." : `Text failed: ${r.error || r.code}`);
        }
      }
      if (pdfError) detail.push("The PDF could not be generated (the link still works).");

      const fields = {
        Report_Public_Token__c: token,
        Report_Token_Expires_At__c: new Date(now.getTime() + REPORT_TOKEN_DAYS * 86400000).toISOString(),
        Report_Sent_At__c: now.toISOString(),
        Report_Sent_Count__c: sentCount,
        ...(pdfBytes ? { Report_PDF_S3_Key__c: pdfKey } : {}),
      };
      try {
        await d.sfUpdateRecord(JOB_SF_OBJECT, job.Id, fields);
      } catch (e) {
        return sfError(cors, e, "report send");
      }
      Object.assign(job, fields);
      await h.markStale(CACHE.job, [job.Id], tenantId);
      await h.act(ctx, { event: EVENTS.JOB_REPORT_SENT, recordType: "job", recordSfId: job.Id, jobSfId: job.Id, estimateSfId: job.Estimate__c ?? null, details: { via, delivery, recipient, textedTo, deliveryDetail: detail.join(" ") || null, sections: report.sections.length, receipt: !!model.receipt, sentCount, pdfKey: pdfBytes ? pdfKey : null } });
      return jsonResponse(200, cors, { success: true, jobId: job.Id, delivery, recipient, textedTo, deliveryDetail: detail.join(" ") || null, ...reportState(job, report, ctx) });
    },
  };
}
