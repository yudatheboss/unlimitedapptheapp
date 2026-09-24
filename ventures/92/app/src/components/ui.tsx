import Link from "next/link";
import type { ReactNode } from "react";
import type { DealStatus } from "@/lib/queries";

export function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: "good" }) {
  return (
    <div className="card p-4 sm:p-5">
      <div className="eyebrow">{label}</div>
      <div className={`num mt-1.5 text-2xl font-semibold tracking-tight sm:text-[1.75rem] ${tone === "good" ? "text-good" : ""}`}>
        {value}
      </div>
      {sub ? <div className="mt-1 text-sm text-ink-3">{sub}</div> : null}
    </div>
  );
}

const STATUS: Record<DealStatus, { label: string; cls: string }> = {
  draft: { label: "Draft", cls: "bg-surface-2 text-ink-2" },
  open: { label: "Raising", cls: "bg-accent text-accent-ink" },
  funded: { label: "Funded", cls: "bg-warn-bg text-warn" },
  selling: { label: "Selling", cls: "bg-good-bg text-good" },
  closed: { label: "Closed", cls: "bg-surface-2 text-ink-2" },
};

export function StatusBadge({ status }: { status: DealStatus }) {
  const s = STATUS[status];
  return <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${s.cls}`}>{s.label}</span>;
}

/** Shows ?error= and ?notice= from the redirect an action sent back. */
export function Flash({ error, notice }: { error?: string; notice?: string }) {
  if (!error && !notice) return null;
  return (
    <div
      role={error ? "alert" : "status"}
      className={`mb-5 rounded-xl px-4 py-3 text-sm font-medium ${error ? "bg-bad-bg text-bad" : "bg-good-bg text-good"}`}
    >
      {error || notice}
    </div>
  );
}

export function PageHead({ title, sub, action }: { title: string; sub?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>
        {sub ? <p className="mt-1 text-ink-2">{sub}</p> : null}
      </div>
      {action}
    </div>
  );
}

export function Empty({ title, body, href, cta }: { title: string; body: string; href?: string; cta?: string }) {
  return (
    <div className="card p-8 text-center">
      <div className="text-lg font-semibold">{title}</div>
      <p className="mx-auto mt-1 max-w-md text-ink-2">{body}</p>
      {href && cta ? (
        <Link href={href} className="btn mt-4">
          {cta}
        </Link>
      ) : null}
    </div>
  );
}

export function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="card p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}
