// Tests for lib/identity.js — where the pure scope resolver meets a live Salesforce row.
//
// lib/access.test.js already pins resolveScope over clean inputs. This file pins the
// JOIN: that the SOQL asks for the dealer sub-object at all, that a Salesforce record is
// mapped onto the shape resolveScope expects, and that the awkward real-world rows
// (dealer id with no sub-object, inactive dealer, blank level) come out fail-closed.
//
// WHY THAT SEAM NEEDS ITS OWN TESTS. resolveScope can be perfect and the system still
// wrong, in one specific way: if the identity SOQL stops selecting Dealer__r.Active__c,
// every sales user silently resolves to `none` and the portal empties. Nothing else
// would catch it — the field is absent, not wrong, so no error is raised anywhere.
//
// Run with: npm test  (needs --experimental-test-module-mocks)

import test from "node:test";
import assert from "node:assert/strict";
import { mock } from "node:test";

const BACKSLASH = String.fromCharCode(92);
const QUOTE = String.fromCharCode(39);

const ctx = { record: null, lastSoql: null, claims: { sub: "auth-uuid-1" } };

mock.module("../lib/salesforce.js", {
  namedExports: {
    // Real escaping, built without literal backslashes so the heredoc that wrote this
    // file could not mangle them. A test that produced a quote-breaking value should fail.
    soqlEscapeString: (v) =>
      String(v).split(BACKSLASH).join(BACKSLASH + BACKSLASH).split(QUOTE).join(BACKSLASH + QUOTE),
    sfQuery: async (soql) => {
      ctx.lastSoql = soql;
      return ctx.record ? [ctx.record] : [];
    },
  },
});

mock.module("../lib/supabase-auth.js", {
  namedExports: { verifySupabaseToken: async () => ctx.claims },
});

const { resolveIdentity, resolveIdentityForProfile, IdentityError } = await import("./identity.js");

const TENANT = "a1W7y000007AszBEAS";
const DEALER = "a0Y0000000DealerA";

/** A Salesforce row as the identity SOQL would return it. */
const sfRecord = (over = {}) => ({
  Id: "a1O7y00000s5sK1EAI",
  First_Name__c: "Test",
  Last_Name__c: "User",
  Email__c: "t@example.com",
  Access_Level__c: "Sales Rep",
  Super_Admin__c: false,
  Active__c: true,
  Client__c: TENANT,
  Client__r: { Name: "harmon" },
  Supabase_User_Id__c: "auth-uuid-1",
  Dealer__c: DEALER,
  Dealer__r: { Name: "ZZ TEST DEALER A", Active__c: true, Is_Internal__c: false },
  ...over,
});

// ---------------------------------------------------------------------------
// The SOQL must ask for what the decision needs
// ---------------------------------------------------------------------------

test("the identity SOQL selects the dealer sub-object, not just the id", async () => {
  ctx.record = sfRecord();
  await resolveIdentity("Bearer x");
  // Asserted on the SOQL STRING, deliberately. The mock returns Dealer__r whether or
  // not the query asked for it, so a test that only checked the result would pass with
  // the traversal deleted — and in production that deletion silently sends every sales
  // user to scope `none`.
  assert.match(ctx.lastSoql, /Dealer__c/);
  assert.match(ctx.lastSoql, /Dealer__r\.Active__c/);
  assert.match(ctx.lastSoql, /Dealer__r\.Is_Internal__c/);
  assert.match(ctx.lastSoql, /Dealer__r\.Name/);
});

// ---------------------------------------------------------------------------
// The mapping, over rows that actually occur
// ---------------------------------------------------------------------------

test("a rep with an ACTIVE dealer resolves to scope own, with the dealer attached", async () => {
  ctx.record = sfRecord();
  const id = await resolveIdentity("Bearer x");
  assert.equal(id.user.dealer.id, DEALER);
  assert.equal(id.user.dealer.name, "ZZ TEST DEALER A");
  assert.equal(id.user.dealer.active, true);
  assert.equal(id.access.scope, "own");
  assert.equal(id.access.dealerId, DEALER);
  assert.equal(id.access.tenantId, TENANT);
  assert.deepEqual(id.access.modules, ["customer", "solar", "user"]);
});

test("a Sales Dealer resolves to scope dealer", async () => {
  ctx.record = sfRecord({ Access_Level__c: "Sales Dealer" });
  const id = await resolveIdentity("Bearer x");
  assert.equal(id.access.scope, "dealer");
});

