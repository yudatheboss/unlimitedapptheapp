"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { inputCls } from "@/components/ui";
import { DocumentViewer, type ViewerFile } from "@/components/DocumentViewer";
import { money, money2 } from "@/lib/format";
import {
  addDealDocAction,
  assignInvoiceAction,
  attachDealDocFileAction,
  setFreightAction,
  signConsignmentUploadAction,
} from "../../actions";
import type { DealDoc } from "@/lib/consignment";

const TYPE_LABEL: Record<string, string> = {
  purchase_invoice: "Purchase invoice",
  freight_invoice: "Freight invoice",
  bol: "Bill of lading",
  other: "Document",
};

/* What a paper filed under a cost can be. A shipment arrives as an invoice and
   a bill of lading, which is the reason this list exists at all. */
const FILE_KINDS = [
  { value: "freight_invoice", label: "Freight invoice" },
  { value: "bol", label: "Bill of lading" },
  { value: "purchase_invoice", label: "Purchase invoice" },
  { value: "other", label: "Other" },
];

export type DealInvoice = {
  id: number;
  label: string;
  placedOn: string;
  freight: number | null;
  freightFromPool: boolean;
};

export type Party = { id: number; name: string };

type Uploaded = { path: string; name: string; type: string; size: number };
type Picked = { id: string; file: File; kind: string; put?: Uploaded };

/* crypto.randomUUID is not on every browser the floor runs, and the id only has
   to be unique inside one list. */
let picks = 0;
const pickId = () => `pick-${++picks}-${Date.now()}`;

async function upload(file: File) {
  const signed = await signConsignmentUploadAction(file.name);
  if ("error" in signed) throw new Error(signed.error);
  const put = await fetch(signed.url, {
    method: "PUT",
    headers: { "Content-Type": file.type || "application/octet-stream" },
    body: file,
  });
  if (!put.ok) throw new Error("The file would not upload.");
  return { path: signed.path, name: file.name, type: file.type, size: file.size };
}

/** Who bore a cost, in the one phrase that says it. */
function whoPays(doc: DealDoc): string | null {
  if (Number(doc.paid_shared) === 1) return "shared by the parties";
  if (doc.paid_by_name) return `${doc.paid_by_name} pays`;
  return null;
}

/**
 * A deal's paperwork, its costs and its invoices — one card, one header row.
 *
 * **The right side of the deal page was four boxes and a scroll.** Owner,
 * 10 Sep 2026: *"The right side of the page is just bloated and ridiculous. We
 * have the sales tab, we have all the manifests, which looks extremely messy,
 * and if we scroll down we have the documents and cost bullshit, and if we
 * scroll a little further another square that shows every single invoice and
 * the freight cost and a checkbox to save it. The whole right side is
 * incoherent. It needs to be fully bulldozed."*
 *
 * It was: a viewer with one button per document, a Documents-and-costs
 * disclosure holding a five-column table, and an Invoices panel holding a
 * freight box, a shared checkbox, a Save and a Remove on every row. Three
 * separate places to file a piece of paper about the same deal, none of them
 * visible at once.
 *
 * **Now there is one card.** The sales sheet is what opens, every other
 * document is in the menu beside it, and the two jobs that used to need their
 * own boxes — filing a cost, and saying what an invoice cost to ship — are
 * behind one button on the same row. Owner, same day: *"It should be up on top
 * of the viewer next to the dropdown. It should be a button to add a file, you
 * could select the type, and they can select who pays for it."*
 *
 * **Nothing is deleted from here except an invoice's membership.** A filed
 * document stays filed: *"There should not be a delete option. Delete it from
 * the back end if necessary."* Taking an invoice out of a deal is not deleting
 * it, it is saying it belongs somewhere else, so that one stays.
 */
