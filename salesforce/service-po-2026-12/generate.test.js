// The service purchase-order package (D-099): the committed files are what generate.mjs writes,
// and the rules a deploy would otherwise teach the hard way.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { build, OBJECTS, DELETED } from "./generate.mjs";
import { COST_FIELDS } from "../../lib/cost-gate.js";
import { sfFieldToColumn } from "../../lib/cache-row.js";

const files = build();

test("the committed package is the generator's output", () => {
  for (const [file, text] of Object.entries(files)) {
    assert.equal(readFileSync(new URL(file, import.meta.url), "utf8").replace(/\r\n/g, "\n"), text, file);
  }
});

test("Client__c is a required lookup to the tenant on the PO and its line; only the two old lookups are deleted", () => {
  for (const o of ["Sundial_PO__c", "Sundial_PO_Line__c"]) {
    const c = OBJECTS[o].find((f) => f.api === "Client__c");
    assert.equal(c.to, "Sundial_Tenant__c");
    assert.equal(c.required, true);
  }
  assert.deepEqual(DELETED, ["Sundial_PO__c.Client__c", "Sundial_PO__c.Linked_Service_Ticket__c"]);
  assert.doesNotMatch(files["package.xml"], /Vendor__c</, "the old Vendor__c (Account) lookup is left alone");
});

test("every deployed field has its access, except the ones Salesforce refuses it on", () => {
  const perms = files["permissionsets/Sundial_Service_PO.permissionset"];
  for (const [o, fields] of Object.entries(OBJECTS)) {
    for (const f of fields) {
      assert.equal(perms.includes(`<field>${o}.${f.api}</field>`), !(f.required || f.kind === "master"), `${o}.${f.api}`);
    }
  }
});

test("every money field in the package is behind the cost gate", () => {
  for (const [o, key] of [["Sundial_PO__c", "po"], ["Sundial_PO_Line__c", "po_line"]]) {
    for (const f of OBJECTS[o].filter((x) => x.kind === "currency" || x.kind === "formula")) {
      assert.ok(COST_FIELDS[key].sf.includes(f.api), `${o}.${f.api}`);
      assert.ok(COST_FIELDS[key].cache.includes(sfFieldToColumn({ name: f.api, type: "currency" })), f.api);
    }
  }
});
