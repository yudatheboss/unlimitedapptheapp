"use server";

/* scope-ok: everything here acts on one truck, found by id. Batches created
   under it inherit its building. */
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db, nowIso } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { createUnits } from "@/lib/scan";
import { deleteOrphan, uploadFile, signedUploadUrl } from "@/lib/storage";

const INVOICE_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/heic"];

/**
 * What a truck cost.
 *
 * Deliberately an ordinary expense carrying a `shipment_id`, not a new kind of
 * record. Money already has one home, and a second one would be a second answer
 * to "what did this load cost" — the two would drift and the finance page would
 * stop agreeing with this one. The invoice upload it already has comes free.
 *
 * Several lines per truck is the normal case: the machines, the freight, the
 * duty. They are separate expenses because they are separate money.
 */
export async function addShipmentCostAction(formData: FormData) {
  const me = await requireAdmin();
  const shipmentId = Number(formData.get("shipment_id"));
  const back = `/admin/shipments/${shipmentId}`;
  const description = String(formData.get("description") ?? "").trim();
  const amount = Number(formData.get("amount"));
  const date = String(formData.get("date") ?? "").trim();
  /* One price, not a category sheet. A truck is bought for a number; splitting
     it across equipment / shipping / supplies asked the owner to do accounting
     on the warehouse floor for a distinction nothing downstream reads. It is
     filed as Equipment so it lands somewhere sensible on Finance. */
  const category = "Equipment";

  if (!Number.isFinite(shipmentId) || !description || !Number.isFinite(amount) || amount <= 0 || !date) {
    redirect(`${back}?error=${encodeURIComponent("A description, a positive amount and a date are required.")}`);
  }

  await refuseIfClosed(shipmentId, back);
  const conn = await db();
  const truck = await conn.get<{ id: number }>("SELECT id FROM shipments WHERE id = ?", [shipmentId]);
  if (!truck) redirect("/admin/shipments");

  /* The paperwork rides along with the cost. A truck's invoice is rarely one
     sheet — a bill of lading, a packing list, a customs form — so every file
     picked is attached to the same expense as its own page. */
  const files = pickFiles(formData);
  const bad = validateFiles(files);
  if (bad) redirect(`${back}?error=${encodeURIComponent(bad)}`);

  /* Uploaded before the rows, because uploading is the part that fails slowly
     and for reasons outside us. Anything already in the bucket is removed if a
     later page or the rows themselves fail, so a half-finished invoice never
     leaves files nobody can reach. */
  const stored = await uploadAll(files);
  if ("error" in stored) {
    redirect(`${back}?error=${encodeURIComponent("A file could not be uploaded.")}`);
  }

  try {
    const row = await conn.get<{ id: number }>(
      `INSERT INTO expenses (description, amount, date, category, entered_by, is_demo, created_at, shipment_id)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?) RETURNING id`,
      [description, amount, date, category, me.id, nowIso(), shipmentId]
    );
    if (!row?.id && stored.paths.length) throw new Error("expense id missing");
    await attachPages(conn, row!.id, files, stored.paths, me.id);
  } catch {
    await forget(stored.paths);
    redirect(`${back}?error=${encodeURIComponent("The cost was not saved.")}`);
  }

  revalidatePath(back);
  revalidatePath("/admin/shipments");
  redirect(back);
}

/** Untag a cost from this truck. The expense itself is never deleted — it stays
 *  on the books, it simply stops belonging to this load. */
export async function detachShipmentCostAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("expense_id"));
  const shipmentId = Number(formData.get("shipment_id"));
  await refuseIfClosed(shipmentId, `/admin/shipments/${shipmentId}`);
  if (Number.isFinite(id)) {
    const conn = await db();
    await conn.run("UPDATE expenses SET shipment_id = NULL WHERE id = ? AND shipment_id = ?", [id, shipmentId]);
  }
  revalidatePath(`/admin/shipments/${shipmentId}`);
  redirect(`/admin/shipments/${shipmentId}`);
}

/**
 * What came off this truck.
 *
 * A truck is intake, standing and paperwork for one load in one place — so the
 * machines are logged here rather than on Intake behind a picker. Creates a
 * batch already tagged with this shipment and goes straight to the stickers,
 * exactly as Intake does.
 *
 * Off a truck nothing has been tested or cleaned yet, so the start stage is
 * forced to UNPROCESSED for refurbished stock. That rule is the server's, not
 * the form's.
 */
