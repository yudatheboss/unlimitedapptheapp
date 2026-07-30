import { gunzipSync } from "zlib";

/**
 * Amazon Selling Partner API — just enough of it to pull our own returns.
 *
 * Auth is Login-with-Amazon only. AWS SigV4 and IAM roles were dropped in
 * October 2023, so there is no AWS account, no request signing and no SDK here:
 * a refresh token is exchanged for an hour-long access token, and that token
 * goes in a header.
 *
 * There is **no returns notification** of any kind in the Notifications API, so
 * polling a report is not a shortcut — it is the only way Amazon offers.
 *
 * Everything here is read-only. Nothing in this file can change anything in the
 * Amazon account.
 */

const LWA_TOKEN_URL = "https://api.amazon.com/auth/o2/token";
const SP_API_HOST = "https://sellingpartnerapi-na.amazon.com";
/** Amazon US. The seller sells only in the US marketplace. */
export const MARKETPLACE_US = "ATVPDKIKX0DER";

/** The merchant-fulfilled returns report: order id, RMA and return tracking on one row. */
export const RETURNS_REPORT = "GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE";

export interface AmazonCreds {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

export function amazonCreds(): AmazonCreds | null {
  const clientId = process.env.SPAPI_CLIENT_ID;
  const clientSecret = process.env.SPAPI_CLIENT_SECRET;
  const refreshToken = process.env.SPAPI_REFRESH_TOKEN;
  if (!clientId || !clientSecret || !refreshToken) return null;
  return { clientId, clientSecret, refreshToken };
}

/** True once the three credentials are present — the app works without them. */
export function amazonConfigured(): boolean {
  return amazonCreds() !== null;
}

// Access tokens last an hour. Cached on the instance and retired a minute early,
// so a token never expires mid-request.
let cachedToken: { value: string; expiresAt: number } | null = null;

export async function accessToken(creds = amazonCreds()): Promise<string> {
  if (!creds) throw new Error("Amazon is not connected — credentials are not set.");
  if (cachedToken && Date.now() < cachedToken.expiresAt) return cachedToken.value;

  const res = await fetch(LWA_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: creds.refreshToken,
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
    }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    access_token?: string; expires_in?: number; error_description?: string; error?: string;
  };
  if (!res.ok || !body.access_token) {
    throw new Error(
      `Amazon login failed (${res.status}): ${body.error_description ?? body.error ?? "no token returned"}`
    );
  }
  cachedToken = {
    value: body.access_token,
    expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000 - 60_000,
  };
  return cachedToken.value;
}

async function spFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = await accessToken();
  return fetch(`${SP_API_HOST}${path}`, {
    ...init,
    headers: {
      ...(init.headers ?? {}),
      "x-amz-access-token": token,
      "Content-Type": "application/json",
    },
  });
}

/**
 * Ask for a report, wait for it, and return its raw text.
 *
 * `createReport` is limited to roughly one call a minute and a report takes a
 * little while to build, so this polls rather than expecting an answer at once.
 * A report that comes back CANCELLED is not an error: Amazon returns that when
 * the same report was requested again too soon, or when there is simply nothing
 * in the window.
 */
export async function fetchReport(
  reportType: string,
  from: Date,
  to: Date,
  opts: { pollMs?: number; timeoutMs?: number } = {}
): Promise<{ text: string; status: string }> {
  const pollMs = opts.pollMs ?? 5_000;
  const timeoutMs = opts.timeoutMs ?? 4 * 60_000;

  const created = await spFetch("/reports/2021-06-30/reports", {
    method: "POST",
    body: JSON.stringify({
      reportType,
      dataStartTime: from.toISOString(),
      dataEndTime: to.toISOString(),
      marketplaceIds: [MARKETPLACE_US],
    }),
  });
  const createdBody = (await created.json().catch(() => ({}))) as {
    reportId?: string; errors?: { message?: string }[];
  };
  if (!created.ok || !createdBody.reportId) {
    throw new Error(
      `Could not request the report (${created.status}): ${
        createdBody.errors?.[0]?.message ?? "no report id returned"
      }`
    );
  }

  const reportId = createdBody.reportId;
  const deadline = Date.now() + timeoutMs;
  let documentId: string | undefined;
  let status = "IN_QUEUE";

  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, pollMs));
    const res = await spFetch(`/reports/2021-06-30/reports/${reportId}`);
    const body = (await res.json().catch(() => ({}))) as {
      processingStatus?: string; reportDocumentId?: string;
    };
    status = body.processingStatus ?? status;
    if (status === "DONE") {
      documentId = body.reportDocumentId;
      break;
    }
    // CANCELLED means "nothing to give you", not a failure. FATAL is a failure.
    if (status === "CANCELLED") return { text: "", status };
    if (status === "FATAL") throw new Error("Amazon could not build the report (FATAL).");
  }
  if (!documentId) return { text: "", status };

  const docRes = await spFetch(`/reports/2021-06-30/documents/${documentId}`);
  const doc = (await docRes.json().catch(() => ({}))) as {
    url?: string; compressionAlgorithm?: string;
  };
  if (!doc.url) throw new Error("Amazon returned no download link for the report.");

  // The document URL is pre-signed — it must be fetched WITHOUT our auth header.
  const fileRes = await fetch(doc.url);
  const buf = Buffer.from(await fileRes.arrayBuffer());
  const text =
    doc.compressionAlgorithm === "GZIP" ? gunzipSync(buf).toString("utf8") : buf.toString("utf8");
  return { text, status: "DONE" };
}

