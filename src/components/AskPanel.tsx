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

/**
 * **Both roots carry `no-print`.** This panel is fixed to the bottom-right of
 * every admin page, and the sticker sheets print from inside that layout — so
 * it sat on top of the first QR code on every sheet that came off the printer.
 * A covered code is a sticker nobody can scan, which is a machine that cannot
 * be booked in. Anything else pinned over the page needs the same class.
 */
export default function AskPanel({ userKey }: { userKey: string }) {
  const [open, setOpen] = useState(false);
  /* Closing runs the exit animation first, so the panel leaves the way it
     arrived instead of blinking out of existence. */
  const [leaving, setLeaving] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [showSql, setShowSql] = useState<number | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [turns, busy]);

  /* **History belongs to the person, not the browser.** Two people sharing a
     laptop are two different conversations, and a refresh should not throw the
     last answer away. Kept on this device rather than in the database: it is a
     scratchpad, not a record, and nothing here is worth a table. */
  const storeKey = `ask:${userKey}`;
  useEffect(() => {
    try {
      const saved = localStorage.getItem(storeKey);
      if (saved) setTurns(JSON.parse(saved).slice(-20));
    } catch {
      /* A corrupt or full store is not worth breaking the panel over. */
    }
  }, [storeKey]);
  useEffect(() => {
    try {
      if (turns.length) localStorage.setItem(storeKey, JSON.stringify(turns.slice(-20)));
    } catch {
      /* ditto */
    }
  }, [turns, storeKey]);

  function close() {
    setLeaving(true);
    setTimeout(() => {
      setOpen(false);
      setLeaving(false);
    }, 180);
  }

  function clear() {
    setTurns([]);
    try {
      localStorage.removeItem(storeKey);
    } catch {
      /* nothing to clean up */
    }
  }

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
        className="press group no-print fixed bottom-5 right-5 z-40 flex items-center gap-2 rounded-full bg-gradient-to-br from-violet-600 via-indigo-600 to-sky-600 px-5 py-3 text-sm font-semibold text-white shadow-[0_8px_30px_-6px_rgba(99,102,241,0.6)] ring-1 ring-white/20 transition-all duration-200 hover:shadow-[0_10px_36px_-4px_rgba(99,102,241,0.75)] hover:brightness-110 active:scale-95"
      >
        <span aria-hidden className="text-base transition-transform duration-300 group-hover:rotate-90">✦</span>
        Ask
      </button>
    );
  }

  return (
    <div
      className={`no-print fixed bottom-5 right-5 z-40 flex h-[min(30rem,72vh)] w-[min(23rem,calc(100vw-2.5rem))] flex-col overflow-hidden rounded-2xl border border-slate-200/70 bg-white/95 shadow-[0_20px_60px_-15px_rgba(15,23,42,0.4)] ring-1 ring-black/5 backdrop-blur-xl transition-all duration-200 ease-out ${
        leaving ? "translate-y-3 scale-95 opacity-0" : "animate-[askIn_.22s_cubic-bezier(.16,1,.3,1)]"
      }`}
      style={{ transformOrigin: "bottom right" }}
    >
      <style>{`@keyframes askIn{from{opacity:0;transform:translateY(14px) scale(.94)}to{opacity:1;transform:none}}@keyframes msgIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}@keyframes dot{0%,80%,100%{opacity:.25;transform:translateY(0)}40%{opacity:1;transform:translateY(-3px)}}`}</style>
      <div className="relative flex items-center justify-between overflow-hidden bg-gradient-to-br from-violet-600 via-indigo-600 to-sky-600 px-3.5 py-2.5 text-white">
        {/* A soft light in the corner, so the bar reads as a surface rather
            than a flat block of colour. */}
        <div aria-hidden className="pointer-events-none absolute -right-8 -top-10 h-24 w-24 rounded-full bg-white/20 blur-2xl" />
        <div className="relative flex min-w-0 items-center gap-2">
          <span aria-hidden className="text-base">✦</span>
          <div className="text-[13px] font-bold tracking-tight">Ask the warehouse</div>
        </div>
        <div className="relative flex shrink-0 items-center gap-0.5">
          {turns.length > 0 && (
            <button
              onClick={clear}
              title="Start over"
              className="rounded-lg px-2 py-1 text-[11px] font-medium text-white/70 transition hover:bg-white/15 hover:text-white"
            >
              Clear
            </button>
          )}
          <button
            onClick={close}
            className="rounded-lg px-2 py-0.5 text-xl leading-none text-white/70 transition hover:bg-white/15 hover:text-white"
          >
            ×
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-3.5 py-3">
        {turns.length === 0 && (
          <div className="mt-1">
            <p className="text-[11px] leading-relaxed text-slate-500">
              Ask about stock, your team, or returns. Every answer shows the query behind it.
            </p>
            <div className="mt-2.5 flex flex-col gap-1.5">
              {EXAMPLES.map((e) => (
                <button
                  key={e}
                  onClick={() => send(e)}
                  className="group rounded-lg border border-slate-200 bg-gradient-to-br from-white to-slate-50 px-2.5 py-2 text-left text-[11.5px] leading-snug text-slate-700 transition-all duration-150 hover:-translate-y-px hover:border-indigo-300 hover:from-indigo-50/70 hover:to-white hover:text-indigo-900 hover:shadow-sm"
                >
                  {e}
                </button>
              ))}
            </div>
          </div>
        )}

        {turns.map((t, i) => (
          <div
            key={i}
            className={`mb-2.5 animate-[msgIn_.2s_ease-out] ${t.role === "user" ? "text-right" : ""}`}
          >
            <div
              className={`inline-block max-w-[92%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-[12.5px] leading-relaxed shadow-sm ${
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
          <div className="flex items-center gap-1 px-1">
            {[0, 1, 2].map((n) => (
              <span
                key={n}
                className="h-1.5 w-1.5 rounded-full bg-indigo-500"
                style={{ animation: `dot 1.1s ${n * 0.15}s infinite ease-in-out` }}
              />
            ))}
          </div>
        )}
        <div ref={endRef} />
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
        className="flex items-center gap-1.5 border-t border-slate-100 bg-slate-50/60 p-2"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about stock, people, returns…"
          disabled={busy}
          className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[12.5px] outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
        />
        <button
          disabled={busy || !input.trim()}
          className="shrink-0 rounded-lg bg-gradient-to-br from-violet-600 to-indigo-600 px-3 py-2 text-[12.5px] font-semibold text-white shadow-sm transition hover:brightness-110 active:scale-95 disabled:opacity-30 disabled:hover:brightness-100"
        >
          Ask
        </button>
      </form>
    </div>
  );
}
