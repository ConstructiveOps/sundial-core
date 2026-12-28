# service-po-2026-12 — service purchase orders, the foundation (D-099)

**Deployed to production 2026-12-28** (deployment `0Af7y000003A5PhCAK`), with zero PO and zero credit rows.
`Sundial_Service_PO` is assigned to `sundial-integration@constructiveoperations.com`.

Everything here except this file and the test is written by `node salesforce/service-po-2026-12/generate.mjs`:
one field list gives the objects, the package, the deletions and the permissions.

| Object | Change |
|---|---|
| `Sundial_PO__c` | `Client__c` deleted and recreated → `Sundial_Tenant__c`, required; `Linked_Service_Ticket__c` deleted; 11 new fields; `Acumatica_PO_Id__c` made unique |
| `Sundial_PO_Line__c` | new object, master-detail to the PO |
| `Sundial_Service_Line__c` | `Covered_By_PO__c` |

**Waiting to be deployed:** `Sundial_PO__c.Request_Id__c` (Phase 2, D-099 am. 4), a new field with its access. Use the
commands below from a copy of this folder **without** `destructiveChangesPre.xml`. Everything else in the package is already live and
does not change. Then assign nothing: the permission set is already on the integration user.

What each field means: `docs/salesforce-schema.md`. The old `Vendor__c` (Account) lookup is left alone, unused.

**Never re-run the deletions once a PO exists**: `destructiveChangesPre.xml` would erase every PO's tenant.
To change a field later, deploy without that file: `--metadata-dir` picks it up by its name.

```powershell
$d = Join-Path $env:TEMP "service-po-deploy"; if (Test-Path $d) { Remove-Item $d -Recurse -Force }
Copy-Item salesforce\service-po-2026-12 $d -Recurse
Remove-Item "$d\destructiveChangesPre.xml", "$d\*.mjs", "$d\*.test.js", "$d\README.md"
cd $d
```

Admin users see the new fields in Salesforce only with this permission set, and the PO page layout
does not show them yet.

```
sf project deploy validate --metadata-dir . --target-org <alias> --test-level RunSpecifiedTests --tests FileStorageAuditTest --wait 30
sf project deploy quick --job-id <validation id> --target-org <alias>
```
