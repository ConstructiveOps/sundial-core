# Sending service purchase orders to Acumatica: runbook (D-099 am. 5)

**State: built on a branch, not deployed. The gate (`SERVICE_PO_GATE`) is closed, no PO has been sent, and neither script has been run.**
This repo is public: never paste a script's output, an item code, an account, a vendor or a price into it.

## How a send works

1. `POST /service/pos/{id}/push` saves an **attempt** (`sundial_service_po_attempts`, with the order exactly as it will go), marks the PO Pending Sync / Sending, starts a background run and answers at once.
2. The run reads the vendor in Acumatica: it must be Active, and Acumatica must say it does **not** email its orders. Then it signs in, stamps `put_started_at`, and sends one request.
3. What can come back:

| | The PO becomes | Send again? |
|---|---|---|
| anything failed before the stamp | Draft / Failed, "Nothing was sent." | yes |
| created, reads back the same | Synced / Sent | never |
| created, but something differs (coding, total, status) | Synced / Changed in Acumatica, naming it | never |
| a clear refusal (400, 401, 403, 404, 405, 406, 422, 429) | Draft / Failed, with the reason | yes |
| no clear answer | Pending Sync / Needs Check. It looks once by itself after 20 seconds | only after a person settles it |

While an attempt is unsettled, or its order exists, the PO cannot be edited or canceled and its covered lines cannot change. A run that died is put right the next time anyone opens the PO or its work order (after 5 minutes).

**Needs Check:** *Look again* searches by our PO number. One match is taken. Several, or an order found only by the work order number in its Description (finance may have billed it, which overwrites our number), are shown for a person to pick. *It is not there* needs 10 minutes since the send, a confirmation and a fresh search, with every possible order ruled out. It returns the PO to Draft; sending is then a separate click.

## Step 1: the BizRun setup (Tim)

**After the refresh that follows the December 31 payroll.** A refresh wipes all of this: do it again after each one.

Sign in to Acumatica and pick **BizRun** as the company. Check the company name at the top of the screen before every step.

1. **Email is off.** Ask whoever runs Harmon's Acumatica to confirm that BizRun cannot send outgoing email. Get it in writing. Do not go on without it.
2. **A user that exists only in BizRun** (Users, SM201010): a new login, for example `sundial-bizrun`, with the same roles as the user the live integration signs in with. A password used nowhere else. Turn off "Force User to Change Password on Next Login".
3. **A connected application** (Connected Applications, SM303010): name `Sundial BizRun proof`, OAuth 2.0 flow **Resource Owner Password Credentials**. Add one **shared secret** and copy its value when it appears: it is shown once. Save, then copy the Client ID. **It must end in `@BizRun Tenant`.** If it does not, you are in the wrong company: delete it and stop.
4. **Two vendors** (Vendors, AP303000), in the vendor class Harmon uses for supply houses, with **no email address anywhere**, and with **Send Orders by Email** and **Print Orders** both unticked:
   - named exactly `ZZ SUNDIAL BIZRUN ONLY`, status Active
   - named `ZZ SUNDIAL INACTIVE`, status Inactive

   Write down both Vendor IDs. **Never create the first name on live:** finding it is how the script knows it is in BizRun.

## Step 2: the secret (Tim)

AWS console, region **us-west-1**, Secrets Manager → *Store a new secret* → *Other type of secret* → these five keys, typed there and nowhere else (never in a chat, a file or an email):

| Key | Value |
|---|---|
| `base_url` | the same `base_url` as in `sundial/acumatica/connected-app` |
| `client_id` | the Client ID from step 1.3, ending `@BizRun Tenant` |
| `client_secret` | the shared secret from step 1.3 |
| `username` | the BizRun-only login from step 1.2 |
| `password` | its password |

Name it exactly **`sundial/acumatica/sandbox`**, no rotation. **Do not open, edit or repoint `sundial/acumatica/connected-app`** except to copy `base_url`: live runs on it. Never set `SUNDIAL_ACUMATICA_SECRET_NAME` on a Lambda.

## Step 3: the BizRun proof (Part 4, on its own go)

Not between 4:55 and 5:35 AM Arizona; the script refuses then. It also refuses unless the secret names BizRun, differs from live, uses another login than live, and the marker vendor is found.

```powershell
node scripts/service-po-bizrun-proof.mjs --marker <VendorID> --check --specimen <a hand-typed PO number>
```
Reads only. It prints any field our endpoint lacks, each item beside Acumatica's, the vendor's print and email settings, and the hand-typed PO field by field. **Compare its project code, branch, location, warehouse and line type with what we send.** Fill in the blank units in `sundial_service_po_items` from it, then run it again until every item matches.

```powershell
node scripts/service-po-bizrun-proof.mjs --marker <VendorID> --inactive <VendorID> --send
```
Creates test POs, one call at a time: each item, several lines, a double click, two kinds of lost answer, and three that must be refused. For each it prints how the PO **came back** (Open, On Hold, Pending Printing, Pending Email, Pending Approval). **At a Pending Email it stops: cancel that PO in BizRun at once.** It also stops at the first 406.

Then finance enters a bill for one of them, someone cancels the others, and `--read <OrderNbr>` shows each again: billed must read Received, canceled must read Cancelled.

**A failure stops the plan.** Nothing goes on to live until it is explained.

## Step 4: the backend, gate closed (Part 5, on its own go)

1. Run `sql/2026-12-30_service_po_attempts.sql`. Its last row must read `new_columns 4, one_order true, one_po true, old_rule_gone true, browser_can_read false, attempts 0`.
2. `sundial-service-po`: timeout **180 seconds**; permission to invoke itself; asynchronous retries **0**, maximum event age **2 minutes**. The code holds to one send without these; they keep a late event from waiting.
3. Deploy. The gate is still closed: the four routes answer `409 SERVICE_PO_GATE_CLOSED`.

## Step 5: one real PO (Part 7, on its own go)

`node scripts/service-po-live-one.mjs --po PO-12345` reads and prints. With `--by "Name" --apply` it asks a person to approve each line, then to type the PO number and the total. It refuses once any service PO has been sent. Finance looks at the PO before anything else happens.

## Not proven until BizRun

The field names `SendOrdersbyEmail`, `PrintOrders`, `LastModifiedDateTime`; searching by `VendorRef`; `X` as the no-project code; `Hold = false` giving Open; and that a bad item or subaccount is a clear refusal.
