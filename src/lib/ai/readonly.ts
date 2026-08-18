import postgres from "postgres";

/**
 * The read-only window onto the warehouse.
 *
 * **The database enforces this, not the prompt.** Every query runs inside a
 * transaction that has been declared `READ ONLY`, so Postgres itself refuses an
 * INSERT, UPDATE, DELETE, DROP or ALTER — an instruction telling a model to
 * behave is a request, and this is a refusal. The transaction is rolled back
 * either way, so even a write Postgres somehow allowed would not survive.
 *
 * Four more limits sit on top, each for a failure that has nothing to do with
 * malice:
 *
 * - **One statement.** A semicolon-separated second statement is refused before
 *   anything runs, so a read cannot smuggle a write behind it.
 * - **A time limit.** A careless join across 8,500 scans and 6,000 units can
 *   pin a database connection for minutes; this one gives up after 8 seconds.
 * - **A row cap.** Answers are read by a person and paid for by the token — an
 *   unbounded SELECT helps nobody and costs real money.
 * - **Its own connection.** Never the pool the warehouse runs on, so a slow
 *   question cannot make the scanner wait.
 */

/** Long enough for a real aggregate, short enough to never block the floor. */
const TIMEOUT_MS = 8_000;
/** What a person can actually read, and what a model should be asked to pay for. */
export const MAX_ROWS = 200;

export interface QueryResult {
  rows: Record<string, unknown>[];
  /** True when the answer was cut off at MAX_ROWS. */
  truncated: boolean;
  ms: number;
}

export class ReadOnlyError extends Error {}

/* One connection, made once and shared. `max: 1` because questions are asked one
   at a time by one person, and a runaway query should be able to inconvenience
   only itself. */
let pool: ReturnType<typeof postgres> | null = null;
function conn() {
  if (!pool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new ReadOnlyError("No database configured.");
    pool = postgres(url, { prepare: false, max: 1, idle_timeout: 30 });
  }
  return pool;
}

/**
 * Refuse the obvious before the database has to.
 *
 * This is **not** the safety boundary — the read-only transaction is. It is here
 * so a mistake comes back as a sentence the model can learn from rather than a
 * Postgres error, and so a second statement never reaches the server at all.
 */
function reject(sql: string): string | null {
  const q = sql.trim().replace(/;+\s*$/, "");
  if (!q) return "Empty query.";
  /* Semicolons inside string literals are fine; a semicolon that ends a
     statement is not. Strip quoted spans, then look. */
  const bare = q.replace(/'([^']|'')*'/g, "''").replace(/"([^"]|"")*"/g, '""');
  if (bare.includes(";")) return "One statement at a time, please.";
  if (!/^\s*(select|with)\b/i.test(q)) return "Only SELECT (or WITH … SELECT) can be run here.";
  const banned = /\b(insert|update|delete|drop|alter|truncate|create|grant|revoke|copy|vacuum|reindex|call|do)\b/i;
  const hit = bare.match(banned);
  if (hit) return `This is a read-only window — "${hit[0].toUpperCase()}" is not available.`;
  return null;
}

/** Run one SELECT and give back rows. Never writes; never can. */
export async function readOnlyQuery(sql: string): Promise<QueryResult> {
  const problem = reject(sql);
  if (problem) throw new ReadOnlyError(problem);

  const started = Date.now();
  const c = conn();
  const rows = await c.begin(async (tx) => {
    /* The line that makes the promise real. Everything after it is refused by
       Postgres if it tries to write, whatever the query says. */
    await tx.unsafe("SET TRANSACTION READ ONLY");
    await tx.unsafe(`SET LOCAL statement_timeout = ${TIMEOUT_MS}`);
    const out = await tx.unsafe(`SELECT * FROM (${sql.trim().replace(/;+\s*$/, "")}) AS q LIMIT ${MAX_ROWS + 1}`);
    /* Rolled back rather than committed. A read has nothing to commit, and this
       way the transaction cannot leave anything behind even in principle. */
    throw new Rollback(out as unknown as Record<string, unknown>[]);
  }).catch((e: unknown) => {
    if (e instanceof Rollback) return e.rows;
    throw e;
  });

  return {
    rows: rows.slice(0, MAX_ROWS),
    truncated: rows.length > MAX_ROWS,
    ms: Date.now() - started,
  };
}

/** Carries the rows out through the rollback. */
class Rollback extends Error {
  constructor(readonly rows: Record<string, unknown>[]) {
    super("rollback");
  }
}
