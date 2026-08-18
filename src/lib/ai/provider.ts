import { SCHEMA_CONTEXT } from "./schema";

/**
 * Which model answers, and how to reach it.
 *
 * **The provider is one environment variable.** Free tiers tighten their limits
 * without notice — Google cut theirs by most of their value in one go — so the
 * thing that must never require a developer is moving to a different one. Set
 * `AI_PROVIDER` and the matching key; nothing else changes.
 *
 * Every provider here speaks the same shape, so the rest of the app never learns
 * which one is answering.
 */

export type Provider = "gemini" | "groq" | "anthropic";

export interface AiTurn {
  /** What the model said, in plain words. */
  text: string;
  /** The SQL it chose to run, if it ran any — shown under every answer. */
  sql?: string;
}

interface ProviderConfig {
  label: string;
  model: string;
  keyVar: string;
  free: boolean;
}

/* `gemini-flash-latest` rather than a pinned version on purpose: the first
   attempt at this used gemini-2.0-flash, which Google had already retired, and
   every question came back 404. An alias cannot rot that way. Pin it with
   AI_MODEL if a specific version is ever needed. */
const PROVIDERS: Record<Provider, ProviderConfig> = {
  gemini: { label: "Gemini Flash", model: "gemini-flash-latest", keyVar: "GEMINI_API_KEY", free: true },
  groq: { label: "Llama 3.3 70B", model: "llama-3.3-70b-versatile", keyVar: "GROQ_API_KEY", free: true },
  anthropic: { label: "Claude Haiku 4.5", model: "claude-haiku-4-5", keyVar: "ANTHROPIC_API_KEY", free: false },
};

/**
 * When the first choice is busy, drop to the lighter one.
 *
 * `gemini-flash-latest` points at whatever Google shipped most recently, which
 * is also the most contended — a free-tier request joins the same queue as
 * everybody else's and comes back 503 "high demand". Retrying the same model
 * harder does not help when the model *is* the queue; the lite tier is a
 * different pool and is plenty for reading a warehouse count.
 *
 * **Aliases only, never a pinned version.** Two attempts at this chain used
 * pinned ids and both failed: `gemini-2.0-flash` had been retired outright, and
 * `gemini-2.5-flash` still appears in the model list but answers "no longer
 * available to new users" — listed is not the same as callable.
 */
const GEMINI_CHAIN = ["gemini-flash-latest", "gemini-flash-lite-latest"];

export function currentProvider(): Provider {
  const p = (process.env.AI_PROVIDER ?? "gemini") as Provider;
  return p in PROVIDERS ? p : "gemini";
}

export function providerInfo() {
  const p = currentProvider();
  const c = { ...PROVIDERS[p], model: process.env.AI_MODEL || PROVIDERS[p].model };
  return { provider: p, ...c, configured: Boolean(process.env[c.keyVar]) };
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

/**
 * One round trip. `toolResult` carries the rows back on the second call, so the
 * model can turn them into a sentence.
 *
 * The model is asked to answer in a small JSON shape rather than with a tool
 * call, because tool-calling support differs across these providers and the
 * shape does not. It is the one place a cheaper model needs holding.
 */
/**
 * Free tiers throttle, and a 503 is not a failure — it is "ask again in a
 * second". Without this a perfectly good question dies on a spike.
 */
async function withRetry<T>(fn: () => Promise<T>, tries = 3): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      const msg = String((e as Error)?.message ?? "");
      if (!/\b(429|503|500|overload|high demand|quota|rate limit)/i.test(msg)) throw e;
      /* A 429 on a free tier is a per-MINUTE window, so milliseconds do not
         clear it — seconds do. A 503 is a spike and clears quickly. */
      const perMinute = /\b429\b|quota/i.test(msg);
      await new Promise((r) => setTimeout(r, (perMinute ? 6000 : 800) * (i + 1)));
    }
  }
  throw last;
}

