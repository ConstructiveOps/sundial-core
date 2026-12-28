// salesforce/service-po-2026-12/generate.mjs — writes this package (D-099, Phase 1).
//
//   node salesforce/service-po-2026-12/generate.mjs
//
// One field list below → the .object files, package.xml, destructiveChangesPre.xml and the
// permission set, so a field can never be deployed without its access (or the reverse).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertFieldLimits } from "../field-limits.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const API = "62.0";
const PERMSET = "Sundial_Service_PO";

// kind: text | textarea | date | datetime | currency | number | picklist | lookup | master | formula
const TENANT = (label, rel) => ({
  api: "Client__c", label: "Client", kind: "lookup", to: "Sundial_Tenant__c", relLabel: label, relName: rel, required: true, onDelete: "Restrict",
  description: "Tenant isolation anchor (D-034/D-035). Every Lambda query filters on this.",
});

export const OBJECTS = {
  Sundial_PO__c: [
    TENANT("Purchase Orders", "Sundial_POs"),
    { api: "Service_Job__c", label: "Work Order", kind: "lookup", to: "Sundial_Service_Job__c", relLabel: "Purchase Orders", relName: "Purchase_Orders", onDelete: "Restrict",
      description: "The service work order this PO buys for (D-099). Replaces Linked_Service_Ticket__c, which pointed at the retired Sundial_Service__c. The work order cannot be deleted while a PO points at it." },
    // Phase 2. Not cached: only sundial-service-po reads it, live.
    { api: "Request_Id__c", label: "Request ID", kind: "text", length: 100, unique: true, notCached: true,
      description: "Which save made this PO (tenant id, then the id the screen sent). Unique, so a double click or a lost answer can never make a second PO (D-099 am. 4). Never shown." },
    { api: "Vendor_ID__c", label: "Vendor ID", kind: "text", length: 30,
      description: "The Acumatica VendorID, picked from the cached vendor list and checked live before each push (D-099). The old Vendor__c (Account) lookup is not used." },
    { api: "Vendor_Name__c", label: "Vendor Name", kind: "text", length: 255,
      description: "The vendor's Acumatica name when the PO was written. A copy for lists and history; Vendor ID is the key." },
    { api: "Push_Status__c", label: "Push Status", kind: "picklist", values: ["Not Sent", "Sending", "Sent", "Failed", "Needs Check", "Changed in Acumatica"], dflt: "Not Sent",
      help: "How the last exchange with Acumatica went. It never decides cost: Status does.",
      description: "How the last exchange with Acumatica went (D-099). Sending = saved before the request leaves. Failed = Acumatica clearly refused; it may be sent again. Needs Check = no clear answer, so the PO may exist: nothing may create it again until a person settles it. Changed in Acumatica = the live PO differs from what Sundial sent. Never drives cost: Status__c does." },
    { api: "Push_Error__c", label: "Push Error", kind: "textarea", length: 4000, lines: 4,
      description: "Why the last push failed or needs a check, in words for the office. Never holds an amount: everyone in the office can read it." },
    { api: "Push_Attempted_At__c", label: "Push Attempted At", kind: "datetime", description: "When the last push started." },
    { api: "Pushed_Amount__c", label: "Pushed Amount", kind: "currency",
      description: "The total Sundial last sent to Acumatica. Compared with Acumatica Total to spot a change made there. A cost: Admin / Executive only in Sundial." },
    { api: "Acumatica_PO_Guid__c", label: "Acumatica PO Guid", kind: "text", length: 36,
      description: "Acumatica's internal id of the PO. Acumatica PO ID holds the order number people see." },
    { api: "Acumatica_Status__c", label: "Acumatica Status", kind: "text", length: 40,
      description: "The PO's own status word in Acumatica at the last read (Open, On Hold, Closed, Canceled ...). Text, not a picklist: the list is Acumatica's." },
    { api: "Acumatica_Total__c", label: "Acumatica Total", kind: "currency",
      description: "The PO's total in Acumatica at the last read. A cost: Admin / Executive only in Sundial." },
    { api: "Acumatica_Synced_At__c", label: "Acumatica Synced At", kind: "datetime", description: "When Sundial last read the PO back from Acumatica." },
    // Existing field, changed: unique, so one Acumatica order can never sit on two POs.
    { api: "Acumatica_PO_Id__c", label: "Acumatica PO ID", kind: "text", length: 50, externalId: true, unique: true, existing: true,
      description: "The Acumatica order number. Filled means the PO exists there, and a push never creates it again. Unique since D-099." },
  ],
  Sundial_PO_Line__c: [
    { api: "Sundial_PO__c", label: "Purchase Order", kind: "master", to: "Sundial_PO__c", relLabel: "PO Lines", relName: "PO_Lines", description: "The PO this line is on." },
    TENANT("PO Lines", "Sundial_PO_Lines"),
    { api: "Item_Code__c", label: "Item Code", kind: "text", length: 60,
      description: "The Acumatica InventoryID. It decides the GL account, so it comes from a fixed list, never typed." },
    { api: "Description__c", label: "Description", kind: "text", length: 255, description: "What is being bought, as it prints on the PO line." },
    { api: "Quantity__c", label: "Quantity", kind: "number", precision: 14, scale: 4, description: "How many." },
    { api: "Unit_Cost__c", label: "Unit Cost", kind: "currency", precision: 16, scale: 4, description: "The supplier's price for one. A cost: Admin / Executive only in Sundial." },
    { api: "Line_Total__c", label: "Line Total", kind: "formula", formula: "ROUND(Quantity__c * Unit_Cost__c, 2)", description: "Quantity x Unit Cost, to the cent. Live formula. A cost: Admin / Executive only in Sundial." },
    { api: "Sort_Order__c", label: "Sort Order", kind: "number", precision: 6, scale: 0, description: "Line order on the PO." },
    { api: "Acumatica_Line_Guid__c", label: "Acumatica Line Guid", kind: "text", length: 36, description: "Acumatica's internal id of this line, read back after the push." },
  ],
  Sundial_Service_Line__c: [
    { api: "Covered_By_PO__c", label: "Covered By PO", kind: "lookup", to: "Sundial_PO__c", relLabel: "Covered Service Lines", relName: "Covered_Service_Lines", onDelete: "SetNull",
      description: "The PO that buys this line's material (D-099). While that PO counts as cost, this line's own material cost does not, so the material is counted once. A draft or cancelled PO covers nothing." },
  ],
};

