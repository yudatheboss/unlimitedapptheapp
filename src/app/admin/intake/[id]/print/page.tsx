/* scope-ok: prints the labels for one batch, found by id. */
import { notFound } from "next/navigation";
import Link from "next/link";
import QRCode from "qrcode";
import { requireView } from "@/lib/auth";
import { db } from "@/lib/db";
import type { Source } from "@/lib/types";
import { btnCls, btnSecondary } from "@/components/ui";
import PrintButton from "./PrintButton";

export const dynamic = "force-dynamic";

/**
 * Sticker sheets, paginated. Rendering thousands of QR images in one request
 * times out and produces an unusable page, so a page is capped at PAGE_SIZE.
 * Printing one model at a time is also the safest way to work — a run that
 * contains a single model cannot end up on the wrong machine.
 */
const PAGE_SIZE = 250;

export default async function PrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ all?: string; since?: string; model?: string; page?: string; layout?: string; only?: string }>;
}) {
  await requireView();
  const { id } = await params;
  const { all, since, model, page, layout, only } = await searchParams;
  // "sheet" = the letter-size cut-out grid. "roll" = one label per 2"x1" page,
  // for a Zebra loaded with 2x1 stock — the browser's print dialog does the
  // printing, so no ZPL knowledge is needed.
  const roll = layout === "roll";
  const conn = await db();
  const source = await conn.get<Source>("SELECT * FROM sources WHERE id = ?", [Number(id)]);
  if (!source) notFound();

  const batchOnly = Boolean(since && !all);
  const where: string[] = ["u.source_id = ?"];
  const args: (string | number)[] = [source!.id];
  if (model) { where.push("u.model_number = ?"); args.push(model); }
  if (batchOnly) { where.push("u.created_at >= ?"); args.push(since!); }
  // One serial only. The returns desk sends people here after grading a single
  // machine, and the standing returns batch grows forever — without this the
  // link would offer a sheet of every return ever taken in.
  if (only) { where.push("UPPER(u.serial) = ?"); args.push(only.toUpperCase()); }
  const whereSql = where.join(" AND ");

  // Model breakdown for the "print one model at a time" picker.
  const byModel = await conn.all<{ model_number: string; item_name: string | null; n: number }>(
    `SELECT u.model_number, c.item_name, COUNT(*) AS n
     FROM units u LEFT JOIN catalog c ON c.model_number = u.model_number
     WHERE u.source_id = ? ${batchOnly ? "AND u.created_at >= ?" : ""}
     GROUP BY u.model_number, c.item_name ORDER BY c.item_name`,
    batchOnly ? [source!.id, since!] : [source!.id]
  );

  const totalRow = await conn.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM units u WHERE ${whereSql}`,
    args
  );
  const total = Number(totalRow?.n ?? 0);
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const current = Math.min(Math.max(1, Number(page ?? 1)), pageCount);

  const units = await conn.all<{ serial: string; model_number: string; item_name: string | null; condition: string }>(
    `SELECT u.serial, u.model_number, c.item_name, u.condition
     FROM units u LEFT JOIN catalog c ON c.model_number = u.model_number
     WHERE ${whereSql}
     ORDER BY u.model_number, u.serial
     LIMIT ? OFFSET ?`,
    [...args, PAGE_SIZE, (current - 1) * PAGE_SIZE]
  );

  const packs = new Map<string, { itemName: string; stickers: { serial: string; qr: string; isNew: boolean }[] }>();
  for (const u of units) {
    if (!packs.has(u.model_number)) {
      packs.set(u.model_number, { itemName: u.item_name ?? u.model_number, stickers: [] });
    }
    const qr = await QRCode.toDataURL(u.serial, { margin: 0, width: 220, errorCorrectionLevel: "M" });
    packs.get(u.model_number)!.stickers.push({ serial: u.serial, qr, isNew: u.condition === "NEW" });
  }

  const qs = (over: Record<string, string | undefined>) => {
    const merged: Record<string, string | undefined> = { all, since, model, page: String(current), layout, ...over };
    const parts = Object.entries(merged)
      .filter(([, v]) => v)
      .map(([k, v]) => `${k}=${encodeURIComponent(v!)}`);
    return `/admin/intake/${source!.id}/print${parts.length ? "?" + parts.join("&") : ""}`;
  };
  const zplHref =
    `/api/labels?source=${source!.id}` +
    (model ? `&model=${encodeURIComponent(model)}` : "") +
    (batchOnly ? `&since=${encodeURIComponent(since!)}` : "&all=1");

  return (
    <div className="bg-white text-black">
      <div className="no-print mb-4 flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <Link href={`/admin/intake/${source!.id}`} className={btnSecondary}>← Back</Link>
          <PrintButton
            className={btnCls}
            sourceId={source!.id}
            modelNumber={model ?? null}
            since={batchOnly ? since! : null}
            all={!batchOnly}
            page={pageCount > 1 ? current : null}
            serials={units.map((u) => u.serial)}
          />
          <span className="inline-flex overflow-hidden rounded-lg border border-slate-300 bg-white text-sm">
            <Link
              href={qs({ layout: undefined })}
              className={`px-3 py-1.5 font-medium ${!roll ? "bg-slate-900 text-white" : "text-slate-600"}`}
            >
              ✂️ Cut-out sheet
            </Link>
            <Link
              href={qs({ layout: "roll" })}
              className={`px-3 py-1.5 font-medium ${roll ? "bg-slate-900 text-white" : "text-slate-600"}`}
            >
              🏷 2×1 labels
            </Link>
          </span>
          <a href={zplHref} className={btnSecondary}>⬇ Zebra file (.zpl)</a>
          <span className="text-sm text-slate-600">
            {total} sticker{total === 1 ? "" : "s"} ·{" "}
            {batchOnly ? "the batch you just added" : "every machine in this shipment"}
            {model ? ` · ${model} only` : ""}
          </span>
          {/* Only offered when there is a batch to narrow to. Without `since`
              this rendered a link that produced the identical view. */}
          {since && (
            <Link href={qs({ all: batchOnly ? "1" : undefined, since: batchOnly ? undefined : since, page: "1" })}
              className="text-sm text-sky-700 underline">
              {batchOnly ? "Show every machine" : "Show latest batch only"}
            </Link>
          )}
        </div>

        {byModel.length > 1 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Print one model at a time:
            </span>
            <Link
              href={qs({ model: undefined, page: "1" })}
              className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                !model ? "bg-slate-900 text-white" : "border border-slate-300 bg-white text-slate-600"
              }`}
            >
              All models
            </Link>
            {byModel.map((m) => (
              <Link
                key={m.model_number}
                href={qs({ model: m.model_number, page: "1" })}
                className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                  model === m.model_number
                    ? "bg-slate-900 text-white"
                    : "border border-slate-300 bg-white text-slate-600"
                }`}
              >
                {m.item_name ?? m.model_number} · {Number(m.n)}
              </Link>
            ))}
          </div>
        )}

        {pageCount > 1 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Page {current} of {pageCount} — print each page separately:
            </span>
            {Array.from({ length: pageCount }, (_, i) => i + 1).map((n) => (
              <Link
                key={n}
                href={qs({ page: String(n) })}
                className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                  n === current
                    ? "bg-slate-900 text-white"
                    : "border border-slate-300 bg-white text-slate-600"
                }`}
              >
                {n}
              </Link>
            ))}
          </div>
        )}
      </div>

      {roll && (
        <>
          {/* The page itself becomes 2in x 1in, so the Zebra driver feeds
              exactly one label per sticker. Scoped to roll mode only. */}
          <style>{`@media print {
            @page { size: 2in 1in; margin: 0; }
            /* Zero every wrapper the admin layout adds. The main element's
               py-6 padding was printing as a quarter-inch lead-in, which
               pushed the FIRST label across two physical labels. */
            html, body, main { margin: 0 !important; padding: 0 !important; max-width: none !important; }
            .label-2x1:first-of-type { break-before: avoid; page-break-before: avoid; }
          }`}</style>
          <div className="no-print mb-4 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900">
            <span className="font-semibold">Printing on the Zebra:</span> hit Print, choose the
            Zebra, and make sure the print dialog says <span className="font-semibold">scale 100%</span>{" "}
            and <span className="font-semibold">margins: none</span>. In the Zebra&apos;s Windows
            driver the stock size should be set once to <span className="font-semibold">2.00 × 1.00 in</span>.
            Each sticker prints as its own label — no cutting.
          </div>
        </>
      )}

      {total === 0 && (
        <p className="p-8 text-center text-slate-500">
          Nothing to print for this shipment yet.
        </p>
      )}

      {roll &&
        [...packs.entries()].flatMap(([modelNo, pack]) =>
          pack.stickers.map((st) => (
            <div key={st.serial} className="label-2x1">
              <div className="label-2x1-top">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={st.qr} alt={st.serial} className="label-2x1-qr" />
                <div className="label-2x1-text">
                  <div className="label-2x1-name">{pack.itemName}</div>
                  <div className="label-2x1-model">{st.isNew ? <b>NEW · </b> : null}{modelNo}</div>
                </div>
              </div>
              {/* The serial is the longest single line, so it gets the longest
                  dimension: the full width of the label, centered. */}
              <div className="label-2x1-serial">{st.serial}</div>
            </div>
          ))
        )}

      {!roll && [...packs.entries()].map(([modelNo, pack]) => (
        <section key={modelNo} className="print-pack mb-8">
          <header className="mb-3 border-b-4 border-black pb-2">
            <div className="text-2xl font-black">{pack.itemName}</div>
            <div className="font-mono text-sm">
              {modelNo} · {pack.stickers.length} stickers · {source!.name}
              {pageCount > 1 ? ` · page ${current}/${pageCount}` : ""}
            </div>
          </header>
          <div className="grid grid-cols-4 gap-3">
            {pack.stickers.map((s) => (
              <div
                key={s.serial}
                className="flex flex-col items-center justify-center rounded border border-dashed border-slate-300 p-2"
                style={{ breakInside: "avoid" }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={s.qr} alt={s.serial} className="h-28 w-28" />
                {s.isNew && (
                  <div className="mt-1 rounded bg-black px-1.5 text-[9px] font-bold tracking-wide text-white">
                    NEW
                  </div>
                )}
                <div className="mt-1 text-center font-mono text-[9px] leading-tight">{s.serial}</div>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