/**
 * One row of the returns report, mapped to the handful of fields we use.
 * Everything else is kept verbatim on `raw`.
 */
export interface ReturnRow {
  rmaId: string;
  orderId: string;
  trackingId: string | null;
  carrier: string | null;
  sku: string | null;
  asin: string | null;
  itemName: string | null;
  quantity: number;
  reason: string | null;
  customerComment: string | null;
  requestedAt: string | null;
  deliveredAt: string | null;
  amazonStatus: string | null;
  raw: Record<string, string>;
}

/**
 * Amazon's flat-file dates are `DD-MMM-YYYY` (e.g. `16-Mar-2024`), not ISO, and
 * several date columns arrive blank. Feeding those straight to `new Date()`
 * yields Invalid Date and silently drops rows, so they are parsed explicitly.
 */
const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};
export function parseAmazonDate(v: string | undefined): string | null {
  const s = (v ?? "").trim();
  if (!s) return null;
  const dmy = s.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})/);
  if (dmy) {
    const m = MONTHS[dmy[2].toLowerCase()];
    if (m === undefined) return null;
    return new Date(Date.UTC(Number(dmy[3]), m, Number(dmy[1]))).toISOString();
  }
  const parsed = new Date(s);
  return isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

/** Find a column by any of several header spellings, case- and space-insensitive. */
function pick(row: Record<string, string>, ...names: string[]): string | null {
  for (const n of names) {
    const v = row[n.toLowerCase().replace(/[\s_-]/g, "")];
    if (v !== undefined && v !== "") return v;
  }
  return null;
}

/**
 * Parse the tab-delimited returns report.
 *
 * Columns are matched **by header name, never by position**: the same report
 * type has been observed with and without particular columns, so an index-based
 * parser silently shifts every field the day Amazon changes one. Headers are
 * normalised (lowercased, punctuation stripped) because the spelling varies
 * between the flat-file and CSV variants.
 */
export function parseReturnsReport(text: string): ReturnRow[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "");
  if (lines.length < 2) return [];
  const delimiter = lines[0].includes("\t") ? "\t" : ",";
  const headers = lines[0]
    .split(delimiter)
    .map((h) => h.trim().toLowerCase().replace(/[\s_-]/g, ""));

  const out: ReturnRow[] = [];
  for (const line of lines.slice(1)) {
    const cells = line.split(delimiter);
    const row: Record<string, string> = {};
    headers.forEach((h, i) => (row[h] = (cells[i] ?? "").trim()));

    const rmaId = pick(row, "amazonrmaid", "rmaid", "merchantrmaid");
    const orderId = pick(row, "orderid", "amazonorderid", "order-id");
    // Without an RMA and an order there is nothing to match a box against.
    if (!rmaId || !orderId) continue;

    out.push({
      rmaId,
      orderId,
      trackingId: pick(row, "trackingid", "trackingnumber", "returntrackingid"),
      carrier: pick(row, "returncarrier", "carrier"),
      sku: pick(row, "merchantsku", "sku", "sellersku"),
      asin: pick(row, "asin"),
      itemName: pick(row, "itemname", "productname", "title"),
      quantity: Number(pick(row, "returnquantity", "quantity") ?? 1) || 1,
      reason: pick(row, "returnreason", "reason"),
      customerComment: pick(row, "customercomments", "customercomment", "buyercomment"),
      requestedAt: parseAmazonDate(pick(row, "returnrequestdate", "returndate", "requestdate") ?? ""),
      deliveredAt: parseAmazonDate(pick(row, "returndeliverydate", "deliverydate") ?? ""),
      amazonStatus: pick(row, "returnrequeststatus", "status", "resolution"),
      raw: row,
    });
  }
  return out;
}

/**
 * How long the warehouse has to process a return before Amazon refunds the
 * customer automatically — and, with it, generally forfeits the right to file a
 * SAFE-T claim. The clock runs from the carrier's delivery scan.
 *
 * Deliberately a day short of Amazon's window: a deadline that lands the same
 * day it expires is not a warning.
 */
export const REFUND_WINDOW_DAYS = 4;
export const REFUND_WARN_DAYS = 3;

/** When this return must be dealt with, or null while it has not arrived. */
export function refundDeadline(deliveredAt: string | null): Date | null {
  if (!deliveredAt) return null;
  const d = new Date(deliveredAt);
  if (isNaN(d.getTime())) return null;
  return new Date(d.getTime() + REFUND_WINDOW_DAYS * 86_400_000);
}
