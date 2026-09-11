"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { inputCls } from "@/components/ui";
import { DocumentViewer, type ViewerFile } from "@/components/DocumentViewer";
import { money } from "@/lib/format";
import { addDealFilesAction, signConsignmentUploadAction } from "../../actions";
import type { DealDoc } from "@/lib/consignment";

/* What a paper filed under a cost can be. A shipment arrives as an invoice and
   a bill of lading, which is the reason this list exists at all. */
/* **Every kind of deal paperwork, in one list.** Owner, 10 Sep 2026: *"the
   manifest and the invoices and the product documents are the same thing. So
   that should be in one file."* Named the way he names them out loud, not the
   way the column stores them. */
/* **What each kind of paper actually carries**, which is not the same for all
   of them. Owner, 10 Sep 2026: *"on a shipping invoice there shouldn't be a
   quantity for the product, that's already on the manifest. The shipping
   invoice is just for the money. And the bill of lading, I guess similar."*

   So `money` is whether the paper states a total, and `units` whether it counts
   goods. Only the product invoice does both, and it is the only one that
   should: its quantity is what the deal's unit total is summed from. A shipping
   invoice asking how many units invites a second, disagreeing count of the same
   goods, and the manifest is already the count. */
const FILE_KINDS = [
  { value: "purchase_invoice", label: "Product invoice", money: true, units: true, ref: "Invoice number" },
  { value: "freight_invoice", label: "Shipping invoice", money: true, units: false, ref: "Invoice number" },
  { value: "bol", label: "Bill of lading", money: false, units: false, ref: "Bill of lading number" },
  { value: "manifest", label: "Manifest", money: false, units: false, ref: "Manifest number" },
  { value: "other", label: "Other", money: true, units: false, ref: "Reference" },
];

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
/**
 * The right side of a deal: two buttons, and each one is a number.
 *
 * **The buttons used to be named after their contents and it meant nothing.**
 * Owner, 10 Sep 2026: *"the files and costs, the name is stupid. The name is
 * just confusing and stupid. It doesn't fucking do anything for me."* And of
 * the one beside it: *"the invoices button, I don't know what the fuck that
 * does. It gives you this text box. I don't know what it's for."*
 *
 * He was right twice. "Files and costs" described a drawer rather than a thing,
 * and "Invoices" was deal *editing* — a freight box, a Save and a Take-out per
 * row — sitting inside a panel whose whole job is looking at documents. Editing
 * moved to the deal's own form. What is left is the two questions somebody
 * opens a deal to ask, and each button answers its own with the money:
 *
 * > "One button that has the total deal size, let's say a hundred k. We have to
 * > have all the proof for where the hundred k is going. The second button is a
 * > sales breakdown, which is consolidated, and there's the regular full view."
 *
 * So **Deal** is what it cost and every paper that proves it, and **Sales** is
 * what came back. Neither is labelled with a noun nobody asked for: the label
 * is the figure, and the word underneath only says which figure.
 *
 * **The manifests are in with the invoices, because they are the same kind of
 * thing.** He worked this out mid-sentence: *"the manifest and the invoices and
 * the product documents are the same thing. So that should be in one file."*
 * One picker holds every paper the deal has.
 */
