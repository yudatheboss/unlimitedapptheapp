import { notFound, redirect } from "next/navigation";
import QRCode from "qrcode";
import { db } from "@/lib/db";
import { currentKiosk } from "@/lib/kiosk";
import PrintNow from "./PrintNow";

export const dynamic = "force-dynamic";

/**
 * The sticker sheet for a station.
 *
 * **2in x 1in by default**, the same roll layout the admin print page offers —
 * because that is the stock actually loaded in the Zebra, and a kiosk exists to
 * print without anybody choosing anything. The admin page defaults to the
 * letter-size cut-out grid and makes you pick "roll"; a labelling station should
 * not ask a question whose answer is always the same.
 *
 * The markup and the `label-2x1` classes are shared with that page, so the two
 * cannot drift into printing different labels for the same warehouse.
 *
 * The admin print page requires a staff login, which a station does not have.
 * This is reached by the station's own credential and shows only a batch that
 * same station created.
 */
export default async function KioskPrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ since?: string }>;
}) {
  const kiosk = await currentKiosk();
  if (!kiosk) redirect("/login");
  const { id } = await params;
  const { since } = await searchParams;
  const sourceId = Number(id);
  if (!Number.isFinite(sourceId)) notFound();

  const conn = await db();
  /* Only a batch this station made. A station is signed in all day on a shared
     PC, so it must not be a key to the whole warehouse. */
  const src = await conn.get<{ id: number; name: string }>(
    "SELECT id, name FROM sources WHERE id = ? AND kiosk_id = ?",
    [sourceId, kiosk.id]
  );
  if (!src) notFound();

  const units = await conn.all<{ serial: string; model_number: string; condition: string | null }>(
    `SELECT u.serial, u.model_number, u.condition FROM units u
      WHERE u.source_id = ?${since ? " AND u.created_at >= ?" : ""}
      ORDER BY u.serial`,
    since ? [sourceId, since] : [sourceId]
  );

  const names = new Map<string, string>();
  for (const u of units) {
    if (names.has(u.model_number)) continue;
    const row = await conn.get<{ item_name: string | null }>(
      "SELECT item_name FROM catalog WHERE model_number = ?",
      [u.model_number]
    );
    names.set(u.model_number, (row?.item_name ?? "").trim() || u.model_number);
  }

  const stickers = await Promise.all(
    units.map(async (u) => ({
      serial: u.serial,
      model: u.model_number,
      itemName: names.get(u.model_number) ?? u.model_number,
      isNew: u.condition === "NEW",
      qr: await QRCode.toDataURL(u.serial, { margin: 0, width: 260 }),
    }))
  );

  return (
    <div>
      {/* The page itself becomes 2in x 1in, so the Zebra feeds exactly one
          label per sticker. Everything the browser would otherwise add as
          padding is zeroed, because a quarter-inch lead-in pushes the first
          label across two physical stickers. */}
      <style>{`@media print {
        @page { size: 2in 1in; margin: 0; }
        html, body, main { margin: 0 !important; padding: 0 !important; max-width: none !important; }
        .label-2x1:first-of-type { break-before: avoid; page-break-before: avoid; }
      }`}</style>

      <div className="no-print flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <div className="text-sm font-bold">{src.name}</div>
          <div className="text-xs text-slate-500">
            {stickers.length} label{stickers.length === 1 ? "" : "s"} · 2.00 × 1.00 in
          </div>
        </div>
        {/* The sheet opens in this tab now, so this is the only way back and it
            is pressed once per batch all day — sized to be hit without looking,
            like the buttons on the station itself. */}
        <div className="flex gap-2">
          <a
            href="/kiosk"
            className="rounded-xl border-2 border-slate-300 px-5 py-3 text-base font-bold text-slate-700 active:bg-slate-100"
          >
            ← Back to the station
          </a>
          {/* Presses itself only on the way out of a fresh batch — the kiosk
              adds `since` when it sends the worker here after printing. A
              reprint from the history, or an admin opening the sheet from the
              station's page, carries no `since` and waits to be asked: those
              are people looking, not people printing. */}
          <PrintNow auto={Boolean(since)} />
        </div>
      </div>

      <div className="no-print mx-4 mb-4 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900">
        <span className="font-semibold">On the Zebra:</span> print at{" "}
        <span className="font-semibold">scale 100%</span> with{" "}
        <span className="font-semibold">margins: none</span>, and set the driver&apos;s stock size
        once to <span className="font-semibold">2.00 × 1.00 in</span>. Each sticker is its own
        label — no cutting.
      </div>

      {stickers.length === 0 ? (
        <p className="p-8 text-center text-slate-500">Nothing to print for this batch.</p>
      ) : (
        stickers.map((st) => (
          <div key={st.serial} className="label-2x1">
            <div className="label-2x1-top">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={st.qr} alt={st.serial} className="label-2x1-qr" />
              <div className="label-2x1-text">
                <div className="label-2x1-name">{st.itemName}</div>
                <div className="label-2x1-model">
                  {st.isNew ? <b>NEW · </b> : null}
                  {st.model}
                </div>
              </div>
            </div>
            {/* The serial is the longest single line, so it gets the longest
                dimension: the full width of the label, centered. */}
            <div className="label-2x1-serial">{st.serial}</div>
          </div>
        ))
      )}
    </div>
  );
}