export const DELETED = ["Sundial_PO__c.Client__c", "Sundial_PO__c.Linked_Service_Ticket__c"];

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function fieldXml(f) {
  const t = [["fullName", f.api]];
  if (f.onDelete) t.push(["deleteConstraint", f.onDelete]);
  if (f.description) t.push(["description", f.description]);
  if (f.kind === "text") t.push(["externalId", f.externalId === true]);
  if (f.kind === "formula") t.push(["formula", f.formula], ["formulaTreatBlanksAs", "BlankAsZero"]);
  if (f.help) t.push(["inlineHelpText", f.help]);
  t.push(["label", f.label]);
  if (f.length) t.push(["length", f.length]);
  if (["currency", "number", "formula"].includes(f.kind)) t.push(["precision", f.precision ?? (f.kind === "formula" ? 18 : 16)]);
  if (f.to) t.push(["referenceTo", f.to], ["relationshipLabel", f.relLabel], ["relationshipName", f.relName]);
  if (f.kind === "master") t.push(["relationshipOrder", 0], ["reparentableMasterDetail", false]);
  if (!["master", "textarea"].includes(f.kind)) t.push(["required", f.required === true]);
  if (["currency", "number", "formula"].includes(f.kind)) t.push(["scale", f.scale ?? 2]);
  t.push(["trackTrending", false]);
  t.push(["type", { text: "Text", textarea: "LongTextArea", date: "Date", datetime: "DateTime", currency: "Currency", number: "Number", picklist: "Picklist", lookup: "Lookup", master: "MasterDetail", formula: "Currency" }[f.kind]]);
  if (f.kind === "text") t.push(["unique", f.unique === true]);
  let x = t.map(([k, v]) => `        <${k}>${esc(v)}</${k}>`).join("\n");
  if (f.unique) x = x.replace("        <description>", "        <caseSensitive>false</caseSensitive>\n        <description>");
  if (f.kind === "picklist") {
    x += "\n        <valueSet>\n            <restricted>true</restricted>\n            <valueSetDefinition>\n                <sorted>false</sorted>\n" +
      f.values.map((v) => `                <value>\n                    <fullName>${v}</fullName>\n                    <default>${v === f.dflt}</default>\n                    <label>${v}</label>\n                </value>`).join("\n") +
      "\n            </valueSetDefinition>\n        </valueSet>";
  }
  if (f.lines) x += `\n        <visibleLines>${f.lines}</visibleLines>`;
  if (f.kind === "master") x += "\n        <writeRequiresMasterRead>false</writeRequiresMasterRead>";
  return `    <fields>\n${x}\n    </fields>`;
}

const HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n';
const NS = 'xmlns="http://soap.sforce.com/2006/04/metadata"';
const GEN = "GENERATED by generate.mjs - do not edit by hand.";

