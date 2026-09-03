/* Every document on one side of the consignment book, in one zip.
 *
 * **The paperwork already exists; this is only a way of carrying it.** Deals,
 * settlements and payments each hold their filed documents in
 * `consignment_files`, and until now the only way to get them out was to open
 * each row and save the PDF. Thirty-three settlements is thirty-three clicks.
 *
 * **Named so the archive is readable without opening anything.** A file is
 * stored as `<date> <label> - <what the document was called>`: sorted by name it
 * falls into date order, and a folder of `bofaPrintOrSave.pdf` becomes a folder
 * somebody can actually use. The original name is kept on the end because it
 * usually carries the amount, which nothing else in the name does.
 *
 * Two things are cleaned out of it on the way, and both are visible in the real
 * data. Half the stored names **begin with their own date**, so the prefix would
 * print it twice — `2026-06-10 TZ2J53AER - 2026-06-10 - Wire Payment`. And
 * several carry **mojibake** where an em dash was written as UTF-8 and read back
 * as Windows-1252 before it ever reached us, so `—` is sitting in the database
 * as `â€"`. Neither is fixed at the source: a stored filename is what the file
 * was called and this is a display name built from it.
 *
 * **Payments carry two documents.** Their proof of sending is the filed one;
 * our receipt is generated. Both go in, the receipts under `Receipts/`, so the
 * two are never confused for each other. A payment whose receipt will not issue
 * — no deposit account recorded — is simply left out of that folder rather than
 * having something invented for it.
 *
 * scope-ok: every query filters its parent document with the
 * COALESCE(NULLIF(?,0), warehouse_id) form, from a scope the route resolves
 * from the signed-in user rather than from the request.
 */

import { db } from "./db";
// no date formatting needed here: names use the ISO date, which sorts.
import { buildReceiptPdf } from "./pdf";
import { receiptFor, receiptNumber } from "./receipt";
import { signedUrl } from "./storage";
import { ZipBuilder } from "./zip";

export const EXPORT_SIDES = ["deals", "settlements", "payments"] as const;
export type ExportSide = (typeof EXPORT_SIDES)[number];

export function isExportSide(v: unknown): v is ExportSide {
  return typeof v === "string" && (EXPORT_SIDES as readonly string[]).includes(v);
}

export const SIDE_LABEL: Record<ExportSide, string> = {
  deals: "Deals",
  settlements: "Settlements",
  payments: "Payments",
};

type FileRow = {
  id: number;
  storage_path: string;
  filename: string;
  parent_id: number;
  date: string | null;
  date_end: string | null;
  label: string | null;
};

/**
 * The filed documents for one side, with enough of their parent to name them.
 *
 * One query per side rather than one per document: an export of thirty-three
 * settlements should not be thirty-three round trips before it has even started
 * downloading anything.
 */
async function filesForSide(side: ExportSide, scope: number, sellerId: number): Promise<FileRow[]> {
  const conn = await db();
  if (side === "deals") {
    return conn.all<FileRow>(
      `SELECT f.id, f.storage_path, f.filename, p.id AS "parent_id",
              p.placed_on AS date, NULL AS "date_end",
              COALESCE(p.order_number, 'Deal ' || p.id) AS label
         FROM consignment_files f
         JOIN consignment_placements p ON p.id = f.placement_id
        WHERE p.seller_id = ?
          AND p.warehouse_id = COALESCE(NULLIF(?,0), p.warehouse_id)
        ORDER BY p.placed_on, p.id, f.id`,
      [sellerId, scope]
    );
  }
  if (side === "settlements") {
    return conn.all<FileRow>(
      `SELECT f.id, f.storage_path, f.filename, r.id AS "parent_id",
              r.period_start AS date, r.period_end AS "date_end",
              NULL AS label
         FROM consignment_files f
         JOIN consignment_reports r ON r.id = f.report_id
        WHERE r.seller_id = ?
          AND r.warehouse_id = COALESCE(NULLIF(?,0), r.warehouse_id)
        ORDER BY r.period_start, r.id, f.id`,
      [sellerId, scope]
    );
  }
  return conn.all<FileRow>(
    `SELECT f.id, f.storage_path, f.filename, w.id AS "parent_id",
            w.wired_on AS date, NULL AS "date_end",
            COALESCE(w.confirmation_no, 'Payment ' || w.id) AS label
       FROM consignment_files f
       JOIN consignment_wires w ON w.id = f.wire_id
      WHERE w.seller_id = ? AND w.direction = 'in'
        AND w.warehouse_id = COALESCE(NULLIF(?,0), w.warehouse_id)
      ORDER BY w.wired_on, w.id, f.id`,
    [sellerId, scope]
  );
}

