-- 92 Partner's read-only window into Warehouse OS.
--
-- Owner's call, 19 Oct 2026: Warehouse OS is the sales record; 92 Partner
-- (partner.92market.com) overlays deals, ownership and payouts on top of it
-- and must never change anything here. So:
--
--   * a schema `feed` holding views only, over the live tables, so a sale is
--     visible to 92 Partner the moment it is confirmed here;
--   * a login role `ninety_two_feed` that may read those views and nothing
--     else: no public tables, no writes, no other schema.
--
-- Warehouse OS code never reads `feed` and knows nothing about deals or
-- percentages. Rerunning this file is safe (CREATE OR REPLACE / IF NOT EXISTS).
-- The role's password is set separately (ALTER ROLE ... PASSWORD) and lives
-- only in the 92 Partner Vercel project as WOS_FEED_URL.

CREATE SCHEMA IF NOT EXISTS feed;

-- Every master SKU, for the deal builder's picker.
CREATE OR REPLACE VIEW feed.skus AS
SELECT k.id AS sku_id, k.sku, k.product, k.family, k.category, (k.active = 1) AS active
FROM public.consignment_skus k;

-- One row per sale. A confirmed settlement line is split across the master
-- SKUs it was assigned to (consignment_line_sku, side 'sold'); a line not yet
-- assigned appears once with no sku_id. Refunds are negative rows. Client lot
-- sales come from bulk_moves with deal_kind 'sale' and a price. `gross` is what the item
-- sold for; `to_us` is what the seller owes us for it, where known.
CREATE OR REPLACE VIEW feed.sales AS
SELECT
  'settlement:' || l.id || ':' || COALESCE(s.sku_id::text, '-') AS source_id,
  'settlement'::text AS kind,
  r.reported_on AS sold_on,
  r.period_start,
  r.period_end,
  r.channel,
  s.sku_id,
  k.sku,
  COALESCE(k.product, l.name) AS product,
  COALESCE(s.qty, l.qty_sold) AS qty,
  l.avg_price AS unit_price,
  COALESCE(s.qty, l.qty_sold) * l.avg_price AS gross,
  CASE WHEN l.supplier_amount IS NULL OR l.qty_sold = 0 THEN NULL
       ELSE l.supplier_amount * COALESCE(s.qty, l.qty_sold) / l.qty_sold END AS to_us
FROM public.consignment_report_lines l
JOIN public.consignment_reports r ON r.id = l.report_id AND r.status = 'confirmed'
LEFT JOIN public.consignment_line_sku s ON s.line_id = l.id AND s.side = 'sold' AND s.confirmed_at IS NOT NULL
LEFT JOIN public.consignment_skus k ON k.id = s.sku_id
UNION ALL
SELECT
  'refund:' || f.id,
  'refund',
  r.reported_on,
  r.period_start,
  r.period_end,
  r.channel,
  k.id,
  k.sku,
  COALESCE(k.product, f.name),
  -f.qty,
  NULL,
  -f.amount,
  -f.amount
FROM public.consignment_refund_lines f
JOIN public.consignment_reports r ON r.id = f.report_id AND r.status = 'confirmed'
LEFT JOIN public.consignment_skus k ON k.sku = f.sku
UNION ALL
SELECT
  'lot:' || b.id,
  'lot_sale',
  COALESCE(b.document_date, LEFT(b.performed_at, 10)),
  NULL,
  NULL,
  'Lot sale',
  NULL,
  b.model_number,
  COALESCE(b.description, c.item_name, b.model_number),
  b.quantity,
  b.sale_price,
  b.quantity * b.sale_price,
  b.quantity * b.sale_price
FROM public.bulk_moves b
LEFT JOIN public.catalog c ON c.model_number = b.model_number
WHERE b.deal_kind = 'sale' AND b.sale_price > 0;  -- a $0 move is goods handed back, not a sale

-- Goods placed with a seller (incoming to the deal's stock), split across the
-- master SKUs each placement line was assigned to.
CREATE OR REPLACE VIEW feed.placed AS
SELECT
  'placed:' || l.id || ':' || COALESCE(s.sku_id::text, '-') AS source_id,
  p.placed_on,
  p.order_number,
  s.sku_id,
  k.sku,
  COALESCE(k.product, l.name) AS product,
  COALESCE(s.qty, l.qty) AS qty,
  l.cost AS unit_cost
FROM public.consignment_placement_lines l
JOIN public.consignment_placements p ON p.id = l.placement_id
LEFT JOIN public.consignment_line_sku s ON s.line_id = l.id AND s.side = 'placed' AND s.confirmed_at IS NOT NULL
LEFT JOIN public.consignment_skus k ON k.id = s.sku_id
WHERE l.qty > 0;

-- The reader: these three views, nothing else.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ninety_two_feed') THEN
    CREATE ROLE ninety_two_feed LOGIN NOINHERIT NOCREATEDB NOCREATEROLE;
  END IF;
END $$;
ALTER ROLE ninety_two_feed SET default_transaction_read_only = on;
ALTER ROLE ninety_two_feed SET search_path = feed;
REVOKE ALL ON SCHEMA public FROM ninety_two_feed;
GRANT USAGE ON SCHEMA feed TO ninety_two_feed;
REVOKE ALL ON ALL TABLES IN SCHEMA feed FROM ninety_two_feed;
GRANT SELECT ON feed.skus, feed.sales, feed.placed TO ninety_two_feed;
