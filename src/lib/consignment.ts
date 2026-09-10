/* Consignment books. A lens on goods already with a seller, not a second
   warehouse and not a second Finance.

   Remaining is placed minus sold. Wires live here, not in expenses. Report
   prices stay on report lines; they never land on bulk_moves.sale_price and
   they stay off clientRevenueInRange. Creating a placement never touches
   units.

   scope-ok: placements, reports and wires filter warehouse_id with the
   COALESCE(NULLIF(?,0), warehouse_id) form. Providers and sellers are shared
   on purpose (same company, both docks). Line/file/allocation rows inherit
   the parent's building. */

import type { Conn } from "./db";
import { db } from "./db";
import {
  addSplit,
  apportionRefunds,
  emptySplit,
  money,
  splitLine,
  type Split,
  type Terms,
} from "./consignment-math";
import { droppedSql, podSql } from "./consignment-skus";
import { dateRange } from "./format";
import type { DepositAccount } from "./receipt";

function wh(alias: string): string {
  return `${alias}.warehouse_id = COALESCE(NULLIF(?,0), ${alias}.warehouse_id)`;
}

export type Provider = {
  id: number;
  name: string;
  is_us: number;
  /** v79 — the party goods are consigned to. Holds stakes, supplies nothing. */
  is_seller?: number;
  notes: string | null;
};

export type PlacementLine = {
  id: number;
  placement_id: number;
  sku: string | null;
  name: string;
  model_number: string | null;
  qty: number;
  cost: number | null;
  sort_order: number;
  sold_qty: number;
  /** v77 — the deal this LINE belongs to, when it differs from the invoice's.
      One truck can carry two agreements; attribution reads
      `COALESCE(l.deal_id, p.deal_id)` so a line that names its own deal wins. */
  deal_id: number | null;
  deal_name: string | null;
};

export type Placement = {
  id: number;
  /** v78 — which agreement this invoice belongs to. NULL until somebody says. */
  deal_id: number | null;
  seller_id: number;
  seller_name: string;
  provider_id: number;
  provider_name: string;
  provider_is_us: number;
  placed_on: string;
  terms: Terms;
  platform_fee_pct: number;
  order_number: string | null;
  freight: number | null;
  bulk_move_buyer_id: number | null;
  bulk_move_at: string | null;
  seller_split_pct: number;
  provider_of_remainder_pct: number;
  note: string | null;
  warehouse_id: number;
  created_at: string;
};

export type ReportLine = {
  id: number;
  report_id: number;
  sku: string | null;
  name: string | null;
  qty_sold: number;
  avg_price: number | null;
  placement_line_id: number | null;
  match_confidence: string | null;
  sort_order: number;
};

/** What a document is. `kind` says what it hangs off; this says what it is. */
export type DocType = "manifest" | "shipping_invoice" | "report" | "wire" | "other";

export const DOC_LABEL: Record<DocType, string> = {
  manifest: "Manifest",
  shipping_invoice: "Shipping invoice",
  report: "Sales breakdown",
  wire: "Wire proof",
  other: "Document",
};

export type ConsignmentFile = {
  id: number;
  kind: string;
  doc_type: DocType;
  filename: string;
  storage_path: string;
  uploaded_at: string;
};

export type ProviderFigures = {
  provider: Provider;
  stillOut: number;
  soldQty: number;
  soldGross: number;
  ourShare: number;
  providerShare: number;
  paidIn: number;
  paidOut: number;
  owedToUs: number;
  owedToThem: number;
};

/* `shares()` used to live here: a second implementation of the split, from
   before the waterfall existed. It knew nothing about the platform fee, base
   cost recovery or refunds, so it would have disagreed with the figures on
   every older deal. Deleted rather than left unused, because the next person
   to need a split would have found it and believed it. The one implementation
   is `splitLine()` in `consignment-math.ts`. */

/**
 * Everything the figures are computed from, fetched once.
 *
 * Five sequential queries, deliberately not wrapped in `Promise.all`: the pool
 * is small and a page already runs several of these. The arithmetic then
 * happens in `consignment-math.ts`, which can be read and tested, rather than
 * inside a SQL statement that had grown two term regimes and a refund
 * apportionment and could no longer be checked by eye.
 */
type BookRow = {
  placementId: number;
  providerId: number;
  reportId: number;
  split: Split;
  soldQty: number;
};

type Totals = Split & { soldQty: number };

export type Book = {
  byPlacement: Map<number, Totals>;
  byProvider: Map<number, Totals & { placedQty: number }>;
  byReport: Map<number, Totals>;
  /** Our share of a settlement, per provider, for apportioning a payment. */
  reportProviderShare: Map<number, Map<number, number>>;
  paidByReport: Map<number, number>;
  paidByPlacement: Map<number, number>;
  placedByPlacement: Map<number, number>;
  soldByPlacementLine: Map<number, number>;
};

export async function loadBook(scope: number): Promise<Book> {
  const conn = await db();
  const placements = await conn.all<{
    id: number; provider_id: number; terms: Terms; platform_fee_pct: number;
    seller_split_pct: number; provider_of_remainder_pct: number;
  }>(
    `SELECT id, provider_id, terms, platform_fee_pct, seller_split_pct, provider_of_remainder_pct
       FROM consignment_placements WHERE ${wh("consignment_placements")}`,
    [scope]
  );
  const pLines = await conn.all<{
    id: number; placement_id: number; qty: number; cost: number | null;
    terms: Terms | null; platform_fee_pct: number | null;
  }>(
    `SELECT l.id, l.placement_id, l.qty, l.cost, l.terms, l.platform_fee_pct
       FROM consignment_placement_lines l
       JOIN consignment_placements p ON p.id = l.placement_id
      WHERE ${wh("p")}`,
    [scope]
  );
  const reports = await conn.all<{ id: number; refunds: number }>(
    `SELECT id, refunds FROM consignment_reports
      WHERE status = 'confirmed' AND ${wh("consignment_reports")}`,
    [scope]
  );
  const rLines = await conn.all<{
    id: number; report_id: number; placement_line_id: number | null; qty_sold: number; avg_price: number | null;
  }>(
    `SELECT rl.id, rl.report_id, rl.placement_line_id, rl.qty_sold, rl.avg_price
       FROM consignment_report_lines rl
       JOIN consignment_reports r ON r.id = rl.report_id AND r.status = 'confirmed'
      WHERE ${wh("r")}`,
    [scope]
  );
  const allocs = await conn.all<{ report_id: number | null; placement_id: number | null; amount: number }>(
    `SELECT a.report_id, a.placement_id, a.amount
       FROM consignment_wire_allocations a
       JOIN consignment_wires w ON w.id = a.wire_id AND w.direction = 'in'
      WHERE ${wh("w")}`,
    [scope]
  );

  const placementById = new Map(placements.map((p) => [p.id, p]));
  const pLineById = new Map(pLines.map((l) => [l.id, l]));

  /* Refunds are spread across EVERY line of their settlement, matched or not.
     A settlement can cover "5 selected SKUs of 83"; making the matched lines
     absorb refunds belonging to the whole document would read our share low. */
  const linesByReport = new Map<number, typeof rLines>();
  for (const l of rLines) {
    const list = linesByReport.get(l.report_id) ?? [];
    list.push(l);
    linesByReport.set(l.report_id, list);
  }
  const refundByLine = new Map<number, number>();
  for (const r of reports) {
    const list = linesByReport.get(r.id) ?? [];
    const gross = list.map((l) => Number(l.qty_sold) * Number(l.avg_price ?? 0));
    const spread = apportionRefunds(Number(r.refunds ?? 0), gross);
    list.forEach((l, i) => refundByLine.set(l.id, spread[i]));
  }

  const rows: BookRow[] = [];
  const soldByPlacementLine = new Map<number, number>();
  for (const l of rLines) {
    if (!l.placement_line_id) continue;
    const pl = pLineById.get(l.placement_line_id);
    if (!pl) continue;
    const placement = placementById.get(pl.placement_id);
    if (!placement) continue;
    const qty = Number(l.qty_sold);
    soldByPlacementLine.set(pl.id, (soldByPlacementLine.get(pl.id) ?? 0) + qty);
    const split = splitLine(
      {
        gross: qty * Number(l.avg_price ?? 0),
        refund: refundByLine.get(l.id) ?? 0,
        /* Base cost is per unit on the manifest, recovered on what sold. */
        baseCost: qty * Number(pl.cost ?? 0),
      },
      {
        /* The line's own terms win where it has them. One deal can then hold
           lines that arrived under two agreements, which is what the pods deal
           is: June came in on waterfall at 20%, the recent ones straight. */
        terms: pl.terms ?? placement.terms,
        sellerSplitPct: Number(placement.seller_split_pct),
        providerOfRemainderPct: Number(placement.provider_of_remainder_pct),
        platformFeePct: Number(pl.platform_fee_pct ?? placement.platform_fee_pct),
      }
    );
    rows.push({
      placementId: pl.placement_id,
      providerId: placement.provider_id,
      reportId: l.report_id,
      split,
      soldQty: qty,
    });
  }

  const byPlacement = new Map<number, Totals>();
  const byReport = new Map<number, Totals>();
  const byProvider = new Map<number, Totals & { placedQty: number }>();
  const reportProviderShare = new Map<number, Map<number, number>>();
  for (const r of rows) {
    const p = byPlacement.get(r.placementId) ?? { ...emptySplit(), soldQty: 0 };
    byPlacement.set(r.placementId, { ...addSplit(p, r.split), soldQty: p.soldQty + r.soldQty });

    const rep = byReport.get(r.reportId) ?? { ...emptySplit(), soldQty: 0 };
    byReport.set(r.reportId, { ...addSplit(rep, r.split), soldQty: rep.soldQty + r.soldQty });

    const prov = byProvider.get(r.providerId) ?? { ...emptySplit(), soldQty: 0, placedQty: 0 };
    byProvider.set(r.providerId, {
      ...addSplit(prov, r.split),
      soldQty: prov.soldQty + r.soldQty,
      placedQty: prov.placedQty,
    });

    const perProvider = reportProviderShare.get(r.reportId) ?? new Map<number, number>();
    perProvider.set(r.providerId, (perProvider.get(r.providerId) ?? 0) + r.split.ourShare);
    reportProviderShare.set(r.reportId, perProvider);
  }

  const placedByPlacement = new Map<number, number>();
  for (const l of pLines) {
    placedByPlacement.set(l.placement_id, (placedByPlacement.get(l.placement_id) ?? 0) + Number(l.qty));
  }
  for (const p of placements) {
    const cur = byProvider.get(p.provider_id) ?? { ...emptySplit(), soldQty: 0, placedQty: 0 };
    cur.placedQty += placedByPlacement.get(p.id) ?? 0;
    byProvider.set(p.provider_id, cur);
  }

  const paidByReport = new Map<number, number>();
  const paidByPlacement = new Map<number, number>();
  for (const a of allocs) {
    if (a.report_id) paidByReport.set(a.report_id, (paidByReport.get(a.report_id) ?? 0) + Number(a.amount));
    else if (a.placement_id) {
      paidByPlacement.set(a.placement_id, (paidByPlacement.get(a.placement_id) ?? 0) + Number(a.amount));
    }
  }

  return {
    byPlacement, byProvider, byReport, reportProviderShare,
    paidByReport, paidByPlacement, placedByPlacement, soldByPlacementLine,
  };
}

