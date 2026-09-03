import Link from "next/link";
import { notFound } from "next/navigation";
import { canWrite, requireFinanceView } from "@/lib/auth";
import { fmtYmd, money2 } from "@/lib/format";
import { Card, backCls, inputCls } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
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
      <span className="text-xs font-medium text-slate-500">{label}</span>
      {children}
    </label>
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
  const proof = files[0];
  const ready = wire.deposit_account_id != null;

  return (
    <div className="flex flex-col gap-5">
      <div>
        <Link href="/admin/consignment" className={backCls}>← Consignment</Link>
        <h1 className="text-xl font-bold">
          Payment {wire.confirmation_no || `#${wire.id}`}
        </h1>
        <p className="mt-1 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm text-slate-500">
          <span className="text-lg font-bold tabular-nums text-slate-900">{money2(wire.amount)}</span>
          <span>received {fmtYmd(wire.wired_on)}</span>
        </p>
      </div>

      {saved && (
        <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          Saved.
        </p>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card title="What the bank says">
          <p className="-mt-1 mb-3 text-xs text-slate-500">
            Read off the statement. Leave anything you are not sure of empty. The receipt states
            what is recorded here and never fills a gap for you.
          </p>
          {!writable ? (
            <p className="text-sm text-slate-500">View only.</p>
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
                <span className="text-[11px] text-slate-400">
                  The account the money actually landed in. This is who the receipt names as
                  having received it. Add accounts on the Consignment tab.
                </span>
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

        <Card title="Paperwork">
          <ul className="flex flex-col gap-2 text-sm">
            <li className="flex items-baseline justify-between gap-3">
              <span className="text-slate-600">Their proof the money was sent</span>
              {proof ? (
                <Link href={`/api/consignment-files/${proof.id}`} className="font-semibold text-sky-700 hover:underline">
                  Open
                </Link>
              ) : (
                <span className="text-slate-400">Not uploaded</span>
              )}
            </li>
            <li className="flex items-baseline justify-between gap-3">
              <span className="text-slate-600">
                Our receipt {ready ? `(${receiptNumber(wire.id)})` : ""}
              </span>
              {ready ? (
                <a
                  href={`/api/consignment-receipt/${wire.id}`}
                  target="_blank"
                  rel="noreferrer"
                  className="font-semibold text-sky-700 hover:underline"
                >
                  Open
                </a>
              ) : (
                <span className="text-slate-400">Needs a deposit account</span>
              )}
            </li>
          </ul>
          {!ready && (
            <p className="mt-3 text-xs text-slate-500">
              A receipt names the entity that received the money. Until this payment says which
              account it landed in there is no way to name one, and a guess on a document about
              money is worse than no document.
            </p>
          )}
        </Card>
      </div>
    </div>
  );
}
