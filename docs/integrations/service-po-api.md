# Service purchase orders: the API the portal uses (D-099)

Lambda `sundial-service-po`, live since 2026-12-28. **Drafts only: nothing can be sent to Acumatica yet.** Every name,
number and price below is invented.

## Who
Every route, reads included, needs `service.po.write` (Admin / Executive), listed in
`/auth/me` `access.actions`. Without it: `403 MODULE_FORBIDDEN`; hide the card. Another tenant's record is a `404`.

## Routes

| | Body | Answer |
|---|---|---|
| `GET /service/jobs/{id}/pos` | | `{ jobId, jobNumber, pos: [PO], coverableLines: [Line] }`, newest PO first |
| `POST /service/jobs/{id}/pos` | create body | `201 { po }`, or `200 { po, replayed: true }` when that `requestId` already made a PO |
| `GET /service/pos/{id}` | | `{ po }` |
| `PATCH /service/pos/{id}` | edit body | `{ po }` |
| `POST /service/pos/{id}/cancel` | `{ baseModstamp, reason? }` | `{ po }`. Drafts only. Canceling twice is a `200` |
| `GET /service/po-vendors?q=&limit=` | | `{ vendors: [{ vendorId, name, vendorClass }], syncedAt }`. 50 by default, 200 at most |
| `GET /service/po-items` | | `{ items: [{ itemCode, label, uom, readyToSend }] }` |
| `POST /service/pos/{id}/push`, `/refresh`, `/resolve`, `/credits` | | closed, see "The closed gate" and "Sending" |

**Create body.** Only `requestId` is required.

```json
{ "requestId": "3f0c1a52-7c1e-4d55-9a57-0d7f2f6f1b11",
  "vendorId": "V-100", "poDate": "2027-01-04", "notes": "Will call",
  "lines": [{ "itemCode": null, "description": "Mounting bracket", "quantity": 3, "unitCost": 19.995 }],
  "coversLineIds": ["a1L000000000001AAA"] }
```

**Edit body.** The same keys without `requestId`, plus `baseModstamp` (required).
- A key left out is unchanged. `null` clears `vendorId`, `poDate` or `notes`.
- **`lines` and `coversLineIds`, when sent, replace the whole set.** Send `id` on every line that already exists; one left out is deleted. The list's order is the line order.

**PO**

```json
{ "id": "aNW000000000001AAA", "number": "PO-10012", "jobId": "a1J000000000001AAA",
  "status": "Draft", "pushStatus": "Not Sent",
  "vendorId": "V-100", "vendorName": "Example Supply", "poDate": "2027-01-04", "notes": "Will call",
  "total": 59.99, "credits": 0, "net": 59.99, "countsAsCost": false,
  "lines": [{ "id": "aNW000000000002AAA", "itemCode": null, "description": "Mounting bracket", "quantity": 3, "unitCost": 19.995, "lineTotal": 59.99 }],
  "covers": [{ "id": "a1L000000000001AAA", "description": "Bracket kit" }],
  "missingToSend": ["itemCode"], "createdBy": "Pat Example", "modstamp": "2027-01-04T17:20:31.000+0000" }
```

- The server sets `vendorName` and `total`; anything sent for them is ignored. A line total is quantity × unit cost, to the cent, halves up.
- `status`: Draft, Pending Sync, Synced, Received, Paid, Closed, Cancelled. Show Cancelled as "Canceled".
- `countsAsCost` is false for a draft: say so near the total, or people will look for it in job costing.
- `missingToSend` holds `vendor`, `lines` and / or `itemCode`: what sending will refuse. Information only; the draft is fine.

**Line** (`coverableLines`): `{ id, description, kind, quantity, materialCost, coveredBy: { id, number } | null }`.
Removed lines and billed time are left out. **`materialCost` (the whole line) is there only with `service.costing.read`**: treat a missing key as "do not show the column".

## The two rules that stop lost and double work

1. **`requestId`: one per new PO, not one per click.** Make it (`crypto.randomUUID()`) when the form opens and send the same one on every retry until a `2xx`. A second PO is then impossible, even when the first answer was lost. 8 to 64 letters, digits, `-` or `_`. A repeat returns the PO as first saved: later changes go through `PATCH`.
2. **`baseModstamp`: the `modstamp` of the PO on screen.** If someone saved in between, the answer is `409 PO_CHANGED` with the current `po`. Show it and let the person redo their change; never resend theirs by itself.

## Errors
`{ error, code, message, … }`. `message` can be shown as it is.

| | Code | What to do |
|---|---|---|
| 400 | `REQUEST_ID_REQUIRED`, `BASE_MODSTAMP_REQUIRED`, `INVALID_BODY` | a bug in the screen |
| 400 | `VENDOR_UNKNOWN`, `ITEM_CODE_UNKNOWN` (+ `itemCodes`) | not in the list now; pick again |
| 400 | `LINE_INVALID` (+ `line`, from 1, or `lineId`) | quantity above 0, cost 0 or more, at most 50 lines, description up to 255 |
| 400 | `PO_DATE_INVALID`, `NOTES_INVALID` | |
| 400 | `COVER_LINE_INVALID` (+ `lineId`) | not on this work order's estimate, removed, or billed time. Reload the lines |
| 403 | `MODULE_FORBIDDEN`, `INTEGRATION_NOT_ENABLED` | |
| 404 | `RECORD_NOT_FOUND` | |
| 409 | `PO_CHANGED` (+ `po`) | rule 2 |
| 409 | `PO_NOT_DRAFT` (+ `status`) | show it read-only |
| 409 | `LINE_COVERED` (+ `lineId`, `po: { id, number }`) | a line can be on one PO; name the other one |
| 409 | `RECORD_LOCKED` | someone is saving on this work order; try again |
| 409 | `REQUEST_ID_REUSED` | make a new `requestId` |
| 409 | `SERVICE_PO_GATE_CLOSED` | below |
| 502 | `SALESFORCE_ERROR` | nothing was changed; the same request may be sent again |
| 502 | `SAVE_UNKNOWN` | no answer in time. A create: send it again with the **same** `requestId`. An edit or cancel: reload first |
| 502 | `SAVED_RELOAD` (+ `poId`) | it saved; reload |

