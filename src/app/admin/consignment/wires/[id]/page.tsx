import Link from "next/link";
import { notFound } from "next/navigation";
import { canWrite, requireFinanceView } from "@/lib/auth";
import { fmtYmd, money2 } from "@/lib/format";
import { Card, inputCls } from "@/components/ui";
import { PageHead } from "@/components/PageHead";
import { SubmitButton } from "@/components/SubmitButton";
import { DocumentViewer, type ViewerFile } from "@/components/DocumentViewer";
import {
  depositAccountLabel, getWire, listDepositAccounts, filesFor,
} from "@/lib/consignment";
import { METHOD_LABEL, WIRE_METHODS, receiptNumber } from "@/lib/receipt";
import { updateWireAction } from "../../actions";

export const dynamic = "force-dynamic";

/** A labelled box. Declared out here so it is one component, not a new one per
    render — the rule the rest of this tab is slowly being brought around to. */
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</span>
      {children}
    </label>
  );
}

/**
 * The one line a page shows when the reader may look and not touch.
 *
 * Every consignment page printed a bare `View only.` in 14px grey, which floats
 * in the middle of a pane looking like a figure that failed to load. Owner,
 * 10 Sep 2026: *"I want things to look fucking normal."* A refusal is a state,
 * so it is drawn like one and it says why rather than only what.
 */
function ViewOnly({ what }: { what: string }) {
  return (
    <div className="flex flex-col items-center gap-1 py-8 text-center">
      <p className="text-sm font-semibold text-slate-700">View only</p>
      <p className="max-w-xs text-xs text-slate-500">{what}</p>
    </div>
  );
}

/**
 * One payment, and the two facts the receipt could not previously state.
 *
 * **This page exists because a document was asserting things nobody had
 * recorded.** The receipt said "received by wire" on every payment and named
 * our own company as the receiver every time; most payments were not wires and
 * two landed in another entity's account. Neither fact had anywhere to live, so
 * the template supplied them, which is how a receipt comes to contradict a bank
 * statement.
 *
 * So: the method and the deposit account are recorded here, per payment, by
 * somebody with the statement in front of them. **Both may be left empty.** A
 * receipt with no method names none, and a payment with no account issues no
 * receipt at all — refusing is the correct behaviour when the alternative is
 * naming the wrong company on a document about money.
 *
 * The amount and the date are deliberately not editable here. They came from
 * the money itself; changing them is a different decision from saying which
 * rail it took, and it is not one to make on the same form by accident.
 */
export default async function WirePage({
  params, searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ saved?: string }>;
}) {
  const me = await requireFinanceView();
  const writable = canWrite(me);
  const { id } = await params;
  const { saved } = await searchParams;
  const wireId = Number(id);
  if (!Number.isFinite(wireId)) notFound();

  const wire = await getWire(wireId);
  if (!wire || wire.direction !== "in") notFound();

  const accounts = await listDepositAccounts();
  const files = await filesFor("wire", wireId);
  const ready = wire.deposit_account_id != null;

  /* Their proof first, because it is the one that arrived; our receipt after,
     and only when it will actually issue. A tab that opened an error page
     would be worse than no tab. */
  const docs: ViewerFile[] = [
    ...files.map((f) => ({
      id: `file-${f.id}`,
      label: files.length > 1 ? f.filename : "Their proof",
      href: `/api/consignment-files/${f.id}`,
    })),
    ...(ready
      ? [{
          id: `receipt-${wire.id}`,
          label: `Our receipt ${receiptNumber(wire.id)}`,
          href: `/api/consignment-receipt/${wire.id}`,
        }]
      : []),
  ];

  return (
    <div className="flex flex-col gap-5">
      <PageHead
        back={{ href: "/admin/consignment", label: "Consignment" }}
        title=<>Payment {wire.confirmation_no || `#${wire.id}`}</>
        meta={
          <p className="mt-1 flex flex-wrap items-baseline gap-x-2.5 gap-y-1 text-sm text-slate-500">
            <span className="text-lg font-bold tabular-nums text-slate-900">
              {money2(wire.amount)}
            </span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span className="tabular-nums">received {fmtYmd(wire.wired_on)}</span>
          </p>
        }
      />

      {saved && (
        <p
          role="status"
          className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800"
        >
          Saved.
        </p>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card title="From the statement">
          {!writable ? (
            <ViewOnly what="Your account can read this payment. Recording how it arrived and where it landed needs write access." />
          ) : (
            <form action={updateWireAction} className="flex flex-col gap-3">
              <input type="hidden" name="id" value={wire.id} />
              <Field label="How it arrived">
                <select name="method" defaultValue={wire.method ?? ""} className={inputCls}>
                  <option value="">Not recorded</option>
                  {WIRE_METHODS.map((m) => (
                    <option key={m} value={m}>{METHOD_LABEL[m]}</option>
                  ))}
                </select>
              </Field>
              <Field label="Deposited into">
                <select
                  name="deposit_account_id"
                  defaultValue={String(wire.deposit_account_id ?? "")}
                  className={inputCls}
                >
                  <option value="">Not recorded</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>{depositAccountLabel(a)}</option>
                  ))}
                </select>
              </Field>
              <Field label="Bank confirmation">
                <input name="confirmation_no" defaultValue={wire.confirmation_no ?? ""} className={inputCls} />
              </Field>
              <Field label="Payer's reference">
                <input name="note" defaultValue={wire.note ?? ""} placeholder="their memo, as written" className={inputCls} />
              </Field>
              <div>
                <SubmitButton pendingLabel="Saving…">Save</SubmitButton>
              </div>
            </form>
          )}
        </Card>

        {/* **Both halves of the payment's paperwork, on screen.** Their proof
            says the money left and our receipt says it arrived, and the reason
            to open a payment at all is usually to hold one against the other.
            Two links made that two tabs and a memory test. */}
        <Card title="Paperwork">
          <DocumentViewer
            files={docs}
            empty="No proof is filed against this payment, and no receipt can issue until it says which account the money reached."
          />
          {/* The empty state on the viewer already says a receipt needs an
              account. A paragraph under it repeating that is the copy the owner
              threw the page out for. */}
        </Card>
      </div>
    </div>
  );
}