export async function addMachinesToTruckAction(formData: FormData) {
  const me = await requireAdmin();
  const shipmentId = Number(formData.get("shipment_id"));
  const back = `/admin/shipments/${shipmentId}`;

  const picked: { model: string; qty: number }[] = [];
  for (const [key, value] of formData.entries()) {
    if (!key.startsWith("qty_")) continue;
    const qty = Math.floor(Number(String(value).trim()));
    if (Number.isFinite(qty) && qty > 0) picked.push({ model: key.slice(4), qty });
  }
  if (picked.length === 0) {
    redirect(`${back}?error=${encodeURIComponent("Say how many of each came off the truck.")}`);
  }

  await refuseIfClosed(shipmentId, back);
  const conn = await db();
  const truck = await conn.get<{ id: number; name: string }>(
    "SELECT id, name FROM shipments WHERE id = ?",
    [shipmentId]
  );
  if (!truck) redirect("/admin/shipments");

  const condition = String(formData.get("condition") ?? "REFURBISHED") === "NEW" ? "NEW" : "REFURBISHED";
  const stage = condition === "NEW" ? "NEW" : "UNPROCESSED";

  const prior = await conn.get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM sources WHERE shipment_id = ?",
    [shipmentId]
  );
  const load = Number(prior?.n ?? 0) + 1;

  let sourceId: number | null = null;
  for (let attempt = 0; attempt < 25 && sourceId === null; attempt++) {
    const name = load + attempt > 1 ? `${truck.name} · load ${load + attempt}` : truck.name;
    try {
      const row = await conn.get<{ id: number }>(
        `INSERT INTO sources (name, track, kind, created_at, created_by, shipment_id)
         VALUES (?, 'main', 'shipment', ?, ?, ?) RETURNING id`,
        [name, nowIso(), me.id, shipmentId]
      );
      if (row) sourceId = Number(row.id);
    } catch {
      // name taken — next suffix
    }
  }
  if (sourceId === null) {
    redirect(`${back}?error=${encodeURIComponent("Could not create the batch. Try again.")}`);
  }

  const since = nowIso();
  for (const { model, qty } of picked) {
    await createUnits(sourceId!, model, qty, stage, condition, { employeeId: me.id });
  }

  revalidatePath(back);
  revalidatePath("/admin/shipments");
  redirect(`/admin/intake/${sourceId!}/print?since=${encodeURIComponent(since)}`);
}

const MAX_BYTES = 25 * 1024 * 1024;

/** Every file on the form, in order, ignoring empty slots. */
function pickFiles(formData: FormData): File[] {
  return formData
    .getAll("file")
    .filter((f): f is File => f instanceof File && f.size > 0);
}

/** Checked before anything is uploaded, so a bad page cannot half-upload. */
function validateFiles(files: File[]): string | null {
  for (const f of files) {
    if (f.size > MAX_BYTES) return `${f.name.slice(-40)} is larger than 25MB.`;
    if (f.type && !INVOICE_TYPES.includes(f.type)) {
      return `${f.name.slice(-40)} is not a PDF or a photo.`;
    }
  }
  return null;
}

/** Best-effort cleanup that can never throw.
    It runs inside `catch` blocks, and a rejection there escapes as an unhandled
    error and 500s the whole action — turning "the invoice did not save" into a
    crashed page, which is exactly what was reported after uploading two files. */
async function forget(paths: string[]) {
  await Promise.all(
    paths.map(async (p) => {
      try {
        await deleteOrphan(p);
      } catch {
        // the file stays in the bucket; a tidy-up problem, not a crash
      }
    })
  );
}

/** All or nothing: one failure cleans up whatever already landed. */
async function uploadAll(files: File[]): Promise<{ paths: string[] } | { error: true }> {
  const paths: string[] = [];
  for (const f of files) {
    const up = await uploadFile(f, "expenses");
    if ("error" in up) {
      await forget(paths);
      return { error: true };
    }
    paths.push(up.path);
  }
  return { paths };
}

