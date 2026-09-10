/* The master model list, and the two links that hang off it.
 *
 *     OUR INVOICE  ---->  consignment_skus  <----  THEIR SALES BREAKDOWN
 *
 * Neither side ever points at the other. That is the whole design, and it is
 * the third attempt at this problem. The first pointed a settlement line at a
 * deal line and needed an identifier the two sides do not share; 0 of 199 lines
 * were ever linked. The second grouped product names into families by score; it
 * worked, and nobody trusted it, because nobody had chosen the groups.
 *
 * We write "DeLonghi Dedica Deluxe". They write "De Longhi Dedica DeLuxe
 * Espresso Machine" (with an apostrophe). They have used eleven different names
 * for one Vertuo Pop.
 * No string match will ever close that gap, so nothing here tries: a person
 * chooses, once per line, and the choice is remembered by name so the next
 * document arrives mostly answered.
 *
 * scope-ok: the SKU list is one vocabulary for the company and is deliberately
 * not per building. Everything that reads the lines of a document joins up to
 * `consignment_placements` / `consignment_reports` and filters those with the
 * COALESCE(NULLIF(?,0), warehouse_id) form.
 */

import type { Conn } from "./db";
import { db, nowIso } from "./db";

export type LinkSide = "placed" | "sold";

/**
 * One entry in the model dropdown.
 *
 * Declared here rather than in the client component because the server builds
 * the list, and a type is not something a page should have to reach into a
 * `"use client"` module to borrow.
 */
export type SkuOption = {
  id: number;
  sku: string;
  product: string;
  category: string | null;
  active: number;
};

export type Sku = {
  id: number;
  sku: string;
  product: string;
  category: string | null;
  notes: string | null;
  active: number;
  sort_order: number;
  created_at: string;
};

/**
 * Lowercase, alphanumerics only.
 *
 * This is the only comparison in the feature, and it is exact after
 * normalising. An apostrophe, a double space and a capital are all the same key;
 * `Dedica Deluxe` and `Dedica Arte` are not, and no score will ever make them
 * look close enough to guess with. Anything fuzzier was tried and thrown out.
 */
