# work-order-labels-2026-12-18 — display labels only (Harmon)

Retrieved from the live org on 2026-12-18 and edited in place. Only `label`, `pluralLabel`,
`relationshipLabel` and `inlineHelpText` change. 17 components.

## What changes (old → new)

| Component | Old | New |
|---|---|---|
| `Sundial_Service_Job__c` label / plural | Service Job / Service Jobs | Work Order / Work Orders |
| `Sundial_Service_Job__c.Name` | Job Number | Work Order Number |
| `Sundial_Estimate__c.Service_Job__c`, `Sundial_Service_Call__c.Sundial_Service_Job__c`, `Sundial_Service_Invoice__c.Service_Job__c`, `Sundial_Service_Payment__c.Service_Job__c` | Service Job | Work Order |
| Related lists of `Sundial_Service_Job__c`'s `Client__c`, `Estimate__c`, `Sundial_Customer__c`, `Originating_Solar/Roofing/Commercial_Project__c` | Service Jobs | Work Orders |
| `Assigned_To__c` related list | Assigned Service Jobs | Assigned Work Orders |
| `Bill_To_Customer__c` related list | Service Jobs (Bill To Customer) | Work Orders (Bill To Customer) |
| Customer + Solar `Microinverter_Unit_Cost__c` | Microinverter Unit Cost, no help text | Microinverter/String Inverter Unit Cost, help: *Default is $109.93 for microinverters, change to $1,837.00 for Tesla 7.6 String Inverter* |
| Customer + Solar `Microinverter_Qty__c` | Microinverter Qty | Microinverter/String Inverter Qty |

The object labels are **org-wide**: conops-demo and Constructive Ops see "Work Order" too (Tim, 2026-12-18).

## Left alone

- Every API name: `Sundial_Service_Job__c`, `Service_Job__c`, `Service_Jobs__r` and the other
  relationship names, and the layout `Sundial_Service_Job__c-Service Job Layout`, whose name is an API name.
- Defaults: Solar 109.93 / 0. Customer has no Salesforce default.
- The admin-only Flow label "Sundial Service Job Update Flow". It is no screen text, and no email template mentions a service job (50 checked).
- The object has no list views and no custom tab.
- The roofing-revamp picklist value "Service Job" on `Sundial_Roofing__c` (not live; TASKS).

## Deploy

```
sf project deploy validate --metadata-dir . --target-org <alias> --wait 30   # check-only
sf project deploy start    --metadata-dir . --target-org <alias> --wait 30
```

To roll back, re-deploy the originals with the old text. They are the same files with the
old text, and `git show` on this commit's parent has nothing to restore, because the folder is new.