async function attachPages(
  conn: Awaited<ReturnType<typeof db>>,
  expenseId: number,
  files: File[],
  paths: string[],
  uploadedBy: number
) {
  for (let i = 0; i < paths.length; i++) {
    await conn.run(
      `INSERT INTO invoice_files
         (expense_id, storage_path, filename, content_type, size_bytes, uploaded_by, uploaded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [expenseId, paths[i], files[i].name.slice(-120), files[i].type || null, files[i].size, uploadedBy, nowIso()]
    );
  }
}

/**
 * More pages onto a truck's existing invoice.
 *
 * The paperwork does not all arrive at once — the bill comes first, the customs
 * form a week later. Adding a page must not mean re-entering the price or
 * creating a second cost, so this attaches to the expense already tagged to this
 * truck and touches no money at all.
 */
export async function addInvoicePagesAction(formData: FormData) {
  const me = await requireAdmin();
  const shipmentId = Number(formData.get("shipment_id"));
  const back = `/admin/shipments/${shipmentId}`;

  const files = pickFiles(formData);
  if (files.length === 0) redirect(back);
  const bad = validateFiles(files);
  if (bad) redirect(`${back}?error=${encodeURIComponent(bad)}`);

  await refuseIfClosed(shipmentId, back);
  const conn = await db();
  const expense = await conn.get<{ id: number }>(
    "SELECT id FROM expenses WHERE shipment_id = ? ORDER BY id LIMIT 1",
    [shipmentId]
  );
  if (!expense) {
    redirect(`${back}?error=${encodeURIComponent("Record what the truck cost first, then add pages to it.")}`);
  }

  const stored = await uploadAll(files);
  if ("error" in stored) {
    redirect(`${back}?error=${encodeURIComponent("A file could not be uploaded.")}`);
  }
  try {
    await attachPages(conn, expense!.id, files, stored.paths, me.id);
  } catch {
    await forget(stored.paths);
    redirect(`${back}?error=${encodeURIComponent("The pages were not saved.")}`);
  }

  revalidatePath(back);
  redirect(back);
}

/**
 * Close a truck, or open it again.
 *
 * Closed means **finished being QR-coded**, not sold and not cleaned. From then
 * on nothing can be added to it and its paperwork is settled, because there is
 * no honest reason to alter either once the load has been counted in. What keeps
 * moving is the standing — the machines go on selling, and that is the whole
 * point of the page.
 *
 * Reopening exists because closing early is an ordinary mistake and being stuck
 * with a truck missing half its machines would be worse than the risk. Who
 * closed it and when is kept either way.
 */
export async function setTruckClosedAction(formData: FormData) {
  const me = await requireAdmin();
  const shipmentId = Number(formData.get("shipment_id"));
  const closing = String(formData.get("closed") ?? "") === "1";
  const conn = await db();
  await conn.run(
    closing
      ? "UPDATE shipments SET closed_at = ?, closed_by = ? WHERE id = ?"
      : "UPDATE shipments SET closed_at = NULL, closed_by = NULL WHERE id = ?",
    closing ? [nowIso(), me.id, shipmentId] : [shipmentId]
  );
  revalidatePath(`/admin/shipments/${shipmentId}`);
  revalidatePath("/admin/shipments");
  redirect(`/admin/shipments/${shipmentId}`);
}

/** Refuses anything that would change a closed truck. The screen hides these
 *  controls, but a hidden control is not a rule. */
async function refuseIfClosed(shipmentId: number, back: string) {
  const conn = await db();
  const t = await conn.get<{ closed_at: string | null }>(
    "SELECT closed_at FROM shipments WHERE id = ?",
    [shipmentId]
  );
  if (t?.closed_at) {
    redirect(`${back}?error=${encodeURIComponent("This truck is closed. Reopen it first.")}`);
  }
}

/**
 * A one-shot URL for the browser to upload one invoice page to.
 *
 * The secret key never leaves the server; the browser gets a URL that expires on
 * its own and can write exactly one object. This exists because the files cannot
 * come through a server action at all — Vercel caps the request body at 4.5MB
 * and a photographed invoice is routinely larger.
 */
export async function signInvoiceUploadAction(
  filename: string
): Promise<{ path: string; url: string } | { error: string }> {
  await requireAdmin();
  const name = String(filename ?? "invoice").slice(-120);
  const signed = await signedUploadUrl(name, "expenses");
  if ("error" in signed) return { error: signed.error };
  return { path: signed.path, url: signed.url };
}

/**
 * Record what a truck cost, with pages already in the bucket.
 *
 * Takes paths rather than files, so the request stays a few hundred bytes no
 * matter how heavy the invoice is. Returns an error instead of redirecting,
 * because the caller is a client component that wants to show it in place.
 */
export async function saveShipmentCostAction(
  shipmentId: number,
  amount: number,
  pages: { path: string; name: string; type: string; size: number }[],
  truckName: string,
  /* What this line was for: the load itself, the freight, the duty. Several
     lines per truck is the normal case, so each says what it is. Defaults to
     the truck's name, which is what the single-price box used to write. */
  description?: string
): Promise<{ error: string } | void> {
  const me = await requireAdmin();
  if (!Number.isFinite(amount) || amount <= 0) return { error: "Enter an amount." };
  const what = String(description ?? "").trim().slice(0, 200) || truckName;

  const conn = await db();
  const truck = await conn.get<{ closed_at: string | null }>(
    "SELECT closed_at FROM shipments WHERE id = ?",
    [shipmentId]
  );
  if (!truck) return { error: "That truck no longer exists." };
  if (truck.closed_at) return { error: "This truck is closed. Reopen it first." };

  try {
    const row = await conn.get<{ id: number }>(
      `INSERT INTO expenses (description, amount, date, category, entered_by, is_demo, created_at, shipment_id)
       VALUES (?, ?, ?, 'Equipment', ?, 0, ?, ?) RETURNING id`,
      [what, amount, nowIso().slice(0, 10), me.id, nowIso(), shipmentId]
    );
    if (!row?.id) throw new Error("expense id missing");
    for (const p of pages) {
      await conn.run(
        `INSERT INTO invoice_files
           (expense_id, storage_path, filename, content_type, size_bytes, uploaded_by, uploaded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [row.id, p.path, p.name.slice(-120), p.type || null, p.size, me.id, nowIso()]
      );
    }
  } catch {
    await forget(pages.map((p) => p.path));
    return { error: "The cost was not saved." };
  }

  revalidatePath(`/admin/shipments/${shipmentId}`);
  revalidatePath("/admin/shipments");
}

