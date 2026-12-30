# Service PO lists: vendors and items (D-099)

What the service PO form offers. Neither list decides what is sent: the vendor is read live in
Acumatica before any push (Phase 3). **This repo is public: no real vendor, item code, account or
subaccount goes in a file here.**

## Vendors: a daily copy of Acumatica

- **Task.** `sundial-cache-sync` with `{ "task": "vendors" }` → `public.sundial_acumatica_vendors`. Code: `lib/acumatica-vendors.js`. Primary tenant only.
- **Schedule.** EventBridge rule `sundial-cache-sync-vendors`, 5:20 AM Arizona, 20 minutes after the tax tables. On since 2026-12-30. To turn it off: `aws events disable-rule --name sundial-cache-sync-vendors --region us-west-1`
- **Load.** One sign-in and one Vendor read (four fields, no paging), 60 seconds at most. An expired sign-in adds one more of each.
- **The picker offers every vendor whose status is Active.** Narrowing by vendor class is a later choice.
- **Never wiped.** No row is deleted. A failed or empty read, or one with no active vendor, writes nothing. A vendor missing from a good read is marked inactive, unless the read held under 90% of the active vendors we have.
- **After a 406 (Acumatica refusing load) there is no retry.** The scheduled run skips the day if that morning's tax refresh was refused. Any run within an hour of a refusal is skipped; only a manual run may pass `"force": true`.
- **Log.** One `cache_sync_runs` row per run, object `vendors`. Counts only, never a name.

```sql
select ok, finished_at, rows_upserted, error from public.cache_sync_runs
where object = 'vendors' order by started_at desc limit 3;
```

### The first refresh (done 2026-12-30: ok, 950 read, 548 active)

This is the first Acumatica call of the PO work. Early morning, one try. The setting on the first
line stops the AWS CLI from repeating the request by itself.

```powershell
$env:AWS_MAX_ATTEMPTS = "1"
[IO.File]::WriteAllText("$env:TEMP\vendors.json", '{"task":"vendors"}')
aws lambda invoke --function-name sundial-cache-sync --region us-west-1 --cli-binary-format raw-in-base64-out --cli-read-timeout 0 --payload "file://$env:TEMP\vendors.json" "$env:TEMP\vendors-out.json"
Get-Content "$env:TEMP\vendors-out.json"
```

`"status":"ok"` → `.\scripts\wire-vendor-refresh.ps1 -ManualRunWasOk`. Anything else: stop, do not run it again.

## Items: a table you fill in (Harmon's was filled 2026-12-30)

`public.sundial_service_po_items` (`sql/2026-12-28_service_po_items.sql`, created empty). Edit it in
the Supabase Table Editor; no deploy.

| Column | What goes in it |
|---|---|
| `tenant` | `harmon` |
| `item_code` | Acumatica's InventoryID, exactly. A stray space is refused |
| `label` | What the office sees |
| `account`, `subaccount` | Text, so leading zeros survive. Both are sent on every line, never left to the item's default |
| `tax_category` | Acumatica's category. A PO never carries a tax amount |
| `uom` | Acumatica's purchase unit, exactly. **Still blank for Harmon:** the BizRun item check prints it |
| `is_active`, `sort_order` | Offered or not, and where in the list |

An empty list still lets a draft save. Sending will refuse a line with no item code, or an item
with no account, subaccount, tax category or unit.

## The demo tenant

`node scripts/seed-demo-po-lists.mjs --tenant conops-demo [--apply]` writes 10 invented vendors and
4 invented items (ids start `DM-`). The daily refresh never touches them.
