import Link from "next/link";
import { PageHead } from "@/components/PageHead";
import { requireAdmin } from "@/lib/auth";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { db } from "@/lib/db";
import { resolveRange } from "@/lib/format";
import { ingestPunches, punchAudit, readerHealth, syncDeviceUsers, type AuditDay } from "@/lib/timeclock";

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

const hm = (t: string) => t.slice(11, 16);

/**
 * The punch log, raw and worked out, on one page.
 *
 * **A payroll figure you cannot check is a figure you cannot argue with.**
 * Owner, 6 Sep 2026: *"Is there a way you can add raw scan logs that I can just
 * look at the actual data if I have to — raw and processed."*
 *
 * So the page reads in two halves. The top is every press the reader recorded,
 * grouped into the days they make, with the repeats it ignored struck through
 * and the hours that come out at the end of the row. The bottom is the traffic
 * itself, byte for byte, interpreting nothing.
 *
 * **The poll noise is hidden by default, and that is the whole reason this page
 * needed rewriting.** The terminal asks `/iclock/getrequest` every few seconds
 * whether there is work for it, and those empty GETs were 11,943 of the 11,979
 * rows on file. A list of the newest 200 was therefore 200 polls, every time —
 * the punches were thousands of rows back and could not be reached from here at
 * all. Now anything carrying a body is shown first and the polls are one click
 * away, because they answer a different question: whether the device is alive.
 */
