"use server";

import { redirect } from "next/navigation";
import { currentWarehouse } from "@/lib/warehouse";
import { revalidatePath } from "next/cache";
import { db, nowIso } from "@/lib/db";
import { todayKey } from "@/lib/format";
import { requireAdmin } from "@/lib/auth";
import { bulkMoveToBuyer } from "@/lib/scan";
import { signedUploadUrl, uploadFile } from "@/lib/storage";
import { STOCK_POOLS, type StockPool } from "@/lib/types";

/**
 * Add a client.
 *
 * Guarded against being run twice for the same name, because it was: "Dan
 * Heisler" was created twice 1.26 seconds apart when a slow Save button was
 * clicked again. The button now disables itself while submitting, but that only
 * fixes the impatient click — a retried request, a double-tap on a phone, or a
 * back-then-forward would all still land here. So the rule lives at this end
 * too, and in a unique index underneath (v45).
 *
 * A repeat is not an error to shout about: the client the person wanted exists,
 * which is the outcome they were after. It redirects to the same place a first
 * save would, so a double-click is simply uneventful.
 */
export async function createClientAction(formData: FormData) {
  const me = await requireAdmin();
  const name = String(formData.get("name") ?? "").trim();
  const notes = String(formData.get("notes") ?? "").trim() || null;
  if (!name) redirect("/admin/clients?error=name");
  const conn = await db();
  const existing = await conn.get<{ id: number }>(
    /* scope-ok: deliberately across both buildings. Two clients with the same
       name, one per site, is the confusion this prevents — the check is about
       the name being unique, not about which building asked. */
    "SELECT id FROM buyers WHERE LOWER(TRIM(name)) = LOWER(TRIM(?))",
    [name]
  );
  if (!existing) {
    try {
      /* **No building.** A client is not a building's client — the same company
         buys from both docks — and stamping one here is what made them invisible
         from the other. What belongs to a building is the sale, which carries
         its own `warehouse_id`. */
      await conn.run("INSERT INTO buyers (name, notes, created_at) VALUES (?, ?, ?)", [name, notes, nowIso()]);
    } catch {
      // The unique index caught a race the SELECT above could not see — two
      // requests in flight at once. The row exists either way, which is what
      // was wanted.
    }
  }
  revalidatePath("/admin/clients");
  redirect("/admin/clients");
}

/**
 * One client shipment, any number of models. The form posts a `qty__<model>`
 * (and matching `price__<model>`) per line; blank and zero lines are simply
 * skipped, so the same action handles a one-model sale and a mixed pallet.
 */
