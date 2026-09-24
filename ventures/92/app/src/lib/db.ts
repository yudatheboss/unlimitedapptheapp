/**
 * One database interface, two drivers:
 *  - DATABASE_URL unset  -> SQLite at ./data/92.db (local development)
 *  - DATABASE_URL set    -> Postgres (production)
 *
 * SQL is written once with `?` placeholders; the Postgres driver rewrites them
 * to `$n`. Keep queries to the dialect both share.
 *
 * **Money is integer cents** (`__BIG__`: INTEGER in SQLite, BIGINT in Postgres,
 * since an INTEGER column in Postgres stops at $21M). **Percentages are REAL**
 * and hold the stake exactly as it was locked.
 *
 * **Nothing is overwritten that somebody might need to see again.** An
 * investor's accreditation is a new row per submission, a review decision is
 * a new row per decision, and every action writes to `events`. A status column
 * is only kept where the state genuinely replaces the last one (a commitment is
 * pending, then funded) and the moment it changed is kept beside it.
 */

import path from "path";
import fs from "fs";

export interface Conn {
  all<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  get<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined>;
  run(sql: string, params?: unknown[]): Promise<{ changes: number }>;
}

export interface DB extends Conn {
  tx<T>(fn: (c: Conn) => Promise<T>): Promise<T>;
}

export const SCHEMA_VERSION = 1;

export function nowIso(): string {
  return new Date().toISOString();
}

const TABLE_BODIES: [string, string][] = [
  [
    "settings",
    `key TEXT PRIMARY KEY, value TEXT NOT NULL`,
  ],
  [
    "users",
    `__ID__,
     email TEXT NOT NULL UNIQUE,
     name TEXT NOT NULL,
     password_hash TEXT NOT NULL,
     role TEXT NOT NULL CHECK (role IN ('admin','investor')),
     created_at TEXT NOT NULL`,
  ],
  [
    "sessions",
    `token_hash TEXT PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id),
     created_at TEXT NOT NULL,
     expires_at TEXT NOT NULL`,
  ],
  [
    "invites",
    `__ID__,
     code TEXT NOT NULL UNIQUE,
     email TEXT,
     note TEXT,
     created_by INTEGER NOT NULL REFERENCES users(id),
     created_at TEXT NOT NULL,
     used_by INTEGER REFERENCES users(id),
     used_at TEXT`,
  ],
  [
    /* One row per submission. A resubmission is a new row; the latest is
       current and the earlier ones stay as the record of what was said. */
    "accreditations",
    `__ID__,
     user_id INTEGER NOT NULL REFERENCES users(id),
     investor_type TEXT NOT NULL CHECK (investor_type IN ('individual','entity')),
     entity_name TEXT,
     basis TEXT NOT NULL CHECK (basis IN ('income','net_worth','license','entity_assets','entity_owners')),
     detail TEXT,
     attested INTEGER NOT NULL CHECK (attested = 1),
     submitted_at TEXT NOT NULL`,
  ],
  [
    /* One row per decision. An investor's standing is the latest row. */
    "reviews",
    `__ID__,
     user_id INTEGER NOT NULL REFERENCES users(id),
     decision TEXT NOT NULL CHECK (decision IN ('approved','rejected','suspended')),
     note TEXT,
     reviewed_by INTEGER NOT NULL REFERENCES users(id),
     reviewed_at TEXT NOT NULL`,
  ],
  [
    "deals",
    `__ID__,
     slug TEXT NOT NULL UNIQUE,
     name TEXT NOT NULL,
     summary TEXT NOT NULL,
     description TEXT,
     category TEXT,
     supplier TEXT,
     seller TEXT,
     units __BIG__ NOT NULL CHECK (units > 0),
     unit_cost_cents __BIG__ NOT NULL CHECK (unit_cost_cents >= 0),
     freight_cents __BIG__ NOT NULL DEFAULT 0 CHECK (freight_cents >= 0),
     other_costs_cents __BIG__ NOT NULL DEFAULT 0 CHECK (other_costs_cents >= 0),
     projected_unit_price_cents __BIG__ NOT NULL CHECK (projected_unit_price_cents >= 0),
     platform_fee_pct __REAL__ NOT NULL CHECK (platform_fee_pct >= 0 AND platform_fee_pct <= 100),
     seller_split_pct __REAL__ NOT NULL CHECK (seller_split_pct >= 0 AND seller_split_pct <= 100),
     investor_pool_pct __REAL__ NOT NULL CHECK (investor_pool_pct >= 0 AND investor_pool_pct <= 100),
     min_ticket_cents __BIG__ NOT NULL DEFAULT 0 CHECK (min_ticket_cents >= 0),
     wire_instructions TEXT,
     status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','open','funded','selling','closed')),
     created_by INTEGER NOT NULL REFERENCES users(id),
     created_at TEXT NOT NULL,
     opened_at TEXT,
     funded_at TEXT,
     selling_at TEXT,
     closed_at TEXT`,
  ],
  [
    "commitments",
    `__ID__,
     deal_id INTEGER NOT NULL REFERENCES deals(id),
     user_id INTEGER NOT NULL REFERENCES users(id),
     amount_cents __BIG__ NOT NULL CHECK (amount_cents > 0),
     status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','funded','cancelled')),
     created_at TEXT NOT NULL,
     funded_at TEXT,
     funded_by INTEGER REFERENCES users(id),
     cancelled_at TEXT,
     cancelled_by INTEGER REFERENCES users(id)`,
  ],
  [
    /* The cap table, written once when a raise closes and never edited.
       user_id NULL is 92. */
    "stakes",
    `__ID__,
     deal_id INTEGER NOT NULL REFERENCES deals(id),
     user_id INTEGER REFERENCES users(id),
     pct __REAL__ NOT NULL CHECK (pct >= 0 AND pct <= 100),
     invested_cents __BIG__ NOT NULL CHECK (invested_cents >= 0),
     locked_at TEXT NOT NULL,
     locked_by INTEGER NOT NULL REFERENCES users(id)`,
  ],
  [
    /* Units sent to the consignment seller. */
    "placements",
    `__ID__,
     deal_id INTEGER NOT NULL REFERENCES deals(id),
     units __BIG__ NOT NULL CHECK (units > 0),
     placed_on TEXT NOT NULL,
     note TEXT,
     created_by INTEGER NOT NULL REFERENCES users(id),
     created_at TEXT NOT NULL`,
  ],
  [
    /* Money the seller sent for the owners. received_cents is what arrived,
       as stated. It is never re-derived from gross. */
    "settlements",
    `__ID__,
     deal_id INTEGER NOT NULL REFERENCES deals(id),
     settled_on TEXT NOT NULL,
     units_sold __BIG__ NOT NULL CHECK (units_sold >= 0),
     gross_sales_cents __BIG__,
     received_cents __BIG__ NOT NULL CHECK (received_cents >= 0),
     reference TEXT,
     note TEXT,
     created_by INTEGER NOT NULL REFERENCES users(id),
     created_at TEXT NOT NULL`,
  ],
  [
    "distributions",
    `__ID__,
     deal_id INTEGER NOT NULL REFERENCES deals(id),
     user_id INTEGER NOT NULL REFERENCES users(id),
     amount_cents __BIG__ NOT NULL CHECK (amount_cents > 0),
     paid_on TEXT NOT NULL,
     reference TEXT,
     created_by INTEGER NOT NULL REFERENCES users(id),
     created_at TEXT NOT NULL`,
  ],
  [
    /* Everything anybody did, in order. Read by the admin activity feed. */
    "events",
    `__ID__,
     actor_id INTEGER REFERENCES users(id),
     kind TEXT NOT NULL,
     deal_id INTEGER REFERENCES deals(id),
     subject_user_id INTEGER REFERENCES users(id),
     detail TEXT,
     created_at TEXT NOT NULL`,
  ],
];

