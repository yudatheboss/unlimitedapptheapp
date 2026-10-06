/* scope-ok: every function here is about one shipment, found by id, and a
   shipment belongs to one building. Its batches and units are that truck's. */
import { db } from "./db";

/**
 * A truck, judged.
 *
 * This is a **lens, not a second copy of the warehouse.** Nothing here writes to
 * `units` and nothing moves: a shipment is the machines already in inventory that
 * happen to carry its tag, read three ways — what the load cost, what it has
 * earned back so far, and what is still sitting on the floor unsold.
 *
 * The only thing a shipment *owns* is its cost, and even that is not new
 * bookkeeping: it is the ordinary expenses tagged to it, with their invoices
 * attached exactly as any other expense's are. One home for money, so a truck's
 * cost can never disagree with the finance page.
 *
 * Two of the three numbers are real. **Earned** comes from the order links the
 * nightly matcher already makes — actual Amazon sale prices, not a guess — and,
 * for a machine sold to a client, the price on that client's sale. **Cost**
 * is what was typed off an invoice. Only **still on the floor** is projected, and
 * it is projected from real recent sales of that exact model rather than from a
 * price anybody typed. It is labelled as projected wherever it is shown.
 *
 * **A scrapped machine is not a loss against its truck — it simply stops being
 * profit.** The owner's rule, and worth stating because the code looks the same
 * either way and a future reader could "fix" it. A scrapped unit contributes
 * nothing to earned and nothing to projected; it is not subtracted a second
 * time. The load already paid for it once, in the cost, and charging it again
 * would double-count the same money. The count is carried separately so a truck
 * that arrived half-broken is still visible as such.
 */

export interface ShipmentStanding {
  id: number;
  name: string;
  createdAt: string;
  /** Set once the load is fully QR-coded. Nothing more goes on it. */
  closedAt: string | null;
  /** Expenses tagged to this truck. */
  cost: number;
  invoices: number;
  /** Machines that came off it, and where they are now. */
  machines: number;
  sold: number;
  onFloor: number;
  scrapped: number;
  /** Where the unsold ones are stuck — the work still owed on this load. */
  unprocessed: number;
  tested: number;
  cleaned: number;
  newInBox: number;
  /** Real money, from the orders and client sales those machines left on. */
  earned: number;
  /** Unsold machines at what their model has fetched on Amazon lately. */
  projected: number;
  /* `scrapped` above is shown, never subtracted — see the note at the top. */
}

/**
 * **A machine sold to a client has left, the same as one shipped to a customer.**
 * `BUYER` used to fall through to "still on the floor", so Truck 1's 417 machines
 * on VIP orders read as unsold stock and were projected at Amazon prices. Owner,
 * 6 Oct 2026, of the travel mugs: *"Those mugs came from truck one... make that
 * clear."* Both states count as sold, and neither is projected.
 */
const LEFT = "('FULFILLED','BUYER')";
const GONE = "('FULFILLED','BUYER','TRASH','VOID')";

/** What a client paid for one of these, averaged over that client's sales of the
    model from this building. A consignment line at $0 reads $0: the money comes
    in later, on the settlement, not on the sale. */
const CLIENT_PRICE = `
  COALESCE((SELECT SUM(m.sale_price * m.quantity) / NULLIF(SUM(m.quantity), 0)
              FROM bulk_moves m
             WHERE m.buyer_id = u.buyer_id AND m.model_number = u.model_number
               AND m.warehouse_id = u.warehouse_id), 0)`;

/** 90 days: a price from last year is not this machine's price. */
const MODEL_PRICE = `
  SELECT pm.model_number AS model, AVG((i."ItemPrice"->>'Amount')::numeric) AS avg_price
    FROM amazon."OrderItems" i
    JOIN amazon."Orders" o ON o."AmazonOrderId" = i."AmazonOrderId"
    JOIN platform_map pm ON pm.external_id = i."ASIN" AND pm.platform = 'amazon'
   WHERE o."OrderStatus" <> 'Canceled'
     AND o."PurchaseDate" >= now() - interval '90 days'
   GROUP BY 1`;

/**
 * Every truck with its standing. Counts always work; the money needs Amazon's
 * data and degrades to zero without it rather than taking the page down.
 */
