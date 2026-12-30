// The attempts table (D-099, Phase 3): one row per try at Acumatica, saved before anything leaves.
//
//   sending ──► sent | rejected | unknown        unknown ──► adopted | not_found
//
// THE DATABASE KEEPS IT TO ONE ORDER PER PO: a PO whose attempt is sending, unknown, sent or
// adopted cannot start another (unique index, sql/2026-12-30_service_po_attempts.sql). Every
// change below names the outcome it expects, so of two runs only one can make it.
// `amount` and `sent` hold costs: never returned to the portal, never logged.

import { randomUUID } from "node:crypto";
import { PoError } from "./rules.js";

export const ATTEMPTS = "sundial_service_po_attempts";
/** While one of these is on record, the PO is not a draft, whatever its own status says. */
export const HOLDING = Object.freeze(["sending", "unknown", "sent", "adopted"]);

export function createLedger({ getSupabaseClient, tenantId, slug = null, now = () => Date.now() }) {
  const db = async () => getSupabaseClient();
  const at = () => new Date(now()).toISOString();
  const ok = ({ data, error }, what) => {
    if (!error) return data ?? [];
    throw Object.assign(new Error(`${ATTEMPTS} ${what}: ${error.message}`), { dbCode: error.code ?? null });
  };

  return {
    async start({ poId, jobId, vendorRef, amount, sent, actor }) {
      const row = {
        id: randomUUID(), client_sf_id: tenantId, tenant_id: slug, po_sf_id: poId, job_sf_id: jobId, vendor_ref: vendorRef,
        outcome: "sending", amount, sent, actor_user_sf_id: actor?.id ?? null, actor_name: actor?.name ?? null, started_at: at(), put_started_at: null,
      };
      try {
        ok(await (await db()).from(ATTEMPTS).insert(row), "insert");
      } catch (e) {
        if (e.dbCode === "23505") throw new PoError(409, "PO_SENDING", "This purchase order is being sent, or was sent. Reload it.");
        // No clear answer: if the row did land, it must not hold the PO.
        await this.settle(row.id, ["sending"], { outcome: "rejected", error: "The send could not be started." }, { unstamped: true }).catch(() => {});
        throw e;
      }
      return row;
    },

    async get(id) {
      return ok(await (await db()).from(ATTEMPTS).select("*").eq("client_sf_id", tenantId).eq("id", id).limit(1), "read")[0] ?? null;
    },

    /** The newest attempt of each PO. */
    async latest(poIds) {
      const out = new Map();
      if (!poIds.length) return out;
      const rows = ok(await (await db()).from(ATTEMPTS).select("*").eq("client_sf_id", tenantId).in("po_sf_id", poIds).order("started_at", { ascending: false }), "read");
      for (const r of rows) if (!out.has(r.po_sf_id)) out.set(r.po_sf_id, r);
      return out;
    },

    async holds(poId) {
      return ok(await (await db()).from(ATTEMPTS).select("id").eq("client_sf_id", tenantId).eq("po_sf_id", poId).in("outcome", HOLDING).limit(1), "read").length > 0;
    },

    /** "It is leaving now." True for exactly one run, ever. */
    async stamp(id) {
      return ok(await (await db()).from(ATTEMPTS).update({ put_started_at: at() }).eq("client_sf_id", tenantId).eq("id", id).eq("outcome", "sending").is("put_started_at", null).select("id"), "stamp").length === 1;
    },

    /** Move it from one of `from` to patch.outcome; the row, or null when it was no longer there. unstamped: only if it never left. */
    async settle(id, from, patch, { unstamped = false } = {}) {
      let q = (await db()).from(ATTEMPTS).update({ finished_at: at(), ...patch }).eq("client_sf_id", tenantId).eq("id", id).in("outcome", from);
      if (unstamped) q = q.is("put_started_at", null);
      return ok(await q.select("*"), "settle")[0] ?? null;
    },

    async noteLook(id, result) {
      ok(await (await db()).from(ATTEMPTS).update({ last_lookup_at: at(), last_lookup_result: result }).eq("client_sf_id", tenantId).eq("id", id).select("id"), "note");
    },
  };
}
