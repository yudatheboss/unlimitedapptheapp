"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Ask the warehouse a question.
 *
 * Bottom right, out of the way until wanted. Three things it does deliberately:
 *
 * **It shows the query under every answer.** The model behind this is a free one
 * and it gets some SQL wrong; a wrong query returns a confident wrong number,
 * which is worse than no answer at all. The query is the only way to tell the
 * difference at a glance, so it is never hidden — only folded.
 *
 * **It suggests the questions worth asking.** A blank box invites "hello". The
 * examples are the ones this is actually good at: comparisons, timings, and
 * groupings that no page in the app already answers.
 *
 * **It never claims to have done anything.** It cannot — the database refuses
 * writes on this connection — and the panel says so once, plainly, so nobody
 * wonders whether asking might change something.
 */

interface Query {
  sql: string;
  rows: number;
  ms: number;
  error?: string;
}
interface Turn {
  role: "user" | "assistant";
  content: string;
  queries?: Query[];
  failed?: boolean;
}

const EXAMPLES = [
  "Why are we down on machines handled today versus yesterday?",
  "What time does each person start scanning?",
  "Which models sit longest between cleaned and shipped?",
  "How many returns came back this month, and why?",
];

export default function AskPanel() {
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [showSql, setShowSql] = useState<number | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [turns, busy]);

  async function send(question: string) {
    const q = question.trim();
    if (!q || busy) return;
    setInput("");
    setBusy(true);
    const history = turns.map((t) => ({ role: t.role, content: t.content }));
    setTurns((t) => [...t, { role: "user", content: q }]);
    try {
      const res = await fetch("/api/ask", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question: q, history }),
      });
      const data = await res.json();
      setTurns((t) => [
        ...t,
        res.ok
          ? { role: "assistant", content: data.answer, queries: data.queries }
          : { role: "assistant", content: data.error ?? "That did not work.", failed: true, queries: data.queries },
      ]);
    } catch {
      setTurns((t) => [...t, { role: "assistant", content: "Could not reach the server.", failed: true }]);
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        title="Ask a question about the warehouse"
        className="group fixed bottom-5 right-5 z-40 flex items-center gap-2 rounded-full bg-gradient-to-br from-violet-600 via-indigo-600 to-sky-600 px-5 py-3 text-sm font-semibold text-white shadow-[0_8px_30px_-6px_rgba(99,102,241,0.6)] ring-1 ring-white/20 transition-all duration-200 hover:shadow-[0_10px_36px_-4px_rgba(99,102,241,0.75)] hover:brightness-110 active:scale-95"
      >
        <span aria-hidden className="text-base transition-transform duration-300 group-hover:rotate-90">✦</span>
        Ask
      </button>
    );
  }

  return (
    <div className="fixed bottom-5 right-5 z-40 flex h-[min(38rem,80vh)] w-[min(30rem,calc(100vw-2.5rem))] flex-col overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-[0_24px_70px_-15px_rgba(15,23,42,0.35)] ring-1 ring-black/5">
      <div className="relative flex items-center justify-between overflow-hidden bg-gradient-to-br from-violet-600 via-indigo-600 to-sky-600 px-4 py-3 text-white">
        {/* A soft light in the corner, so the bar reads as a surface rather
            than a flat block of colour. */}
        <div aria-hidden className="pointer-events-none absolute -right-8 -top-10 h-24 w-24 rounded-full bg-white/20 blur-2xl" />
        <div className="relative flex min-w-0 items-center gap-2">
          <span aria-hidden className="text-base">✦</span>
          <div className="text-sm font-bold tracking-tight">Ask the warehouse</div>
        </div>
        <button
          onClick={() => setOpen(false)}
          className="relative shrink-0 rounded-lg px-2 py-0.5 text-xl leading-none text-white/70 transition hover:bg-white/15 hover:text-white"
        >
          ×
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-3">
        {turns.length === 0 && (
          <div className="mt-1">
            <p className="text-xs text-slate-500">
              Ask anything about your stock, your team, or your returns. It writes a query, reads the
              answer off your live data, and shows you the query it used.
            </p>
            <div className="mt-3 flex flex-col gap-1.5">
              {EXAMPLES.map((e) => (
                <button
                  key={e}
                  onClick={() => send(e)}
                  className="group rounded-xl border border-slate-200 bg-gradient-to-br from-white to-slate-50 px-3 py-2.5 text-left text-[12px] text-slate-700 transition-all duration-150 hover:-translate-y-px hover:border-indigo-300 hover:from-indigo-50/70 hover:to-white hover:text-indigo-900 hover:shadow-sm"
                >
                  {e}
                </button>
              ))}
            </div>
          </div>
        )}

        {turns.map((t, i) => (
          <div key={i} className={`mb-3 ${t.role === "user" ? "text-right" : ""}`}>
            <div
              className={`inline-block max-w-[92%] whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed shadow-sm ${
                t.role === "user"
                  ? "bg-gradient-to-br from-violet-600 to-indigo-600 text-white shadow-indigo-500/20"
                  : t.failed
                    ? "border border-red-100 bg-red-50 text-red-800"
                    : "border border-slate-100 bg-slate-50 text-slate-800"
              }`}
            >
              {t.content}
            </div>
            {t.queries && t.queries.length > 0 && (
              <div className="mt-1">
                <button
                  onClick={() => setShowSql(showSql === i ? null : i)}
                  className="text-[10px] font-medium text-slate-400 underline hover:text-slate-600"
                >
                  {showSql === i ? "hide" : "show"} the {t.queries.length === 1 ? "query" : `${t.queries.length} queries`} it ran
                </button>
                {showSql === i && (
                  <div className="mt-1 flex flex-col gap-1">
                    {t.queries.map((q, j) => (
                      <div key={j} className="rounded-lg bg-slate-900 p-2">
                        <pre className="overflow-x-auto whitespace-pre-wrap break-words font-mono text-[10px] leading-relaxed text-emerald-300">
                          {q.sql}
                        </pre>
                        <div className={`mt-1 text-[10px] ${q.error ? "text-red-400" : "text-slate-500"}`}>
                          {q.error ? `refused: ${q.error}` : `${q.rows} rows · ${q.ms}ms`}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        ))}

        {busy && (
          <div className="flex items-center gap-1.5 text-[12px] text-slate-400">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-indigo-500" />
            thinking…
          </div>
        )}
        <div ref={endRef} />
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
        className="flex items-center gap-2 border-t border-slate-100 bg-slate-50/60 p-2.5"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about stock, people, returns…"
          disabled={busy}
          className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[13px] outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
        />
        <button
          disabled={busy || !input.trim()}
          className="shrink-0 rounded-xl bg-gradient-to-br from-violet-600 to-indigo-600 px-4 py-2.5 text-[13px] font-semibold text-white shadow-sm transition hover:brightness-110 active:scale-95 disabled:opacity-30 disabled:hover:brightness-100"
        >
          Ask
        </button>
      </form>
    </div>
  );
}
