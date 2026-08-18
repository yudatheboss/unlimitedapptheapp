import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { ask, parseReply, providerInfo } from "@/lib/ai/provider";
import { readOnlyQuery, ReadOnlyError, MAX_ROWS } from "@/lib/ai/readonly";

export const dynamic = "force-dynamic";

/**
 * Ask a question about the warehouse.
 *
 * The loop is deliberately short: the model asks for data, the data comes back,
 * the model turns it into a sentence. Two round trips, capped — an agent free to
 * keep querying is an agent free to keep spending, and on a free tier that means
 * a per-minute quota burned on one question.
 *
 * **The SQL it ran comes back with every answer.** A cheap model gets some
 * queries wrong, and a wrong query produces a confident wrong number — which is
 * worse than no answer. Showing the query is what makes that visible instead of
 * quietly believed.
 */
const MAX_QUERIES = 3;

export async function POST(req: Request) {
  const me = await getCurrentUser();
  /* Money is on every screen this can reach. Managers never see dollar figures
     elsewhere in the app, and a question box that answers "what did we make last
     month" would be a door around that. */
  if (!me || (me.role !== "admin" && me.role !== "partner")) {
    return NextResponse.json({ error: "Admins and partners only." }, { status: 403 });
  }

  const info = providerInfo();
  if (!info.configured) {
    return NextResponse.json(
      { error: `No ${info.keyVar} is set yet, so there is nothing to ask.` },
      { status: 503 }
    );
  }

  let body: { question?: string; history?: { role: "user" | "assistant"; content: string }[] };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Bad request." }, { status: 400 });
  }
  const question = (body.question ?? "").trim().slice(0, 2000);
  if (!question) return NextResponse.json({ error: "Ask something." }, { status: 400 });

  /* The conversation grows as the loop runs: every failed query and every set of
     rows is appended, so a second attempt can see what the first one did. It
     must always end on the person's turn — Gemini rejects a request whose last
     message came from the model. */
  const convo: { role: "user" | "assistant"; content: string }[] = [
    ...(body.history ?? []).slice(-6),
    { role: "user", content: question },
  ];
  const queries: { sql: string; rows: number; ms: number; error?: string }[] = [];

  try {
    let reply = parseReply((await ask(convo)).raw);

    for (let i = 0; i < MAX_QUERIES && reply.sql; i++) {
      const sql = reply.sql;
      try {
        const result = await readOnlyQuery(sql);
        queries.push({ sql, rows: result.rows.length, ms: result.ms });
        reply = parseReply(
          (await ask(convo, { sql, rows: result.rows, truncated: result.truncated })).raw
        );
      } catch (e) {
        /* Hand the error back so it can correct itself — a missing cast or a
           wrong column name is usually fixed on the second attempt. The failed
           attempt goes in as the model's turn and the error as the person's, so
           the request still ends on a user turn. */
        const msg = e instanceof ReadOnlyError ? e.message : String((e as Error).message).slice(0, 300);
        queries.push({ sql, rows: 0, ms: 0, error: msg });
        if (i === MAX_QUERIES - 1) break;
        convo.push(
          { role: "assistant", content: JSON.stringify({ sql }) },
          { role: "user", content: `That query failed: ${msg}\n\nFix it and try again.` }
        );
        reply = parseReply((await ask(convo)).raw);
      }
    }

    /* Every attempt failed. Saying "I could not work that one out" over three
       broken queries reads like the question was the problem. */
    const allFailed = queries.length > 0 && queries.every((q) => q.error);
    if (!reply.answer && allFailed) {
      return NextResponse.json({
        answer: `I could not get that one to run. The last attempt failed with: ${queries[queries.length - 1].error}`,
        queries,
        model: info.label,
        capped: MAX_ROWS,
      });
    }

    return NextResponse.json({
      answer: reply.answer ?? "I could not work that one out.",
      queries,
      model: info.label,
      capped: MAX_ROWS,
    });
  } catch (e) {
    /* Raw provider JSON is not an answer to a person who asked how many
       machines are clean. Say what happened and what to do about it. */
    const raw = String((e as Error).message);
    const friendly = /\b(503|overload|high demand|UNAVAILABLE)/i.test(raw)
      ? "The AI service is busy. Try again in a few seconds."
      : /\b(429|quota|rate limit)/i.test(raw)
        ? "Too many questions in one minute on the free plan. Wait a minute and ask again."
        : /\b(401|403|API key|API_KEY)/i.test(raw)
          ? "The AI key was refused. It may need to be replaced in the settings."
          : `Something went wrong: ${raw.slice(0, 200)}`;
    return NextResponse.json({ error: friendly, queries }, { status: 502 });
  }
}