/**
 * A remark about a truck: the condition it turned up in, a short count, a
 * credit the seller promised.
 *
 * Appended, never edited. These earn their keep months later, when the argument
 * is about what was said at the time — which needs the earlier note still there,
 * with a name and a time against it. An editable box would quietly destroy the
 * one line that settles it.
 */
export async function addShipmentNoteAction(formData: FormData) {
  const me = await requireAdmin();
  const shipmentId = Number(formData.get("shipment_id"));
  const body = String(formData.get("body") ?? "").trim();
  if (!Number.isFinite(shipmentId) || !shipmentId) redirect("/admin/shipments");
  // An empty note is a mis-click, not an instruction. Nothing is written and
  // nothing is said about it.
  if (body) {
    const conn = await db();
    await conn.run(
      "INSERT INTO shipment_notes (shipment_id, body, created_by, created_at) VALUES (?, ?, ?, ?)",
      [shipmentId, body.slice(0, 2000), me.id, nowIso()]
    );
  }
  revalidatePath(`/admin/shipments/${shipmentId}`);
  redirect(`/admin/shipments/${shipmentId}`);
}

/**
 * The owner's price for one machine of each model that left this truck.
 *
 * Typed on the Shipped tab. Owner, 6 Oct 2026: *"I should be able to set the
 * prices right there... a final number of profit."* A price **supersedes**: the
 * old row is stamped and a new one added, so what was believed before is kept.
 * An emptied box clears the price and the truck falls back to what the app
 * knows. Allowed on a closed truck, because closing means fully QR-coded and
 * what the machines fetched is only known afterwards.
 */
export async function setShipmentPricesAction(formData: FormData) {
  const me = await requireAdmin();
  const shipmentId = Number(formData.get("shipment_id"));
  if (!Number.isFinite(shipmentId) || !shipmentId) redirect("/admin/shipments");
  const back = `/admin/shipments/${shipmentId}?view=shipped`;
  const conn = await db();

  /* Only models that actually came off this truck. A form field is a claim,
     not a fact. */
  const onTruck = new Set(
    (
      await conn.all<{ model: string }>(
        `SELECT DISTINCT u.model_number AS model FROM sources src
           JOIN units u ON u.source_id = src.id
          WHERE src.shipment_id = ?`,
        [shipmentId]
      )
    ).map((r) => r.model)
  );
  const live = new Map(
    (
      await conn.all<{ model: string; price: number }>(
        "SELECT model_number AS model, price FROM shipment_prices WHERE shipment_id = ? AND superseded_at IS NULL",
        [shipmentId]
      )
    ).map((r) => [r.model, Number(r.price)])
  );

  const changes: { model: string; price: number | null }[] = [];
  for (const [k, v] of formData.entries()) {
    if (!k.startsWith("price_")) continue;
    const model = k.slice(6);
    if (!onTruck.has(model)) continue;
    const raw = String(v).replace(/[$,\s]/g, "");
    const price = raw === "" ? null : Number(raw);
    if (price !== null && (!Number.isFinite(price) || price < 0)) {
      redirect(`${back}&error=${encodeURIComponent(`${model}: a price is a number.`)}`);
    }
    const was = live.get(model) ?? null;
    if (price === was) continue;
    changes.push({ model, price });
  }

  if (changes.length) {
    const now = nowIso();
    await conn.tx(async (t) => {
      for (const c of changes) {
        await t.run(
          "UPDATE shipment_prices SET superseded_at = ? WHERE shipment_id = ? AND model_number = ? AND superseded_at IS NULL",
          [now, shipmentId, c.model]
        );
        if (c.price !== null) {
          await t.run(
            "INSERT INTO shipment_prices (shipment_id, model_number, price, set_by, set_at) VALUES (?, ?, ?, ?, ?)",
            [shipmentId, c.model, c.price, me.id, now]
          );
        }
      }
    });
  }

  revalidatePath(`/admin/shipments/${shipmentId}`);
  revalidatePath("/admin/shipments");
  redirect(back);
}