export async function shipmentStandings(): Promise<ShipmentStanding[]> {
  const conn = await db();

  const base = await conn.all<{
    id: number; name: string; createdAt: string; closedAt: string | null;
    cost: number; invoices: number;
    machines: number; sold: number; onFloor: number; scrapped: number;
    unprocessed: number; tested: number; cleaned: number; newInBox: number;
  }>(
    `SELECT sh.id, sh.name, sh.created_at AS "createdAt", sh.closed_at AS "closedAt",
            COALESCE((SELECT SUM(e.amount) FROM expenses e WHERE e.shipment_id = sh.id), 0) AS cost,
            COALESCE((SELECT COUNT(*) FROM invoice_files f
                       JOIN expenses e ON e.id = f.expense_id
                      WHERE e.shipment_id = sh.id AND f.archived_at IS NULL), 0) AS invoices,
            COUNT(u.serial) AS machines,
            COUNT(*) FILTER (WHERE u.state IN ${LEFT}) AS sold,
            COUNT(*) FILTER (WHERE u.state NOT IN ${GONE} AND u.serial IS NOT NULL) AS "onFloor",
            COUNT(*) FILTER (WHERE u.state = 'TRASH') AS scrapped,
            COUNT(*) FILTER (WHERE u.state = 'UNPROCESSED') AS unprocessed,
            COUNT(*) FILTER (WHERE u.state = 'REPAIRED') AS tested,
            COUNT(*) FILTER (WHERE u.state = 'CLEANED') AS cleaned,
            COUNT(*) FILTER (WHERE u.state = 'NEW') AS "newInBox"
       FROM shipments sh
       LEFT JOIN sources src ON src.shipment_id = sh.id
       LEFT JOIN units u ON u.source_id = src.id
      GROUP BY sh.id, sh.name, sh.created_at, sh.closed_at
      ORDER BY sh.id DESC`
  );

  const money = new Map<number, { earned: number; projected: number }>();
  try {
    const rows = await conn.all<{ id: number; earned: number; projected: number }>(
      `WITH price AS (${MODEL_PRICE})
       SELECT sh.id,
              COALESCE(SUM(
                CASE WHEN u.state = 'FULFILLED' THEN
                  (SELECT COALESCE(SUM((i."ItemPrice"->>'Amount')::numeric), 0)
                     FROM unit_order_link l
                     JOIN amazon."OrderItems" i ON i."OrderItemId" = l.order_item_id
                    WHERE l.serial = u.serial AND l.superseded_at IS NULL)
                WHEN u.state = 'BUYER' THEN ${CLIENT_PRICE}
                ELSE 0 END), 0) AS earned,
              COALESCE(SUM(
                CASE WHEN u.state NOT IN ${GONE}
                     THEN COALESCE(p.avg_price, 0) ELSE 0 END), 0) AS projected
         FROM shipments sh
         LEFT JOIN sources src ON src.shipment_id = sh.id
         LEFT JOIN units u ON u.source_id = src.id
         LEFT JOIN price p ON p.model = u.model_number
        GROUP BY sh.id`
    );
    for (const r of rows) {
      money.set(Number(r.id), { earned: Number(r.earned), projected: Number(r.projected) });
    }
  } catch {
    // No copy of Amazon's data here (the sandbox). Counts still stand.
  }

  return base.map((b) => ({
    ...b,
    cost: Number(b.cost),
    invoices: Number(b.invoices),
    machines: Number(b.machines),
    sold: Number(b.sold),
    onFloor: Number(b.onFloor),
    scrapped: Number(b.scrapped),
    unprocessed: Number(b.unprocessed),
    tested: Number(b.tested),
    cleaned: Number(b.cleaned),
    newInBox: Number(b.newInBox),
    earned: money.get(Number(b.id))?.earned ?? 0,
    projected: money.get(Number(b.id))?.projected ?? 0,
  }));
}

export interface ShipmentModelRow {
  model: string;
  itemName: string | null;
  machines: number;
  sold: number;
  onFloor: number;
  scrapped: number;
  earned: number;
  projected: number;
}

/** What came off one truck, model by model. */
export async function shipmentModels(shipmentId: number): Promise<ShipmentModelRow[]> {
  const conn = await db();
  try {
    return await conn.all<ShipmentModelRow>(
      `WITH price AS (${MODEL_PRICE})
       SELECT u.model_number AS model, c.item_name AS "itemName",
              COUNT(*) AS machines,
              COUNT(*) FILTER (WHERE u.state IN ${LEFT}) AS sold,
              COUNT(*) FILTER (WHERE u.state NOT IN ${GONE}) AS "onFloor",
              COUNT(*) FILTER (WHERE u.state = 'TRASH') AS scrapped,
              COALESCE(SUM(CASE WHEN u.state = 'FULFILLED' THEN
                (SELECT COALESCE(SUM((i."ItemPrice"->>'Amount')::numeric), 0)
                   FROM unit_order_link l
                   JOIN amazon."OrderItems" i ON i."OrderItemId" = l.order_item_id
                  WHERE l.serial = u.serial AND l.superseded_at IS NULL)
              WHEN u.state = 'BUYER' THEN ${CLIENT_PRICE}
              ELSE 0 END), 0) AS earned,
              COALESCE(SUM(CASE WHEN u.state NOT IN ${GONE}
                                THEN COALESCE(p.avg_price, 0) ELSE 0 END), 0) AS projected
         FROM sources src
         JOIN units u ON u.source_id = src.id
         LEFT JOIN catalog c ON c.model_number = u.model_number
         LEFT JOIN price p ON p.model = u.model_number
        WHERE src.shipment_id = ?
        GROUP BY u.model_number, c.item_name
        ORDER BY machines DESC`,
      [shipmentId]
    );
  } catch {
    return [];
  }
}