/**
 * What each provider has been paid.
 *
 * A payment lands on a settlement, so what it pays each provider follows that
 * settlement's own split between them. Anything allocated straight to a
 * placement before wires settled settlements is added on as it stands.
 */
export function paidByProvider(book: Book): Map<number, number> {
  const out = new Map<number, number>();
  for (const [reportId, paid] of book.paidByReport) {
    const shares = book.reportProviderShare.get(reportId);
    if (!shares) continue;
    const total = [...shares.values()].reduce((a, n) => a + n, 0);
    if (total <= 0) continue;
    for (const [providerId, share] of shares) {
      out.set(providerId, (out.get(providerId) ?? 0) + (paid * share) / total);
    }
  }
  return out;
}

/**
 * Live outstanding, one row per provider.
 *
 * Sold is confirmed matched report lines only. Unmatched do not reduce
 * remaining and do not create money owed. Paid is allocated incoming wires.
 */
export async function figuresByProvider(scope: number): Promise<ProviderFigures[]> {
  const conn = await db();
  const providers = await conn.all<Provider>(
    "SELECT id, name, is_us, is_seller, notes FROM consignment_providers ORDER BY is_seller, is_us DESC, name"
  );
  const book = await loadBook(scope);
  const paid = paidByProvider(book);

  return providers.map((provider) => {
    const t = book.byProvider.get(provider.id);
    const ourShare = money(t?.ourShare ?? 0);
    const providerShare = money(t?.providerShare ?? 0);
    const paidIn = money(paid.get(provider.id) ?? 0);
    return {
      provider,
      stillOut: Number(t?.placedQty ?? 0) - Number(t?.soldQty ?? 0),
      soldQty: Number(t?.soldQty ?? 0),
      soldGross: money(t?.gross ?? 0),
      ourShare,
      providerShare,
      paidIn,
      /* Outgoing wires to providers are schema-ready and have no UI yet, so
         nothing has been paid out and this is 0 rather than a guess. */
      paidOut: 0,
      owedToUs: money(Math.max(0, ourShare - paidIn)),
      owedToThem: provider.is_us ? 0 : money(Math.max(0, providerShare)),
    };
  });
}

export async function getProvider(id: number): Promise<Provider | undefined> {
  const conn = await db();
  return conn.get<Provider>(
    "SELECT id, name, is_us, notes FROM consignment_providers WHERE id = ?",
    [id]
  );
}

export async function listSellers(): Promise<{ id: number; name: string; deals: number }[]> {
  const conn = await db();
  /* scope-ok: sellers are buyers. A client is not a building's client; the
     same company takes goods from both docks. */
  /* **Whoever has actually taken goods on consignment comes first.**
     Plain `ORDER BY name` put Dan Heisler at the top and the form pre-selected
     him — a bulk buyer silently proposed as the consignee, on a screen about
     somebody else's goods, because D sorts before V. He is a client and has
     never taken a consignment in his life.
     `buyers` genuinely is both lists today, so this cannot tell a client from a
     consignee by type. What it can do is say who has done this before, and put
     them where the eye lands. The form still refuses to choose for you. */
  return conn.all<{ id: number; name: string; deals: number }>(
    `SELECT b.id, b.name,
            (SELECT COUNT(*) FROM consignment_placements p WHERE p.seller_id = b.id) AS deals
       FROM buyers b
      WHERE b.is_demo = 0
      ORDER BY deals DESC, b.name`
  );
}

/* ------------------------------------------------- where money lands ------
 * The accounts a payment can arrive in.
 *
 * **A receipt names the entity that received the money, and until 2 Sep 2026 it
 * named ours every time** because the PDF template said so. Two of thirteen
 * payments went into another company's Bank of America account, which made
 * those two documents assert something the bank contradicts. This is the list
 * that answers the question instead of the template.
 *
 * The account number is never here. `account_hint` is the last four digits,
 * which is enough to line a receipt up against a statement and useless to
 * anybody else.
 *
 * scope-ok: an account belongs to the company, not to a building. Both docks
 * bank into the same places.
 * ------------------------------------------------------------------------ */

export async function listDepositAccounts(includeRetired = false): Promise<DepositAccount[]> {
  const conn = await db();
  return conn.all<DepositAccount>(
    `SELECT id, entity_name, bank_name, account_hint, notes, active
       FROM consignment_deposit_accounts
      ${includeRetired ? "" : "WHERE active = 1"}
      ORDER BY active DESC, entity_name, bank_name`
  );
}

/** How an account reads on a screen: "Torch12 Corp · Bank of America ····4471". */
export function depositAccountLabel(a: DepositAccount): string {
  return [a.entity_name, a.bank_name, a.account_hint ? `····${a.account_hint}` : null]
    .filter(Boolean)
    .join(" · ");
}

export async function insertDepositAccount(
  c: Conn,
  row: {
    entityName: string; bankName: string | null; accountHint: string | null;
    notes: string | null; createdBy: number; createdAt: string;
  }
): Promise<void> {
  await c.run(
    `INSERT INTO consignment_deposit_accounts
       (entity_name, bank_name, account_hint, notes, active, created_by, created_at)
     VALUES (?, ?, ?, ?, 1, ?, ?)`,
    [row.entityName, row.bankName, row.accountHint, row.notes, row.createdBy, row.createdAt]
  );
}

/** One incoming payment, as its own page reads it. */
export type Wire = {
  id: number;
  seller_id: number | null;
  direction: string;
  amount: number;
  wired_on: string;
  confirmation_no: string | null;
  note: string | null;
  method: string | null;
  deposit_account_id: number | null;
  warehouse_id: number;
};

/** One payment, for its own page. */
export async function getWire(id: number): Promise<Wire | null> {
  const conn = await db();
  /* scope-ok: one payment by id, on a page the finance guard already covers. */
  return (await conn.get<Wire>(
    `SELECT id, seller_id, direction, amount, wired_on, confirmation_no, note,
            method, deposit_account_id, warehouse_id
       FROM consignment_wires WHERE id = ?`,
    [id]
  )) ?? null;
}

/**
 * Record what the bank says about a payment.
 *
 * **Only the four fields a person reads off a statement.** The amount and the
 * date are not here: those came from the money itself and changing them is a
 * different decision from saying which rail it took. Every field may be
 * cleared, because "I do not know" has to stay sayable — a method nobody is
 * sure of is better empty than guessed, which is the whole lesson of the
 * receipt that said "by wire" thirteen times.
 */
export async function updateWireRecord(
  c: Conn,
  id: number,
  row: {
    method: string | null;
    depositAccountId: number | null;
    confirmationNo: string | null;
    note: string | null;
  }
): Promise<void> {
  await c.run(
    `UPDATE consignment_wires
        SET method = ?, deposit_account_id = ?, confirmation_no = ?, note = ?
      WHERE id = ? AND direction = 'in'`,
    [row.method, row.depositAccountId, row.confirmationNo, row.note, id]
  );
}

export async function listProviders(): Promise<Provider[]> {
  const conn = await db();
  return conn.all<Provider>(
    "SELECT id, name, is_us, is_seller, notes FROM consignment_providers ORDER BY is_seller, is_us DESC, name"
  );
}

/**
 * Clients consignments that already left, waiting to be imported.
 *
 * **This is the happy path for anything that came out of our own warehouse.**
 * The lot was shipped through Clients, `bulkMoveToBuyer` already moved the
 * stock and the Sale & Profit-Share Agreement already exists on
 * `invoice_files`. Importing reads all of that; it never re-keys a quantity
 * and never moves stock a second time.
 *
 * `anchor_id` is the earliest line of the sale, which is what
 * `/api/sale-document/[id]` resolves the whole group from — so the sheet is
 * reused where it lies rather than copied into a second table.
 */
export type ClientsLot = {
  buyer_id: number;
  buyer_name: string;
  performed_at: string;
  qty: number;
  models: number;
  anchor_id: number;
  order_number: string | null;
  split_pct: number | null;
  doc_filename: string | null;
};