export function DealPaperwork({
  dealId,
  files,
  costs,
  invoices,
  free,
  parties,
  isAdmin,
}: {
  dealId: number;
  files: ViewerFile[];
  costs: DealDoc[];
  invoices: DealInvoice[];
  /** Invoices in this book that belong to no deal yet. */
  free: { id: number; label: string; placedOn: string }[];
  /** This deal's own parties. Only they can be the one bearing its costs. */
  parties: Party[];
  isAdmin: boolean;
}) {
  const [pane, setPane] = useState<null | "costs" | "invoices">(null);
  const spent = costs.reduce((a, d) => a + (d.amount ?? 0), 0);

  return (
    <section className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
      {/* No `empty` here. The list always carries the sales sheet, so the
          viewer's empty state was unreachable copy. */}
      <DocumentViewer
        files={files}
        actions={
          isAdmin ? (
            <>
              <button
                type="button"
                onClick={() => setPane(pane === "costs" ? null : "costs")}
                className={`shrink-0 rounded-lg border px-2 py-1 text-[11px] font-semibold ${
                  pane === "costs"
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                Files and costs
                {costs.length > 0 && (
                  <span className="ml-1 font-normal tabular-nums opacity-70">
                    {money(spent)}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setPane(pane === "invoices" ? null : "invoices")}
                className={`shrink-0 rounded-lg border px-2 py-1 text-[11px] font-semibold ${
                  pane === "invoices"
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                Invoices
                <span className="ml-1 font-normal tabular-nums opacity-70">
                  {invoices.length}
                </span>
              </button>
            </>
          ) : null
        }
        panel={
          pane === "costs" ? (
            <CostsPane dealId={dealId} costs={costs} parties={parties} />
          ) : pane === "invoices" ? (
            <InvoicesPane dealId={dealId} invoices={invoices} free={free} />
          ) : null
        }
      />
    </section>
  );
}

/**
 * One more paper on a cost that is already filed.
 *
 * The ordinary course is a figure first and its documents later, one at a time:
 * he states what the freight was the day he is billed and the bill of lading
 * turns up a week after. So this stays, small, on the row it belongs to.
 */
function AttachPaper({ docId, defaultKind }: { docId: number; defaultKind: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);

  async function send(form: FormData) {
    if (!file) return;
    setBusy(true);
    setProblem(null);
    try {
      const put = await upload(file);
      form.set("file_path", put.path);
      form.set("file_name", put.name);
      form.set("file_type", put.type);
      form.set("file_size", String(put.size));
      const said = await attachDealDocFileAction(form);
      if (said?.error) { setProblem(said.error); return; }
      setFile(null);
      setOpen(false);
      router.refresh();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "The file was not attached.");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-[11px] text-slate-300 hover:text-slate-600"
      >
        + paper
      </button>
    );
  }

  return (
    <form action={send} className="flex flex-wrap items-center gap-1">
      <input type="hidden" name="doc_id" value={docId} />
      <select name="doc_type" defaultValue={defaultKind} className={`${inputCls} py-0.5 text-[11px]`}>
        {FILE_KINDS.map((k) => (
          <option key={k.value} value={k.value}>{k.label}</option>
        ))}
      </select>
      <input
        type="file"
        accept="application/pdf,image/*"
        onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        className="w-full min-w-0 text-[11px]"
      />
      <button
        type="submit"
        disabled={busy || !file}
        className="rounded-lg border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600 disabled:opacity-40 hover:bg-slate-50"
      >
        {busy ? "…" : "Attach"}
      </button>
      <button
        type="button"
        onClick={() => { setOpen(false); setFile(null); setProblem(null); }}
        className="text-[11px] text-slate-400 hover:text-slate-700"
      >
        cancel
      </button>
      {problem && <span className="text-[11px] text-rose-700">{problem}</span>}
    </form>
  );
}

/**
 * What the deal cost us, and the papers that prove it.
 *
 * **None of it reaches the split.** Owner, 10 Sep 2026: *"No base cost, the
 * percentages are already set."* These are a record of what was spent, filed
 * where somebody looking at the deal will find it, and no query that divides
 * money reads them.
 */
function CostsPane({
  dealId,
  costs,
  parties,
}: {
  dealId: number;
  costs: DealDoc[];
  parties: Party[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  /* However many papers this cost came with. A shipment brings two.

     Each entry keeps its own id and remembers the upload once it has happened.
     Without the memo, a failure on the third file re-uploaded the first two on
     the retry and orphaned both copies, since the action was never reached to
     clean them up. Without the id, the key was `name-index`, so removing the
     first entry re-keyed every entry under it. */
  const [picked, setPicked] = useState<Picked[]>([]);

  async function add(form: FormData) {
    setBusy(true);
    setProblem(null);
    try {
      const done: Picked[] = [];
      for (const [i, p] of picked.entries()) {
        const put = p.put ?? (await upload(p.file));
        done.push({ ...p, put });
        form.set(`file${i}_path`, put.path);
        form.set(`file${i}_name`, put.name);
        form.set(`file${i}_type`, put.type);
        form.set(`file${i}_size`, String(put.size));
        form.set(`file${i}_doc_type`, p.kind);
      }
      /* Written back before the action runs, so a refusal there does not cost
         the uploads a second time either. */
      setPicked(done);
      const said = await addDealDocAction(form);
      /* The action says why it refused. Closing the form on a refusal is how
         "I filed it and nothing happened" happens. */
      if (said?.error) { setProblem(said.error); return; }
      setPicked([]);
      setAdding(false);
      router.refresh();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "The document was not saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
      {/* Said where somebody reading these figures will see it. It was a line
          of copy in the old panel and it went missing in the tidying, which
          left the owner's one hard rule about this table stated only in a code
          comment. */}
      <p className="mb-2 text-[11px] text-slate-500">
        What we paid for the goods and to move them. A record only. These figures
        do not change the split.
      </p>
      {costs.length === 0 ? (
        <p className="text-xs text-slate-500">Nothing filed against this deal yet.</p>
      ) : (
        /* **One line each, not a five-column table.** The table it replaces
           carried quantity and price-each columns that were empty on almost
           every row, and it was the widest thing on the page. */
        <ul className="divide-y divide-slate-200">
          {costs.map((d) => {
            const who = whoPays(d);
            return (
              <li key={d.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 py-1.5 text-xs">
                <span className="font-medium text-slate-800">
                  {d.supplier ?? TYPE_LABEL[d.doc_type] ?? "Document"}
                  {d.doc_number ? ` · ${d.doc_number}` : ""}
                </span>
                <span className="text-[11px] text-slate-400">
                  {d.description ?? TYPE_LABEL[d.doc_type]}
                  {d.qty != null && ` · ${d.qty.toLocaleString("en-US")}`}
                  {d.doc_date ? ` · ${d.doc_date}` : ""}
                  {who ? ` · ${who}` : ""}
                  {d.note ? ` · ${d.note}` : ""}
                </span>
                {d.files.map((f) => (
                  <a
                    key={f.id}
                    href={`/api/consignment-files/${f.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[11px] text-sky-700 underline"
                  >
                    {TYPE_LABEL[f.doc_type] ?? "Document"}
                    {/* Two freight invoices on one cost rendered as two
                        identical links. The filename is what tells them
                        apart. */}
                    <span className="ml-1 font-normal text-slate-400">{f.filename}</span>
                  </a>
                ))}
                {d.files.length === 0 && (
                  <span className="text-[11px] text-amber-700">no paper yet</span>
                )}
                <AttachPaper docId={d.id} defaultKind={d.doc_type} />
                <span className="ml-auto font-semibold tabular-nums text-slate-800">
                  {d.amount == null ? "—" : money2(d.amount)}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {!adding ? (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="mt-2 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
        >
          Add a file
        </button>
      ) : (
        <form action={add} className="mt-3 grid gap-2 border-t border-slate-200 pt-3 sm:grid-cols-2">
          <input type="hidden" name="deal_id" value={dealId} />
          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-slate-500">What it is</span>
            <select name="doc_type" defaultValue="freight_invoice" className={inputCls}>
              <option value="freight_invoice">Shipment</option>
              <option value="purchase_invoice">Purchase</option>
              <option value="other">Other</option>
            </select>
          </label>
          {/* **Who pays for it.** Owner, 10 Sep 2026: *"You can add files like
              bills, a bill of lading and invoices for the shipment, and they
              can select who pays for it."* Only this deal's parties are
              offered, because somebody who is not in the deal cannot be the
              one carrying its costs. */}
          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-slate-500">Who pays</span>
            <select name="paid_by" defaultValue="" className={inputCls}>
              <option value="">Not said yet</option>
              <option value="shared">The parties share it</option>
              {parties.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-slate-500">Who billed us</span>
            <input name="supplier" className={inputCls} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-slate-500">Invoice number</span>
            <input name="doc_number" className={inputCls} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-slate-500">Date</span>
            <input name="doc_date" type="date" className={inputCls} />
          </label>
          {/* **Quantity earns its place, whatever the tidying said.** The deal
              page's "N in the deal" is summed from the `qty` on this deal's
              purchase invoices, so dropping this field in the redesign made
              that figure permanently blank. Price each stays with it because
              the two together work out a total nobody typed. */}
          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-slate-500">Quantity</span>
            <input name="qty" inputMode="decimal" className={`${inputCls} tabular-nums`} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-slate-500">Price each</span>
            <input name="unit_price" inputMode="decimal" className={`${inputCls} tabular-nums`} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-slate-500">Total</span>
            <input
              name="amount" inputMode="decimal" placeholder="worked out if left blank"
              className={`${inputCls} tabular-nums`}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-slate-500">Note</span>
            <input name="note" className={inputCls} />
          </label>
          <label className="flex flex-col gap-1 sm:col-span-2">
            <span className="text-[11px] font-medium text-slate-500">What was on it</span>
            <input name="description" className={inputCls} />
          </label>
          <div className="flex flex-col gap-1 sm:col-span-2">
            <span className="text-[11px] font-medium text-slate-500">Documents</span>
            <input
              type="file"
              multiple
              accept="application/pdf,image/*"
              onChange={(e) => {
                const chosen = [...(e.target.files ?? [])].map((f) => ({
                  id: pickId(), file: f, kind: "freight_invoice",
                }));
                setPicked((prev) => [...prev, ...chosen]);
                /* Cleared so the same file can be picked again on purpose, and
                   so the control does not go on displaying a name that is
                   already in the list below it. */
                e.target.value = "";
              }}
              className="w-full min-w-0 text-xs"
            />
            {picked.map((p) => (
              <div key={p.id} className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="min-w-0 truncate text-slate-600">{p.file.name}</span>
                <select
                  value={p.kind}
                  onChange={(e) => setPicked((prev) => prev.map((x) =>
                    x.id === p.id ? { ...x, kind: e.target.value } : x
                  ))}
                  className={`${inputCls} min-w-0 py-0.5 text-[11px]`}
                >
                  {FILE_KINDS.map((k) => (
                    <option key={k.value} value={k.value}>{k.label}</option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setPicked((prev) => prev.filter((x) => x.id !== p.id))}
                  className="text-slate-400 hover:text-slate-700"
                >
                  remove
                </button>
              </div>
            ))}
            <span className="text-[11px] text-slate-400">
              As many as the cost came with. A figure can be recorded before its
              paper arrives.
            </span>
          </div>
          <div className="flex items-center gap-3 sm:col-span-2">
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
            >
              {busy ? "Saving…" : "File it"}
            </button>
            <button
              type="button"
              onClick={() => { setAdding(false); setPicked([]); setProblem(null); }}
              className="text-[11px] font-medium text-slate-400 hover:text-slate-700"
            >
              Cancel
            </button>
            {problem && <span className="text-xs text-rose-700">{problem}</span>}
          </div>
        </form>
      )}
    </div>
  );
}

/**
 * The invoices this deal covers, and what each cost to ship.
 *
 * **One row, one Save.** The panel this replaces gave every invoice a freight
 * box, a checkbox and its own submit button, stacked full width down the page:
 * *"another bullshit square that shows every single invoice and the freight
 * cost and then a check to save it. It's a disgusting format."* The controls
 * are the same two facts; they are on one line now, and the whole thing is
 * behind a button rather than under the fold.
 */
function InvoicesPane({
  dealId,
  invoices,
  free,
}: {
  dealId: number;
  invoices: DealInvoice[];
  free: { id: number; label: string; placedOn: string }[];
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
      {invoices.length === 0 ? (
        <p className="text-xs text-slate-500">No invoice is in this deal yet.</p>
      ) : (
        <ul className="divide-y divide-slate-200">
          {invoices.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5 text-xs">
              <a
                href={`/admin/consignment/placements/${i.id}`}
                className="font-medium text-sky-700 hover:underline"
              >
                {i.label}
              </a>
              <span className="text-[11px] tabular-nums text-slate-400">{i.placedOn}</span>
              {/* Wraps rather than pushing the row wide. The floor reads this
                  on a phone, and four controls in a line is more than 375px
                  holds. */}
              {/* **Keyed on what the server says, so a rejected number does not
                  sit on screen looking saved.** These inputs are uncontrolled,
                  and `defaultValue` is ignored once a node is mounted, so a
                  revalidate that changed nothing left the typed value in place
                  beside a Save button that appeared to have worked. */}
              <form
                key={`${i.id}-${i.freight ?? ""}-${i.freightFromPool ? 1 : 0}`}
                action={setFreightAction}
                className="flex flex-wrap items-center gap-1.5 sm:ml-auto"
              >
                <input type="hidden" name="placement_id" value={i.id} />
                <span className="text-[11px] text-slate-400">freight</span>
                <input
                  name="freight" type="number" min="0" step="0.01" inputMode="decimal"
                  defaultValue={i.freight ?? ""} placeholder="none"
                  className={`${inputCls} w-20 py-0.5 text-[11px] tabular-nums`}
                />
                {/* The same question the costs pane asks, about the one cost
                    that does reach the split. */}
                <select
                  name="freight_from_pool"
                  defaultValue={i.freightFromPool ? "1" : "0"}
                  className={`${inputCls} min-w-0 py-0.5 text-[11px]`}
                >
                  <option value="1">The parties share it</option>
                  <option value="0">We absorb it</option>
                </select>
                <button
                  type="submit"
                  className="rounded-lg border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Save
                </button>
              </form>
              <form action={assignInvoiceAction}>
                <input type="hidden" name="placement_id" value={i.id} />
                <input type="hidden" name="deal_id" value="" />
                <button
                  type="submit"
                  className="rounded-lg border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-500 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600"
                >
                  Take out
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}

      {free.length > 0 && (
        <form
          action={assignInvoiceAction}
          className="mt-2 flex flex-wrap items-center gap-2 border-t border-slate-200 pt-2"
        >
          <input type="hidden" name="deal_id" value={dealId} />
          <select name="placement_id" className={`${inputCls} min-w-0 flex-1 py-1 text-xs`}>
            {free.map((f) => (
              <option key={f.id} value={f.id}>{f.label} · {f.placedOn}</option>
            ))}
          </select>
          <button
            type="submit"
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
          >
            Add invoice
          </button>
        </form>
      )}
    </div>
  );
}
