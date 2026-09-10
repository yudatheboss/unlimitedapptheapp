import { NextRequest } from "next/server";
import { db, nowIso } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * The ZKTeco terminal's end of the wire.
 *
 * **The device is the client and we are the server.** That is the whole shape
 * of ADMS, and it is the opposite of how the rest of this app talks to the
 * outside: nothing dials the reader, the reader dials us, every minute,
 * forever. So there is no polling job to write and no credential to hold. What
 * there is instead is a public endpoint with no session, which is why this file
 * writes to exactly one table and can reach nothing else.
 *
 * **This is step one and it deliberately understands nothing.** It records what
 * arrives and answers well enough to keep the conversation going. ZK firmware
 * differs between models in field order, table names and even the path, so a
 * parser written now would be written against the manual rather than against
 * this device. Read `device_pushes` first, then write the parser.
 *
 * The route is a catch-all for the same reason. Depending on firmware the
 * terminal may call `/iclock/cdata`, `/iclock/cdata.aspx`, `/iclock/ratelog`,
 * `/iclock/fdata` or `/iclock/querydata`. Catching the lot means a device that
 * speaks a dialect we did not expect still gets recorded rather than a 404,
 * and a 404 is the one answer that makes a terminal give up.
 */

/* Plain text, no charset, no caching. Terminals parse the body with something
   close to strcmp and some of them choke on a charset parameter. */
function reply(body: string): Response {
  return new Response(body, {
    status: 200,
    headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" },
  });
}

/**
 * Hand over the next queued command, and mark it as gone.
 *
 * Marked delivered rather than deleted: the device answers separately on
 * `/iclock/devicecmd`, and a command with no record of having been sent is a
 * command nobody can tell was ignored.
 */
async function nextCommand(sn: string): Promise<string | null> {
  try {
    const conn = await db();
    const row = await conn.get<{ id: number; cmd: string }>(
      `SELECT id, cmd FROM device_commands
        WHERE delivered_at IS NULL AND (sn IS NULL OR sn = ?)
        ORDER BY id LIMIT 1`,
      [sn]
    );
    if (!row) return null;
    await conn.run("UPDATE device_commands SET delivered_at = ? WHERE id = ?", [nowIso(), row.id]);
    return `C:${row.id}:${row.cmd}`;
  } catch {
    /* Never fail the device over our own bookkeeping — see `record`. */
    return null;
  }
}

/**
 * Record what arrived, and **do not keep the silence.**
 *
 * A terminal polls every few seconds forever. Storing each poll as a row cost
 * 36,141 rows and 142MB by 10 Sep 2026 to hold 65 rows of real content, made
 * `device_pushes` the largest table in the database, and pushed the nightly
 * backup past GitHub's 100MB file limit so the off-site copy stopped working
 * without anybody noticing.
 *
 * **Anything carrying content is still written in full, exactly as before.**
 * That is the punch log, the roster, the raw evidence behind a payroll figure,
 * and none of it is summarised or thinned. What is no longer kept is the empty
 * ask, because every one of those rows said the same thing: the box is on. That
 * is one timestamp per reader, and it now lives in `device_seen` as one row
 * that is overwritten rather than a row that is added.
 */
