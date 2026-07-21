import Link from "next/link";

const TABS = [
  { key: "sales", label: "Sales" },
  { key: "payroll", label: "Payroll" },
  { key: "pnl", label: "Profit & loss" },
] as const;

export type FinanceView = (typeof TABS)[number]["key"];

/** Sub-tabs inside Finance. `p` (the period) rides along so it isn't lost. */
export function FinanceTabs({ active, period }: { active: FinanceView; period: string }) {
  return (
    <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-sm">
      {TABS.map((t) => (
        <Link
          key={t.key}
          href={`/admin/finance?view=${t.key}&p=${period}`}
          className={`rounded-md px-3 py-1.5 font-medium ${
            active === t.key ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          {t.label}
        </Link>
      ))}
    </div>
  );
}
