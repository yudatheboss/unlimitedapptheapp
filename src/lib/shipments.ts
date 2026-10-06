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

/** What left one truck as one model, and what it fetched. */
interface ModelMoney {
  sold: number;
  /** What the app itself knows those sold machines fetched. */
  known: number;
  /** The owner's price for one of them on this truck, when typed. */
  price: number | null;
  /** The figure every screen shows: the typed price times what left, or the known money. */
  earned: number;
  projected: number;
}

/**
 * Money per truck and model, keyed `truckId|model`.
 *
 * **A typed price wins over what the app knows.** It is how the owner says what
 * a consignment pallet really made, and both the truck list and the truck page
 * read this one function, so the standing and the Shipped tab cannot disagree.
 *
 * Three reads, one after another, never in parallel (one connection each would
 * be three of the pool for one tile). The counts and the prices are plain SQL
 * and always work; the Amazon half degrades to zero where there is no copy of
 * Amazon's data, and a typed price still counts.
 */
async function truckMoney(shipmentId?: number): Promise<Map<string, ModelMoney>> {
  const conn = await db();
  const one = shipmentId !== undefined;
  const where = one ? "WHERE src.shipment_id = ?" : "WHERE src.shipment_id IS NOT NULL";
  const params = one ? [shipmentId] : [];
  const out = new Map<string, ModelMoney>();
  const key = (id: number, model: string) => `${Number(id)}|${model}`;

  const left = await conn.all<{ id: number; model: string; sold: number }>(
    `SELECT src.shipment_id AS id, u.model_number AS model,
            COUNT(*) FILTER (WHERE u.state IN ${LEFT}) AS sold
       FROM sources src
       JOIN units u ON u.source_id = src.id
      ${where}
      GROUP BY src.shipment_id, u.model_number`,
    params
  );
  for (const r of left) {
    out.set(key(r.id, r.model), { sold: Number(r.sold), known: 0, price: null, earned: 0, projected: 0 });
  }

  try {
    const rows = await conn.all<{ id: number; model: string; known: number; projected: number }>(
      `WITH price AS (${MODEL_PRICE})
       SELECT src.shipment_id AS id, u.model_number AS model,
              COALESCE(SUM(
                CASE WHEN u.state = 'FULFILLED' THEN
                  (SELECT COALESCE(SUM((i."ItemPrice"->>'Amount')::numeric), 0)
                     FROM unit_order_link l
                     JOIN amazon."OrderItems" i ON i."OrderItemId" = l.order_item_id
                    WHERE l.serial = u.serial AND l.superseded_at IS NULL)
                WHEN u.state = 'BUYER' THEN ${CLIENT_PRICE}
                ELSE 0 END), 0) AS known,
              COALESCE(SUM(
                CASE WHEN u.state NOT IN ${GONE}
                     THEN COALESCE(p.avg_price, 0) ELSE 0 END), 0) AS projected
         FROM sources src
         JOIN units u ON u.source_id = src.id
         LEFT JOIN price p ON p.model = u.model_number
        ${where}
        GROUP BY src.shipment_id, u.model_number`,
      params
    );
    for (const r of rows) {
      const m = out.get(key(r.id, r.model));
      if (m) { m.known = Number(r.known); m.projected = Number(r.projected); }
    }
  } catch {
    // No copy of Amazon's data here (the sandbox). Counts and typed prices still stand.
  }

  try {
    const prices = await conn.all<{ id: number; model: string; price: number }>(
      `SELECT shipment_id AS id, model_number AS model, price FROM shipment_prices
        WHERE superseded_at IS NULL${one ? " AND shipment_id = ?" : ""}`,
      params
    );
    for (const p of prices) {
      const m = out.get(key(p.id, p.model));
      if (m) m.price = Number(p.price);
    }
  } catch {
    // the table is not there yet on this database
  }

  for (const m of out.values()) m.earned = m.price !== null ? m.price * m.sold : m.known;
  return out;
}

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
  for (const [k, m] of await truckMoney()) {
    const id = Number(k.split("|")[0]);
    const t = money.get(id) ?? { earned: 0, projected: 0 };
    t.earned += m.earned;
    t.projected += m.projected;
    money.set(id, t);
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
  /** What the app itself knows the sold ones fetched, before any typed price. */
  known: number;
  /** The owner's price for one, on this truck. Null until typed. */
  price: number | null;
  earned: number;
  projected: number;
}

/** What came off one truck, model by model. */
export async function shipmentModels(shipmentId: number): Promise<ShipmentModelRow[]> {
  const conn = await db();
  const rows = await conn.all<{
    model: string; itemName: string | null; machines: number; sold: number; onFloor: number; scrapped: number;
  }>(
    `SELECT u.model_number AS model, c.item_name AS "itemName",
            COUNT(*) AS machines,
            COUNT(*) FILTER (WHERE u.state IN ${LEFT}) AS sold,
            COUNT(*) FILTER (WHERE u.state NOT IN ${GONE}) AS "onFloor",
            COUNT(*) FILTER (WHERE u.state = 'TRASH') AS scrapped
       FROM sources src
       JOIN units u ON u.source_id = src.id
       LEFT JOIN catalog c ON c.model_number = u.model_number
      WHERE src.shipment_id = ?
      GROUP BY u.model_number, c.item_name
      ORDER BY machines DESC`,
    [shipmentId]
  );
  const money = await truckMoney(shipmentId);
  return rows.map((r) => {
    const m = money.get(`${shipmentId}|${r.model}`);
    return {
      model: r.model,
      itemName: r.itemName,
      machines: Number(r.machines),
      sold: Number(r.sold),
      onFloor: Number(r.onFloor),
      scrapped: Number(r.scrapped),
      known: m?.known ?? 0,
      price: m?.price ?? null,
      earned: m?.earned ?? 0,
      projected: m?.projected ?? 0,
    };
  });
}