export async function existingConsignmentMoves(scope: number): Promise<ClientsLot[]> {
  const conn = await db();
  return conn.all<ClientsLot>(
    `SELECT m.buyer_id, b.name AS buyer_name, m.performed_at,
            SUM(m.quantity) AS qty, COUNT(*) AS models,
            MIN(m.id) AS anchor_id,
            MIN(m.order_number) AS order_number,
            MIN(m.split_pct) AS split_pct,
            (SELECT f.filename FROM invoice_files f
               JOIN bulk_moves m2 ON m2.id = f.bulk_move_id
              WHERE m2.buyer_id = m.buyer_id AND m2.performed_at = m.performed_at
                AND f.generated = 1 AND f.archived_at IS NULL
              ORDER BY f.id DESC LIMIT 1) AS doc_filename
       FROM bulk_moves m
       JOIN buyers b ON b.id = m.buyer_id
      WHERE m.deal_kind = 'consignment'
        AND ${wh("m")}
        AND NOT EXISTS (
          SELECT 1 FROM consignment_placements p
           WHERE p.bulk_move_buyer_id = m.buyer_id AND p.bulk_move_at = m.performed_at
        )
      GROUP BY m.buyer_id, b.name, m.performed_at
      ORDER BY m.performed_at DESC
      LIMIT 50`,
    [scope]
  );
}

/**
 * The Clients sale a placement was imported from, so its sheet can be linked.
 *
 * One row read twice, not copied: the agreement stays the `invoice_files` row
 * Clients generated, and this only finds the id the document route wants.
 */
export async function importedLotFor(
  placement: Pick<Placement, "bulk_move_buyer_id" | "bulk_move_at">
): Promise<{ anchor_id: number; order_number: string | null; doc_filename: string | null } | null> {
  if (!placement.bulk_move_buyer_id || !placement.bulk_move_at) return null;
  const conn = await db();
  /* scope-ok: one grouped sale, found by the pair Clients groups on. */
  const row = await conn.get<{ anchor_id: number; order_number: string | null; doc_filename: string | null }>(
    `SELECT MIN(m.id) AS anchor_id,
            MIN(m.order_number) AS order_number,
            (SELECT f.filename FROM invoice_files f
               JOIN bulk_moves m2 ON m2.id = f.bulk_move_id
              WHERE m2.buyer_id = m.buyer_id AND m2.performed_at = m.performed_at
                AND f.generated = 1 AND f.archived_at IS NULL
              ORDER BY f.id DESC LIMIT 1) AS doc_filename
       FROM bulk_moves m
      WHERE m.buyer_id = ? AND m.performed_at = ?
      GROUP BY m.buyer_id, m.performed_at`,
    [placement.bulk_move_buyer_id, placement.bulk_move_at]
  );
  return row?.anchor_id ? row : null;
}

/**
 * Is this uploaded file our own Clients sheet?
 *
 * He may download the Sale & Profit-Share Agreement from Clients and upload it
 * here. Parsing that PDF back into lines would be guessing at our own data:
 * the lot it describes is already in the database, with exact quantities and
 * the file itself. So the filename is matched against the generated documents
 * instead, and the answer is *which lot it is* rather than a parse.
 */
export async function recognizeOurSheet(filename: string, scope: number): Promise<ClientsLot | null> {
  const name = String(filename ?? "").trim().toLowerCase();
  if (!name) return null;
  const lots = await existingConsignmentMoves(scope);
  const hit = lots.find((l) => (l.doc_filename ?? "").trim().toLowerCase() === name);
  if (hit) return hit;
  /* A browser that saved a second copy calls it "VIP ORDER #009 (1).pdf". The
     order number is the part that identifies the lot. */
  const stem = name.replace(/\.pdf$/, "").replace(/\s*\(\d+\)$/, "").trim();
  return (
    lots.find((l) => {
      const order = (l.order_number ?? "").trim().toLowerCase();
      return order.length > 2 && (stem === order || stem.startsWith(order));
    }) ?? null
  );
}

export async function linesFromBulkMoveGroup(
  buyerId: number,
  performedAt: string
): Promise<{ sku: string; name: string; model_number: string; qty: number }[]> {
  const conn = await db();
  /* scope-ok: one grouped sale, found by the pair Clients already groups on. */
  return conn.all(
    `SELECT m.model_number AS sku,
            COALESCE(c.item_name, m.model_number) AS name,
            m.model_number,
            SUM(m.quantity) AS qty
       FROM bulk_moves m
       LEFT JOIN catalog c ON c.model_number = m.model_number
      WHERE m.buyer_id = ? AND m.performed_at = ? AND m.deal_kind = 'consignment'
      GROUP BY m.model_number, c.item_name
      ORDER BY c.item_name, m.model_number`,
    [buyerId, performedAt]
  );
}

export async function placementsForProvider(
  providerId: number,
  scope: number
): Promise<(Placement & { placed_qty: number; sold_qty: number; our_share: number; paid_in: number })[]> {
  const conn = await db();
  /* The figures come from the same book the provider totals come from. They
     used to be a second copy of the split arithmetic in SQL, which would now
     disagree with it on every waterfall deal and every refunded settlement:
     two implementations of one rule are how a page ends up right in one place
     and wrong in another. */
  const rows = await conn.all<Placement>(
    `SELECT p.id, p.deal_id, p.seller_id, b.name AS seller_name, p.provider_id, pr.name AS provider_name,
            pr.is_us AS provider_is_us, p.placed_on, p.terms, p.platform_fee_pct, p.order_number,
            p.freight, p.bulk_move_buyer_id, p.bulk_move_at,
            p.seller_split_pct, p.provider_of_remainder_pct, p.note, p.warehouse_id, p.created_at
       FROM consignment_placements p
       JOIN buyers b ON b.id = p.seller_id
       JOIN consignment_providers pr ON pr.id = p.provider_id
      WHERE p.provider_id = ? AND ${wh("p")}
      /* **Upload order, not document date.** Owner, 6 Sep 2026: *"For some
         reason the pseudo deal is right in between the nine and ten. It makes
         no sense — they are uploaded in order."* Right: the pseudo invoice was
         raised after #11 but dated 24 August, so sorting by placed_on filed
         it between #009 and #010 and the column stopped reading as a sequence.
         The id is the order they arrived in, which is what the eye is
         following. */
      ORDER BY p.id DESC`,
    [providerId, scope]
  );
  const book = await loadBook(scope);
  return rows.map((p) => {
    const t = book.byPlacement.get(p.id);
    return {
      ...p,
      placed_qty: book.placedByPlacement.get(p.id) ?? 0,
      sold_qty: t?.soldQty ?? 0,
      our_share: money(t?.ourShare ?? 0),
      /* Payment lands on a settlement now, so what a placement has been paid
         is not a figure this row can state on its own. Owed per settlement is
         on the wire screen. */
      paid_in: money(book.paidByPlacement.get(p.id) ?? 0),
    };
  });
}

export async function getPlacement(id: number): Promise<Placement | undefined> {
  const conn = await db();
  return conn.get<Placement>(
    `SELECT p.id, p.deal_id, p.seller_id, b.name AS seller_name, p.provider_id, pr.name AS provider_name,
            pr.is_us AS provider_is_us, p.placed_on, p.terms, p.platform_fee_pct, p.order_number,
            p.freight, p.bulk_move_buyer_id, p.bulk_move_at,
            p.seller_split_pct, p.provider_of_remainder_pct, p.note, p.warehouse_id, p.created_at
       FROM consignment_placements p
       JOIN buyers b ON b.id = p.seller_id
       JOIN consignment_providers pr ON pr.id = p.provider_id
      WHERE p.id = ?`,
    [id]
  );
}

export async function placementLines(placementId: number): Promise<PlacementLine[]> {
  const conn = await db();
  return conn.all<PlacementLine>(
    `SELECT l.id, l.placement_id, l.sku, l.name, l.model_number, l.qty, l.cost, l.sort_order,
            l.deal_id, (SELECT d.name FROM consignment_deals d WHERE d.id = l.deal_id) AS deal_name,
            COALESCE((SELECT SUM(rl.qty_sold)
                        FROM consignment_report_lines rl
                        JOIN consignment_reports r ON r.id = rl.report_id AND r.status = 'confirmed'
                       WHERE rl.placement_line_id = l.id), 0) AS sold_qty
       FROM consignment_placement_lines l
      WHERE l.placement_id = ?
      ORDER BY l.sort_order, l.id`,
    [placementId]
  );
}

export type DealModel = {
  sku: string;
  product: string;
  placed: number;
  /** Null when this deal holds only part of the model, so the figure would be
      about every deal rather than about this one. */
  sold: number | null;
  avgPrice: number;
  lines: number;
};

/**
 * What this deal put out and what came back, per model.
 *
 * **Sold belongs to a model, not to a line.** A deal can list "Box of loose
 * pods" four times and a settlement never says which of the four it sold from,
 * so the answer only exists one level up. Putting it on the line printed the
 * model total against each of them and read as ten times the real figure.
 *
 * Nothing is worked out here that By model does not already work out. Both
 * sides link to a model, only confirmed links count, and this asks that same
 * question about the models on one deal.
 *
 * The old per-line sold_qty reads consignment_report_lines.placement_line_id,
 * which is NULL on every settlement line there has ever been, so it has always
 * answered zero. It is left alone rather than repointed: the delete guard reads
 * it, and a guard that starts refusing on a rule it never had is a change
 * nobody asked for.
 *
 * **A model's sold figure only belongs to a deal that holds all of it.** A
 * settlement says a model sold; it never says which deal it came off. Where a
 * model sits on one deal that is the same question, and where it sits on seven
 * it is not: the chromes are on seven, and printing their lifetime 2,177 sold
 * against the 101 on one of them would be a number nobody could act on. So
 * `sold` is null unless this deal holds every unit of that model ever placed,
 * which is exactly what the pods deal was made to be.
 */