test("Harmon staff resolve to tenant scope with a null dealer", async () => {
  for (const level of ["Executive", "Admin", "Manager"]) {
    ctx.record = sfRecord({ Access_Level__c: level, Dealer__c: null, Dealer__r: null });
    const id = await resolveIdentity("Bearer x");
    assert.equal(id.access.scope, "tenant", level);
    assert.equal(id.user.dealer, null, level);
    assert.equal(id.access.dealerId, null, level);
  }
});

// ---------------------------------------------------------------------------
// Fail-closed, on the rows that actually caused trouble
// ---------------------------------------------------------------------------

test("FAIL CLOSED: a dealer id with NO Dealer__r sub-object resolves to none", async () => {
  // This is the shape a dropped `Dealer__r.Active__c` from the SELECT produces. It must
  // not read as "dealer present, therefore active" — the whole point is that the
  // absence of a field can never be a permission.
  ctx.record = sfRecord({ Dealer__r: null });
  const id = await resolveIdentity("Bearer x");
  assert.equal(id.access.scope, "none");
  assert.deepEqual(id.access.modules, []);
});

test("FAIL CLOSED: an INACTIVE dealer resolves to none", async () => {
  ctx.record = sfRecord({
    Dealer__r: { Name: "ZZ TEST DEALER INACTIVE", Active__c: false, Is_Internal__c: false },
  });
  const id = await resolveIdentity("Bearer x");
  assert.equal(id.access.scope, "none");
  assert.equal(id.user.dealer.active, false);
});

test("FAIL CLOSED: a sales role with NO dealer resolves to none, not to all dealers", async () => {
  ctx.record = sfRecord({ Dealer__c: null, Dealer__r: null });
  const id = await resolveIdentity("Bearer x");
  assert.equal(id.access.scope, "none");
});

test("FAIL CLOSED: a blank or unknown Access_Level__c resolves to none", async () => {
  for (const level of [null, "", "Dispatcher", "Client"]) {
    ctx.record = sfRecord({ Access_Level__c: level });
    const id = await resolveIdentity("Bearer x");
    assert.equal(id.access.scope, "none", JSON.stringify(level));
  }
});

test("Technician resolves to tech (D-072 amendment 7 — the tech app's own scope, no dealer needed)", async () => {
  // Was `none` until 2026-09-15. Tim, 2026-09-17: techs are Harmon employees; the D-064
  // sales-rep / dealer process does not govern them. A tech has no dealer and needs none.
  ctx.record = sfRecord({ Access_Level__c: "Technician", Dealer__c: null, Dealer__r: null });
  const id = await resolveIdentity("Bearer x");
  assert.equal(id.access.scope, "tech");
  assert.equal(id.access.level, "Technician"); // the raw level survives, for the report
});

test("Dealer__r booleans are STRICT — a non-boolean active is not true", async () => {
  ctx.record = sfRecord({ Dealer__r: { Name: "x", Active__c: "true", Is_Internal__c: 1 } });
  const id = await resolveIdentity("Bearer x");
  assert.equal(id.user.dealer.active, false);
  assert.equal(id.user.dealer.isInternal, false);
  assert.equal(id.access.scope, "none");
});

// ---------------------------------------------------------------------------
// Portal_Experience__c -> access.shell (2026-10-28)
// ---------------------------------------------------------------------------

test("the identity SOQL selects Portal_Experience__c and it becomes access.shell", async () => {
  ctx.record = sfRecord({ Portal_Experience__c: "Dealer App" });
  let id = await resolveIdentity("Bearer x");
  assert.match(ctx.lastSoql, /Portal_Experience__c/);
  assert.equal(id.user.portalExperience, "Dealer App");
  assert.equal(id.access.shell, "dealer");
  assert.equal(id.access.scope, "own", "the scope is untouched");

  ctx.record = sfRecord(); // blank: every existing user
  id = await resolveIdentity("Bearer x");
  assert.equal(id.access.shell, "office");

  ctx.record = sfRecord({ Access_Level__c: "Admin", Dealer__c: null, Dealer__r: null, Portal_Experience__c: "Dealer App" });
  id = await resolveIdentity("Bearer x");
  assert.equal(id.access.shell, null);
});

