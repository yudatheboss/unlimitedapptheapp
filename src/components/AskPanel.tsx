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

export default function AskPanel({ model }: { model: string }) {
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
        className="fixed bottom-5 right-5 z-40 flex items-center gap-2 rounded-full bg-slate-900 px-4 py-3 text-sm font-semibold text-white shadow-lg transition hover:bg-slate-800"
        title="Ask a question about the warehouse"
      >
        <span aria-hidden>✦</span> Ask
      </button>
    );
  }

  return (
    <div className="fixed bottom-5 right-5 z-40 flex h-[min(38rem,80vh)] w-[min(30rem,calc(100vw-2.5rem))] flex-col overflow-hidden rounded-2xl border border-slate-300 bg-white shadow-2xl">
      <div className="flex items-center justify-between border-b border-slate-200 bg-slate-900 px-4 py-2.5 text-white">
        <div className="min-w-0">
          <div className="text-sm font-bold">Ask the warehouse</div>
          <div className="truncate text-[10px] text-slate-400">
            {model} · reads only, never changes anything
          </div>
        </div>
        <button onClick={() => setOpen(false)} className="shrink-0 rounded px-2 py-1 text-lg leading-none text-slate-400 hover:bg-white/10">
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
                  className="rounded-lg border border-slate-200 px-3 py-2 text-left text-[12px] text-slate-700 transition hover:border-slate-400 hover:bg-slate-50"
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
              className={`inline-block max-w-[92%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-[13px] ${
                t.role === "user"
                  ? "bg-slate-900 text-white"
                  : t.failed
                    ? "bg-red-50 text-red-800"
                    : "bg-slate-100 text-slate-800"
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

        {busy && <div className="text-[12px] text-slate-400">thinking…</div>}
        <div ref={endRef} />
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
        className="flex items-center gap-2 border-t border-slate-200 p-2"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about stock, people, returns…"
          disabled={busy}
          className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-[13px] outline-none focus:border-slate-500"
        />
        <button
          disabled={busy || !input.trim()}
          className="shrink-0 rounded-lg bg-slate-900 px-3 py-2 text-[13px] font-semibold text-white disabled:opacity-40"
        >
          Ask
        </button>
      </form>
    </div>
  );
}
