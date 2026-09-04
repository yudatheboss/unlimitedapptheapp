import Link from "next/link";
import { backCls } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

type Push = {
  id: number;
  received_at: string;
  sn: string | null;
  method: string;
  path: string;
  query: string | null;
  table_name: string | null;
  body: string | null;
  body_bytes: number;
  replied: string | null;
};

/**
 * What the fingerprint reader has actually said to us.
 *
 * **A window, not a feature.** The terminal talks a protocol whose details
 * differ by firmware, and the only way to write a correct parser is to read the
 * real traffic first. This page is that reading. It shows the raw request, the
 * raw body and what we answered, newest first, and interprets none of it.
 *
 * It is also the diagnosis when a device goes quiet: no rows at all means the
 * terminal never reached us, which is a network or TLS problem rather than a
 * protocol one, and those two look identical from the device's screen.
 */
export default async function DevicesPage() {
  await requireAdmin();
  const conn = await db();

  /* scope-ok: a terminal has not been tied to a building yet. That is the next
     decision after the capture is read, and inventing a filter now would hide
     the very rows this page exists to show. */
  const rows = await conn.all<Push>(
    `SELECT id, received_at, sn, method, path, query, table_name, body, body_bytes, replied
       FROM device_pushes ORDER BY id DESC LIMIT 200`
  );
  const devices = await conn.all<{ sn: string | null; n: number; last: string }>(
    `SELECT sn, COUNT(*) AS n, MAX(received_at) AS last
       FROM device_pushes GROUP BY sn ORDER BY MAX(received_at) DESC`
  );

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href="/admin" className={backCls}>
          ← Admin
        </Link>
        <h1 className="text-xl font-bold">Device traffic</h1>
        <p className="mt-1 text-sm text-slate-500">
          Everything the fingerprint reader has sent, exactly as it sent it. Nothing here is read
          into inventory yet.
        </p>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-3 text-sm text-amber-900">
          <p className="font-semibold">Nothing has arrived yet.</p>
          <p className="mt-1">
            The reader has not reached this server. On the terminal, under Cloud Server Setting, set
            Enable Domain Name to ON, Server Address to unlimitedapp.net, Server Port to 443 and
            HTTPS to ON. If it still says nothing, the terminal cannot negotiate TLS and it needs to
            talk to a plain HTTP address instead.
          </p>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {devices.map((d) => (
            <span
              key={d.sn ?? "none"}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
            >
              <b className="font-mono">{d.sn ?? "no serial"}</b>
              <span className="ml-2 text-slate-500">
                {d.n} requests · last {d.last.slice(0, 19).replace("T", " ")}
              </span>
            </span>
          ))}
        </div>
      )}

      <ul className="flex flex-col gap-2">
        {rows.map((r) => (
          <li key={r.id} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <span className="min-w-0 font-mono text-xs font-semibold text-slate-900">
                {r.method} {r.path}
                {r.table_name && (
                  <span className="ml-2 rounded bg-sky-100 px-1.5 py-px text-[10px] font-semibold text-sky-800">
                    {r.table_name}
                  </span>
                )}
              </span>
              <span className="shrink-0 text-[11px] tabular-nums text-slate-500">
                {r.received_at.slice(0, 19).replace("T", " ")}
              </span>
            </div>
            {r.query && (
              <div className="mt-1 break-all font-mono text-[11px] text-slate-400">{r.query}</div>
            )}
            {r.body ? (
              <pre className="mt-2 max-h-64 overflow-auto rounded-lg bg-slate-900 p-2 font-mono text-[11px] leading-relaxed text-slate-100">
                {r.body}
              </pre>
            ) : (
              <div className="mt-1 text-[11px] text-slate-400">no body</div>
            )}
            <div className="mt-1.5 text-[11px] text-slate-500">
              answered <span className="font-mono text-slate-700">{r.replied?.split("\n")[0]}</span>
              {r.body_bytes > 0 && <span className="text-slate-400"> · {r.body_bytes} bytes in</span>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