// ---------------------------------------------------------------------------
// resolveIdentityForProfile (D-091, 2026-11-10) — the SAME code path as a login
// ---------------------------------------------------------------------------
// resolveIdentity and resolveIdentityForProfile share identityForAuthUser: the SOQL, the
// mapping, the scope and the errors. These tests pin that the two give byte-identical
// answers for the same Salesforce row, and that a login's own behaviour is unchanged
// (every test above still drives resolveIdentity).

test("D-091: for the same row, resolveIdentityForProfile returns exactly what a login returns, with the same SOQL", async () => {
  const rows = [
    sfRecord(),
    sfRecord({ Access_Level__c: "Sales Dealer" }),
    sfRecord({ Access_Level__c: "Admin", Dealer__c: null, Dealer__r: null }),
    sfRecord({ Access_Level__c: "Manager", Dealer__c: null, Dealer__r: null, Default_Department__c: "Service" }),
    sfRecord({ Access_Level__c: "Technician", Dealer__c: null, Dealer__r: null }),
    sfRecord({ Dealer__r: { Name: "X", Active__c: false, Is_Internal__c: false } }),
    sfRecord({ Portal_Experience__c: "Dealer App" }),
    sfRecord({ Client__r: null, Client__c: null }),
  ];
  for (const r of rows) {
    ctx.record = r;
    // authEmail (D-098) is the token's, and there is no token later: the one difference.
    const { authEmail, ...login } = await resolveIdentity("Bearer x");
    assert.equal(authEmail, null);
    const loginSoql = ctx.lastSoql;
    const later = await resolveIdentityForProfile("auth-uuid-1");
    assert.equal(ctx.lastSoql, loginSoql, "the same query");
    assert.equal(JSON.stringify(later), JSON.stringify(login), "the same identity, byte for byte");
  }
});

test("D-091: resolveIdentityForProfile binds the id through soqlEscapeString and returns it as authUserId", async () => {
  ctx.record = sfRecord();
  const id = await resolveIdentityForProfile("b0000000-0000-4000-8000-000000000003");
  assert.match(ctx.lastSoql, /WHERE Supabase_User_Id__c = 'b0000000-0000-4000-8000-000000000003' LIMIT 1/);
  assert.equal(id.authUserId, "b0000000-0000-4000-8000-000000000003");
  await resolveIdentityForProfile("x' OR Name != '");
  assert.ok(ctx.lastSoql.includes("x" + BACKSLASH + QUOTE + " OR Name != " + BACKSLASH + QUOTE), "escaped, never raw");
});

test("D-091: resolveIdentityForProfile fails like a login — no user, inactive user — and refuses a blank id without a query", async () => {
  ctx.record = null;
  await assert.rejects(() => resolveIdentityForProfile("auth-uuid-1"), (e) => e instanceof IdentityError && e.code === "NO_SUNDIAL_USER");
  ctx.record = sfRecord({ Active__c: false });
  await assert.rejects(() => resolveIdentityForProfile("auth-uuid-1"), (e) => e.code === "USER_INACTIVE");
  await assert.rejects(() => resolveIdentity("Bearer x"), (e) => e.code === "USER_INACTIVE", "a login fails the same way");
  ctx.lastSoql = null;
  for (const blank of ["", "   ", null, undefined, 42]) {
    await assert.rejects(() => resolveIdentityForProfile(blank), (e) => e.code === "NO_SUNDIAL_USER");
  }
  assert.equal(ctx.lastSoql, null, "no query for a blank id");
});

test("a login with a token that has no subject is still AUTH_INVALID_TOKEN, before any query", async () => {
  const saved = ctx.claims;
  ctx.claims = {};
  ctx.lastSoql = null;
  try {
    await assert.rejects(() => resolveIdentity("Bearer x"), (e) => e.code === "AUTH_INVALID_TOKEN");
    assert.equal(ctx.lastSoql, null);
  } finally {
    ctx.claims = saved;
  }
});

test("D-098: authEmail is the verified token's email, lower-case — never the Salesforce field, null without one", async () => {
  const saved = ctx.claims;
  ctx.record = sfRecord({ Email__c: "someone.else@example.com" });
  try {
    ctx.claims = { sub: "auth-uuid-1", email: " Tim@ConstructiveOperations.com " };
    const id = await resolveIdentity("Bearer x");
    assert.equal(id.authEmail, "tim@constructiveoperations.com");
    assert.equal(id.user.email, "someone.else@example.com");
    ctx.claims = { sub: "auth-uuid-1" };
    assert.equal((await resolveIdentity("Bearer x")).authEmail, null);
  } finally {
    ctx.claims = saved;
  }
});
