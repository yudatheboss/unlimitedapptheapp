/**
 * Files that belong to the business — invoices, for now.
 *
 * They live in Supabase Storage rather than in Postgres. A PDF in a database
 * column is carried in every backup, every dump, and every query plan that
 * touches the row; a few hundred invoices would make the whole database slower
 * for nothing. Storage keeps them out of the way and hands back a path.
 *
 * The bucket is **private**. Nothing here is ever reachable by URL alone: a
 * download is a short-lived signed link, minted per request, for someone the app
 * has already checked. An invoice carries a vendor, an amount, and sometimes a
 * bank detail — it is not something to leave on a public path.
 *
 * Supabase's newer `sb_secret_…` keys are not JWTs and are rejected as a bearer
 * token alone; they go in the `apikey` header. Both are sent, which works for
 * either key style if this is ever rotated back to a legacy service key.
 */

const BUCKET = "invoices";

function config(): { url: string; key: string } | null {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) return null;
  return { url: url.replace(/\/$/, ""), key };
}

/** Whether file storage is available at all — pages ask before offering upload. */
export function storageConfigured(): boolean {
  return config() !== null;
}

function headers(key: string): Record<string, string> {
  return { apikey: key, Authorization: `Bearer ${key}` };
}

/**
 * Put a file in the bucket and return the path it was stored at.
 *
 * The path carries the date and a random suffix rather than the original
 * filename alone, because two invoices called `invoice.pdf` are the normal case,
 * not the exception. `upsert` is off so a collision fails loudly instead of
 * overwriting a document that was already filed.
 */
export async function uploadFile(
  file: File,
  prefix: string
): Promise<{ path: string } | { error: string }> {
  const cfg = config();
  if (!cfg) return { error: "File storage is not configured." };

  const safeName = file.name.replace(/[^A-Za-z0-9._-]/g, "_").slice(-80);
  const stamp = new Date().toISOString().slice(0, 10);
  const rand = Math.random().toString(36).slice(2, 10);
  const path = `${prefix}/${stamp}-${rand}-${safeName}`;

  const res = await fetch(`${cfg.url}/storage/v1/object/${BUCKET}/${path}`, {
    method: "POST",
    headers: {
      ...headers(cfg.key),
      "Content-Type": file.type || "application/octet-stream",
      "x-upsert": "false",
    },
    body: file,
  });

  if (!res.ok) {
    const body = await res.text();
    return { error: `Upload failed (${res.status}). ${body.slice(0, 160)}` };
  }
  return { path };
}

/**
 * A link that works for a few minutes and then stops.
 *
 * Deliberately short: the point of a private bucket is that a link which leaks —
 * pasted into a chat, left in a browser history — stops being useful quickly.
 */
export async function signedUrl(path: string, seconds = 300): Promise<string | null> {
  const cfg = config();
  if (!cfg) return null;
  const res = await fetch(`${cfg.url}/storage/v1/object/sign/${BUCKET}/${path}`, {
    method: "POST",
    headers: { ...headers(cfg.key), "Content-Type": "application/json" },
    body: JSON.stringify({ expiresIn: seconds }),
  });
  if (!res.ok) return null;
  const body = (await res.json()) as { signedURL?: string };
  return body.signedURL ? `${cfg.url}/storage/v1${body.signedURL}` : null;
}

/**
 * Remove a stored file.
 *
 * Used only when an upload half-succeeded — the file landed but the row that
 * describes it did not, which would otherwise leave an orphan nobody can see or
 * reach. Removing an *invoice* does not call this: that archives the row and
 * leaves the document exactly where it is.
 */
export async function deleteOrphan(path: string): Promise<void> {
  const cfg = config();
  if (!cfg) return;
  await fetch(`${cfg.url}/storage/v1/object/${BUCKET}/${path}`, {
    method: "DELETE",
    headers: headers(cfg.key),
  }).catch(() => {});
}

/**
 * A one-shot URL the browser can upload straight to.
 *
 * Files used to travel through a server action, which cannot work for invoices:
 * Vercel caps a serverless request body at **4.5MB** and that ceiling is the
 * platform's, not the framework's — `serverActions.bodySizeLimit` cannot lift
 * it. A phone photo of an invoice is routinely 3–8MB, so two pages were over the
 * limit before anything of ours ran, and the page simply died.
 *
 * So the browser uploads to Supabase directly and the server only ever handles
 * the resulting path — a short string. The signed URL is minted here, server
 * side, for someone already checked, and expires on its own; the bucket stays
 * private and the secret key never leaves the server.
 */
export async function signedUploadUrl(
  filename: string,
  prefix: string
): Promise<{ path: string; url: string; token: string } | { error: string }> {
  const cfg = config();
  if (!cfg) return { error: "File storage is not configured." };

  const safeName = filename.replace(/[^A-Za-z0-9._-]/g, "_").slice(-80);
  const stamp = new Date().toISOString().slice(0, 10);
  const rand = Math.random().toString(36).slice(2, 10);
  const path = `${prefix}/${stamp}-${rand}-${safeName}`;

  const res = await fetch(`${cfg.url}/storage/v1/object/upload/sign/${BUCKET}/${path}`, {
    method: "POST",
    headers: { ...headers(cfg.key), "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  if (!res.ok) return { error: `Could not prepare the upload (${res.status}).` };
  const body = (await res.json()) as { url?: string; token?: string };
  if (!body.token) return { error: "Could not prepare the upload." };
  return { path, url: `${cfg.url}/storage/v1${body.url ?? ""}`, token: body.token };
}
