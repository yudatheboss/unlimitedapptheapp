import type { Deal } from "@/lib/queries";

const dollars = (c: number | undefined) => (c === undefined ? "" : (c / 100).toFixed(2).replace(/\.00$/, ""));

/**
 * One form for creating and editing. When `locked`, the economic terms are
 * shown but not submitted: the deal is open and investors have committed
 * against them.
 */
export function DealForm({ deal, action, submit, locked = false }: { deal?: Deal; action: (fd: FormData) => Promise<void>; submit: string; locked?: boolean }) {
  return (
    <form action={action} className="space-y-6">
      {deal ? <input type="hidden" name="deal_id" value={deal.id} /> : null}

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <Field name="name" label="Deal name" value={deal?.name} required placeholder="Fanatics apparel lot" />
        <Field name="category" label="Category" value={deal?.category ?? ""} placeholder="Licensed apparel" />
        <div className="sm:col-span-2">
          <Field name="summary" label="One-line summary" value={deal?.summary} required placeholder="254,831 licensed shirts at $0.50, selling as 3 for $21" />
        </div>
        <Field name="supplier" label="Bought from" value={deal?.supplier ?? ""} placeholder="The liquidator" />
        <Field name="seller" label="Consignment seller" value={deal?.seller ?? ""} placeholder="Who sells it" />
        <div className="sm:col-span-2">
          <label className="label" htmlFor="description">Description</label>
          <textarea className="field min-h-32" id="description" name="description" defaultValue={deal?.description ?? ""} placeholder="What the lot is, its condition, how it will be sold." />
        </div>
      </fieldset>

      <fieldset disabled={locked} className="rounded-2xl border border-edge p-4 sm:p-5">
        <legend className="px-1 text-sm font-semibold">Terms{locked ? " (locked once the deal opened)" : ""}</legend>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field name="units" label="Units" value={deal?.units?.toString()} required inputMode="numeric" />
          <Field name="unit_cost" label="Cost per unit ($)" value={dollars(deal?.unit_cost_cents)} required inputMode="decimal" />
          <Field name="freight" label="Freight ($)" value={dollars(deal?.freight_cents)} inputMode="decimal" />
          <Field name="other_costs" label="Other costs ($)" value={dollars(deal?.other_costs_cents)} inputMode="decimal" />
          <Field name="projected_unit_price" label="Expected sale price per unit ($)" value={dollars(deal?.projected_unit_price_cents)} required inputMode="decimal" />
          <Field name="min_ticket" label="Minimum commitment ($)" value={dollars(deal?.min_ticket_cents)} inputMode="decimal" />
          <Field name="platform_fee_pct" label="Marketplace fees (%)" value={deal?.platform_fee_pct?.toString() ?? "12"} required inputMode="decimal" />
          <Field name="seller_split_pct" label="Seller's split (%)" value={deal?.seller_split_pct?.toString() ?? "50"} required inputMode="decimal" />
          <Field name="investor_pool_pct" label="Investors' share of pool (%)" value={deal?.investor_pool_pct?.toString() ?? "80"} required inputMode="decimal" />
        </div>
      </fieldset>

      <div>
        <label className="label" htmlFor="wire_instructions">Wire instructions</label>
        <textarea
          className="field min-h-28 font-mono text-sm"
          id="wire_instructions"
          name="wire_instructions"
          defaultValue={deal?.wire_instructions ?? ""}
          placeholder={"Bank:\nAccount name:\nRouting:\nAccount:\nReference: your full name"}
        />
        <p className="mt-1 text-xs text-ink-3">Shown to an investor once they commit. Required before the deal can open.</p>
      </div>

      <button className="btn">{submit}</button>
    </form>
  );
}

function Field({ name, label, value, required, placeholder, inputMode }: { name: string; label: string; value?: string; required?: boolean; placeholder?: string; inputMode?: "numeric" | "decimal" }) {
  return (
    <div>
      <label className="label" htmlFor={name}>{label}</label>
      <input className="field" id={name} name={name} defaultValue={value} required={required} placeholder={placeholder} inputMode={inputMode} />
    </div>
  );
}
