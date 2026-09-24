import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { Flash } from "@/components/ui";
import { submitAccreditationAction } from "./actions";

const OPTIONS = [
  {
    type: "individual",
    title: "As an individual",
    bases: [
      { value: "income", label: "Income over $200,000 in each of the last two years, or $300,000 with a spouse, and expected again this year" },
      { value: "net_worth", label: "Net worth over $1,000,000, alone or with a spouse, not counting your primary home" },
      { value: "license", label: "I hold a Series 7, 65 or 82 license in good standing" },
    ],
  },
  {
    type: "entity",
    title: "Through an entity",
    bases: [
      { value: "entity_assets", label: "The entity has over $5,000,000 in assets and was not formed to make this investment" },
      { value: "entity_owners", label: "Every owner of the entity is an accredited investor" },
    ],
  },
] as const;

export default async function Onboarding({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const me = await requireUser();
  if (me.role === "admin") redirect("/admin");
  if (me.standing === "approved") redirect("/portfolio");
  const { error } = await searchParams;

  if (me.standing === "submitted") {
    return (
      <div className="mx-auto max-w-xl pt-4 sm:pt-12">
        <div className="card p-8">
          <div className="eyebrow">Step 2 of 2</div>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight">We are reviewing your details</h1>
          <p className="mt-2 text-ink-2">
            We will confirm your investor status and open the deal room to you. We may ask for a letter from your
            accountant or attorney to verify it.
          </p>
        </div>
      </div>
    );
  }

  if (me.standing === "suspended") {
    return (
      <div className="mx-auto max-w-xl pt-4 sm:pt-12">
        <div className="card p-8">
          <h1 className="text-2xl font-semibold tracking-tight">This account is paused</h1>
          <p className="mt-2 text-ink-2">Contact us to restore access.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl pt-2 sm:pt-8">
      <div className="eyebrow">Step 2 of 2</div>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">Confirm you are an accredited investor</h1>
      <p className="mt-2 text-ink-2">
        Deals on 92 are private offerings. Federal rules allow us to offer them only to accredited investors.
      </p>
      {me.standing === "rejected" ? (
        <p className="mt-3 rounded-xl bg-warn-bg px-4 py-3 text-sm text-warn">
          We could not confirm your last submission. You can submit again below.
        </p>
      ) : null}

      <div className="mt-6">
        <Flash error={error} />
        <form action={submitAccreditationAction} className="space-y-5">
          {OPTIONS.map((o) => (
            <fieldset key={o.type} className="card p-5 sm:p-6">
              <legend className="sr-only">{o.title}</legend>
              <div className="font-semibold">{o.title}</div>
              <div className="mt-3 space-y-2.5">
                {o.bases.map((b) => (
                  <label key={b.value} className="flex cursor-pointer items-start gap-3 rounded-xl border border-edge p-3 hover:border-ink-3 has-[:checked]:border-accent">
                    <input
                      type="radio"
                      name="choice"
                      value={`${o.type}:${b.value}`}
                      className="mt-1 accent-[var(--accent)]"
                      required
                    />
                    <span className="text-sm text-ink-2">{b.label}</span>
                  </label>
                ))}
              </div>
              {o.type === "entity" ? (
                <div className="mt-4">
                  <label className="label" htmlFor="entity_name">Entity legal name</label>
                  <input className="field" id="entity_name" name="entity_name" placeholder="Only if investing through an entity" />
                </div>
              ) : null}
            </fieldset>
          ))}

          <div className="card p-5 sm:p-6">
            <label className="label" htmlFor="detail">Anything we should know (optional)</label>
            <textarea className="field min-h-24" id="detail" name="detail" placeholder="For example, who can verify your status." />
            <label className="mt-4 flex items-start gap-3 text-sm text-ink-2">
              <input type="checkbox" name="attested" value="yes" required className="mt-1 accent-[var(--accent)]" />
              <span>
                I confirm the statement I selected is true. I understand every deal can lose money, including all of it,
                and that my stake cannot easily be sold.
              </span>
            </label>
          </div>

          <button className="btn w-full sm:w-auto">Submit for review</button>
        </form>
      </div>
    </div>
  );
}