export function nameKey(raw: string | null | undefined): string {
  return String(raw ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

/* --------------------------------------------------------------- pods ----
 * A capsule is not a unit, and the two must never be added together.
 *
 * Owner, 2 Sep 2026: *"it shouldn't be mixed in with the other units sold in
 * the consignment tab. It should be a separate number. It's adding up the item
 * numbers too much."*
 *
 * He is right, and the size of it is the point. A settlement line reading "45 x
 * 10 CT Vertuo Pods" is 450 capsules, and one box of loose pods is 500 on its
 * own. Against a book of coffee machines counted in ones and twos, pods do not
 * tilt the unit total, they ARE the unit total: 12,680 of the capsules sold
 * against a few hundred machines. "Still out" then answers a question nobody
 * asked, and the machines it was built to track disappear inside it.
 *
 * So every figure that counts what was placed, sold or is still out comes back
 * twice: units, and capsules beside them. Never one number.
 *
 * **The heading is the rule.** A model is counted in capsules when it sits
 * under the owner's own `PODS` heading, which is where `VERTPOD` and `OLPOD`
 * already are and where he puts a pod when he adds one. There is no second flag
 * to set and nothing to keep in step: the list says what a thing is, and this
 * reads the list. Moving a row out of `PODS` moves its quantity into units on
 * every screen, which is the behaviour somebody renaming a heading means.
 *
 * The model list marks the rows this catches, so the coupling is visible on the
 * screen where a heading gets changed rather than only here.
 * ------------------------------------------------------------------------ */

/** The owner's heading for the models counted in capsules. */
export const POD_CATEGORY = "PODS";

/** Whether a model's quantities are capsules. Case and spacing do not matter. */
export function isPodCategory(category: string | null | undefined): boolean {
  return String(category ?? "").trim().toUpperCase() === POD_CATEGORY;
}

/**
 * The same test in SQL, against an alias of `consignment_skus`.
 *
 * Written once so a query cannot disagree with `isPodCategory`. It interpolates
 * no caller input: `POD_CATEGORY` is a constant in this file.
 */
export function podSql(alias: string): string {
  return `UPPER(TRIM(COALESCE(${alias}.category, ''))) = '${POD_CATEGORY}'`;
}

/* ---------------------------------------------------- dropped lines ------
 * A line the document lists that is not consignment goods.
 *
 * Replacement parts, a warranty swap, a box sent to make somebody whole. They
 * arrive on the same invoice as the goods and they are not goods, so counting
 * them says we placed twenty machines when we placed nothing.
 *
 * **The line is never deleted.** The invoice still says what it says and the
 * PDF is still beside it on screen. What a drop changes is that nothing counts
 * the line: not units placed, not the linked denominator, not a model total.
 *
 * This is the `scans.bookkeeping` problem in another corner of the app, and it
 * went wrong there by being fixed one query at a time from memory. So there is
 * exactly one fragment, and every query that counts lines pastes it in.
 * ------------------------------------------------------------------------ */

/**
 * `NOT EXISTS (…)` against an alias of a document LINE table.
 *
 * `side` is checked against the two literals rather than interpolated blind:
 * it reaches here from a route segment.
 */
export function droppedSql(alias: string, side: LinkSide): string {
  const s = side === "placed" ? "placed" : "sold";
  return `NOT EXISTS (SELECT 1 FROM consignment_line_dropped d
                       WHERE d.side = '${s}' AND d.line_id = ${alias}.id)`;
}

export type DroppedLine = {
  lineId: number;
  text: string;
  docQty: number;
  reason: string;
  droppedAt: string;
  droppedBy: string | null;
};

/** What has been dropped from one document, for the list under the lines. */
export async function droppedLines(side: LinkSide, docId: number): Promise<DroppedLine[]> {
  const conn = await db();
  const lineTable = side === "placed" ? "consignment_placement_lines" : "consignment_report_lines";
  const parent = side === "placed" ? "placement_id" : "report_id";
  const qty = side === "placed" ? "l.qty" : "l.qty_sold";
  const rows = await conn.all<{
    line_id: number; name: string | null; sku: string | null; qty: number;
    reason: string; dropped_at: string; dropped_by_name: string | null;
  }>(
    /* scope-ok: one document, already resolved and scope-checked by linkDoc. */
    `SELECT d.line_id, l.name, l.sku, ${qty} AS qty, d.reason, d.dropped_at,
            e.name AS dropped_by_name
       FROM consignment_line_dropped d
       JOIN ${lineTable} l ON l.id = d.line_id
       LEFT JOIN employees e ON e.id = d.dropped_by
      WHERE d.side = ? AND l.${parent} = ?
      ORDER BY l.sort_order, l.id`,
    [side, docId]
  );
  return rows.map((r) => ({
    lineId: Number(r.line_id),
    text: r.name || r.sku || `Line ${r.line_id}`,
    docQty: Number(r.qty),
    reason: r.reason,
    droppedAt: r.dropped_at,
    droppedBy: r.dropped_by_name,
  }));
}

/**
 * Drop one line, with a reason.
 *
 * The reason is required by the schema and by this function. A line that
 * disappeared from every total with nothing attached is one nobody can defend
 * when the figure is questioned a year later.
 */
export async function dropLine(
  c: Conn, side: LinkSide, lineId: number, reason: string, by: number
): Promise<void> {
  const text = reason.trim();
  if (!text) throw new Error("a dropped line needs a reason");
  await c.run(
    `INSERT INTO consignment_line_dropped (side, line_id, reason, dropped_by, dropped_at)
     VALUES (?, ?, ?, ?, ?)`,
    [side, lineId, text, by, nowIso()]
  );
}

/** Put a dropped line back among the goods. */
export async function restoreLine(c: Conn, side: LinkSide, lineId: number): Promise<void> {
  await c.run("DELETE FROM consignment_line_dropped WHERE side = ? AND line_id = ?", [side, lineId]);
}

/**
 * Lines that arrived on this order and now sit on another.
 *
 * **The document still lists them.** A pod line moved to the pods deal is gone
 * from this order's lines but not from the paper somebody is holding next to
 * the screen, and a screen that is quietly short of the PDF is the thing this
 * whole linking exercise exists to avoid. So the order says what left it and
 * where it went.
 */
export async function movedAwayLines(
  side: LinkSide,
  docId: number
): Promise<{ n: number; qty: number; to: string | null }> {
  if (side !== "placed") return { n: 0, qty: 0, to: null };
  const conn = await db();
  /* scope-ok: one document, already resolved and scope-checked by linkDoc. */
  const row = await conn.get<{ n: number; qty: number; to: string | null }>(
    `SELECT COUNT(l.id) AS n, COALESCE(SUM(l.qty), 0) AS qty,
            MAX(p.order_number) AS "to"
       FROM consignment_placement_lines l
       JOIN consignment_placements p ON p.id = l.placement_id
      WHERE l.moved_from_placement_id = ?`,
    [docId]
  );
  return { n: Number(row?.n ?? 0), qty: Number(row?.qty ?? 0), to: row?.to ?? null };
}

/* ------------------------------------------------------------ the list ---- */

export async function listSkus(includeRetired = true): Promise<Sku[]> {
  const conn = await db();
  return conn.all<Sku>(
    `SELECT id, sku, product, category, notes, active, sort_order, created_at
       FROM consignment_skus
      ${includeRetired ? "" : "WHERE active = 1"}
      ORDER BY active DESC, sort_order, id`
  );
}

/**
 * The list, with each code checked against the models we actually carry.
 *
 * **This is what "model standardization" means in practice.** The codes on the
 * sheet the owner keeps are our own model numbers, and our manifests print that
 * number on every line, so a code that IS a model is the join that makes a deal
 * identify itself. A code that is not tells you something worth knowing: either
 * it is a consumable or an oddment with no model of its own, which is fine and
 * expected for pods and for RANDOM, or it is a shorthand somebody invented and
 * the real model number is different.
 *
 * The catalog name is shown beside it rather than replacing anything. The two
 * lists are allowed to word a product differently; what has to agree is the
 * code.
 *
 * scope-ok: `catalog` is shared by design, one list of models for the company.
 */
export type SkuWithModel = Sku & {
  /** The name the catalog gives this model, when the code is one. */
  model_name: string | null;
};

export async function listSkusWithModels(): Promise<SkuWithModel[]> {
  const conn = await db();
  return conn.all<SkuWithModel>(
    `SELECT s.id, s.sku, s.product, s.category, s.notes, s.active, s.sort_order, s.created_at,
            c.item_name AS model_name
       FROM consignment_skus s
       LEFT JOIN catalog c ON UPPER(TRIM(c.model_number)) = UPPER(TRIM(s.sku))
      ORDER BY s.active DESC, s.sort_order, s.id`
  );
}

/** What a dropdown offers. Retired rows are gone from here and nowhere else. */
export async function activeSkus(): Promise<Sku[]> {
  return listSkus(false);
}

export async function insertSku(
  c: Conn,
  row: {
    sku: string;
    product: string;
    category: string | null;
    notes: string | null;
    sortOrder: number;
    createdBy: number;
    createdAt: string;
  }
): Promise<void> {
  await c.run(
    `INSERT INTO consignment_skus (sku, product, category, notes, active, sort_order, created_by, created_at)
     VALUES (?, ?, ?, ?, 1, ?, ?, ?)`,
    [row.sku, row.product, row.category, row.notes, row.sortOrder, row.createdBy, row.createdAt]
  );
}

export async function nextSkuSortOrder(): Promise<number> {
  const conn = await db();
  const row = await conn.get<{ n: number }>(
    "SELECT COALESCE(MAX(sort_order), 0) + 10 AS n FROM consignment_skus"
  );
  return Number(row?.n ?? 10);
}

/* ------------------------------------------------------- one document ---- */

export type LinkDoc = {
  side: LinkSide;
  id: number;
  /** "VIP ORDER #009", or the period a settlement covers. */
  title: string;
  subtitle: string;
  sellerName: string;
  /** Every PDF filed against this document, newest last. */
  files: { id: number; label: string; href: string }[];
};

export type LinkLine = {
  id: number;
  /** Exactly as the document wrote it. Never edited, never normalised. */
  text: string;
  /** The SKU and model number the document carried, where it carried any. */
  detail: string | null;
  /**
   * Those same identifiers, unjoined, for the exact-code lookup.
   *
   * Our own manifests print the model number on every line, and the model list
   * is keyed on that same number, so our side identifies itself. VIP prints
   * nothing of the kind, which is why their side stays a reading job.
   */
  codes: string[];
  /** The quantity the DOCUMENT states, which is not the quantity of the SKU. */
  docQty: number;
  each: number | null;
};

export type LinkState = {
  /** Set when a person has linked this line, confirmed or not. */
  skuId: number | null;
  qty: number | null;
  confirmedAt: string | null;
  confirmedBy: string | null;
  /**
   * Where a pre-selection came from when nothing is stored yet.
   *
   * **Never a guess, and there are exactly two sources.**
   *
   * `code` — the line prints an identifier that IS one of the model codes.
   * Our own manifests carry the model number on every line and the model list
   * is keyed on that same number, so our side identifies itself. This is an
   * equality between two identifiers, not a resemblance between two names.
   *
   * `name` — the most recent CONFIRMED link on a line whose name normalises to
   * the same key, on this same side. Somebody already read this exact wording
   * and said what it was.
   *
   * Nothing else pre-selects anything. A title VIP has never used before opens
   * an empty dropdown, which is the right answer rather than a wrong one, and
   * there is no similarity score anywhere in this file.
   */
  suggested: {
    skuId: number;
    qty: number;
    fromDocQty: number;
    source: "code" | "name";
    /** Set for `name`. What the matched identifier was, for `code`. */
    from: string;
  } | null;
};

/**
 * The document being linked, whichever side it is.
 *
 * One shape for both sides so the page is one page. A deal and a settlement are
 * different documents about the same goods, and the job of reading one against
 * a PDF is identical.
 */
export async function linkDoc(side: LinkSide, id: number, scope: number): Promise<LinkDoc | null> {
  const conn = await db();
  if (side === "placed") {
    const row = await conn.get<{
      id: number; seller_name: string; placed_on: string; order_number: string | null;
      bulk_move_buyer_id: number | null; bulk_move_at: string | null;
    }>(
      `SELECT p.id, b.name AS seller_name, p.placed_on, p.order_number,
              p.bulk_move_buyer_id, p.bulk_move_at
         FROM consignment_placements p
         JOIN buyers b ON b.id = p.seller_id
        WHERE p.id = ?
          AND p.warehouse_id = COALESCE(NULLIF(?,0), p.warehouse_id)`,
      [id, scope]
    );
    if (!row) return null;
    const files = await conn.all<{ id: number; filename: string; doc_type: string }>(
      /* Filed order, which is upload order. consignment_files has no
         sort_order of its own: only the LINE tables carry one. */
      `SELECT id, filename, doc_type FROM consignment_files
        WHERE placement_id = ? ORDER BY id`,
      [id]
    );
    const out: LinkDoc["files"] = files.map((f) => ({
      id: f.id,
      label: f.filename,
      href: `/api/consignment-files/${f.id}`,
    }));
    /* A deal imported from a client sale already HAS its document: Clients
       generated the agreement and the import never copied it across. Read
       where it lies rather than filed twice, the same way the home tab does.

       **Only when nothing was uploaded.** Owner, 2 Sep 2026: *"there's two PDFs
       that are the same. I don't know what the purpose of that is."* He is
       right: the file somebody filed against the deal IS the agreement that
       went to the seller, so showing our generated copy beside it is the same
       document twice with two names. The uploaded original wins; the generated
       one is what you get when there is no original. */
    if (out.length === 0 && row.bulk_move_buyer_id && row.bulk_move_at) {
      const lot = await conn.get<{ anchor_id: number; filename: string }>(
        /* scope-ok: one grouped sale, named by the pair Clients groups on. */
        `SELECT MIN(f.bulk_move_id) AS anchor_id, MIN(f.filename) AS filename
           FROM invoice_files f
           JOIN bulk_moves m ON m.id = f.bulk_move_id
          WHERE f.generated = 1 AND f.archived_at IS NULL
            AND m.buyer_id = ? AND m.performed_at = ?`,
        [row.bulk_move_buyer_id, row.bulk_move_at]
      );
      if (lot?.anchor_id) {
        out.push({
          id: -Number(lot.anchor_id),
          label: lot.filename || "Sale agreement",
          href: `/api/sale-document/${lot.anchor_id}`,
        });
      }
    }
    return {
      side,
      id: row.id,
      title: row.order_number?.trim() || `Deal ${row.id}`,
      subtitle: `Placed ${row.placed_on}`,
      sellerName: row.seller_name,
      files: out,
    };
  }

  const row = await conn.get<{
    id: number; seller_name: string; reported_on: string;
    period_start: string | null; period_end: string | null;
  }>(
    `SELECT r.id, b.name AS seller_name, r.reported_on, r.period_start, r.period_end
       FROM consignment_reports r
       JOIN buyers b ON b.id = r.seller_id
      WHERE r.id = ?
        AND r.warehouse_id = COALESCE(NULLIF(?,0), r.warehouse_id)`,
    [id, scope]
  );
  if (!row) return null;
  const files = await conn.all<{ id: number; filename: string }>(
    "SELECT id, filename FROM consignment_files WHERE report_id = ? ORDER BY id",
    [id]
  );
  const period =
    row.period_start && row.period_end && row.period_end !== row.period_start
      ? `${row.period_start} to ${row.period_end}`
      : row.period_start || row.reported_on;
  return {
    side,
    id: row.id,
    title: `Settlement ${period}`,
    subtitle: `Reported ${row.reported_on}`,
    sellerName: row.seller_name,
    files: files.map((f) => ({
      id: f.id,
      label: f.filename,
      href: `/api/consignment-files/${f.id}`,
    })),
  };
}

/** Every line of one document, in the order the document listed them. */
export async function linkLines(side: LinkSide, id: number): Promise<LinkLine[]> {
  const conn = await db();
  if (side === "placed") {
    const rows = await conn.all<{
      id: number; name: string; sku: string | null; model_number: string | null;
      qty: number; cost: number | null;
    }>(
      /* scope-ok: one document, already resolved and scope-checked by linkDoc. */
      `SELECT id, name, sku, model_number, qty, cost
         FROM consignment_placement_lines l
        WHERE placement_id = ? AND ${droppedSql("l", "placed")}
        ORDER BY sort_order, id`,
      [id]
    );
    return rows.map((r) => {
      /* Model number first. It is the bare code the model list is keyed on,
         where `sku` is our own prefixed variant of it. */
      const codes = [r.model_number, r.sku].filter((x): x is string => Boolean(x && x.trim()));
      return {
        id: r.id,
        text: r.name,
        detail: [r.sku, r.model_number].filter((x) => x && x.trim()).join(" · ") || null,
        codes,
        docQty: Number(r.qty),
        each: r.cost == null ? null : Number(r.cost),
      };
    });
  }
  const rows = await conn.all<{
    id: number; name: string | null; sku: string | null; qty_sold: number; avg_price: number | null;
  }>(
    /* scope-ok: one document, already resolved and scope-checked by linkDoc. */
    `SELECT id, name, sku, qty_sold, avg_price
       FROM consignment_report_lines l
      WHERE report_id = ? AND ${droppedSql("l", "sold")}
      ORDER BY sort_order, id`,
    [id]
  );
  return rows.map((r) => ({
    id: r.id,
    text: r.name || r.sku || `Line ${r.id}`,
    detail: r.sku && r.sku.trim() ? r.sku : null,
    /* Almost always empty. VIP prints no code of ours on anything, which is
       the whole reason their side is read by a person. */
    codes: r.sku && r.sku.trim() ? [r.sku] : [],
    docQty: Number(r.qty_sold),
    each: r.avg_price == null ? null : Number(r.avg_price),
  }));
}

/** What is already stored against a set of lines. */
async function storedLinks(
  side: LinkSide,
  lineIds: number[]
): Promise<Map<number, { skuId: number; qty: number; confirmedAt: string | null; confirmedBy: string | null }>> {
  const out = new Map<number, { skuId: number; qty: number; confirmedAt: string | null; confirmedBy: string | null }>();
  if (!lineIds.length) return out;
  const conn = await db();
  const holes = lineIds.map(() => "?").join(",");
  const rows = await conn.all<{
    line_id: number; sku_id: number; qty: number; confirmed_at: string | null; confirmed_by_name: string | null;
  }>(
    /* scope-ok: the lines were resolved from one document that linkDoc already
       checked against the building scope. */
    `SELECT ls.line_id, ls.sku_id, ls.qty, ls.confirmed_at, e.name AS confirmed_by_name
       FROM consignment_line_sku ls
       LEFT JOIN employees e ON e.id = ls.confirmed_by
      WHERE ls.side = ? AND ls.line_id IN (${holes})`,
    [side, ...lineIds]
  );
  for (const r of rows) {
    out.set(Number(r.line_id), {
      skuId: Number(r.sku_id),
      qty: Number(r.qty),
      confirmedAt: r.confirmed_at,
      confirmedBy: r.confirmed_by_name,
    });
  }
  return out;
}

/**
 * What history says this name means, per normalised name.
 *
 * The lookup the spec asks for, derived rather than stored in a third table:
 * the most recent CONFIRMED link whose line normalises to the same name, on the
 * same side. A third table would be a second copy of a fact the
 * links already state, and the day it drifted nobody could say which was right.
 *
 * Normalising in JavaScript rather than in SQL is deliberate. `regexp_replace`
 * does not exist on SQLite and a nest of REPLACE() calls would be a second
 * implementation of `nameKey` that could disagree with the first. The whole
 * book is a few hundred rows.
 */
export async function confirmedByName(
  side: LinkSide,
  scope: number
): Promise<Map<string, NonNullable<LinkState["suggested"]>>> {
  const conn = await db();
  const rows =
    side === "placed"
      ? await conn.all<{ name: string | null; sku_id: number; qty: number; doc_qty: number; confirmed_at: string }>(
          `SELECT pl.name, ls.sku_id, ls.qty, pl.qty AS doc_qty, ls.confirmed_at
             FROM consignment_line_sku ls
             JOIN consignment_placement_lines pl ON pl.id = ls.line_id
             JOIN consignment_placements p ON p.id = pl.placement_id
             JOIN consignment_skus s ON s.id = ls.sku_id AND s.active = 1
            WHERE ls.side = 'placed' AND ls.confirmed_at IS NOT NULL
              AND p.warehouse_id = COALESCE(NULLIF(?,0), p.warehouse_id)
            ORDER BY ls.confirmed_at, ls.id`,
          [scope]
        )
      : await conn.all<{ name: string | null; sku_id: number; qty: number; doc_qty: number; confirmed_at: string }>(
          `SELECT rl.name, ls.sku_id, ls.qty, rl.qty_sold AS doc_qty, ls.confirmed_at
             FROM consignment_line_sku ls
             JOIN consignment_report_lines rl ON rl.id = ls.line_id
             JOIN consignment_reports r ON r.id = rl.report_id
             JOIN consignment_skus s ON s.id = ls.sku_id AND s.active = 1
            WHERE ls.side = 'sold' AND ls.confirmed_at IS NOT NULL
              AND r.warehouse_id = COALESCE(NULLIF(?,0), r.warehouse_id)
            ORDER BY ls.confirmed_at, ls.id`,
          [scope]
        );
  /* Ordered oldest first, so the last write for a key is the most recent
     decision. A person who relinks a name changes what the next document
     suggests, which is the point of remembering it at all. */
  const out = new Map<string, NonNullable<LinkState["suggested"]>>();
  for (const r of rows) {
    const key = nameKey(r.name);
    if (!key) continue;
    out.set(key, {
      skuId: Number(r.sku_id),
      /* **The quantity is never remembered, only the model.** Owner, 2 Sep
         2026: *"if it's pulling it from a previous entry, it should never pull
         the quantity from the previous entry."* He is right, and it would have
         been a quiet, expensive bug: the last invoice sent 33 of a drip maker,
         so the next one would arrive pre-filled with 33 whatever it actually
         said. A model is a property of the product and repeats; a quantity
         belongs to one document and never does. Overwritten with this
         document's own figure in `linkRows`. */
      qty: 0,
      fromDocQty: Number(r.doc_qty),
      source: "name",
      from: String(r.confirmed_at).slice(0, 10),
    });
  }
  return out;
}

/**
 * Model code to model, for the exact-identifier lookup.
 *
 * **This is the join the whole model list was standardised for.** Our own
 * manifests print the model number on every line and the list is keyed on that
 * same number, so a deal identifies itself and the person confirming it is
 * agreeing rather than deciding from scratch.
 *
 * Active models only. A retired code must not start pre-selecting itself again
 * on the next document that mentions it.
 *
 * Compared uppercase and trimmed, which is how a code is stored. That is a
 * comparison between two identifiers, not a resemblance between two names, and
 * it is the only reason it is allowed to pre-select anything.
 */
async function codeToSku(): Promise<Map<string, number>> {
  const conn = await db();
  const rows = await conn.all<{ id: number; sku: string }>(
    "SELECT id, sku FROM consignment_skus WHERE active = 1"
  );
  return new Map(rows.map((r) => [String(r.sku).trim().toUpperCase(), Number(r.id)]));
}

export type LinkRow = LinkLine & LinkState;

/** The lines of one document, with what is stored and what history offers. */
export async function linkRows(side: LinkSide, id: number, scope: number): Promise<LinkRow[]> {
  const lines = await linkLines(side, id);
  const stored = await storedLinks(side, lines.map((l) => l.id));
  const history = await confirmedByName(side, scope);
  const codes = await codeToSku();
  return lines.map((line) => {
    const have = stored.get(line.id);
    /* Order of precedence, and each step is a weaker claim than the one above.

       A stored link wins over everything: somebody has already looked at this
       line, and re-proposing something else would quietly argue with them.

       Then a name somebody confirmed before, because a person read that exact
       wording and said what it was.

       Then a model code printed on the line, which is an equality between
       identifiers and carries no reading of the wording at all. It sits below
       the confirmed name on purpose: if a person once decided this name means
       something other than the code beside it, they had a reason.

       Then nothing, and the dropdown opens empty. */
    let suggested: LinkState["suggested"] = null;
    if (!have) {
      const remembered = history.get(nameKey(line.text));
      /* Model from history, quantity from THIS document. Always. */
      suggested = remembered
        ? { ...remembered, qty: line.docQty, fromDocQty: line.docQty }
        : null;
      if (!suggested) {
        for (const raw of line.codes) {
          const skuId = codes.get(raw.trim().toUpperCase());
          if (skuId) {
            suggested = {
              skuId,
              /* No remembered quantity, so the number on the document stands.
                 It is right for a machine and wrong for a box of pods, which
                 is exactly the judgement the person is here to make. */
              qty: line.docQty,
              fromDocQty: line.docQty,
              source: "code",
              from: raw.trim().toUpperCase(),
            };
            break;
          }
        }
      }
    }
    return {
      ...line,
      skuId: have?.skuId ?? null,
      qty: have?.qty ?? null,
      confirmedAt: have?.confirmedAt ?? null,
      confirmedBy: have?.confirmedBy ?? null,
      suggested,
    };
  });
}

/* --------------------------------------------------------------- write ---- */

/**
 * Store the link for one line.
 *
 * `confirm` is the whole difference between a note and a fact. Confirmed rows
 * are the only ones any figure anywhere reads, so saving without confirming is
 * a safe way to park a pick you are not sure about.
 *
 * An upsert on (side, line_id), which the unique index makes safe: a
 * double-clicked Confirm updates the row it already wrote instead of adding a
 * second link and double-counting the line.
 */
export async function saveLink(
  c: Conn,
  row: {
    side: LinkSide;
    lineId: number;
    skuId: number;
    qty: number;
    confirm: boolean;
    employeeId: number;
    now: string;
  }
): Promise<void> {
  const confirmedBy = row.confirm ? row.employeeId : null;
  const confirmedAt = row.confirm ? row.now : null;
  await c.run(
    `INSERT INTO consignment_line_sku (side, line_id, sku_id, qty, confirmed_by, confirmed_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (side, line_id) DO UPDATE SET
       sku_id = excluded.sku_id,
       qty = excluded.qty,
       confirmed_by = excluded.confirmed_by,
       confirmed_at = excluded.confirmed_at`,
    [row.side, row.lineId, row.skuId, row.qty, confirmedBy, confirmedAt, row.now]
  );
}

/** Unlink. The document line is untouched, because it always was. */
export async function removeLink(c: Conn, side: LinkSide, lineId: number): Promise<void> {
  await c.run("DELETE FROM consignment_line_sku WHERE side = ? AND line_id = ?", [side, lineId]);
}

/**
 * What history would suggest for one line, asked about a single line.
 *
 * Used after an unlink. A stored link hides the suggestion while it exists, so
 * removing the link has to hand the suggestion back: the row returns to where
 * it started rather than to "not linked", which would read as though the
 * unlink had also forgotten what the name means.
 */
export async function suggestionForLine(
  side: LinkSide,
  lineId: number,
  scope: number
): Promise<LinkState["suggested"]> {
  const conn = await db();
  const row =
    side === "placed"
      ? await conn.get<{ name: string | null; sku: string | null; model_number: string | null; qty: number }>(
          /* scope-ok: one line of one document the caller has already checked. */
          "SELECT name, sku, model_number, qty FROM consignment_placement_lines WHERE id = ?",
          [lineId]
        )
      : await conn.get<{ name: string | null; sku: string | null; model_number: string | null; qty: number }>(
          /* scope-ok: one line of one document the caller has already checked. */
          "SELECT name, sku, NULL AS model_number, qty_sold AS qty FROM consignment_report_lines WHERE id = ?",
          [lineId]
        );
  if (!row) return null;
  /* Same order of precedence as `linkRows`, so unlinking puts the row back
     exactly where it started rather than somewhere subtly different. */
  const key = nameKey(row.name);
  const byName = key ? (await confirmedByName(side, scope)).get(key) ?? null : null;
  /* Model from history, quantity from THIS line. The same rule `linkRows`
     follows, and it has to be repeated here because this is the second way a
     suggestion reaches the screen. Returning the remembered row untouched is
     what put another invoice's quantity in front of the owner. */
  if (byName) return { ...byName, qty: Number(row.qty), fromDocQty: Number(row.qty) };
  const codes = await codeToSku();
  for (const raw of [row.model_number, row.sku]) {
    if (!raw || !raw.trim()) continue;
    const skuId = codes.get(raw.trim().toUpperCase());
    if (skuId) {
      return {
        skuId,
        qty: Number(row.qty),
        fromDocQty: Number(row.qty),
        source: "code",
        from: raw.trim().toUpperCase(),
      };
    }
  }
  return null;
}

/**
 * Does this line belong to that document, and is that document in scope?
 *
 * Called by every write. The page already refuses out-of-scope documents, but
 * a stale tab posts a line id straight to the action with no page involved, and
 * "which building is this line in" is a question only the parent can answer.
 */
export async function lineBelongsTo(
  side: LinkSide,
  lineId: number,
  docId: number,
  scope: number
): Promise<boolean> {
  const conn = await db();
  const row =
    side === "placed"
      ? await conn.get<{ n: number }>(
          `SELECT COUNT(*) AS n
             FROM consignment_placement_lines pl
             JOIN consignment_placements p ON p.id = pl.placement_id
            WHERE pl.id = ? AND pl.placement_id = ?
              AND p.warehouse_id = COALESCE(NULLIF(?,0), p.warehouse_id)`,
          [lineId, docId, scope]
        )
      : await conn.get<{ n: number }>(
          `SELECT COUNT(*) AS n
             FROM consignment_report_lines rl
             JOIN consignment_reports r ON r.id = rl.report_id
            WHERE rl.id = ? AND rl.report_id = ?
              AND r.warehouse_id = COALESCE(NULLIF(?,0), r.warehouse_id)`,
          [lineId, docId, scope]
        );
  return Number(row?.n ?? 0) > 0;
}

export type Progress = { lines: number; confirmed: number };

/**
 * Every line id on one document, once, for a bulk write to check against.
 *
 * The single-line `lineBelongsTo` asks the same question one row at a time,
 * which is right for one row and wrong for two hundred: confirming a whole
 * settlement that way was a round trip per line against a connection pool of
 * five. One query answers it for the document.
 */
export async function docLineIds(
  side: LinkSide,
  docId: number,
  scope: number
): Promise<Set<number>> {
  const conn = await db();
  const rows =
    side === "placed"
      ? await conn.all<{ id: number }>(
          `SELECT pl.id
             FROM consignment_placement_lines pl
             JOIN consignment_placements p ON p.id = pl.placement_id
            WHERE pl.placement_id = ?
              AND p.warehouse_id = COALESCE(NULLIF(?,0), p.warehouse_id)`,
          [docId, scope]
        )
      : await conn.all<{ id: number }>(
          `SELECT rl.id
             FROM consignment_report_lines rl
             JOIN consignment_reports r ON r.id = rl.report_id
            WHERE rl.report_id = ?
              AND r.warehouse_id = COALESCE(NULLIF(?,0), r.warehouse_id)`,
          [docId, scope]
        );
  return new Set(rows.map((r) => Number(r.id)));
}

/** Which models may be chosen right now, and which lines already hold one. */
export async function linkableSkuIds(): Promise<Set<number>> {
  const conn = await db();
  const rows = await conn.all<{ id: number }>(
    "SELECT id FROM consignment_skus WHERE active = 1"
  );
  return new Set(rows.map((r) => Number(r.id)));
}

/** What each line of one document is currently linked to, for a bulk write. */
export async function storedSkuIdsFor(
  side: LinkSide,
  lineIds: number[]
): Promise<Map<number, number>> {
  if (!lineIds.length) return new Map();
  const conn = await db();
  const holes = lineIds.map(() => "?").join(",");
  /* scope-ok: the ids come from `docLineIds`, which resolved them through the
     document and its building. */
  const rows = await conn.all<{ line_id: number; sku_id: number }>(
    `SELECT line_id, sku_id FROM consignment_line_sku
      WHERE side = ? AND line_id IN (${holes})`,
    [side, ...lineIds]
  );
  return new Map(rows.map((r) => [Number(r.line_id), Number(r.sku_id)]));
}

/* ------------------------------------------------------------ progress ---- */

/**
 * "18 of 24 lines confirmed" for ONE document.
 *
 * The whole-book `linkProgress` is right for a tab listing fifty documents and
 * wasteful for a page about one: reading every line in the building to print a
 * single badge is a scan that grows forever to answer a question that does not.
 */
export async function docProgress(side: LinkSide, docId: number): Promise<Progress> {
  const conn = await db();
  const row =
    side === "placed"
      ? await conn.get<{ lines: number; confirmed: number }>(
          /* scope-ok: one document, resolved by id. The page it feeds is already
             about that document, and a building filter here could only make the
             badge disagree with the page it sits on. */
          `SELECT COUNT(pl.id) AS lines,
                  COALESCE(SUM(CASE WHEN ls.confirmed_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS confirmed
             FROM consignment_placement_lines pl
             LEFT JOIN consignment_line_sku ls ON ls.side = 'placed' AND ls.line_id = pl.id
            WHERE pl.placement_id = ? AND ${droppedSql("pl", "placed")}`,
          [docId]
        )
      : await conn.get<{ lines: number; confirmed: number }>(
          /* scope-ok: one document, resolved by id. */
          `SELECT COUNT(rl.id) AS lines,
                  COALESCE(SUM(CASE WHEN ls.confirmed_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS confirmed
             FROM consignment_report_lines rl
             LEFT JOIN consignment_line_sku ls ON ls.side = 'sold' AND ls.line_id = rl.id
            WHERE rl.report_id = ? AND ${droppedSql("rl", "sold")}`,
          [docId]
        );
  return { lines: Number(row?.lines ?? 0), confirmed: Number(row?.confirmed ?? 0) };
}



/**
 * "18 of 24 lines confirmed", for every document of one side at once.
 *
 * One query rather than one per document. A tab listing fifty settlements
 * would otherwise be fifty round trips to print a badge.
 */
export async function linkProgress(side: LinkSide, scope: number): Promise<Map<number, Progress>> {
  const conn = await db();
  const rows =
    side === "placed"
      ? await conn.all<{ doc_id: number; lines: number; confirmed: number }>(
          `SELECT pl.placement_id AS doc_id, COUNT(pl.id) AS lines,
                  COALESCE(SUM(CASE WHEN ls.confirmed_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS confirmed
             FROM consignment_placement_lines pl
             JOIN consignment_placements p ON p.id = pl.placement_id
             LEFT JOIN consignment_line_sku ls ON ls.side = 'placed' AND ls.line_id = pl.id
            WHERE p.warehouse_id = COALESCE(NULLIF(?,0), p.warehouse_id)
              AND ${droppedSql("pl", "placed")}
            GROUP BY pl.placement_id`,
          [scope]
        )
      : await conn.all<{ doc_id: number; lines: number; confirmed: number }>(
          `SELECT rl.report_id AS doc_id, COUNT(rl.id) AS lines,
                  COALESCE(SUM(CASE WHEN ls.confirmed_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS confirmed
             FROM consignment_report_lines rl
             JOIN consignment_reports r ON r.id = rl.report_id
             LEFT JOIN consignment_line_sku ls ON ls.side = 'sold' AND ls.line_id = rl.id
            WHERE r.warehouse_id = COALESCE(NULLIF(?,0), r.warehouse_id)
              AND ${droppedSql("rl", "sold")}
            GROUP BY rl.report_id`,
          [scope]
        );
  return new Map(
    rows.map((r) => [Number(r.doc_id), { lines: Number(r.lines), confirmed: Number(r.confirmed) }])
  );
}

/* ---------------------------------------------------------- per SKU -------
 * What the linking is for.
 *
 * Provided less sold, one row per model, counting confirmed links and nothing
 * else. Every figure is printed beside the number of lines that have not been
 * linked yet, so a total is never mistaken for a complete one.
 * ------------------------------------------------------------------------ */

export type SkuFigures = {
  sku: Sku;
  /** Capsules rather than units. See the pod rule at the top of this file. */
  pods: boolean;
  provided: number;
  sold: number;
  outstanding: number;
  placedLines: number;
  soldLines: number;
};

/** Provided, sold and what that leaves, for one kind of thing. */
export type QtyGroup = { provided: number; sold: number; outstanding: number };

export type SkuSettlement = {
  rows: SkuFigures[];
  /** Lines nobody has linked. These belong to no SKU, which is why they show
      as their own row rather than being folded into one. */
  unlinked: { placedLines: number; placedQty: number; soldLines: number; soldQty: number };
  totals: { placedLines: number; soldLines: number };
  /* The table's own columns, added up twice rather than once. A page that
     footed this table in one column would print the number the owner asked us
     to stop printing, so the split is made here and there is no total to
     misread. */
  units: QtyGroup;
  pods: QtyGroup;
};

export async function settlementBySku(scope: number): Promise<SkuSettlement> {
  const conn = await db();
  const skus = await listSkus(true);

  /* Deliberately not filtered by `consignment_reports.status`. Status is about
     whether a settlement's MONEY is final; this counts units, and every
     settlement in the book is written 'confirmed' anyway. Filtering on it would
     put a silent hole in a total nobody could account for. */
  const placed = await conn.all<{ sku_id: number; qty: number; lines: number }>(
    `SELECT ls.sku_id, COALESCE(SUM(ls.qty), 0) AS qty, COUNT(ls.id) AS lines
       FROM consignment_line_sku ls
       JOIN consignment_placement_lines pl ON pl.id = ls.line_id
       JOIN consignment_placements p ON p.id = pl.placement_id
      WHERE ls.side = 'placed' AND ls.confirmed_at IS NOT NULL
        AND p.warehouse_id = COALESCE(NULLIF(?,0), p.warehouse_id)
        AND ${droppedSql("pl", "placed")}
      GROUP BY ls.sku_id`,
    [scope]
  );
  const sold = await conn.all<{ sku_id: number; qty: number; lines: number }>(
    `SELECT ls.sku_id, COALESCE(SUM(ls.qty), 0) AS qty, COUNT(ls.id) AS lines
       FROM consignment_line_sku ls
       JOIN consignment_report_lines rl ON rl.id = ls.line_id
       JOIN consignment_reports r ON r.id = rl.report_id
      WHERE ls.side = 'sold' AND ls.confirmed_at IS NOT NULL
        AND r.warehouse_id = COALESCE(NULLIF(?,0), r.warehouse_id)
        AND ${droppedSql("rl", "sold")}
      GROUP BY ls.sku_id`,
    [scope]
  );

  const openPlaced = await conn.get<{ lines: number; qty: number }>(
    `SELECT COUNT(pl.id) AS lines, COALESCE(SUM(pl.qty), 0) AS qty
       FROM consignment_placement_lines pl
       JOIN consignment_placements p ON p.id = pl.placement_id
      WHERE p.warehouse_id = COALESCE(NULLIF(?,0), p.warehouse_id)
        AND ${droppedSql("pl", "placed")}
        AND NOT EXISTS (
          SELECT 1 FROM consignment_line_sku ls
           WHERE ls.side = 'placed' AND ls.line_id = pl.id AND ls.confirmed_at IS NOT NULL
        )`,
    [scope]
  );
  const openSold = await conn.get<{ lines: number; qty: number }>(
    `SELECT COUNT(rl.id) AS lines, COALESCE(SUM(rl.qty_sold), 0) AS qty
       FROM consignment_report_lines rl
       JOIN consignment_reports r ON r.id = rl.report_id
      WHERE r.warehouse_id = COALESCE(NULLIF(?,0), r.warehouse_id)
        AND ${droppedSql("rl", "sold")}
        AND NOT EXISTS (
          SELECT 1 FROM consignment_line_sku ls
           WHERE ls.side = 'sold' AND ls.line_id = rl.id AND ls.confirmed_at IS NOT NULL
        )`,
    [scope]
  );

  const placedBy = new Map(placed.map((r) => [Number(r.sku_id), r]));
  const soldBy = new Map(sold.map((r) => [Number(r.sku_id), r]));

  const rows: SkuFigures[] = skus.map((sku) => {
    const p = placedBy.get(sku.id);
    const s = soldBy.get(sku.id);
    const provided = Number(p?.qty ?? 0);
    const soldQty = Number(s?.qty ?? 0);
    return {
      sku,
      pods: isPodCategory(sku.category),
      provided,
      sold: soldQty,
      outstanding: provided - soldQty,
      placedLines: Number(p?.lines ?? 0),
      soldLines: Number(s?.lines ?? 0),
    };
  });

  /* Two columns of the same table, added up apart. Summed from the rows
     already built rather than from two more queries: the rows ARE the answer,
     and a second query is a second thing that can disagree with them. */
  const group = (pods: boolean): QtyGroup => {
    const mine = rows.filter((r) => r.pods === pods);
    const provided = mine.reduce((a, r) => a + r.provided, 0);
    const sold = mine.reduce((a, r) => a + r.sold, 0);
    return { provided, sold, outstanding: provided - sold };
  };

  const totalPlacedLines = await conn.get<{ n: number }>(
    `SELECT COUNT(pl.id) AS n
       FROM consignment_placement_lines pl
       JOIN consignment_placements p ON p.id = pl.placement_id
      WHERE p.warehouse_id = COALESCE(NULLIF(?,0), p.warehouse_id)
        AND ${droppedSql("pl", "placed")}`,
    [scope]
  );
  const totalSoldLines = await conn.get<{ n: number }>(
    `SELECT COUNT(rl.id) AS n
       FROM consignment_report_lines rl
       JOIN consignment_reports r ON r.id = rl.report_id
      WHERE r.warehouse_id = COALESCE(NULLIF(?,0), r.warehouse_id)
        AND ${droppedSql("rl", "sold")}`,
    [scope]
  );

  return {
    rows,
    unlinked: {
      placedLines: Number(openPlaced?.lines ?? 0),
      placedQty: Number(openPlaced?.qty ?? 0),
      soldLines: Number(openSold?.lines ?? 0),
      soldQty: Number(openSold?.qty ?? 0),
    },
    totals: {
      placedLines: Number(totalPlacedLines?.n ?? 0),
      soldLines: Number(totalSoldLines?.n ?? 0),
    },
    units: group(false),
    pods: group(true),
  };
}

/**
 * How many lines point at one model, which is what stops a delete.
 *
 * Counts links whether or not anybody confirmed them. A parked pick is still
 * somebody having said this line might be that model, and deleting the model
 * out from under it would throw that away silently.
 *
 * scope-ok: `consignment_line_sku` belongs to no building, and the question
 * being asked is whether a row is safe to delete anywhere at all. A per-
 * building answer would say yes while a link in the other building still
 * pointed at it.
 */
export async function skuLinkCount(skuId: number): Promise<number> {
  const conn = await db();
  const row = await conn.get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM consignment_line_sku WHERE sku_id = ?",
    [skuId]
  );
  return Number(row?.n ?? 0);
}

/**
 * The same count for every model at once, for the list screen.
 *
 * It has to agree with `skuLinkCount`, because the list uses it to decide
 * whether to offer Delete and the action uses that to refuse. Counting
 * confirmed links here and all links there is how a screen comes to offer a
 * button that always bounces.
 */
export async function skuLinkCounts(): Promise<Map<number, number>> {
  const conn = await db();
  /* scope-ok: same reason as `skuLinkCount`. */
  const rows = await conn.all<{ sku_id: number; n: number }>(
    "SELECT sku_id, COUNT(*) AS n FROM consignment_line_sku GROUP BY sku_id"
  );
  return new Map(rows.map((r) => [Number(r.sku_id), Number(r.n)]));
}
