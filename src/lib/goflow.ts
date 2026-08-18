/**
 * Goflow — the API client.
 *
 * The whole integration is one sentence: **we report a physical count, Goflow
 * does the commerce.** It lists and delists on twenty channels; we know what is
 * on the shelf. Neither can do the other's job.
 *
 * Nothing here decides anything. It talks to Goflow and returns what Goflow
 * said. The rules about what we are willing to send live in `goflow-sync.ts`.
 *
 * See `GOFLOW.md` for the design and for the five facts from Goflow's own spec
 * that it rests on.
 */

const BASE = () => `https://${process.env.GOFLOW_SUBDOMAIN ?? "unlimitedappliance"}.api.goflow.com/v1`;

export class GoflowError extends Error {
  /** Set on a 429, straight from Goflow's own answer. */
  retryAfterSeconds?: number;
  constructor(message: string, readonly status?: number, readonly body?: string) {
    super(message);
  }
}

/** Whether the app has been given a token at all. Shown on the status page. */
export function goflowConfigured(): boolean {
  return Boolean(process.env.GOFLOW_API_TOKEN);
}

async function call<T>(
  method: "GET" | "POST",
  path: string,
  opts: { query?: Record<string, string | number>; body?: unknown } = {}
): Promise<T> {
  const token = process.env.GOFLOW_API_TOKEN;
  if (!token) throw new GoflowError("No GOFLOW_API_TOKEN is set — the app cannot reach Goflow.");

  const url = new URL(BASE() + path);
  for (const [k, v] of Object.entries(opts.query ?? {})) url.searchParams.set(k, String(v));

  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      // Required on the beta endpoints (products, warehouses). Harmless elsewhere.
      "X-Beta-Contact": process.env.GOFLOW_CONTACT ?? "judalapidus@gmail.com",
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    cache: "no-store",
  });

  /* An absolute adjustment that changes nothing is ignored and answers 204 with
     no body. That is a success, not an empty response to parse. */
  if (res.status === 204) return undefined as T;

  const text = await res.text();
  if (!res.ok) {
    const err = new GoflowError(`Goflow ${method} ${path} → ${res.status}`, res.status, text.slice(0, 500));
    /* Goflow says how long to wait rather than making us guess. Carrying it on
       the error lets the caller honour it instead of hammering. */
    if (res.status === 429) {
      try {
        err.retryAfterSeconds = Number(JSON.parse(text)?.retry_after_seconds) || 2;
      } catch {
        err.retryAfterSeconds = 2;
      }
    }
    throw err;
  }
  return text ? (JSON.parse(text) as T) : (undefined as T);
}

export type GoflowWarehouse = { id: string; name: string; address?: { city?: string; state?: string } };

export async function listWarehouses(): Promise<GoflowWarehouse[]> {
  const r = await call<{ data: GoflowWarehouse[] }>("GET", "/warehouses");
  return r?.data ?? [];
}

/**
 * Resolve one item number to Goflow's own integer product id.
 *
 * **By item number, never by paging the product list.** Twice now a pass has
 * reported SKUs "missing from Goflow" that existed perfectly well — both times
 * the report was an artefact of reading only the first page. The catalog is
 * longer than a page and always will be.
 */
export async function findProductId(itemNumber: string): Promise<number | null> {
  /* 60 requests a minute, and a 429 comes back with the wait attached. One
     retry is enough — anything needing more means the caller is going too fast
     and should slow down rather than queue harder. */
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await call<{ data: { id: number | string }[] }>("GET", "/products", {
        query: { "filters[item_number]": itemNumber, limit: 2 },
      });
      const hit = r?.data?.[0];
      return hit ? Number(hit.id) : null;
    } catch (e) {
      if (e instanceof GoflowError && e.status === 429 && attempt === 0) {
        await new Promise((r) => setTimeout(r, ((e.retryAfterSeconds ?? 2) + 0.2) * 1000));
        continue;
      }
      throw e;
    }
  }
  return null;
}

export type AdjustmentLine = { product_id: number; quantity: number };

/**
 * Replace the on-hand number for each product in one warehouse.
 *
 * `absolute` means the quantity *replaces* what Goflow holds, and a line that
 * matches what is already there is ignored — so this is idempotent and safe to
 * run on a timer forever. It is also why it must never be called with a number
 * we are not sure of: absolute zero delists.
 */
export async function pushInventory(
  warehouseId: string,
  lines: AdjustmentLine[],
  reference: string
): Promise<void> {
  if (lines.length === 0) return;
  // The endpoint takes 1..2000 lines. We are nowhere near it, but a silent
  // truncation would be a listing quietly stuck at a stale number.
  for (let i = 0; i < lines.length; i += 2000) {
    await call("POST", "/inventory/adjustments", {
      body: {
        type: "absolute",
        warehouse_id: warehouseId,
        reference_number: `${reference}${i ? `-${i / 2000}` : ""}`,
        lines: lines.slice(i, i + 2000),
      },
    });
  }
}

export type GoflowOrder = {
  id: number | string;
  order_number?: string;
  status?: string;
  placed_at?: string;
  warehouse?: { id?: string };
  lines?: { item_number?: string; quantity?: number }[];
};

/** What sold. Used by the status page, and later by the stale-order report. */
export async function listOrders(sinceIso: string, limit = 100): Promise<GoflowOrder[]> {
  const r = await call<{ data: GoflowOrder[] }>("GET", "/orders", {
    query: { "filters[status_updated_at][gt]": sinceIso, limit },
  });
  return r?.data ?? [];
}