const TABLES = TABLE_BODIES.map(([name, body]) => ({
  sqlite: `CREATE TABLE IF NOT EXISTS ${name} (${body
    .replace("__ID__", "id INTEGER PRIMARY KEY AUTOINCREMENT")
    .replaceAll("__BIG__", "INTEGER")
    .replaceAll("__REAL__", "REAL")})`,
  pg: `CREATE TABLE IF NOT EXISTS ${name} (${body
    .replace("__ID__", "id SERIAL PRIMARY KEY")
    .replaceAll("__BIG__", "BIGINT")
    .replaceAll("__REAL__", "DOUBLE PRECISION")})`,
}));

const INDEXES = [
  "CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id)",
  "CREATE INDEX IF NOT EXISTS accreditations_user ON accreditations(user_id, id)",
  "CREATE INDEX IF NOT EXISTS reviews_user ON reviews(user_id, id)",
  "CREATE INDEX IF NOT EXISTS commitments_deal ON commitments(deal_id, status)",
  "CREATE INDEX IF NOT EXISTS commitments_user ON commitments(user_id)",
  /* One cap-table row per holder per deal. 92's row has user_id NULL, which
     a UNIQUE index lets repeat, so it is guarded in code by the close action
     refusing a deal that already has stakes. */
  "CREATE UNIQUE INDEX IF NOT EXISTS stakes_holder ON stakes(deal_id, user_id)",
  "CREATE INDEX IF NOT EXISTS placements_deal ON placements(deal_id)",
  "CREATE INDEX IF NOT EXISTS settlements_deal ON settlements(deal_id)",
  "CREATE INDEX IF NOT EXISTS distributions_deal_user ON distributions(deal_id, user_id)",
  "CREATE INDEX IF NOT EXISTS events_created ON events(created_at)",
];