export async function dealByModel(placementId: number): Promise<DealModel[]> {
  const conn = await db();
  /* scope-ok: one deal, resolved by id, and the page showing it has already
     been checked against the building. */
  return conn.all<DealModel>(
    `SELECT sk.sku, sk.product,
            SUM(ls.qty) AS placed,
            COUNT(ls.id) AS lines,
            CASE WHEN SUM(ls.qty) = (SELECT SUM(a.qty) FROM consignment_line_sku a
                                       WHERE a.side = 'placed' AND a.sku_id = sk.id
                                         AND a.confirmed_at IS NOT NULL)
                 THEN COALESCE((SELECT SUM(s.qty) FROM consignment_line_sku s
                                 WHERE s.side = 'sold' AND s.sku_id = sk.id
                                   AND s.confirmed_at IS NOT NULL), 0)
                 END AS sold,
            COALESCE((SELECT SUM(rl.qty_sold * rl.avg_price) / NULLIF(SUM(rl.qty_sold), 0)
                        FROM consignment_line_sku s
                        JOIN consignment_report_lines rl ON rl.id = s.line_id
                       WHERE s.side = 'sold' AND s.sku_id = sk.id
                         AND s.confirmed_at IS NOT NULL), 0) AS "avgPrice"
       FROM consignment_line_sku ls
       JOIN consignment_skus sk ON sk.id = ls.sku_id
       JOIN consignment_placement_lines l ON l.id = ls.line_id
      WHERE ls.side = 'placed' AND ls.confirmed_at IS NOT NULL
        AND l.placement_id = ?
      GROUP BY sk.id, sk.sku, sk.product
      ORDER BY sk.sku`,
    [placementId]
  );
}

export async function filesFor(
  kind: "placement" | "report" | "wire",
  id: number
): Promise<ConsignmentFile[]> {
  const conn = await db();
  const col = kind === "placement" ? "placement_id" : kind === "report" ? "report_id" : "wire_id";
  return conn.all<ConsignmentFile>(
    `SELECT id, kind, doc_type, filename, storage_path, uploaded_at
       FROM consignment_files WHERE ${col} = ? ORDER BY id`,
    [id]
  );
}

export async function getConsignmentFile(
  id: number
): Promise<{ id: number; storage_path: string; filename: string } | undefined> {
  const conn = await db();
  return conn.get(
    "SELECT id, storage_path, filename FROM consignment_files WHERE id = ?",
    [id]
  );
}

export type OpenLine = {
  id: number;
  placement_id: number;
  placed_on: string;
  seller_id: number;
  sku: string | null;
  name: string;
  model_number: string | null;
  qty: number;
  sold_qty: number;
  remaining: number;
};

/** Placement lines with remaining qty, for matching a seller's report. */
export async function openLinesForSeller(sellerId: number, scope: number): Promise<OpenLine[]> {
  const conn = await db();
  const rows = await conn.all<OpenLine>(
    `SELECT l.id, l.placement_id, p.placed_on, p.seller_id, l.sku, l.name, l.model_number, l.qty,
            COALESCE((SELECT SUM(rl.qty_sold)
                        FROM consignment_report_lines rl
                        JOIN consignment_reports r ON r.id = rl.report_id AND r.status = 'confirmed'
                       WHERE rl.placement_line_id = l.id), 0) AS sold_qty
       FROM consignment_placement_lines l
       JOIN consignment_placements p ON p.id = l.placement_id
      WHERE p.seller_id = ? AND ${wh("p")}
      ORDER BY p.placed_on, l.sort_order, l.id`,
    [sellerId, scope]
  );
  return rows
    .map((r) => ({ ...r, remaining: Number(r.qty) - Number(r.sold_qty) }))
    .filter((r) => r.remaining > 0);
}

export async function reportsForProvider(
  providerId: number,
  scope: number
): Promise<
  { id: number; seller_name: string; reported_on: string; status: string; lines: number; unmatched: number }[]
> {
  const conn = await db();
  return conn.all(
    `SELECT r.id, b.name AS seller_name, r.reported_on, r.status,
            COUNT(rl.id) AS lines,
            SUM(CASE WHEN rl.placement_line_id IS NULL THEN 1 ELSE 0 END) AS unmatched
       FROM consignment_reports r
       JOIN buyers b ON b.id = r.seller_id
       LEFT JOIN consignment_report_lines rl ON rl.report_id = r.id
      WHERE ${wh("r")}
        AND r.seller_id IN (
          SELECT seller_id FROM consignment_placements WHERE provider_id = ?
        )
      GROUP BY r.id, b.name, r.reported_on, r.status
      ORDER BY r.reported_on DESC, r.id DESC`,
    [scope, providerId]
  );
}

export async function reportsForSeller(
  sellerId: number,
  scope: number
): Promise<{ id: number; reported_on: string; status: string; period_start: string | null; period_end: string | null }[]> {
  const conn = await db();
  return conn.all(
    `SELECT id, reported_on, status, period_start, period_end
       FROM consignment_reports
      WHERE seller_id = ? AND ${wh("consignment_reports")}
      ORDER BY reported_on DESC, id DESC`,
    [sellerId, scope]
  );
}

export async function getReport(id: number): Promise<
  | {
      id: number;
      seller_id: number;
      seller_name: string;
      period_start: string | null;
      period_end: string | null;
      reported_on: string;
      status: string;
      note: string | null;
    }
  | undefined
> {
  const conn = await db();
  return conn.get(
    `SELECT r.id, r.seller_id, b.name AS seller_name, r.period_start, r.period_end,
            r.reported_on, r.status, r.note
       FROM consignment_reports r
       JOIN buyers b ON b.id = r.seller_id
      WHERE r.id = ?`,
    [id]
  );
}

export async function reportLines(reportId: number): Promise<(ReportLine & { match_name: string | null })[]> {
  const conn = await db();
  return conn.all(
    `SELECT rl.id, rl.report_id, rl.sku, rl.name, rl.qty_sold, rl.avg_price,
            rl.placement_line_id, rl.match_confidence, rl.sort_order,
            pl.name AS match_name
       FROM consignment_report_lines rl
       LEFT JOIN consignment_placement_lines pl ON pl.id = rl.placement_line_id
      WHERE rl.report_id = ?
      ORDER BY rl.sort_order, rl.id`,
    [reportId]
  );
}

export async function wiresForProvider(
  providerId: number,
  scope: number
): Promise<
  {
    id: number;
    direction: string;
    seller_name: string | null;
    amount: number;
    wired_on: string;
    allocated: number;
  }[]
> {
  const conn = await db();
  return conn.all(
    `SELECT w.id, w.direction, b.name AS seller_name, w.amount, w.wired_on,
            COALESCE((SELECT SUM(a.amount) FROM consignment_wire_allocations a WHERE a.wire_id = w.id), 0) AS allocated
       FROM consignment_wires w
       LEFT JOIN buyers b ON b.id = w.seller_id
      WHERE ${wh("w")}
        AND (
          w.provider_id = ?
          OR w.seller_id IN (SELECT seller_id FROM consignment_placements WHERE provider_id = ?)
          OR EXISTS (
            SELECT 1 FROM consignment_wire_allocations a
             JOIN consignment_placements p ON p.id = a.placement_id
            WHERE a.wire_id = w.id AND p.provider_id = ?
          )
        )
      ORDER BY w.wired_on DESC, w.id DESC`,
    [scope, providerId, providerId, providerId]
  );
}

export async function wiresIncoming(scope: number): Promise<
  { id: number; seller_name: string; amount: number; wired_on: string; allocated: number }[]
> {
  const conn = await db();
  return conn.all(
    `SELECT w.id, b.name AS seller_name, w.amount, w.wired_on,
            COALESCE((SELECT SUM(a.amount) FROM consignment_wire_allocations a WHERE a.wire_id = w.id), 0) AS allocated
       FROM consignment_wires w
       JOIN buyers b ON b.id = w.seller_id
      WHERE w.direction = 'in' AND ${wh("w")}
      ORDER BY w.wired_on DESC, w.id DESC
      LIMIT 40`,
    [scope]
  );
}

export type DraftLine = {
  sku: string;
  name: string;
  qty: number;
  cost?: number | null;
  model_number?: string | null;
  /* This line's own terms, when they differ from the deal's. Set on a line
     that came in under a different agreement to the rest of the document.
     Undefined means the deal's, which is almost every line. */
  terms?: "straight" | "waterfall" | null;
  platform_fee_pct?: number | null;
};