export function DealPaperwork({
  dealId,
  files,
  costs,
  productCost,
  shippingCost,
  salesGross,
  sheetHref,
  isAdmin,
}: {
  dealId: number;
  files: ViewerFile[];
  costs: DealDoc[];
  /** Stated, not summed. NULL means nobody has said yet. */
  productCost: number | null;
  shippingCost: number | null;
  salesGross: number;
  sheetHref: string;
  isAdmin: boolean;
}) {
  const [tab, setTab] = useState<"deal" | "sales">("deal");
  /* Consolidated is what opens. By date is the long scroll, and it is the
     answer to a narrower question. */
  const [dated, setDated] = useState(false);

  const size = (productCost ?? 0) + (shippingCost ?? 0);
  const stated = productCost != null || shippingCost != null;

  const sales: ViewerFile[] = [{
    id: "sales-sheet",
    label: dated ? "Sales by date" : "Sales consolidated",
    href: `${sheetHref}${dated ? "?view=dates" : ""}`,
  }];

  return (
    <section className="pane flex flex-col gap-3 p-3">
      {/* **Two buttons, and the label is the money.** A button that says its own
          figure needs no noun explaining it, which is the whole fix for the
          names that were there before. */}
      <div className="grid grid-cols-2 gap-2">
        <Tab
          on={tab === "deal"}
          onClick={() => setTab("deal")}
          figure={stated ? money(size) : "Not set"}
          noun="Deal"
        />
        <Tab
          on={tab === "sales"}
          onClick={() => setTab("sales")}
          figure={money(salesGross)}
          noun="Sales"
        />
      </div>

      {tab === "deal" ? (
        <>
          <DealMoney
            productCost={productCost}
            shippingCost={shippingCost}
            costs={costs}
          />
          {/* The control sits on the picker's row while it is a button and
              drops into the panel slot when it opens, so a form never has to
              share a line with a dropdown. */}
          <DocumentViewer
            files={files}
            empty="No paperwork filed on this deal yet."
            actions={isAdmin ? <AddFile dealId={dealId} /> : null}
          />
        </>
      ) : (
        <DocumentViewer
          files={sales}
          actions={
            <div className="flex shrink-0 overflow-hidden rounded-lg border border-slate-300">
              {[
                { on: !dated, label: "Consolidated", go: () => setDated(false) },
                { on: dated, label: "By date", go: () => setDated(true) },
              ].map((b) => (
                <button
                  key={b.label}
                  type="button"
                  onClick={b.go}
                  className={`press px-2 py-1 text-[11px] font-semibold ${
                    b.on ? "bg-slate-900 text-white" : "bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {b.label}
                </button>
              ))}
            </div>
          }
        />
      )}
    </section>
  );
}

/**
 * File a paper on the deal, and a figure with it when it carries one.
 *
 * **One control, closed until it is wanted.** It replaces a panel that held a
 * five-column table and two nested disclosures. What a person does here is put
 * a document on a deal, so that is what it asks for: which kind, what it came
 * to if it came to anything, and the file.
 *
 * The amount only appears for the two kinds that are money. A manifest has no
 * total and asking for one invites a number that means nothing.
 */
function AddFile({ dealId }: { dealId: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [kind, setKind] = useState("purchase_invoice");
  const [picked, setPicked] = useState<Picked[]>([]);

  const picked_kind = FILE_KINDS.find((k) => k.value === kind);
  const isMoney = picked_kind?.money ?? false;
  const hasUnits = picked_kind?.units ?? false;
  const numberLabel = picked_kind?.ref ?? "Reference";
  /* **Nobody bills you for a manifest.** It is our own list of what went out,
     and a bill of lading is issued by the carrier rather than charged for. The
     field asking "who billed us" against either of them is asking about a
     transaction that did not happen. */
  const whoLabel = isMoney ? "Who billed us" : "Who issued it";

  async function send(form: FormData) {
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
      }
      setPicked(done);
      const said = await addDealFilesAction(form);
      if (said?.error) { setProblem(said.error); return; }
      setPicked([]);
      setOpen(false);
      router.refresh();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "It was not filed.");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="press shrink-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:border-slate-400 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600"
      >
        Add a file
      </button>
    );
  }

  return (
    /* The ground colour, not `slate-50`. A grey inset on a blue-white pane
       reads as a different material; the app's own background reads as a well
       cut into the pane it sits in. */
    <form action={send} className="w-full rounded-xl border border-pane-edge bg-app p-3">
      <input type="hidden" name="deal_id" value={dealId} />
      <input type="hidden" name="doc_type" value={kind} />
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="text-[11px] font-medium text-slate-500">What it is</span>
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value)}
            className={`${inputCls} min-w-0`}
          >
            {FILE_KINDS.map((k) => (
              <option key={k.value} value={k.value}>{k.label}</option>
            ))}
          </select>
        </label>
        {isMoney && (
          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-slate-500">Total</span>
            <input name="amount" inputMode="decimal" className={`${inputCls} tabular-nums`} />
          </label>
        )}
        <label className="flex flex-col gap-1">
          <span className="text-[11px] font-medium text-slate-500">{whoLabel}</span>
          <input name="supplier" className={inputCls} />
        </label>
        <label className="flex flex-col gap-1">
          {/* **Not just "Number".** It sat between Total and Quantity, three
              fields that all sound numeric, and the one meaning "the reference
              printed on the paper" had the vaguest name of the three. Owner,
              10 Sep 2026: *"why is there Number and Amount, what's the
              differentiation."* Each kind of paper names its own now. */}
          <span className="text-[11px] font-medium text-slate-500">{numberLabel}</span>
          <input name="doc_number" className={inputCls} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[11px] font-medium text-slate-500">Date</span>
          <input name="doc_date" type="date" className={inputCls} />
        </label>
        {hasUnits && (
          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-slate-500">Quantity</span>
            <input name="qty" inputMode="decimal" className={`${inputCls} tabular-nums`} />
          </label>
        )}
      </div>

      <div className="mt-2 flex flex-col gap-1">
        <span className="text-[11px] font-medium text-slate-500">File</span>
        <input
          type="file"
          multiple
          accept="application/pdf,image/*"
          onChange={(e) => {
            const chosen = [...(e.target.files ?? [])].map((f) => ({
              id: pickId(), file: f, kind,
            }));
            setPicked((prev) => [...prev, ...chosen]);
            e.target.value = "";
          }}
          className="w-full min-w-0 text-xs"
        />
        {picked.map((p) => (
          <div key={p.id} className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="min-w-0 truncate text-slate-600">{p.file.name}</span>
            <button
              type="button"
              onClick={() => setPicked((prev) => prev.filter((x) => x.id !== p.id))}
              className="text-slate-400 hover:text-slate-700"
            >
              remove
            </button>
          </div>
        ))}
      </div>

      <div className="mt-3 flex items-center gap-3">
        <button
          type="submit"
          disabled={busy}
          className="press rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 disabled:opacity-40 disabled:active:scale-100"
        >
          {busy ? "Filing…" : "File it"}
        </button>
        <button
          type="button"
          onClick={() => { setOpen(false); setPicked([]); setProblem(null); }}
          className="press text-[11px] font-medium text-slate-400 hover:text-slate-700"
        >
          Cancel
        </button>
        {problem && <span className="text-xs text-rose-700">{problem}</span>}
      </div>
    </form>
  );
}

/** One of the two. The figure leads and the noun is a caption under it. */
function Tab({
  on, onClick, figure, noun,
}: { on: boolean; onClick: () => void; figure: string; noun: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      /* The selected one is the navy of the money pane across the page, so the
         two buttons that switch this panel are visibly the same family as the
         figures they belong to. */
      className={`press rounded-xl border px-3 py-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 ${
        on
          ? "border-ink bg-ink shadow-sm"
          : "border-pane-edge bg-white hover:border-slate-300 hover:bg-slate-50"
      }`}
    >
      <span
        className={`block text-lg font-bold leading-none tabular-nums ${
          on ? "text-white" : "text-slate-900"
        }`}
      >
        {figure}
      </span>
      <span
        className={`mt-1 block text-[10px] font-semibold uppercase tracking-wide ${
          on ? "text-slate-300" : "text-slate-400"
        }`}
      >
        {noun}
      </span>
    </button>
  );
}

/**
 * What the deal cost, in its two halves, with what the papers add to.
 *
 * **Stated and filed are two different facts and both are printed.** The owner
 * chose to type the figure rather than have it summed: he knows the deal is a
 * hundred thousand the day it is agreed, and the paperwork arrives over the
 * following weeks. So the stated figure leads, and what the filed papers come
 * to sits under it in grey. When they differ, that is visible without either
 * number pretending to be the other, and without a red warning about a gap that
 * is the ordinary state of a deal for its first month.
 */
function DealMoney({
  productCost, shippingCost, costs,
}: { productCost: number | null; shippingCost: number | null; costs: DealDoc[] }) {
  const filed = (kinds: string[]) =>
    costs.filter((c) => kinds.includes(c.doc_type)).reduce((a, c) => a + (c.amount ?? 0), 0);

  const rows = [
    { label: "Product", stated: productCost, papers: filed(["purchase_invoice"]) },
    { label: "Shipping", stated: shippingCost, papers: filed(["freight_invoice"]) },
  ];
  const other = filed(["other"]);

  /* **One line, not a stacked panel.** Three bordered rows above a
     letter-shaped frame pushed the document down the page and made the right
     column stand taller than the money beside it. Owner, 10 Sep 2026: *"maybe
     hide the shipping product prices line items or put the deal/invoice squares
     higher."* The figures are worth keeping and the panel was not: they read
     along one row under the buttons that own them. */
  const parts = [
    ...rows.map((r) => ({
      label: r.label,
      value: r.stated == null ? "Not set" : money(r.stated),
      papers: r.papers > 0.005 ? money(r.papers) : null,
    })),
    ...(other > 0.005 ? [{ label: "Other", value: money(other), papers: null }] : []),
  ];

  return (
    <dl className="flex flex-wrap items-baseline gap-x-5 gap-y-1 px-1 text-xs">
      {parts.map((p) => (
        <div key={p.label} className="flex items-baseline gap-1.5">
          <dt className="text-slate-500">{p.label}</dt>
          <dd className="font-semibold tabular-nums text-slate-900">{p.value}</dd>
          {p.papers && (
            <dd className="text-[11px] tabular-nums text-slate-400">{p.papers} on paper</dd>
          )}
        </div>
      ))}
    </dl>
  );
}