async function record(
  req: NextRequest,
  path: string,
  body: string,
  replied: string
): Promise<void> {
  const url = new URL(req.url);
  const sn = url.searchParams.get("SN");
  const table = url.searchParams.get("table");
  const hasContent = body.length > 0 || table != null;

  /* The heartbeat, for every request including the empty ones. Bounded by the
     number of readers on the wall, so it cannot run away. */
  if (sn) {
    try {
      const conn = await db();
      const hit = await conn.run(
        `UPDATE device_seen
            SET last_seen_at = ?, polls = polls + 1
                ${hasContent ? ", last_body_at = ?" : ""}
          WHERE sn = ?`,
        hasContent ? [nowIso(), nowIso(), sn] : [nowIso(), sn]
      );
      if (!hit.changes) {
        await conn.run(
          `INSERT INTO device_seen (sn, last_seen_at, last_body_at, polls) VALUES (?, ?, ?, 1)`,
          [sn, nowIso(), hasContent ? nowIso() : null]
        );
      }
    } catch {
      /* Never fail the device over our own bookkeeping — see below. */
    }
  }

  /* **An empty poll is not filed.** It carried no body and named no table, so
     there is nothing in it a person could ever want to read. */
  if (!hasContent) return;

  try {
    const conn = await db();
    await conn.run(
      `INSERT INTO device_pushes
         (received_at, sn, method, path, query, table_name, headers, body, body_bytes, replied)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        nowIso(),
        sn,
        req.method,
        path,
        url.search || null,
        table,
        JSON.stringify(Object.fromEntries(req.headers)),
        body || null,
        body.length,
        replied,
      ]
    );
  } catch {
    /* **Never fail the device over our own bookkeeping.** A terminal that gets
       a 500 backs off and, on some firmware, stops trying. Losing one capture
       row is cheaper than losing the device. */
  }
}

/**
 * The handshake, and the only response here with real content.
 *
 * The terminal opens with `GET /iclock/cdata?SN=...&options=all` and expects a
 * block of settings back. Getting this wrong is the usual reason a device
 * "connects" and then never sends anything.
 *
 * `Stamp` and `OpStamp` are watermarks: the device sends records newer than
 * these. **9999 is deliberate for now** — it asks for everything the device is
 * holding, which is what a first capture wants. Once records are being stored
 * these become the last one we saw, or every reconnect replays the backlog.
 *
 * `Realtime=1` is the setting that matters day to day: it tells the terminal to
 * push a punch as it happens rather than batching it to `TransTimes`.
 */
function options(sn: string): string {
  return [
    `GET OPTION FROM:${sn}`,
    "Stamp=9999",
    "OpStamp=9999",
    "PhotoStamp=9999",
    "ErrorDelay=30",
    "Delay=10",
    "TransTimes=00:00;14:00",
    "TransInterval=1",
    "TransFlag=TransData AttLog\tOpLog\tAttPhoto\tEnrollFP\tEnrollUser\tChgUser\tChgFP\tUserPic\tFACE",
    "Realtime=1",
    "Encrypt=0",
    "TimeZone=-4",
    "OPERLOGStamp=9999",
    "",
  ].join("\n");
}

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ path: string[] }> }
): Promise<Response> {
  const { path } = await ctx.params;
  const leaf = (path ?? []).join("/");
  const url = new URL(req.url);
  const sn = url.searchParams.get("SN") ?? "";

  let body: string;
  /* `cdata` with options is the handshake. `cdata` without them is a device
     pushing by GET, which older firmware does. */
  if (leaf.startsWith("cdata") && url.searchParams.has("options")) {
    body = options(sn);
  } else if (leaf.startsWith("getrequest")) {
    /* **This is the only way to ask the device anything.** ADMS is pull-only
       from our side: the terminal polls this every few seconds asking whether
       there is work for it, and the answer used to always be "OK" — nothing.
       So the app knew the device's punches and not its people, and asked a
       human to type in the numbers.
       
       A queued command goes out here as `C:<id>:<CMD>` and the device reports
       back to `/iclock/devicecmd`. One per poll, oldest first: firmware varies
       on whether it will take a batch, and it polls often enough that one at a
       time costs nothing. */
    body = (await nextCommand(sn)) ?? "OK";
  } else {
    body = "OK";
  }

  await record(req, `/iclock/${leaf}`, "", body);
  return reply(body);
}

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ path: string[] }> }
): Promise<Response> {
  const { path } = await ctx.params;
  const leaf = (path ?? []).join("/");
  const raw = await req.text().catch(() => "");

  /* Attendance and operation logs are answered with the number of lines taken.
     Some firmware accepts a bare OK, some wants the count, and answering with
     the count satisfies both. The lines are counted, not parsed: this endpoint
     still does not claim to know what they mean. */
  /* The device reporting what became of a command it was given. Recorded
     against the command so a request that quietly failed can be seen to have
     failed, rather than looking forever pending. */
  if (leaf.startsWith("devicecmd")) {
    const id = Number((raw.match(/\bID=(\d+)/) ?? [])[1]);
    if (Number.isFinite(id) && id > 0) {
      try {
        const conn = await db();
        await conn.run(
          "UPDATE device_commands SET result = ?, done_at = ? WHERE id = ?",
          [raw.slice(0, 500), nowIso(), id]
        );
      } catch { /* bookkeeping only */ }
    }
  }

  const lines = raw.split("\n").filter((l) => l.trim().length > 0).length;
  const body = leaf.startsWith("cdata") ? `OK: ${lines}` : "OK";

  await record(req, `/iclock/${leaf}`, raw, body);
  return reply(body);
}