export async function insertPlacement(
  c: Conn,
  row: {
    sellerId: number;
    providerId: number;
    placedOn: string;
    terms: Terms;
    platformFeePct: number;
    orderNumber: string | null;
    /** Join this agreement instead of making one. NULL makes one. */
    dealId?: number | null;
    freight: number | null;
    bulkMoveBuyerId: number | null;
    bulkMoveAt: string | null;
    sellerSplitPct: number;
    providerOfRemainderPct: number;
    note: string | null;
    warehouseId: number;
    createdBy: number;
    createdAt: string;
    lines: DraftLine[];
  }
): Promise<number> {
  const placed = await c.get<{ id: number }>(
    `INSERT INTO consignment_placements
       (seller_id, provider_id, placed_on, terms, platform_fee_pct, order_number,
        freight, bulk_move_buyer_id, bulk_move_at,
        seller_split_pct, provider_of_remainder_pct, note, warehouse_id, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    [
      row.sellerId,
      row.providerId,
      row.placedOn,
      row.terms,
      row.platformFeePct,
      row.orderNumber,
      row.freight,
      row.bulkMoveBuyerId,
      row.bulkMoveAt,
      row.sellerSplitPct,
      row.providerOfRemainderPct,
      row.note,
      row.warehouseId,
      row.createdBy,
      row.createdAt,
    ]
  );
  if (!placed?.id) throw new Error("placement id missing");

  /* **A deal is never without a pie.** The v76 migration gave every existing
     deal one owner row at 100%, but a deal created afterwards had none — so its
     settlement money was attributed to a deal nobody owned and then distributed
     across an empty set of slices, which is to say it vanished. The smoke test
     caught it: "we earn something before any partner is added" came back false.

     So the deal's own provider starts at 100% of the pool, which is exactly the
     behaviour before ownership existed. The editor on the deal page is then a
     change to a complete pie rather than the act of creating one, and a deal
     nobody has apportioned still pays out to somebody. */
  /* v78 — and the pie hangs off the **agreement**. An invoice can join one
     that already exists, and otherwise gets one of its own: until somebody says
     this shipment is part of a standing partnership, it is its own one-off.
     Moving it later is one dropdown either way. */
  if (row.dealId) {
    const joining = await c.get<{ id: number }>(
      `SELECT id FROM consignment_deals
        WHERE id = ? AND warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)`,
      [row.dealId, row.warehouseId]
    );
    if (joining) {
      await c.run("UPDATE consignment_placements SET deal_id = ? WHERE id = ?", [joining.id, placed.id]);
      return placed.id;
    }
  }
  await c.run(
    `INSERT INTO consignment_deals (name, note, warehouse_id, created_by, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    [
      row.orderNumber?.trim() || `Deal for invoice ${placed.id}`,
      "made with the invoice; move it into a bigger deal if it belongs to one",
      row.warehouseId,
      row.createdBy,
      row.createdAt,
    ]
  );
  const madeDeal = await c.get<{ id: number }>(
    `SELECT id FROM consignment_deals WHERE created_at = ? AND created_by = ?
      ORDER BY id DESC LIMIT 1`,
    [row.createdAt, row.createdBy]
  );
  if (madeDeal) {
    await c.run("UPDATE consignment_placements SET deal_id = ? WHERE id = ?", [madeDeal.id, placed.id]);
    await c.run(
      `INSERT INTO consignment_deal_owners
         (deal_id, provider_id, pct, note, created_by, created_at)
       VALUES (?, ?, 100, NULL, ?, ?)`,
      [madeDeal.id, row.providerId, row.createdBy, row.createdAt]
    );
  }

  let i = 0;
  for (const line of row.lines) {
    await c.run(
      `INSERT INTO consignment_placement_lines
         (placement_id, sku, name, model_number, qty, cost, sort_order, terms, platform_fee_pct)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        placed.id,
        line.sku || null,
        line.name,
        line.model_number || line.sku || null,
        line.qty,
        line.cost ?? null,
        i++,
        line.terms ?? null,
        line.platform_fee_pct ?? null,
      ]
    );
  }
  return placed.id;
}

export async function insertFile(
  c: Conn,
  kind: "placement" | "report" | "wire",
  parentId: number,
  file: { path: string; name: string; type: string; size: number },
  uploadedBy: number,
  uploadedAt: string,
  docType: DocType = "other"
): Promise<void> {
  const placementId = kind === "placement" ? parentId : null;
  const reportId = kind === "report" ? parentId : null;
  const wireId = kind === "wire" ? parentId : null;
  await c.run(
    `INSERT INTO consignment_files
       (kind, doc_type, placement_id, report_id, wire_id, storage_path, filename, content_type, size_bytes, uploaded_by, uploaded_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      kind,
      docType,
      placementId,
      reportId,
      wireId,
      file.path,
      file.name.slice(-120),
      file.type || null,
      file.size,
      uploadedBy,
      uploadedAt,
    ]
  );
}

export type IncomingReportLine = {
  sku: string;
  name: string;
  qty_sold: number;
  avg_price: number | null;
  placement_line_id: number | null;
  match_confidence: string | null;
};

export async function insertReport(
  c: Conn,
  row: {
    sellerId: number;
    periodStart: string | null;
    periodEnd: string | null;
    reportedOn: string;
    status: "draft" | "confirmed";
    refunds: number;
    eventIds: string | null;
    channel: string | null;
    partial: boolean;
    warehouseId: number;
    createdBy: number;
    createdAt: string;
    lines: IncomingReportLine[];
  }
): Promise<number> {
  const report = await c.get<{ id: number }>(
    `INSERT INTO consignment_reports
       (seller_id, period_start, period_end, reported_on, status, refunds, event_ids,
        channel, partial, warehouse_id, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    [
      row.sellerId,
      row.periodStart,
      row.periodEnd,
      row.reportedOn,
      row.status,
      row.refunds,
      row.eventIds,
      row.channel,
      row.partial ? 1 : 0,
      row.warehouseId,
      row.createdBy,
      row.createdAt,
    ]
  );
  if (!report?.id) throw new Error("report id missing");
  let i = 0;
  for (const line of row.lines) {
    await c.run(
      `INSERT INTO consignment_report_lines
         (report_id, sku, name, qty_sold, avg_price, placement_line_id, match_confidence, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        report.id,
        line.sku || null,
        line.name || null,
        line.qty_sold,
        line.avg_price,
        line.placement_line_id,
        line.match_confidence,
        i++,
      ]
    );
  }
  return report.id;
}

/**
 * What each settlement still owes us, oldest first.
 *
 * **A wire settles a settlement, not a placement.** Their memo is a date range
 * rather than an order number, and the money matches what a settlement said:
 * the 20 Jul wire of $3,045.00 is exactly the 13-17 Jul payout. A placement is
 * the wrong unit for it, because one placement sells across several shows and
 * one show sells from several placements.
 */
export async function owedOnReports(
  sellerId: number,
  scope: number
): Promise<
  { report_id: number; reported_on: string; period_start: string | null; period_end: string | null; owed: number }[]
> {
  const conn = await db();
  const reports = await conn.all<{
    id: number; reported_on: string; period_start: string | null; period_end: string | null;
  }>(
    `SELECT id, reported_on, period_start, period_end
       FROM consignment_reports
      WHERE seller_id = ? AND status = 'confirmed' AND ${wh("consignment_reports")}
      ORDER BY reported_on, id`,
    [sellerId, scope]
  );
  const book = await loadBook(scope);
  return reports
    .map((r) => ({
      report_id: r.id,
      reported_on: r.reported_on,
      period_start: r.period_start,
      period_end: r.period_end,
      owed: money(
        Math.max(0, (book.byReport.get(r.id)?.ourShare ?? 0) - (book.paidByReport.get(r.id) ?? 0))
      ),
    }))
    .filter((r) => r.owed > 0);
}

/**
 * Money going out to a provider.
 *
 * **The other half of a brokered deal.** Once other people own slices of a
 * truck, VIP's wire arrives holding their money as well as ours, and paying them
 * is a wire of our own. The table has carried `direction = 'out'` and a
 * `provider_id` since v70, described then as *"schema-ready, first UI is
 * incoming"* — so this is the write path that was waiting, not a new idea.
 *
 * No allocation rows. An outgoing wire is a payment against a running balance —
 * earned less paid — and the owner's own objection to allocating incoming wires
 * applies twice over here: *"the money's not gonna add up. It's about the items
 * adding up."* So it is a payment to a partner on a date, and the ledger
 * subtracts it.
 */