export async function bulkMoveAction(formData: FormData) {
  const admin = await requireAdmin();
  /* The real building, not a view. A sale creates and moves stock, so it uses
     `currentWarehouse` — the combined view has no answer to "which dock did this
     pallet leave", and guessing would move machines that never moved. */
  const here = await currentWarehouse(admin);
  const clientId = Number(formData.get("client_id"));
  // Which shelf the sale comes off. Anything unrecognised falls back to working
  // stock — notably the technician's "For parts" pile, which is not sellable at
  // all and is not in STOCK_POOLS, so it can never be drained by a crafted post.
  const rawPool = String(formData.get("pool") ?? "");
  const pool: StockPool = STOCK_POOLS.some((p) => p.value === rawPool)
    ? (rawPool as StockPool)
    : "stock";
  // Backdating lets past client deals be entered so they land in the right
  // period on the sales chart. Midday avoids timezone drift across the date line.
  const day = String(formData.get("moved_on") ?? "").trim();
  const validDay = /^\d{4}-\d{2}-\d{2}$/.test(day) && day <= todayKey() ? day : todayKey();
  const movedAt = new Date(`${validDay}T12:00:00`).toISOString();

  // Each line is keyed `qty__<kind>:<model>`. ":" cannot appear in a model
  // number, so the split is unambiguous. The kind — not the hidden pool field —
  // decides which shelf is drained, so a tampered pool value cannot redirect a
  // sale to stock the form never offered.
  const KINDS = ["refurb", "new", "salvage"] as const;
  type Kind = (typeof KINDS)[number];
  const lines: { model: string; kind: Kind; qty: number; price: number }[] = [];
  for (const [key, value] of formData.entries()) {
    if (!key.startsWith("qty__")) continue;
    const rest = key.slice("qty__".length);
    const sep = rest.indexOf(":");
    if (sep < 0) continue;
    const kind = rest.slice(0, sep) as Kind;
    const model = rest.slice(sep + 1);
    if (!model || !KINDS.includes(kind)) continue;
    const qty = Math.floor(Number(value));
    if (!Number.isFinite(qty) || qty <= 0) continue;
    const price = Number(formData.get(`price__${rest}`));
    lines.push({ model, kind, qty, price: Number.isFinite(price) && price > 0 ? price : 0 });
  }

  /* **Free-text lines: on the invoice, not in the building.**

     Keyed `custom__<n>` for the words, with `customqty__<n>` and
     `customprice__<n>` beside them. A shipment that arrives and goes straight
     back out never became stock, so there is no model to name and nothing to
     drain, but the client still owes for it.

     These never reach `bulkMoveToBuyer`. That is the whole safety property:
     the stock count cannot move because of a line somebody typed. */
  const customs: { text: string; qty: number; price: number }[] = [];
  for (const [key, value] of formData.entries()) {
    if (!key.startsWith("custom__")) continue;
    const n = key.slice("custom__".length);
    const text = String(value).trim().slice(0, 200);
    if (!text) continue;
    const qty = Math.floor(Number(formData.get(`customqty__${n}`)));
    const price = Number(formData.get(`customprice__${n}`));
    customs.push({
      text,
      qty: Number.isFinite(qty) && qty > 0 ? qty : 1,
      price: Number.isFinite(price) && price > 0 ? price : 0,
    });
  }

  if (!clientId || (lines.length === 0 && customs.length === 0)) {
    redirect("/admin/clients?error=move");
  }

  // Each line is its own move, so the history keeps reading per model and the
  // per-model stock check stays exact. They share one timestamp, which is what
  // makes them one shipment.
  let moved = 0;
  let requested = 0;
  /* Machines an eBay auction is holding. Reported rather than swallowed: a
     pallet two machines light is discovered at the client's dock otherwise. */
  let heldByAuction = 0;
  for (const line of lines) {
    const linePool: StockPool = line.kind === "salvage" ? "salvage" : "stock";
    const res = await bulkMoveToBuyer(
      clientId,
      line.model,
      line.qty,
      admin,
      line.price,
      movedAt,
      linePool,
      line.kind === "salvage" ? undefined : line.kind,
      /* The building this pallet leaves. `currentWarehouse`, never a combined
         view: "which dock did these machines go out of" has no answer across
         two of them. */
      here.id
    );
    moved += res.moved;
    requested += line.qty;
    heldByAuction += res.heldByAuction;
  }

  /* The free-text lines, written straight in. They share `movedAt` with the
     rest, which is what makes them the same invoice, and they carry CUSTOM as
     their model so nothing joins them to the catalog and no real model number
     can be shadowed by something typed into a box.

     Deliberately no call to `bulkMoveToBuyer` and no unit touched anywhere in
     this block. A line on a piece of paper cannot change what is on the shelf. */
  if (customs.length) {
    const conn = await db();
    for (const c of customs) {
      await conn.run(
        `INSERT INTO bulk_moves
           (buyer_id, model_number, quantity, sale_price, description,
            performed_by, performed_at, warehouse_id)
         VALUES (?, 'CUSTOM', ?, ?, ?, ?, ?, ?)`,
        [clientId, c.qty, c.price, c.text, admin.id, movedAt, here.id]
      );
    }
  }
  const anyLine = moved > 0 || customs.length > 0;
  // Freight, and whose money it was. A sale is several `bulk_moves` sharing a
  // moment; the freight belongs to the sale, so it hangs off the earliest line
  // of that moment — the same anchor the invoice uses.
  //
  // Only OUR freight becomes an expense. It is ordinary money out, tagged to the
  // sale exactly as a truck's cost is tagged to its truck, so every finance
  // figure counts it without a single query knowing this exists.
  //
  // Freight the CLIENT paid is not our money. Booking it as an expense would
  // understate the profit on the deal, so it is written against the sale and
  // nothing sums it as a cost.
  /* The paperwork side of the deal, stamped onto every line of this sale so the
     document can be rebuilt from any of them. Consignment carries no per-unit
     price and a split instead; a sale carries the price and no split. */
  const dealKind = String(formData.get("deal_kind") ?? "sale") === "consignment" ? "consignment" : "sale";
  const orderNumber = String(formData.get("order_number") ?? "").trim() || null;
  const documentDate = String(formData.get("document_date") ?? "").trim() || validDay;
  const splitRaw = Number(formData.get("split_pct"));
  const splitPct = dealKind === "consignment"
    ? (Number.isFinite(splitRaw) && splitRaw > 0 && splitRaw < 100 ? splitRaw : 50)
    : null;
  /* The note is written here, with the deal, and nowhere else. A note added
     afterwards is a note nobody can date to what was agreed. */
  const saleNote = String(formData.get("sale_note") ?? "").trim() || null;
  if (anyLine) {
    const conn = await db();
    await conn.run(
      `UPDATE bulk_moves SET deal_kind = ?, order_number = ?, document_date = ?,
                             split_pct = ?, sale_note = ?
        WHERE buyer_id = ? AND performed_at = ?`,
      [dealKind, orderNumber, documentDate, splitPct, saleNote, clientId, movedAt]
    );
  }

  const saleLineId = async () => {
    const conn = await db();
    const row = await conn.get<{ id: number }>(
      `SELECT id FROM bulk_moves WHERE buyer_id = ? AND performed_at = ? ORDER BY id LIMIT 1`,
      [clientId, movedAt]
    );
    return row?.id ?? null;
  };
  /* **Freight is recorded BEFORE the document is made.** It used to be written
     after, so the invoice was built from a sale whose shipping did not exist
     yet — a client-paid freight line could never appear on it however the
     template was written, because the row it reads had not been updated. */
  const freight = Number(formData.get("freight"));
  const freightPayer = String(formData.get("freight_paid_by") ?? "us") === "client" ? "client" : "us";

  if (anyLine && Number.isFinite(freight) && freight > 0) {
    try {
      const lineId = await saleLineId();
      if (lineId) {
        const conn = await db();
        if (freightPayer === "us") {
          const client = await conn.get<{ name: string }>("SELECT name FROM buyers WHERE id = ?", [clientId]);
          await conn.run(
            `INSERT INTO expenses (description, category, amount, date, entered_by, bulk_move_id, created_at)
             VALUES (?, 'Shipping', ?, ?, ?, ?, ?)`,
            [`Shipping — sale to ${client?.name ?? "a client"}`, freight, validDay, admin.id, lineId, nowIso()]
          );
        } else {
          await conn.run("UPDATE bulk_moves SET client_freight = ? WHERE id = ?", [freight, lineId]);
        }
      }
    } catch {
      // The sale stands. Freight can be entered again on Finance; a shipment
      // cannot be un-shipped.
    }

  /* Written the moment the sale is made, because that is the moment it is set in
     stone. Failing to produce it must not fail the sale — the machines have
     already moved, and a missing document is a click to fix. */
  if (anyLine) {
    try {
      const anchorId = await saleLineId();
      if (anchorId) {
        const { generateDocument } = await import("@/lib/sale-document");
        await generateDocument(anchorId, admin.id);
      }
    } catch {
      // storage unreachable; the document can be generated from the page later
    }
  }

  }

  // The invoice, if there is one. Filed against the sale rather than stored in a
  // second documents table: `invoice_files` already handles the bucket, the
  // upload and the archiving, and a sales invoice is the same kind of object as
  // a purchase one.
  //
  // A sale is several `bulk_moves` sharing a moment, so the file hangs off the
  // earliest line of that moment and is shown against the whole sale. Deliberately
  // last, and deliberately unable to fail the sale: the machines have already
  // moved, and losing that because a PDF would not upload would be much worse
  // than a missing document somebody can re-attach.
  const invoice = formData.get("invoice");
  if (anyLine && invoice instanceof File && invoice.size > 0) {
    try {
      if (invoice.size <= 25 * 1024 * 1024) {
        const conn = await db();
        const line = await conn.get<{ id: number }>(
          `SELECT id FROM bulk_moves
            WHERE buyer_id = ? AND performed_at = ?
            ORDER BY id LIMIT 1`,
          [clientId, movedAt]
        );
        if (line?.id) {
          const up = await uploadFile(invoice, "expenses");
          if (!("error" in up)) {
            await conn.run(
              `INSERT INTO invoice_files
                 (bulk_move_id, storage_path, filename, content_type, size_bytes, uploaded_by, uploaded_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)`,
              [line.id, up.path, invoice.name.slice(-120), invoice.type || null, invoice.size, admin.id, nowIso()]
            );
          }
        }
      }
    } catch {
      // The sale stands. An invoice can be attached again; a shipment cannot be
      // un-shipped.
    }
  }

  revalidatePath("/admin/clients");
  revalidatePath("/admin/inventory");
  /* Free-text quantities are counted in what was shipped. They are real units
     on the invoice even though no serial moved, and a confirmation that left
     them out would report a 62-unit shipment as 50. Added to both sides, so a
     line that cannot fall short never triggers the "fewer than asked for"
     warning. */
  const extraUnits = customs.reduce((a, c) => a + c.qty, 0);
  redirect(
    `/admin/clients?moved=${moved + extraUnits}&requested=${requested + extraUnits}` +
      `&pool=${pool}&models=${lines.length + customs.length}` +
      (heldByAuction > 0 ? `&onauction=${heldByAuction}` : "")
  );
}