export default async function DevicesPage({
  searchParams,
}: {
  searchParams: Promise<{ p?: string; from?: string; to?: string; polls?: string }>;
}) {
  const me = await requireAdmin();
  const sp = await searchParams;
  const here = await currentWarehouse(me);
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;
  const range = resolveRange({ ...sp, p: sp.p ?? "30d" });
  const showPolls = sp.polls === "1";

  /* Read anything that arrived since the last look, so the worked-out half is
     never behind the raw half on the same screen — and link the reader's own
     names to the roster, or every row here reads "unclaimed PIN" purely because
     nobody happened to open the team page first. */
  await ingestPunches();
  await syncDeviceUsers();

  const conn = await db();
  const audit = await punchAudit(scope, range.start, range.end);
  const health = await readerHealth();

  /* scope-ok: a terminal is a box on a wall and has never been tied to a
     building. Filtering its own traffic by warehouse would hide the very rows
     this page exists to show. */
  const rows = await conn.all<Push>(
    `SELECT id, received_at, sn, method, path, query, table_name, body, body_bytes, replied
       FROM device_pushes
      WHERE ${showPolls ? "1 = 1" : "body_bytes > 0"}
      ORDER BY id DESC LIMIT 150`
  );
  /* Counted from `device_seen`, not from the rows on file. Empty polls are no
     longer stored, so counting stored rows would report a reader that has
     spoken to us ten thousand times as having sent eleven things. */
  const devices = await conn.all<{ sn: string | null; n: number; last: string }>(
    `SELECT sn, polls AS n, last_seen_at AS last
       FROM device_seen ORDER BY last_seen_at DESC`
  );

  const byDay = new Map<string, AuditDay[]>();
  for (const a of audit) byDay.set(a.day.day, [...(byDay.get(a.day.day) ?? []), a]);

  const qs = (extra: Record<string, string>) =>
    "?" +
    new URLSearchParams({ from: range.start, to: range.end, ...(showPolls ? { polls: "1" } : {}), ...extra }).toString();

  return (
    <div className="flex flex-col gap-4">
      <PageHead
        back={{ href: "/admin/employees", label: "Team" }}
        title="Punch log"
        meta={
          <>
  <p className="mt-1 text-sm text-slate-500">
            Every press the reader recorded and the hours they come to. The traffic itself is at the
            bottom, exactly as it arrived.
          </p>
          </>
        }
      />

      {health.quietHours != null && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-800">
          The reader has not sent a punch in {health.quietHours} hours. It is still connected, so
          these hours are missing rather than unworked.
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {devices.map((d) => (
          <span
            key={d.sn ?? "none"}
            className="inline-flex items-center gap-2 rounded-lg border border-pane-edge bg-pane px-3 py-1.5 text-xs shadow-sm"
          >
            {/* A reader that has spoken in the last two hours is alive. The dot
                says so before the timestamp has been read, which is the only
                question anybody opens this row for. */}
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                health.quietHours == null ? "bg-emerald-500" : "bg-amber-500"
              }`}
              aria-hidden
            />
            <b className="font-mono">{d.sn ?? "no serial"}</b>
            <span className="tabular-nums text-slate-500">
              {d.n} requests · last {d.last.slice(0, 19).replace("T", " ")}
            </span>
          </span>
        ))}
      </div>

      {/* ---------------------------------------------------- worked out ---- */}
      <section className="pane">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-pane-edge px-4 py-3">
          <h2 className="font-semibold text-slate-900">
            Presses and hours <span className="font-normal text-slate-500">· {range.label}</span>
          </h2>
          <form className="flex items-end gap-2 text-xs">
            {showPolls && <input type="hidden" name="polls" value="1" />}
            <input
              type="date" name="from" defaultValue={range.start}
              className="rounded-lg border border-slate-300 bg-white px-2 py-1 tabular-nums focus:border-sky-500 focus:outline-none"
            />
            <input
              type="date" name="to" defaultValue={range.end}
              className="rounded-lg border border-slate-300 bg-white px-2 py-1 tabular-nums focus:border-sky-500 focus:outline-none"
            />
            <button className="press rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:border-slate-400 hover:bg-slate-50">
              Show
            </button>
          </form>
        </div>

        {audit.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-slate-500">
            No presses recorded in these dates. Widen the dates above, or check that the reader is
            still sending.
          </p>
        ) : (
          <div className="divide-y divide-pane-edge/70">
            {[...byDay.entries()].map(([day, list]) => (
              <div key={day} className="px-4 py-3">
                <div className="text-[11px] font-semibold uppercase tracking-wide tabular-nums text-slate-400">
                  {day}
                </div>
                <div className="mt-2 flex flex-col gap-2">
                  {list.map((a) => (
                    <div
                      key={a.pin + a.day.day}
                      className="flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-lg px-1 py-0.5 text-sm hover:bg-sky-50/60"
                    >
                      <span className="w-40 shrink-0 font-medium text-slate-900">
                        {a.who}
                        <span className="ml-1.5 font-mono text-[11px] text-slate-400">
                          #{a.pin}
                        </span>
                      </span>
                      {!a.matched && (
                        <span className="rounded bg-amber-100 px-1.5 py-px text-[10px] font-semibold text-amber-800">
                          not on the roster
                        </span>
                      )}
                      <span className="font-mono text-xs text-slate-600">
                        {a.day.sessions.map((s, i) => (
                          <span key={i} className="mr-2">
                            {hm(s.in)}
                            {s.out ? `–${hm(s.out)}` : "–?"}
                          </span>
                        ))}
                        {/* The presses that were ignored, shown struck through,
                            so the sum can be read rather than taken on trust. */}
                        {a.day.dropped.map((t) => (
                          <span key={t} className="mr-2 text-slate-400 line-through">
                            {hm(t)}
                          </span>
                        ))}
                      </span>
                      <span
                        className={`ml-auto shrink-0 font-semibold tabular-nums ${
                          a.day.open ? "text-amber-700" : "text-slate-900"
                        }`}
                      >
                        {a.day.open ? "no clock-out" : `${a.day.hours.toFixed(2)}h`}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
        <p className="border-t border-pane-edge px-4 py-2 text-[11px] text-slate-500">
          A struck-through time is a second press within four minutes of the one before it, ignored
          at the reader and again here. A day with an odd number of presses counts as nothing,
          because there is no way to tell which press is missing.
        </p>
      </section>

      {/* ---------------------------------------------------------- raw ---- */}
      <section className="flex flex-col gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-semibold text-slate-900">What the reader sent</h2>
          <Link
            href={qs(showPolls ? { polls: "0" } : { polls: "1" })}
            className="press rounded-lg border border-pane-edge bg-pane px-2.5 py-1 text-xs font-semibold text-sky-700 shadow-sm hover:border-sky-300 hover:bg-sky-50"
          >
            {showPolls ? "Hide the empty polls" : "Include the empty polls"}
          </Link>
        </div>
        {rows.length === 0 ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-3 text-sm text-amber-900">
            <p className="font-semibold">Nothing has arrived yet.</p>
            <p className="mt-1">
              The reader has not reached this server. On the terminal, under Cloud Server Setting,
              set Enable Domain Name to ON, Server Address to unlimitedapp.net, Server Port to 443
              and HTTPS to ON. If it still says nothing, the terminal cannot negotiate TLS and it
              needs to talk to a plain HTTP address instead.
            </p>
          </div>
        ) : (
          <ul className="flex flex-col gap-2">
            {rows.map((r) => (
              <li key={r.id} className="pane p-3">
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
                  answered{" "}
                  <span className="font-mono text-slate-700">{r.replied?.split("\n")[0]}</span>
                  {r.body_bytes > 0 && <span className="text-slate-400"> · {r.body_bytes} bytes in</span>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