/** Which payments exist, so receipts can be added for a side that has them. */
async function paymentIds(scope: number, sellerId: number): Promise<number[]> {
  const conn = await db();
  const rows = await conn.all<{ id: number }>(
    `SELECT id FROM consignment_wires
      WHERE seller_id = ? AND direction = 'in'
        AND warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)
      ORDER BY wired_on, id`,
    [sellerId, scope]
  );
  return rows.map((r) => Number(r.id));
}

/**
 * Undo the classic double-encoding, where UTF-8 bytes were read as Windows-1252.
 *
 * `2026-07-20 â€" Wire Payment.pdf` is an em dash that went through one encoding
 * too many. Re-reading the string's own bytes as UTF-8 puts it back. It is only
 * accepted when the round trip produces no replacement characters, so a name
 * that was always fine is left exactly as it is.
 */
function unmojibake(name: string): string {
  try {
    const back = Buffer.from(name, "latin1").toString("utf8");
    if (back && !back.includes("\uFFFD")) return back;
  } catch {
    // not representable that way; the original stands
  }
  return name;
}

/** What the document was called, with the noise taken out. */
function readableFilename(raw: string, iso: string): string {
  let name = unmojibake(raw);
  /* Anything still unprintable after the repair becomes a dash rather than an
     underscore soup: these are separators that did not survive, not content. */
  name = name.replace(/[\u0000-\u001f\u007f-\u009f\uFFFD]+/g, "-");
  /* A leading copy of the same date, with whatever separator follows it. The
     prefix is about to say it. */
  if (iso) {
    name = name.replace(new RegExp(`^${iso}\\s*[-–—_]*\\s*`), "");
  }
  /* Runs of separators left behind by either of the above. */
  return name.replace(/\s*[-–—]\s*[-–—\s]*/g, " - ").replace(/\s{2,}/g, " ").trim();
}

/** `2026-08-25 WIRE-8120` — a stem that sorts into date order. */
function stemFor(f: FileRow): string {
  const iso = (f.date ?? "").slice(0, 10);
  /* A settlement has no order number, and its label IS its period — which the
     ISO date already states. Substituting the period here printed the date
     three times in one filename. */
  return [iso, f.label].filter(Boolean).join(" ");
}

export type ExportResult = {
  zip: Uint8Array;
  filename: string;
  /** How many documents went in, and how many could not be fetched. */
  added: number;
  missing: number;
};

/**
 * Build the archive for one side.
 *
 * **A file the bucket will not hand over is counted, not fatal.** One document
 * that has lost its object should not deny somebody the other thirty-two, so a
 * failure is tallied and the route says so in a header. An export that silently
 * returned short would be worse than either.
 */
export async function exportSide(
  side: ExportSide,
  scope: number,
  sellerId: number,
  today: string
): Promise<ExportResult> {
  const files = await filesForSide(side, scope, sellerId);
  const zip = new ZipBuilder();
  let missing = 0;

  for (const f of files) {
    const url = await signedUrl(f.storage_path, 600);
    if (!url) { missing++; continue; }
    try {
      const res = await fetch(url);
      if (!res.ok) { missing++; continue; }
      const bytes = new Uint8Array(await res.arrayBuffer());
      const iso = (f.date ?? "").slice(0, 10);
      const stem = stemFor(f);
      const nice = readableFilename(f.filename, iso);
      zip.addFile(stem ? `${stem} - ${nice}` : nice, bytes, new Date(`${f.date ?? today}T12:00:00Z`));
    } catch {
      missing++;
    }
  }

  /* Our own side of a payment's paperwork. Generated rather than filed, so it
     goes in its own folder and never sits beside their proof looking like one. */
  if (side === "payments") {
    for (const id of await paymentIds(scope, sellerId)) {
      const r = await receiptFor(id, today);
      if (!r.ok) continue;
      const pdf = await buildReceiptPdf(r.receipt);
      zip.addFile(
        `Receipts/${r.receipt.receivedOn.slice(0, 10)} ${receiptNumber(id)}.pdf`,
        new Uint8Array(pdf),
        new Date(`${r.receipt.receivedOn}T12:00:00Z`)
      );
    }
  }

  return {
    zip: zip.build(),
    filename: `Consignment ${SIDE_LABEL[side]} ${today}.zip`,
    added: zip.count,
    missing,
  };
}
