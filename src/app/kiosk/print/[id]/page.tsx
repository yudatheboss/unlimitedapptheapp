import { notFound, redirect } from "next/navigation";
import QRCode from "qrcode";
import { db } from "@/lib/db";
import { currentKiosk } from "@/lib/kiosk";
import PrintNow from "./PrintNow";

export const dynamic = "force-dynamic";

/**
 * The sticker sheet, for a station that is not a person.
 *
 * The admin print page requires a staff login, which a kiosk does not have. This
 * is the same sheet reached by the kiosk's own credential, and it shows only the
 * batch that station just made — nothing else in the warehouse is reachable
 * from here.
 */
export default async function KioskPrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ since?: string }>;
}) {
  const kiosk = await currentKiosk();
  if (!kiosk) redirect("/kiosk");
  const { id } = await params;
  const { since } = await searchParams;
  const sourceId = Number(id);
  if (!Number.isFinite(sourceId)) notFound();

  const conn = await db();
  /* Only a batch this station made. A kiosk code is typed on a shared keyboard,
     so it must not be a key to the whole warehouse. */
  const src = await conn.get<{ id: number; name: string }>(
    "SELECT id, name FROM sources WHERE id = ? AND kiosk_id = ?",
    [sourceId, kiosk.id]
  );
  if (!src) notFound();

  const units = await conn.all<{ serial: string; model_number: string }>(
    `SELECT u.serial, u.model_number FROM units u
      WHERE u.source_id = ?${since ? " AND u.created_at >= ?" : ""}
      ORDER BY u.serial`,
    since ? [sourceId, since] : [sourceId]
  );

  const codes = await Promise.all(
    units.map(async (u) => ({
      ...u,
      png: await QRCode.toDataURL(u.serial, { margin: 0, width: 260 }),
    }))
  );

  return (
    <div className="p-4">
      <div className="no-print mb-4 flex items-center justify-between gap-3">
        <div>
          <div className="text-sm font-bold">{src.name}</div>
          <div className="text-xs text-slate-500">{codes.length} labels</div>
        </div>
        <div className="flex gap-2">
          <a href="/kiosk" className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold">
            ← Back to the station
          </a>
          <PrintNow />
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2 print:grid-cols-3">
        {codes.map((c) => (
          <div key={c.serial} className="break-inside-avoid rounded border border-slate-300 p-2 text-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={c.png} alt="" className="mx-auto h-24 w-24" />
            <div className="mt-1 font-mono text-[9px] leading-tight">{c.serial}</div>
            <div className="font-mono text-[9px] font-bold">{c.model_number}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

