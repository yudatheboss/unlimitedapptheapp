/* scope-ok: a print run is a list of serials somebody just produced, looked up
   by run id. */
import { db, nowIso } from "./db";

/**
 * A record of every sticker run.
 *
 * Printing is the one step that leaves the building on paper, and it is the one
 * step that can go wrong invisibly — a jam, a crooked roll, a printer that ate
 * half a batch. Each run stores the query that produced it rather than a
 * thousand serials, so the identical set can be regenerated on demand, with the
 * first and last serial recorded to prove it is the same set.
 */

export interface PrintRunInput {
  sourceId: number;
  modelNumber?: string | null;
  format: "sheet" | "zpl";
  since?: string | null;
  all?: boolean;
  page?: number | null;
  serials: string[];
  printedBy: number | null;
}

export interface PrintRun {
  id: number;
  source_id: number;
  source_name: string | null;
  model_number: string | null;
  item_name: string | null;
  format: string;
  since: string | null;
  all_units: number;
  page: number | null;
  unit_count: number;
  first_serial: string | null;
  last_serial: string | null;
  printed_by_name: string | null;
  printed_at: string;
}

export async function logPrintRun(input: PrintRunInput): Promise<void> {
  if (!input.serials.length) return; // nothing came out of the printer
  const conn = await db();
  await conn.run(
    `INSERT INTO print_runs
       (source_id, model_number, format, since, all_units, page, unit_count,
        first_serial, last_serial, printed_by, printed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      input.sourceId,
      input.modelNumber ?? null,
      input.format,
      input.since ?? null,
      input.all ? 1 : 0,
      input.page ?? null,
      input.serials.length,
      input.serials[0],
      input.serials[input.serials.length - 1],
      input.printedBy,
      nowIso(),
    ]
  );
}

/** Print history, newest first. Omit sourceId for every batch. */
export async function printRuns(sourceId?: number, limit = 50): Promise<PrintRun[]> {
  const conn = await db();
  const where = sourceId ? "WHERE r.source_id = ?" : "";
  const args: (string | number)[] = sourceId ? [sourceId, limit] : [limit];
  return conn.all<PrintRun>(
    `SELECT r.id, r.source_id, src.name AS source_name, r.model_number, c.item_name,
            r.format, r.since, r.all_units, r.page, r.unit_count,
            r.first_serial, r.last_serial, e.name AS printed_by_name, r.printed_at
       FROM print_runs r
       LEFT JOIN sources src ON src.id = r.source_id
       LEFT JOIN catalog c ON c.model_number = r.model_number
       LEFT JOIN employees e ON e.id = r.printed_by
       ${where}
      ORDER BY r.printed_at DESC
      LIMIT ?`,
    args
  );
}

/** The link that reproduces a run exactly — paper sheet or Zebra file. */
export function reprintHref(r: PrintRun): string {
  const q: string[] = [];
  if (r.model_number) q.push(`model=${encodeURIComponent(r.model_number)}`);
  if (r.since && !r.all_units) q.push(`since=${encodeURIComponent(r.since)}`);
  if (r.all_units) q.push("all=1");

  if (r.format === "zpl") {
    return `/api/labels?source=${r.source_id}${q.length ? "&" + q.join("&") : ""}`;
  }
  if (r.page) q.push(`page=${r.page}`);
  return `/admin/intake/${r.source_id}/print${q.length ? "?" + q.join("&") : ""}`;
}