function objectXml(name, fields) {
  const isNew = name === "Sundial_PO_Line__c";
  const note = isNew
    ? `  ${name} - a new object (D-099): one line of a purchase order. Its sharing follows the PO's.`
    : `  ${name} - ONLY the D-099 fields. package.xml lists them as CustomField members, so this file\n  changes them and nothing else on the object. NEVER convert this to a whole-object deploy.`;
  const tail = isNew
    ? "\n    <label>PO Line</label>\n    <nameField>\n        <displayFormat>POL-{00000}</displayFormat>\n        <label>PO Line Number</label>\n        <type>AutoNumber</type>\n    </nameField>\n    <pluralLabel>PO Lines</pluralLabel>\n    <searchLayouts/>\n    <sharingModel>ControlledByParent</sharingModel>\n    <externalSharingModel>ControlledByParent</externalSharingModel>"
    : "";
  const lead = isNew
    ? "    <deploymentStatus>Deployed</deploymentStatus>\n    <description>One line of a purchase order (D-099).</description>\n    <enableActivities>false</enableActivities>\n    <enableHistory>false</enableHistory>\n    <enableReports>true</enableReports>\n"
    : "";
  return `${HEAD}<!--\n${note}\n  ${GEN}\n-->\n<CustomObject ${NS}>\n${lead}${fields.map(fieldXml).join("\n")}${tail}\n</CustomObject>\n`;
}

const members = (list, type) => `    <types>\n${list.map((m) => `        <members>${m}</members>`).join("\n")}\n        <name>${type}</name>\n    </types>\n`;

export function build() {
  for (const fields of Object.values(OBJECTS)) assertFieldLimits(fields);
  const out = {};
  for (const [o, fields] of Object.entries(OBJECTS)) out[`objects/${o}.object`] = objectXml(o, fields);
  // The new object is one CustomObject member; every other field is named one by one.
  const fieldMembers = Object.entries(OBJECTS).filter(([o]) => o !== "Sundial_PO_Line__c").flatMap(([o, fs_]) => fs_.map((f) => `${o}.${f.api}`));
  out["package.xml"] = `${HEAD}<!--\n  service-po-2026-12 (Harmon, D-099) - the foundation for service purchase orders. See README.md.\n  ${GEN}\n-->\n<Package ${NS}>\n` +
    members(["Sundial_PO_Line__c"], "CustomObject") + members(fieldMembers, "CustomField") + members([PERMSET], "PermissionSet") + `    <version>${API}</version>\n</Package>\n`;
  out["destructiveChangesPre.xml"] = `${HEAD}<!--\n  Deleted BEFORE the package is applied (D-099): Client__c pointed at Sundial_User__c and is recreated\n  as a lookup to Sundial_Tenant__c; Linked_Service_Ticket__c pointed at the retired Sundial_Service__c.\n  Salesforce cannot change what a lookup points at. Only ever run with zero PO rows.\n  ${GEN}\n-->\n<Package ${NS}>\n${members(DELETED, "CustomField")}    <version>${API}</version>\n</Package>\n`;

  // Required and master-detail fields take no field permission (Salesforce refuses it).
  const perms = Object.entries(OBJECTS).flatMap(([o, fs_]) => fs_.filter((f) => !f.required && f.kind !== "master")
    .map((f) => `    <fieldPermissions><editable>${f.kind !== "formula"}</editable><field>${o}.${f.api}</field><readable>true</readable></fieldPermissions>`));
  const objPerm = (o, del) => `    <objectPermissions><allowCreate>true</allowCreate><allowDelete>${del}</allowDelete><allowEdit>true</allowEdit><allowRead>true</allowRead><modifyAllRecords>false</modifyAllRecords><object>${o}</object><viewAllRecords>false</viewAllRecords></objectPermissions>`;
  out[`permissionsets/${PERMSET}.permissionset`] = `${HEAD}<!--\n  Access for the Sundial INTEGRATION USER to service purchase orders (D-099). Delete is given on PO\n  lines only (a draft's line can be removed). Portal users never touch Salesforce directly (D-002).\n  ${GEN}\n-->\n<PermissionSet ${NS}>\n    <label>Sundial Service PO</label>\n    <description>D-099: purchase orders, PO lines and the Covered By PO lookup, for the Sundial integration user.</description>\n${perms.join("\n")}\n${objPerm("Sundial_PO__c", false)}\n${objPerm("Sundial_PO_Line__c", true)}\n</PermissionSet>\n`;
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const [file, text] of Object.entries(build())) {
    fs.mkdirSync(path.dirname(path.join(HERE, file)), { recursive: true });
    fs.writeFileSync(path.join(HERE, file), text, "utf8");
    console.log("wrote", file);
  }
}