## The closed gate
`push`, `refresh`, `resolve` and `credits` always refuse: `403 INTEGRATION_NOT_ENABLED` for a tenant without Acumatica, else `409 SERVICE_PO_GATE_CLOSED`, "Sending purchase orders is not turned on yet."
**Do not draw buttons for them.** Show one line on a draft: "Drafts are saved here. Sending to Acumatica is not turned on yet."

## Sending (built, not deployed; the gate is closed)
Build no screen on this before Part 6. How it works and how it is proven: `docs/integrations/service-po-push-runbook.md`.

| | Body | Answer |
|---|---|---|
| `POST /service/pos/{id}/push` | `{ baseModstamp }` | `202 { po }`, Pending Sync / Sending. The send goes on in the background: read the PO every few seconds until `pushStatus` is no longer Sending (up to 3 minutes) |
| `POST /service/pos/{id}/refresh` | `{}` | `{ po }`, read back from Acumatica by its order number |
| `POST /service/pos/{id}/resolve` | `{ action: "look" }` | `{ result, orders, po }` |
| | `{ action: "adopt", orderNumber }` | the same; the order must be this vendor's, with our PO number or this work order's number |
| | `{ action: "not_there", confirm: true, ruledOut: [orderNumber] }` | the same; back to Draft. Sending again is another `push` |

- **New on the list:** `sendingEnabled`. Draw the Send button only when it is `true`.
- **New on a PO:** `pushError` (a sentence, shown as it is), `pushedAt`, `acumatica: { orderNumber, status, readAt } | null`. With Needs Check, `GET /service/pos/{id}` and `resolve` add `check: { sentAt, sentBy, canSendAgainAt, lastLookAt, lastLookResult }`.
- **`pushStatus`:** Not Sent, Sending, Sent, Failed (it is a draft again), Needs Check, Changed in Acumatica.
- **`result`:** `found` (taken), `several` or `possible` (a person picks from `orders`), `none`, `not_there`. An order: `{ orderNumber, status, date, total, description, vendorRef, matchedBy: "vendorRef" | "workOrder", canceled }`.

| | Code | |
|---|---|---|
| 400 | `PO_INCOMPLETE` (+ `missing`), `ITEM_NOT_READY` (+ `itemCodes`) | nothing was sent |
| 400 | `CONFIRM_REQUIRED`, `ACTION_INVALID` | |
| 409 | `PO_SENDING` | being sent, or already sent: reload. An edit or a cancel can get it too |
| 409 | `NOTHING_TO_SETTLE`, `PO_NOT_SENT` | reload |
| 409 | `TOO_SOON` (+ `canSendAgainAt`), `ORDERS_FOUND` (+ `orders`) | not yet; pick or rule out |
| 409 | `ORDER_NOT_A_MATCH`, `ORDER_TAKEN`, `ORDER_NOT_FOUND` | |
| 502 | `SEND_NOT_STARTED` | nothing was sent: reload, then try again |
| 502 | `ACUMATICA_UNAVAILABLE` | nothing was changed |

## Activity events
On the work order's feed (`GET /service/jobs/{id}/activity`), `record_type: "po"`. **Never an amount.**

| Event | `details` |
|---|---|
| `po_created` | `{ poNumber, vendor, lineCount, covers: [{ id, description }] }` |
| `po_updated` | `{ poNumber, vendor, changed: ["vendor", "poDate", "notes", "lines", "covers"], covered?, uncovered? }` |
| `po_canceled` | `{ poNumber, vendor, uncovered }` |
| `po_sent` | `{ poNumber, vendor, orderNumber, found? }` (`found`: a lost answer, looked up) |
| `po_not_sent` | `{ poNumber, vendor, confirmed? }` (`confirmed`: a person said it is not in Acumatica) |
| `po_needs_check` | `{ poNumber, vendor }` |
| `po_refreshed` | `{ poNumber, vendor, status }` |

A cancel reason goes into the PO's notes, not the feed: people type prices there.

## Good to know
- **The job costing card names every PO of the work order**, drafts and canceled ones too, in `purchaseOrders` with `counts: false`. None of its figures move. Show such a row as "not counted", or leave it out.
- Harmon's vendor list is filled since 2026-12-30 and refreshed daily. Harmon's item list is filled too (2026-12-30). A new tenant's may be empty: show both pickers as optional.
- A create or an edit takes 2 to 3 seconds. Disable the button while it runs.
- POs may be added to an invoiced, paid or closed work order: supplier bills arrive late. They never change the customer's invoice.
- An empty vendor or item list still lets a draft save, with both left blank.
- Reads and saves are live from Salesforce. The generic `GET /sf/po` list comes from the cache, so it can be 30 minutes behind; use these routes on the work order.