/* `addSaleNoteAction` was removed. A note is now written with the deal, on
   `bulk_moves.sale_note`, and printed on the document the client receives. A
   note added afterwards could not be dated to what was agreed and never reached
   the paperwork, which is the only place it would have mattered. */

/**
 * Regenerate a sale's document.
 *
 * Replaces: the previous one is archived, so the client has exactly one current
 * document and what it replaced is still on the record. For the case the owner
 * described — spotting a typo before sending — which is a correction, not a
 * second document.
 */
export async function regenerateDocumentAction(formData: FormData) {
  const me = await requireAdmin();
  const id = Number(formData.get("bulk_move_id"));
  if (!Number.isFinite(id) || !id) redirect("/admin/clients");
  const { generateDocument } = await import("@/lib/sale-document");
  const res = await generateDocument(id, me.id);
  revalidatePath("/admin/clients");
  redirect(
    "error" in res
      ? `/admin/clients?error=${encodeURIComponent(res.error)}`
      : `/admin/clients?msg=${encodeURIComponent("Document regenerated — the previous one is archived.")}`
  );
}


/* ---------------------------------------------------------------------------
   An order's second document: the manifest.

   The invoice says what was sold and for how much. The manifest says which
   pallet each machine went on. Same sale, same private bucket, one extra row on
   `invoice_files` carrying `doc_type = 'manifest'`.

   Owner, 31 Aug 2026: *"the items are already stated on the invoice, but the
   manifest will show which pallets have what. I wanted to have them connected
   for ease of accounting purposes... it should be just a separate input where we
   could attach a second PDF to the order."*

   Not a second table, and not a column on `bulk_moves`. `invoice_files` already
   owns the bucket, the upload, the signed download and the archiving, and a
   manifest is the same kind of object as the invoice beside it.
   --------------------------------------------------------------------------- */

