import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser, homeOf } from "@/lib/auth";

/**
 * The signed-out front door. Deliberately says nothing about returns: 92 raises
 * under Reg D 506(b), which allows no general solicitation, so a public page
 * describes how the platform works and nothing about any deal.
 */
export default async function Home() {
  const me = await currentUser();
  if (me) redirect(homeOf(me));

  const steps = [
    {
      n: "01",
      title: "We source the lot",
      body: "Brands, liquidators and bankrupt estates sell inventory at a fraction of retail. We inspect it, price it and buy it.",
    },
    {
      n: "02",
      title: "Investors fund it",
      body: "Each lot is its own deal with fixed terms. You choose the deals you want and how much to put in each one.",
    },
    {
      n: "03",
      title: "Our sellers move it",
      body: "Proven live-selling and marketplace partners sell the goods. Every settlement is split by the fixed stakes the day it lands.",
    },
  ];

  return (
    <div className="space-y-10 sm:space-y-14">
      <section className="overflow-hidden rounded-3xl bg-hero px-6 py-12 text-hero-ink sm:px-12 sm:py-20">
        <div className="eyebrow !text-hero-ink-2">Private deals · Invite only</div>
        <h1 className="mt-3 max-w-3xl text-4xl font-semibold leading-[1.05] tracking-tight sm:text-6xl">
          Own a slice of the lot.
        </h1>
        <p className="mt-5 max-w-2xl text-lg text-hero-ink-2">
          92 lets investors fund liquidation inventory deal by deal, and watch every unit from the warehouse to the
          sale.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/login" className="btn">
            Sign in
          </Link>
          <span className="inline-flex items-center rounded-lg border border-hero-edge px-4 py-2.5 text-sm text-hero-ink-2">
            Access is by invitation.
          </span>
        </div>
      </section>

      <section>
        <div className="eyebrow">How a deal works</div>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          {steps.map((s) => (
            <div key={s.n} className="card p-6">
              <div className="num text-sm font-semibold text-accent">{s.n}</div>
              <div className="mt-2 text-lg font-semibold">{s.title}</div>
              <p className="mt-1.5 text-ink-2">{s.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="grid gap-4 sm:grid-cols-2">
        <div className="card p-6">
          <div className="text-lg font-semibold">See exactly what you own</div>
          <p className="mt-1.5 text-ink-2">
            Your stake in each deal, units sent to the seller, units sold, money received and money paid to you. Updated
            with every settlement.
          </p>
        </div>
        <div className="card p-6">
          <div className="text-lg font-semibold">Fixed terms, stated up front</div>
          <p className="mt-1.5 text-ink-2">
            Every deal shows its cost, the seller&apos;s split, 92&apos;s share and the sell-through needed to return
            your capital before you commit a dollar.
          </p>
        </div>
      </section>
    </div>
  );
}