export async function insertOutgoingWire(
  c: Conn,
  row: {
    providerId: number;
    amount: number;
    wiredOn: string;
    note: string | null;
    confirmationNo: string | null;
    method: string | null;
    warehouseId: number;
    createdBy: number;
    createdAt: string;
  }
): Promise<number> {
  const wire = await c.get<{ id: number }>(
    `INSERT INTO consignment_wires
       (provider_id, direction, amount, wired_on, note, confirmation_no, method,
        warehouse_id, created_by, created_at)
     VALUES (?, 'out', ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    [
      row.providerId, row.amount, row.wiredOn, row.note, row.confirmationNo,
      row.method, row.warehouseId, row.createdBy, row.createdAt,
    ]
  );
  if (!wire?.id) throw new Error("wire id missing");
  return wire.id;
}

export async function insertIncomingWire(
  c: Conn,
  row: {
    sellerId: number;
    amount: number;
    wiredOn: string;
    note: string | null;
    confirmationNo: string | null;
    /* How it arrived and whose account it reached. Both nullable, and both
       asked for on the form so a new payment starts able to produce a receipt.
       Null is a real answer: the receipt then names no method, and with no
       account it does not issue at all. */
    method: string | null;
    depositAccountId: number | null;
    warehouseId: number;
    createdBy: number;
    createdAt: string;
    allocations: { reportId: number; amount: number }[];
  }
): Promise<number> {
  const wire = await c.get<{ id: number }>(
    `INSERT INTO consignment_wires
       (seller_id, direction, amount, wired_on, note, confirmation_no, method,
        deposit_account_id, warehouse_id, created_by, created_at)
     VALUES (?, 'in', ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    [
      row.sellerId, row.amount, row.wiredOn, row.note, row.confirmationNo,
      row.method, row.depositAccountId,
      row.warehouseId, row.createdBy, row.createdAt,
    ]
  );
  if (!wire?.id) throw new Error("wire id missing");
  for (const a of row.allocations) {
    if (a.amount <= 0) continue;
    await c.run(
      `INSERT INTO consignment_wire_allocations (wire_id, report_id, amount, created_at)
       VALUES (?, ?, ?, ?)`,
      [wire.id, a.reportId, a.amount, row.createdAt]
    );
  }
  return wire.id;
}

/* ---------------------------------------------------------------- home ----
 * The three pillars, across every provider.
 *
 * The Consignment home used to show one table of providers and three buttons.
 * Placements, settlements and payments — the three folders the real paperwork
 * is kept in, and the three objects this whole tab is about — could not be seen
 * from it at all. You had to know to click into a provider first.
 *
 * These are deliberately small and recent: the home answers "what is going on",
 * and the provider page answers "everything about this one".
 * ------------------------------------------------------------------------ */

export async function recentPlacements(
  scope: number,
  limit = 6
): Promise<(Placement & { placed_qty: number; sold_qty: number })[]> {
  const conn = await db();
  const rows = await conn.all<Placement>(
    `SELECT p.id, p.seller_id, b.name AS seller_name, p.provider_id, pr.name AS provider_name,
            pr.is_us AS provider_is_us, p.placed_on, p.terms, p.platform_fee_pct, p.order_number,
            p.freight, p.bulk_move_buyer_id, p.bulk_move_at,
            p.seller_split_pct, p.provider_of_remainder_pct, p.note, p.warehouse_id, p.created_at
       FROM consignment_placements p
       JOIN buyers b ON b.id = p.seller_id
       JOIN consignment_providers pr ON pr.id = p.provider_id
      WHERE ${wh("p")}
      /* **Upload order, not document date.** Owner, 6 Sep 2026: *"For some
         reason the pseudo deal is right in between the nine and ten. It makes
         no sense — they are uploaded in order."* Right: the pseudo invoice was
         raised after #11 but dated 24 August, so sorting by placed_on filed
         it between #009 and #010 and the column stopped reading as a sequence.
         The id is the order they arrived in, which is what the eye is
         following. */
      ORDER BY p.id DESC
      LIMIT ${Number(limit)}`,
    [scope]
  );
  /* Same book the provider totals come from, so a placement cannot read one way
     here and another way one click deeper. */
  const book = await loadBook(scope);
  return rows.map((p) => ({
    ...p,
    placed_qty: book.placedByPlacement.get(p.id) ?? 0,
    sold_qty: book.byPlacement.get(p.id)?.soldQty ?? 0,
  }));
}

export async function recentReports(
  scope: number,
  limit = 6
): Promise<{
  id: number; seller_name: string; reported_on: string; status: string;
  period_start: string | null; period_end: string | null;
  refunds: number; lines: number; unmatched: number; sold_qty: number; gross: number;
}[]> {
  const conn = await db();
  return conn.all(
    `SELECT r.id, b.name AS seller_name, r.reported_on, r.status,
            r.period_start, r.period_end, COALESCE(r.refunds, 0) AS refunds,
            COUNT(rl.id) AS lines,
            COALESCE(SUM(CASE WHEN rl.placement_line_id IS NULL THEN 1 ELSE 0 END), 0) AS unmatched,
            COALESCE(SUM(rl.qty_sold), 0) AS sold_qty,
            COALESCE(SUM(rl.qty_sold * rl.avg_price), 0) AS gross
       FROM consignment_reports r
       JOIN buyers b ON b.id = r.seller_id
       LEFT JOIN consignment_report_lines rl ON rl.report_id = r.id
      WHERE ${wh("r")}
      GROUP BY r.id, b.name, r.reported_on, r.status, r.period_start, r.period_end, r.refunds
      ORDER BY r.reported_on DESC, r.id DESC
      LIMIT ${Number(limit)}`,
    [scope]
  );
}

export async function recentWires(
  scope: number,
  limit = 6
): Promise<{
  id: number; amount: number; wired_on: string; direction: string;
  confirmation_no: string | null; seller_name: string; provider_name: string | null;
  allocated: number;
}[]> {
  const conn = await db();
  return conn.all(
    `SELECT w.id, w.amount, w.wired_on, w.direction, w.confirmation_no,
            b.name AS seller_name, pr.name AS provider_name,
            COALESCE((SELECT SUM(a.amount) FROM consignment_wire_allocations a
                       WHERE a.wire_id = w.id), 0) AS allocated
       FROM consignment_wires w
       JOIN buyers b ON b.id = w.seller_id
       LEFT JOIN consignment_providers pr ON pr.id = w.provider_id
      WHERE ${wh("w")}
      ORDER BY w.wired_on DESC, w.id DESC
      LIMIT ${Number(limit)}`,
    [scope]
  );
}


/* ------------------------------------------------------------- tally ------
 * **The Consignment home is a tally, not a feed.**
 *
 * It used to list recent deals, settlements and payments as three columns of
 * individual documents. The owner, 27 Aug 2026: *"everything should be tallied
 * up. We're not here to show individuals unless you click open."* He is right,
 * and it is the same point he made about the money: what matters is the
 * lifetime total per counterparty, because one payment can cover half a show or
 * two shows and nothing lines up one-to-one.
 *
 * So this returns the running totals for ONE counterparty, with the documents
 * behind them for whoever opens the drawer. Everything is scoped by seller,
 * because there can be more than one and their books must never be added
 * together.
 * ------------------------------------------------------------------------ */


export type TallyDoc = {
  id: number;
  date: string;
  label: string;
  /** Confirmed-linked units. A line nobody has linked contributes nothing. */
  units: number;
  /** Confirmed-linked capsules, kept out of `units`. See `podSql`. */
  pods: number;
  /** Quantity printed on the lines nobody has confirmed yet. */
  openQty: number;
  /** How many lines that is, so "0 linked" never reads as "0 sent". */
  openLines: number;
  money: number;
  /* Where the document is, so a row can open it. A count answered "is there
     one?" and nothing else, which left every figure on the tab unopenable.
     A link rather than an id because a deal's proof lives in one of two
     places — see `consignmentTally`. */
  fileHref: string | null;
};

/**
 * One side of the book, counted twice: units, and capsules beside them.
 *
 * **Pods are never added to units.** The rule and the reason are written out in
 * `consignment-skus.ts`; the short version is that one box of loose pods is 500
 * and a coffee machine is 1, so a single total is a capsule count wearing a
 * machine count's label.
 *
 * `open` is what is printed on the lines nobody has confirmed yet, and it is a
 * count of its own rather than a subtraction. It used to be the document's own
 * total less the linked total, which was already loose and became nonsense the
 * day pods were multiplied on the way in: 45 containers link as 450 capsules,
 * so "printed less linked" went negative and the screen reported hundreds of
 * unlinked units on a document with none.
 */
export type Side = {
  units: number;
  pods: number;
  /** Quantity printed on the lines nobody has confirmed yet. */
  openQty: number;
  openLines: number;
};

export type Tally = {
  seller: { id: number; name: string } | null;
  provider: { id: number; name: string } | null;
  placed: Side;
  /* `null` means **not known**, never zero. Sold reaches a provider only
     through a report line matched to a placement line; with none matched,
     one provider's sold figure has no answer, and 0 would be an answer. */
  sold: { units: number | null; pods: number | null; openQty: number; openLines: number };
  /** Units they are still holding, and capsules, kept apart. */
  stillOut: number | null;
  podsStillOut: number | null;
  baseCost: number;
  gross: number;
  refunds: number;
  paid: number;
  /** v77 — what we have wired out to the people who are in on deals. */
  paidOut: number;
  deals: TallyDoc[];
  settlements: TallyDoc[];
  payments: TallyDoc[];
  outgoing: TallyDoc[];
};

/**
 * The counterparty this tab is about.
 *
 * There is one, and the owner does not expect that to change: *"the only seller
 * is really VIP Liquidations... the seller's never gonna change."* So it is not
 * a control on the screen, and it is not a constant in the code either — it is
 * whoever has actually taken goods, which stays right if a second one ever
 * appears and never invents one if the table is empty.
 */
export async function consignmentSeller(): Promise<{ id: number; name: string } | null> {
  const conn = await db();
  /* scope-ok: sellers are buyers, and a client belongs to no one building. */
  return (await conn.get<{ id: number; name: string }>(
    `SELECT b.id, b.name FROM buyers b
      WHERE EXISTS (SELECT 1 FROM consignment_placements p WHERE p.seller_id = b.id)
      ORDER BY (SELECT COUNT(*) FROM consignment_placements p WHERE p.seller_id = b.id) DESC, b.name
      LIMIT 1`
  )) ?? null;
}

/**
 * One counterparty's book, optionally narrowed to one provider's goods.
 *
 * `providerId` 0 is every provider, the same `COALESCE(NULLIF(?,0), col)` token
 * the warehouse scope uses — one parameter, one shape, no second query.
 *
 * **Only deals carry a provider.** A settlement says what sold and a wire says
 * what arrived; neither names whose goods they were. So those two are the whole
 * book whatever is selected, and the screen says so rather than dividing a
 * number it cannot divide.
 */
export async function consignmentTally(
  scope: number, sellerId: number, providerId = 0
): Promise<Tally> {
  const conn = await db();
  /* "Nobody has confirmed a model for this line yet", written once for each
     side and used by both the per-document counts and nothing else. */
  const openPlacedLine = `NOT EXISTS (SELECT 1 FROM consignment_line_sku ls
                                       WHERE ls.side = 'placed' AND ls.line_id = l.id
                                         AND ls.confirmed_at IS NOT NULL)
                          AND ${droppedSql("l", "placed")}`;
  const openSoldLine = `NOT EXISTS (SELECT 1 FROM consignment_line_sku ls
                                      WHERE ls.side = 'sold' AND ls.line_id = l.id
                                        AND ls.confirmed_at IS NOT NULL)
                        AND ${droppedSql("l", "sold")}`;
  /* A line the document lists that is not consignment goods stops counting as
     goods. `money` deliberately still reads every line: that figure is the
     document's own total and a tab that disagreed with the paper somebody is
     holding would be the worse bug. */
  const livePlaced = droppedSql("l", "placed");
  const liveSold = droppedSql("l", "sold");

  const seller = (await conn.get<{ id: number; name: string }>(
    "SELECT id, name FROM buyers WHERE id = ?", [sellerId]
  )) ?? null;
  const provider = providerId
    ? (await conn.get<{ id: number; name: string }>(
        "SELECT id, name FROM consignment_providers WHERE id = ?", [providerId]
      )) ?? null
    : null;

  const deals = await conn.all<TallyDoc>(
    `SELECT p.id, p.placed_on AS date,
            COALESCE(p.order_number, 'Deal ' || p.id) AS label,
            /* **The linked quantity, not the quantity printed on the deal.**
               Owner, 2 Sep 2026: *"I want the units placed to go off of the
               quantity of units that are linked. If it's unlinked, it doesn't
               count."* A line nobody has confirmed against a model says nothing
               about what we placed, so it contributes nothing. unitsRaw below
               keeps what the document said, so a figure of 0 can be read as
               "nothing linked yet" rather than "nothing was sent". */
            /* **Units and capsules, apart.** One CASE per figure over the same
               join, rather than two subqueries that could drift. */
            COALESCE((SELECT SUM(CASE WHEN ${podSql("sk")} THEN 0 ELSE ls.qty END)
                        FROM consignment_placement_lines l
                        JOIN consignment_line_sku ls ON ls.side = 'placed' AND ls.line_id = l.id
                        JOIN consignment_skus sk ON sk.id = ls.sku_id
                       WHERE l.placement_id = p.id AND ls.confirmed_at IS NOT NULL
                         AND ${livePlaced}), 0) AS units,
            COALESCE((SELECT SUM(CASE WHEN ${podSql("sk")} THEN ls.qty ELSE 0 END)
                        FROM consignment_placement_lines l
                        JOIN consignment_line_sku ls ON ls.side = 'placed' AND ls.line_id = l.id
                        JOIN consignment_skus sk ON sk.id = ls.sku_id
                       WHERE l.placement_id = p.id AND ls.confirmed_at IS NOT NULL
                         AND ${livePlaced}), 0) AS pods,
            /* What is still to be read, counted on the lines themselves. Not
               the document total less the linked total: a pod line links as
               ten or five hundred times its own number, so that subtraction
               reports unlinked quantity on a fully linked document. */
            COALESCE((SELECT SUM(l.qty) FROM consignment_placement_lines l
                       WHERE l.placement_id = p.id AND ${openPlacedLine}), 0) AS "openQty",
            COALESCE((SELECT COUNT(l.id) FROM consignment_placement_lines l
                       WHERE l.placement_id = p.id AND ${openPlacedLine}), 0) AS "openLines",
            COALESCE((SELECT SUM(l.qty * l.cost) FROM consignment_placement_lines l WHERE l.placement_id = p.id), 0) AS money,
            /* A deal's proof is in one of two places, and it is the same
               document either way.

               An uploaded original wins: that is the signed agreement. Failing
               that, a deal imported from a client sale already HAS a document —
               the sale generated one — and the import never carried it across,
               so the tab said "no PDF" about paperwork that existed. It is not
               copied into consignment_files: the row already exists, and two
               rows for one document is two things to keep in step. It is read
               through the sale, which also means regenerating the sale document
               changes what this opens, with nothing to sync. */
            COALESCE(
              (SELECT '/api/consignment-files/' || CAST(MIN(f.id) AS TEXT)
                 FROM consignment_files f WHERE f.placement_id = p.id),
              (SELECT '/api/sale-document/' || CAST(MIN(f.bulk_move_id) AS TEXT)
                 FROM invoice_files f JOIN bulk_moves m ON m.id = f.bulk_move_id
                WHERE f.generated = 1 AND f.archived_at IS NULL
                  AND m.buyer_id = p.bulk_move_buyer_id
                  AND m.performed_at = p.bulk_move_at)
            ) AS "fileHref"
       FROM consignment_placements p
      WHERE p.seller_id = ?
        AND p.provider_id = COALESCE(NULLIF(?,0), p.provider_id)
        AND ${wh("p")}
      /* **Upload order, not document date.** Owner, 6 Sep 2026: *"For some
         reason the pseudo deal is right in between the nine and ten. It makes
         no sense — they are uploaded in order."* Right: the pseudo invoice was
         raised after #11 but dated 24 August, so sorting by placed_on filed
         it between #009 and #010 and the column stopped reading as a sequence.
         The id is the order they arrived in, which is what the eye is
         following. */
      ORDER BY p.id DESC`,
    [sellerId, providerId, scope]
  );

  const settlements = await conn.all<TallyDoc & { refunds: number; dateEnd: string | null }>(
    /* The label is built below, not here. A period is two dates and reads as
       one, which is a formatting job: SQL can only concatenate them, and
       "2026-08-20 to 2026-08-24" then pushed the row's own link off the tab. */
    `SELECT r.id, r.period_start AS date, r.period_end AS "dateEnd", '' AS label,
            /* Confirmed links only, the same rule as the deals above. */
            COALESCE((SELECT SUM(CASE WHEN ${podSql("sk")} THEN 0 ELSE ls.qty END)
                        FROM consignment_report_lines l
                        JOIN consignment_line_sku ls ON ls.side = 'sold' AND ls.line_id = l.id
                        JOIN consignment_skus sk ON sk.id = ls.sku_id
                       WHERE l.report_id = r.id AND ls.confirmed_at IS NOT NULL
                         AND ${liveSold}), 0) AS units,
            COALESCE((SELECT SUM(CASE WHEN ${podSql("sk")} THEN ls.qty ELSE 0 END)
                        FROM consignment_report_lines l
                        JOIN consignment_line_sku ls ON ls.side = 'sold' AND ls.line_id = l.id
                        JOIN consignment_skus sk ON sk.id = ls.sku_id
                       WHERE l.report_id = r.id AND ls.confirmed_at IS NOT NULL
                         AND ${liveSold}), 0) AS pods,
            COALESCE((SELECT SUM(l.qty_sold) FROM consignment_report_lines l
                       WHERE l.report_id = r.id AND ${openSoldLine}), 0) AS "openQty",
            COALESCE((SELECT COUNT(l.id) FROM consignment_report_lines l
                       WHERE l.report_id = r.id AND ${openSoldLine}), 0) AS "openLines",
            COALESCE((SELECT SUM(l.qty_sold * l.avg_price) FROM consignment_report_lines l WHERE l.report_id = r.id), 0) AS money,
            COALESCE(r.refunds, 0) AS refunds,
            (SELECT '/api/consignment-files/' || CAST(MIN(f.id) AS TEXT)
               FROM consignment_files f WHERE f.report_id = r.id) AS "fileHref"
       FROM consignment_reports r
      WHERE r.seller_id = ? AND ${wh("r")}
      ORDER BY r.period_start DESC, r.id DESC`,
    [sellerId, scope]
  );

  for (const r of settlements) r.label = dateRange(r.date, r.dateEnd);

  const payments = await conn.all<TallyDoc>(
    `SELECT w.id, w.wired_on AS date,
            COALESCE(w.confirmation_no, 'Payment ' || w.id) AS label,
            0 AS units, 0 AS pods, 0 AS "openQty", 0 AS "openLines", w.amount AS money,
            (SELECT '/api/consignment-files/' || CAST(MIN(f.id) AS TEXT)
               FROM consignment_files f WHERE f.wire_id = w.id) AS "fileHref"
       FROM consignment_wires w
      WHERE w.seller_id = ? AND w.direction = 'in' AND ${wh("w")}
      ORDER BY w.wired_on DESC, w.id DESC`,
    [sellerId, scope]
  );


  /* **The fourth column: money going the other way.**
     Owner, 3 Sep 2026: *"There is a fourth part which is us wiring the people
     who are in on deals... outgoing payments of people that we wired that are
     part of deals."*

     It is a column and not a footnote because the four together are the whole
     reckoning: goods out, goods sold, money in, money out. Three of them said
     what the counterparty owed us and nothing said what we owed anybody.

     Labelled by who it went to, because that is the question — a confirmation
     number identifies a payment but does not say whose it was. */
  const outgoing = await conn.all<TallyDoc>(
    `SELECT w.id, w.wired_on AS date,
            COALESCE(pr.name, 'Payment ' || w.id) AS label,
            0 AS units, 0 AS pods, 0 AS "openQty", 0 AS "openLines", w.amount AS money,
            (SELECT '/api/consignment-files/' || CAST(MIN(f.id) AS TEXT)
               FROM consignment_files f WHERE f.wire_id = w.id) AS "fileHref"
       FROM consignment_wires w
       LEFT JOIN consignment_providers pr ON pr.id = w.provider_id
      WHERE w.direction = 'out' AND ${wh("w")}
        AND (? = 0 OR w.provider_id = ?)
      ORDER BY w.wired_on DESC, w.id DESC`,
    [scope, providerId, providerId]
  );

  const sum = <K extends keyof TallyDoc>(xs: TallyDoc[], k: K) =>
    xs.reduce((a, x) => a + Number(x[k] ?? 0), 0);
  const side = (xs: TallyDoc[]): Side => ({
    units: sum(xs, "units"),
    pods: sum(xs, "pods"),
    openQty: sum(xs, "openQty"),
    openLines: sum(xs, "openLines"),
  });
  const placed = side(deals);
  const soldSide = side(settlements);

  /* Sold, for the provider that was asked about.
     Across the whole book it is simply what the settlements say. Narrowed to
     one provider it has to travel report line -> placement line -> placement,
     and that first hop is a human match that has not been made for any line
     yet. So the honest answer is `null`, which the screen prints as "not known
     yet". Printing 0 against a provider whose goods plainly sold is not a
     smaller version of the truth, it is a different claim. The day the lines
     are matched this starts answering on its own. */
  let soldUnits: number | null = soldSide.units;
  let soldPods: number | null = soldSide.pods;
  if (providerId) {
    /* Counted off the confirmed model link, the same source and the same pod
       rule as the whole-book figures above. It used to sum the report line's
       own `qty_sold`, which is the container count: the day this path wakes up
       it would have printed 45 where the book prints 450, and mixed capsules
       back into units besides. */
    const matched = await conn.get<{ lines: number; units: number; pods: number }>(
      `SELECT COUNT(rl.id) AS lines,
              COALESCE(SUM(CASE WHEN p.provider_id = ? AND NOT ${podSql("sk")} THEN ls.qty ELSE 0 END), 0) AS units,
              COALESCE(SUM(CASE WHEN p.provider_id = ? AND ${podSql("sk")} THEN ls.qty ELSE 0 END), 0) AS pods
         FROM consignment_report_lines rl
         JOIN consignment_reports r ON r.id = rl.report_id
         JOIN consignment_line_sku ls ON ls.side = 'sold' AND ls.line_id = rl.id
                                     AND ls.confirmed_at IS NOT NULL
         JOIN consignment_skus sk ON sk.id = ls.sku_id
         LEFT JOIN consignment_placement_lines pl ON pl.id = rl.placement_line_id
         LEFT JOIN consignment_placements p ON p.id = pl.placement_id
        WHERE rl.placement_line_id IS NOT NULL AND r.seller_id = ? AND ${wh("r")}`,
      [providerId, providerId, sellerId, scope]
    );
    const known = Number(matched?.lines ?? 0) > 0;
    soldUnits = known ? Number(matched?.units ?? 0) : null;
    soldPods = known ? Number(matched?.pods ?? 0) : null;
  }

  return {
    seller,
    provider,
    placed,
    sold: { units: soldUnits, pods: soldPods, openQty: soldSide.openQty, openLines: soldSide.openLines },
    /* What they are still holding. This is the number the whole tab exists for,
       and it is the one the owner checks: placed minus sold, lifetime. Twice,
       because a capsule and a machine are not the same thing to be still
       holding. */
    stillOut: soldUnits === null ? null : placed.units - soldUnits,
    podsStillOut: soldPods === null ? null : placed.pods - soldPods,
    baseCost: money(sum(deals, "money")),
    gross: money(sum(settlements, "money")),
    refunds: money(settlements.reduce((a, r) => a + Number(r.refunds ?? 0), 0)),
    paid: money(sum(payments, "money")),
    paidOut: money(sum(outgoing, "money")),
    deals, settlements, payments, outgoing,
  };
}

/** A refund stated on a settlement, with the deal it comes off. */
export type RefundLine = {
  id: number;
  report_id: number;
  deal_id: number | null;
  deal_name: string | null;
  sku: string | null;
  name: string;
  qty: number;
  amount: number;
  note: string | null;
};

/**
 * The refunds somebody has typed against a settlement.
 *
 * scope-ok: reached through its own settlement, which the caller has already
 * fetched under the building filter. A refund line has no warehouse of its own
 * because it is part of the document above it.
 */
export async function refundLines(reportId: number): Promise<RefundLine[]> {
  const conn = await db();
  return conn.all<RefundLine>(
    `SELECT rf.id, rf.report_id, rf.deal_id, d.name AS deal_name,
            rf.sku, rf.name, rf.qty, rf.amount, rf.note
       FROM consignment_refund_lines rf
       LEFT JOIN consignment_deals d ON d.id = rf.deal_id
      WHERE rf.report_id = ?
      ORDER BY rf.id`,
    [reportId]
  );
}

/** A model this settlement sold, and how many of it can still be refunded. */
export type RefundableModel = {
  skuId: number;
  sku: string;
  product: string;
  /** Units of that model this settlement counted sold. */
  sold: number;
  /** Units already taken off the provided side by this settlement. */
  refunded: number;
  /** What is left to refund: sold minus refunded. */
  remaining: number;
};

/**
 * What can still be marked refunded on one settlement.
 *
 * **A refund is units, not money.** Owner, 7 Sep 2026: *"I'm not trying to
 * deduct the money from the refund, because that money was never sent in a
 * wire — it was deducted before we received it, so the money is not a
 * variable."* The settlement already states its own net payout and the books
 * already agree with it. What is wrong is the count: a machine that came back
 * defective is still being counted as goods sitting with the seller.
 *
 * So this drives one control that deducts from the **provided** side only, and
 * it is grouped by model rather than by line — a settlement can price the same
 * model on two lines, and "how many Vertuo Next came back" has one answer, not
 * two.
 *
 * Confirmed links only: a line nobody has said is a model has no model to give
 * back, and the invoice it came off is found by that model.
 *
 * scope-ok: reached through its own settlement, which the caller fetched under
 * the building filter.
 */
export async function refundableModels(reportId: number): Promise<RefundableModel[]> {
  const conn = await db();
  const sold = await conn.all<{ skuId: number; sku: string; product: string; sold: number }>(
    `SELECT sk.id AS "skuId", sk.sku, sk.product, COALESCE(SUM(ls.qty), 0) AS sold
       FROM consignment_report_lines l
       JOIN consignment_line_sku ls
         ON ls.side = 'sold' AND ls.line_id = l.id AND ls.confirmed_at IS NOT NULL
       JOIN consignment_skus sk ON sk.id = ls.sku_id
      WHERE l.report_id = ? AND ${droppedSql("l", "sold")}
      GROUP BY sk.id, sk.sku, sk.product
      ORDER BY sk.sort_order, sk.id`,
    [reportId]
  );
  /* Already taken off by this settlement, so the control never offers the same
     units twice. Negative rows only: an ordinary invoice line is not a refund. */
  const done = new Map(
    (
      await conn.all<{ skuId: number; n: number }>(
        `SELECT ls.sku_id AS "skuId", COALESCE(SUM(-ls.qty), 0) AS n
           FROM consignment_placement_lines pl
           JOIN consignment_line_sku ls ON ls.side = 'placed' AND ls.line_id = pl.id
          WHERE pl.from_report_id = ? AND pl.qty < 0
          GROUP BY ls.sku_id`,
        [reportId]
      )
    ).map((r) => [Number(r.skuId), Number(r.n)])
  );
  return sold
    .map((r) => {
      const refunded = done.get(Number(r.skuId)) ?? 0;
      return {
        skuId: Number(r.skuId),
        sku: r.sku,
        product: r.product,
        sold: Number(r.sold),
        refunded,
        remaining: Number(r.sold) - refunded,
      };
    })
    .filter((r) => r.remaining > 0 || r.refunded > 0);
}

/** One refund raised by a settlement: units taken back off an invoice. */
export type SettlementRefund = {
  id: number;
  placement_id: number;
  order_number: string | null;
  name: string;
  sku: string | null;
  product: string | null;
  qty: number;
};

/**
 * The refunds one settlement has raised, read off the rows themselves.
 *
 * **Found by `from_report_id`, never by matching names.** The column exists to
 * say which settlement raised the deduction; matching on text would break the
 * first time a product was renamed, and would silently pair a refund with the
 * wrong invoice line when a model appears twice.
 *
 * scope-ok: reached through its own settlement, which the caller fetched under
 * the building filter.
 */
export async function settlementRefunds(reportId: number): Promise<SettlementRefund[]> {
  const conn = await db();
  return conn.all<SettlementRefund>(
    `SELECT pl.id, pl.placement_id, p.order_number, pl.name,
            sk.sku, sk.product, -pl.qty AS qty
       FROM consignment_placement_lines pl
       JOIN consignment_placements p ON p.id = pl.placement_id
       LEFT JOIN consignment_line_sku ls ON ls.side = 'placed' AND ls.line_id = pl.id
       LEFT JOIN consignment_skus sk ON sk.id = ls.sku_id
      WHERE pl.from_report_id = ? AND pl.qty < 0
      ORDER BY pl.id`,
    [reportId]
  );
}

/* ------------------------------------------------- one deal's own sales ----
 * **A settlement is one document; a deal is one supplier's share of it.**
 *
 * Owner, 8 Sep 2026: *"If we have three deals for different suppliers, and VIP
 * sends us a settlement of all three products, I want each deal to pull its own
 * product — so that we can send separate breakdowns and wires to the individual
 * suppliers."*
 *
 * That is already knowable and was simply never shown: every settlement line
 * carries the deal it came off, so one document splits cleanly along its own
 * lines. The 31 August settlement is $8,719 of which $6,960 is PSUDO's and
 * $1,759 is the coffee deal's, and until now the only way to see that was to
 * read the deal's total and take it on trust.
 *
 * **Read from the settlements, never stored.** A second copy of the same sale
 * would be a second answer to what a supplier is owed.
 * --------------------------------------------------------------------------- */

export type DealSaleLine = {
  reportId: number;
  reportedOn: string;
  name: string;
  sku: string | null;
  product: string | null;
  qty: number;
  price: number;
  gross: number;
  /** What the settlement itself said comes back to us, where it said. */
  supplier: number | null;
};

export type DealSalesDay = {
  day: string;
  reportId: number;
  lines: DealSaleLine[];
  qty: number;
  gross: number;
};

/**
 * Every sale attributed to one deal, newest day first, with its settlement.
 *
 * scope-ok: filtered through `consignment_reports.warehouse_id` in the COALESCE
 * form, the same as every other figure on the deal page.
 */
export async function dealSales(
  dealId: number,
  scope: number
): Promise<{ days: DealSalesDay[]; qty: number; gross: number; documents: number }> {
  const conn = await db();
  const rows = await conn.all<DealSaleLine & { day: string }>(
    `SELECT r.id AS "reportId", r.reported_on AS "reportedOn", r.reported_on AS day,
            l.name, sk.sku, sk.product,
            l.qty_sold AS qty, COALESCE(l.avg_price, 0) AS price,
            COALESCE(l.qty_sold * l.avg_price, 0) AS gross,
            l.supplier_amount AS supplier
       FROM consignment_report_lines l
       JOIN consignment_reports r ON r.id = l.report_id
       LEFT JOIN consignment_line_sku ls
         ON ls.side = 'sold' AND ls.line_id = l.id AND ls.confirmed_at IS NOT NULL
       LEFT JOIN consignment_skus sk ON sk.id = ls.sku_id
      WHERE l.deal_id = ?
        AND r.warehouse_id = COALESCE(NULLIF(?,0), r.warehouse_id)
        AND ${droppedSql("l", "sold")}
      ORDER BY r.reported_on DESC, r.id DESC, l.sort_order, l.id`,
    [dealId, scope]
  );

  const byDay = new Map<string, DealSalesDay>();
  for (const r of rows) {
    const key = `${String(r.day).slice(0, 10)}|${r.reportId}`;
    const day = byDay.get(key) ?? {
      day: String(r.day).slice(0, 10),
      reportId: Number(r.reportId),
      lines: [],
      qty: 0,
      gross: 0,
    };
    day.lines.push({ ...r, qty: Number(r.qty), price: Number(r.price), gross: Number(r.gross),
      supplier: r.supplier === null ? null : Number(r.supplier) });
    day.qty += Number(r.qty);
    day.gross += Number(r.gross);
    byDay.set(key, day);
  }
  const days = [...byDay.values()];
  return {
    days,
    qty: days.reduce((a, d) => a + d.qty, 0),
    gross: days.reduce((a, d) => a + d.gross, 0),
    documents: days.length,
  };
}