export async function signOrderUploadAction(
  filename: string
): Promise<{ path: string; url: string } | { error: string }> {
  await requireAdmin();
  /* Straight to storage, never through a server action body. A PDF over 4.5MB
     dies in Vercel's request ceiling with no message, which is exactly how
     expense invoices failed silently before. */
  const signed = await signedUploadUrl(String(filename ?? "file").slice(-120), "expenses");
  if ("error" in signed) return { error: signed.error };
  return { path: signed.path, url: signed.url };
}

export async function attachOrderManifestAction(payload: {
  buyerId: number;
  performedAt: string;
  file: { path: string; name: string; type: string; size: number };
}): Promise<{ error: string } | { ok: true }> {
  const admin = await requireAdmin();
  if (!payload?.buyerId || !payload?.performedAt || !payload?.file?.path) {
    return { error: "That order could not be found." };
  }
  const conn = await db();
  /* An order is several bulk_moves sharing a client and a moment. The document
     hangs off the earliest line, the same rule the invoice already follows, so
     both are found by the same lookup. */
  const line = await conn.get<{ id: number }>(
    `SELECT id FROM bulk_moves
      WHERE buyer_id = ? AND performed_at = ?
      ORDER BY id LIMIT 1`,
    [payload.buyerId, payload.performedAt]
  );
  if (!line?.id) return { error: "That order could not be found." };

  try {
    await conn.run(
      `INSERT INTO invoice_files
         (bulk_move_id, storage_path, filename, content_type, size_bytes,
          uploaded_by, uploaded_at, doc_type)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'manifest')`,
      [line.id, payload.file.path, payload.file.name.slice(-120),
       payload.file.type || null, payload.file.size, admin.id, nowIso()]
    );
  } catch {
    return { error: "The manifest was not attached." };
  }
  revalidatePath("/admin/clients");
  return { ok: true };
}

/** Hide a manifest. The file stays in the bucket, so this is always undoable. */
export async function archiveOrderManifestAction(fileId: number): Promise<void> {
  const admin = await requireAdmin();
  const conn = await db();
  await conn.run(
    `UPDATE invoice_files SET archived_at = ?, archived_by = ?
      WHERE id = ? AND doc_type = 'manifest' AND archived_at IS NULL`,
    [nowIso(), admin.id, fileId]
  );
  revalidatePath("/admin/clients");
}