export async function ask(
  history: ChatMessage[],
  rows?: { sql: string; rows: Record<string, unknown>[]; truncated: boolean }
): Promise<{ raw: string }> {
  const p = currentProvider();
  const cfg = { ...PROVIDERS[p], model: process.env.AI_MODEL || PROVIDERS[p].model };
  const key = process.env[cfg.keyVar];
  if (!key) throw new Error(`No ${cfg.keyVar} is set, so nothing can answer.`);

  const system =
    SCHEMA_CONTEXT +
    `\n\n# How to reply\n` +
    `Reply with ONLY a JSON object, no code fences, in one of two shapes.\n` +
    `To look something up:  {"sql": "SELECT ..."}\n` +
    `To answer the person:  {"answer": "..."}\n` +
    `Ask for data first when the question is about the warehouse. When the rows ` +
    `come back, reply with {"answer": ...} in plain English — give the numbers, ` +
    `say what they mean, and keep it to a few sentences. Never invent a number ` +
    `you were not given.`;

  const turns = history.map((m) => ({ role: m.role, content: m.content }));
  if (rows) {
    turns.push({
      role: "user",
      content:
        `Results of \`${rows.sql}\`:\n` +
        JSON.stringify(rows.rows).slice(0, 20_000) +
        (rows.truncated ? `\n(capped at 200 rows)` : ``) +
        `\n\nNow answer the question in plain English.`,
    });
  }

  if (p === "gemini") {
    /* Walk the chain rather than hammering one model. Only an overload moves us
       along it — a bad key or a malformed request fails on the first and stops,
       because trying three models with the same broken request is just three
       times the wait before the same error. */
    const chain = process.env.AI_MODEL ? [process.env.AI_MODEL] : GEMINI_CHAIN;
    let last: unknown;
    for (const model of chain) {
      try {
        return await withRetry(() => geminiCall(key, model, system, turns), 2);
      } catch (e) {
        last = e;
        /* Move on for a busy model OR a missing one — 404 here means this key
           cannot call it, which the model list does not tell you. Anything else
           (a bad key, a malformed request) fails on the first and stops, because
           three models with the same broken request is three times the wait for
           the same error. */
        if (!/\b(404|429|503|500|overload|high demand|quota|not available|no longer)/i.test(String((e as Error).message))) throw e;
      }
    }
    throw last;
  }
  return withRetry(() => openAiCompatible(key, cfg, system, turns));
}

/** Google's own shape: system prompt is its own field, roles are user/model. */
async function geminiCall(
  key: string,
  model: string,
  system: string,
  turns: ChatMessage[]
): Promise<{ raw: string }> {
  /* **Google refuses any request whose last message came from the model** —
     "Requests ending with a model turn are not supported", a 400, not a retry.
     The self-correction loop hit this the first time it ever ran. The caller is
     careful about it now; this is the backstop, because the failure is a hard
     error on a live question and the fix is one line. */
  const safe =
    turns.length && turns[turns.length - 1].role === "assistant"
      ? [...turns, { role: "user" as const, content: "Go on." }]
      : turns;

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: safe.map((t) => ({
          role: t.role === "assistant" ? "model" : "user",
          parts: [{ text: t.content }],
        })),
        /* 1200 truncated a long CTE mid-JSON, which then read as prose. */
        generationConfig: { temperature: 0, maxOutputTokens: 4000 },
      }),
    }
  );
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const j = await res.json();
  const text = j?.candidates?.[0]?.content?.parts?.map((x: { text?: string }) => x.text ?? "").join("") ?? "";
  return { raw: text };
}

/** Groq and Anthropic-compatible endpoints both take the OpenAI shape. */
async function openAiCompatible(
  key: string,
  cfg: ProviderConfig,
  system: string,
  turns: ChatMessage[]
): Promise<{ raw: string }> {
  const base =
    cfg.keyVar === "GROQ_API_KEY"
      ? "https://api.groq.com/openai/v1/chat/completions"
      : "https://api.anthropic.com/v1/chat/completions";
  const res = await fetch(base, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: cfg.model,
      temperature: 0,
      max_tokens: 4000,
      messages: [{ role: "system", content: system }, ...turns],
    }),
  });
  if (!res.ok) throw new Error(`${cfg.label} ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const j = await res.json();
  return { raw: j?.choices?.[0]?.message?.content ?? "" };
}

/**
 * Models wrap their reply however they like. Get the intent out anyway.
 *
 * The first version stripped ```json and nothing else, so a model that answered
 * in a ```sql fence had its query printed straight at the owner as if it were
 * the answer. Any language tag is stripped now, and a reply that is plainly a
 * bare SELECT is treated as a query rather than as prose.
 */
export function parseReply(raw: string): { sql?: string; answer?: string } {
  const cleaned = raw.replace(/```[a-z]*/gi, "").trim();

  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start !== -1 && end > start) {
    try {
      const o = JSON.parse(cleaned.slice(start, end + 1));
      if (typeof o.sql === "string") return { sql: o.sql };
      if (typeof o.answer === "string") return { answer: o.answer };
    } catch {
      /* Not JSON after all. Fall through and read it as what it looks like. */
    }
  }

  /* A bare query, fenced or not. Showing this to somebody who asked how many
     machines are clean is the worst of both: not an answer, and not obviously
     a failure either. */
  if (/^\s*(select|with)\b/i.test(cleaned)) return { sql: cleaned };

  return { answer: cleaned || "I could not work that one out." };
}