// ---------------------------------------------------------- sqlite driver ----

function sqliteDb(): Promise<DB> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Database = require("better-sqlite3") as typeof import("better-sqlite3");
  const dir = path.join(process.cwd(), "data");
  fs.mkdirSync(dir, { recursive: true });
  const raw = new Database(path.join(dir, process.env.SQLITE_FILE || "92.db"));
  raw.pragma("journal_mode = WAL");
  raw.pragma("foreign_keys = ON");
  for (const t of TABLES) raw.exec(t.sqlite);
  for (const i of INDEXES) raw.exec(i);

  const conn: Conn = {
    async all<T>(sql: string, params: unknown[] = []) {
      return raw.prepare(sql).all(...params) as T[];
    },
    async get<T>(sql: string, params: unknown[] = []) {
      return raw.prepare(sql).get(...params) as T | undefined;
    },
    async run(sql: string, params: unknown[] = []) {
      return { changes: raw.prepare(sql).run(...params).changes };
    },
  };

  /* better-sqlite3 is synchronous and single-connection, so a transaction
     must not interleave with another request's statements. Serialise them. */
  let chain: Promise<unknown> = Promise.resolve();
  const db: DB = {
    ...conn,
    tx<T>(fn: (c: Conn) => Promise<T>): Promise<T> {
      const next = chain.then(async () => {
        raw.exec("BEGIN IMMEDIATE");
        try {
          const out = await fn(conn);
          raw.exec("COMMIT");
          return out;
        } catch (e) {
          raw.exec("ROLLBACK");
          throw e;
        }
      });
      chain = next.catch(() => undefined);
      return next;
    },
  };
  return Promise.resolve(db);
}

// -------------------------------------------------------- postgres driver ----

function toPg(sql: string): string {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

function pgDb(url: string): Promise<DB> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const postgres = require("postgres") as typeof import("postgres");
  const sql = postgres(url, {
    max: 10,
    prepare: false, // transaction-mode poolers (Supabase :6543) require this
    types: {
      bigint: { to: 20, from: [20], parse: (x: string) => Number(x), serialize: (x: unknown) => String(x) },
      numeric: { to: 1700, from: [1700], parse: (x: string) => Number(x), serialize: (x: unknown) => String(x) },
    },
  });

  type Q = { unsafe: (q: string, params?: never[]) => Promise<unknown[] & { count?: number }> };
  const wrap = (q: Q): Conn => ({
    async all<T>(query: string, params: unknown[] = []) {
      return (await q.unsafe(toPg(query), params as never[])) as unknown as T[];
    },
    async get<T>(query: string, params: unknown[] = []) {
      return ((await q.unsafe(toPg(query), params as never[])) as unknown as T[])[0];
    },
    async run(query: string, params: unknown[] = []) {
      const r = await q.unsafe(toPg(query), params as never[]);
      return { changes: r.count ?? 0 };
    },
  });

  const conn = wrap(sql as unknown as Q);
  const db: DB = {
    ...conn,
    async tx<T>(fn: (c: Conn) => Promise<T>): Promise<T> {
      return (await sql.begin(async (t) => fn(wrap(t as unknown as Q)))) as T;
    },
  };

  return (async () => {
    try {
      const v = await conn.get<{ value: string }>("SELECT value FROM settings WHERE key = 'schema_version'");
      if (v && Number(v.value) === SCHEMA_VERSION) return db;
    } catch {
      // first boot: settings does not exist yet
    }
    for (const t of TABLES) await conn.run(t.pg);
    for (const i of INDEXES) await conn.run(i);
    await conn.run(
      `INSERT INTO settings (key, value) VALUES ('schema_version', ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
      [String(SCHEMA_VERSION)]
    );
    return db;
  })();
}

// ------------------------------------------------------------------ entry ----

declare global {
  var __db92: Promise<DB> | undefined;
}

export function db(): Promise<DB> {
  if (!globalThis.__db92) {
    const url = process.env.DATABASE_URL;
    globalThis.__db92 = url ? pgDb(url) : sqliteDb();
  }
  return globalThis.__db92;
}

/** Write one line to the activity log. Call inside the same transaction as the change. */
export async function logEvent(
  c: Conn,
  e: { actor: number | null; kind: string; deal?: number | null; subject?: number | null; detail?: string }
) {
  await c.run(
    "INSERT INTO events (actor_id, kind, deal_id, subject_user_id, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    [e.actor, e.kind, e.deal ?? null, e.subject ?? null, e.detail ?? null, nowIso()]
  );
}
