# wifi-fields-2026-12-17 — homeowner Wi-Fi for battery installs (D-095)

**8 new fields, 1 validation rule, 1 permission set. Purely additive.** Metadata API v62.0.

A battery has to join the homeowner's Wi-Fi at install. The office asks for it by email
(the Wi-Fi form, `sundialcrm.com/wifi`), the homeowner fills it in, and a battery project
can't leave **Sold - Pending Review** for **Audit** until both values are on the project.

## Manifest

| Object | Field | Type | Who writes it |
|---|---|---|---|
| `Sundial_Customer__c` | `WiFi_Network_Name__c` "Wi-Fi Network Name" | Text(64) | the form, or staff |
| | `WiFi_Password__c` "Wi-Fi Password" | Text(128) | the form, or staff |
| | `WiFi_Form_Token__c` | Text(64), External ID, unique | the sweep: SHA-256 of the link's token, never the token |
| | `WiFi_Form_Expires_At__c` | DateTime | the sweep (sent + 30 days) |
| | `WiFi_Form_Sent_At__c` | DateTime | the sweep. **Clear it to send the email again.** |
| | `WiFi_Submitted_At__c` | DateTime | the form |
| `Sundial_Solar__c` | `WiFi_Network_Name__c` | Text(64) | copied from the Customer at create; the form; staff |
| | `WiFi_Password__c` | Text(128) | same |
| `Sundial_Solar__c` | validation rule `WiFi_Required_Before_Audit` | — | see below |
| — | permission set `Sundial_WiFi_Fields` | read/edit on all 8 | assign to the integration user **and** your own admin user |

Solar gets only the two fields staff use; the form's bookkeeping lives on the Customer, so
Solar's field count (about 415 of 500) barely moves. **Collision check (2026-12-17): none** —
no `WiFi`/`Wi_Fi` field exists on either object.

`WiFi_Password__c` matches `lib/report-columns.js` CREDENTIAL_NAME (`_password__c`), so it is
**never cached in Supabase and never reportable** — detail pages read it live.

## The rule

Fires only when **all** of these hold:

1. `Stage__c` is changing, **from** `Sold - Pending Review`;
2. **to** anything except Hold / Cancelled / Cancelled - Awaiting Sales to Resell /
   Request to Archive / Archive (a battery job can still be parked or cancelled);
3. it is a battery job: the Customer's `Project_Type__c` is Battery Only or Battery and Solar,
   **or** Solar's `Battery_Only_Sale__c` is ticked;
4. either Wi-Fi field on the **project** is blank.

Message: *"Battery projects need the homeowner's Wi-Fi network name and password before
moving to Audit. Add them in the project's Wi-Fi fields."* No existing record is touched:
the rule only runs when a stage changes.

## Deploy (Workbench, same as every package)

```powershell
cd C:\path\to\sundial-core
node scripts/zip-package.mjs salesforce/wifi-fields-2026-12-17
```

Workbench → Migration → Deploy → `wifi-fields-2026-12-17.zip` → **Check Only** first, then deploy for real.

Or with the Salesforce CLI, from the package folder:

```powershell
cd salesforce/wifi-fields-2026-12-17
sf project deploy validate --metadata-dir . --target-org <your-org-alias> --wait 30
```

```powershell
sf project deploy start --metadata-dir . --target-org <your-org-alias> --wait 30
```

Then Setup → Permission Sets → **Sundial Wi-Fi Fields** → Manage Assignments → add the
integration user and yourself.
