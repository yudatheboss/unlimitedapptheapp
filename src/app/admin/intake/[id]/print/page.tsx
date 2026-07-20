import { notFound } from "next/navigation";
import Link from "next/link";
import QRCode from "qrcode";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import type { Source } from "@/lib/types";
import { btnCls, btnSecondary } from "@/components/ui";
import PrintButton from "./PrintButton";

export const dynamic = "force-dynamic";

/**
 * Sticker packs: one pack per model, model name on the pack header (not on each
 * sticker). Default layout fits Avery-style sheets; adjust the grid for a
 * thermal label printer.
 */
export default async function PrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ all?: string }>;
}) {
  await requireAdmin();
  const { id } = await params;
  const { all } = await searchParams;
  const conn = await db();
  const source = await conn.get<Source>("SELECT * FROM sources WHERE id = ?", [Number(id)]);
  if (!source) notFound();

  // Default: only unprinted (LABELED) units. ?all=1 reprints everything.
  const units = await conn.all<{ serial: string; model_number: string; item_name: string | null }>(
    `SELECT u.serial, u.model_number, c.item_name
     FROM units u LEFT JOIN catalog c ON c.model_number = u.model_number
     WHERE u.source_id = ? ${all ? "" : "AND u.state = 'LABELED'"}
     ORDER BY u.model_number, u.serial`,
    [source!.id]
  );

  const packs = new Map<string, { itemName: string; stickers: { serial: string; qr: string }[] }>();
  for (const u of units) {
    if (!packs.has(u.model_number)) {
      packs.set(u.model_number, { itemName: u.item_name ?? u.model_number, stickers: [] });
    }
    const qr = await QRCode.toDataURL(u.serial, { margin: 0, width: 220, errorCorrectionLevel: "M" });
    packs.get(u.model_number)!.stickers.push({ serial: u.serial, qr });
  }

  return (
    <div className="bg-white text-black">
      <div className="no-print mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
        <Link href={`/admin/intake/${source.id}`} className={btnSecondary}>← Back</Link>
        <PrintButton className={btnCls} />
        <span className="text-sm text-slate-600">
          {units.length} stickers in {packs.size} pack(s) — {all ? "reprinting ALL units" : "unprinted (labeled) units only"}
        </span>
        <Link
          href={all ? `/admin/intake/${source.id}/print` : `/admin/intake/${source.id}/print?all=1`}
          className="text-sm text-sky-700 underline"
        >
          {all ? "Show only labeled" : "Reprint all units"}
        </Link>
      </div>

      {packs.size === 0 && (
        <p className="p-8 text-center text-slate-500">
          No stickers to print. Enter quantities on the source page first (or switch to “Reprint all units”).
        </p>
      )}

      {[...packs.entries()].map(([model, pack]) => (
        <section key={model} className="print-pack mb-8">
          {/* Pack header: the model name goes on TOP of the pack */}
          <header className="mb-3 border-b-4 border-black pb-2">
            <div className="text-2xl font-black">{pack.itemName}</div>
            <div className="font-mono text-sm">{model} · {pack.stickers.length} stickers · {source.name}</div>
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
                <div className="mt-1 text-center font-mono text-[9px] leading-tight">{s.serial}</div>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
