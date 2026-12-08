-- 2026-12-08 — the Kind picklist value "Product" was renamed "Equipment" in Salesforce Setup on
-- Sundial_Service_Line__c and Sundial_Price_Book_Item__c. Renaming a picklist value does not
-- necessarily touch the records' modstamps, so the 5-minute cache sync may never re-read them:
-- this brings the cache in line with Salesforce. Idempotent; safe to re-run.
-- Expected today: 2 service lines (SL-06569, SL-06615), 0 price-book items.

update public.sundial_service_line_cache set kind = 'Equipment' where kind = 'Product';
update public.sundial_price_book_item_cache set kind = 'Equipment' where kind = 'Product';
