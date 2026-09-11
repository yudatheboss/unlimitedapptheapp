/**
 * Public privacy statement.
 *
 * eBay will not accept a RuName without a privacy policy URL that is reachable,
 * https, and not eBay's own — so this exists first for that, and second because
 * a business connecting to marketplaces should be able to say what it does with
 * data.
 *
 * **Deliberately public and deliberately plain.** It describes what this system
 * actually holds — machines, serials, and the staff who scan them — rather than
 * boilerplate about things it does not do. If the system starts holding customer
 * data, this page has to change on the same day.
 *
 * **It is on a pane now.** This is the only page in the app outside `/admin`
 * that is all prose, and it was setting its text straight onto the body, which
 * since 10 Sep 2026 is the blue-tinted ground (`bg-app`) rather than white.
 * Body copy directly on the ground has no edges at all: the page read as text
 * spilled onto a screen. Owner, same day: *"I want all white panes on white
 * background to be the colour blue, for contrast."* The pane is what gives this
 * one its paper. Each section then gets a hairline above it, so the four
 * headings read as a document with parts instead of one long column.
 */

export const metadata = {
  title: "Privacy — Unlimited Appliances",
  description: "What the Unlimited Appliances inventory system stores, and why.",
};

const UPDATED = "13 August 2026";

export default function PrivacyPage() {
  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-10 sm:px-5 sm:py-14">
      <article className="pane px-5 py-8 text-slate-800 sm:px-8 sm:py-10">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">Privacy</h1>
        <p className="mt-2 text-sm text-slate-500">
          Unlimited Appliances Corp · last updated {UPDATED}
        </p>

        <div className="mt-7 flex flex-col gap-6 text-[15px] leading-relaxed">
        <p>
          Unlimited Appliances Corp refurbishes and resells domestic appliances. This
          site is our <strong>internal warehouse system</strong>. It is not a shop, it
          sells nothing to the public, and it has no public accounts — everyone who can
          sign in works here.
        </p>

        <section className="border-t border-pane-edge pt-6">
          <h2 className="text-base font-bold tracking-tight text-slate-900 sm:text-lg">What we store</h2>
          <ul className="mt-2 flex list-disc flex-col gap-1.5 pl-5">
            <li>
              <strong>Machines.</strong> Serial numbers we generate, model numbers,
              condition, and every scan a machine passes through on our floor.
            </li>
            <li>
              <strong>Our staff.</strong> Name, work email, work phone, role, and the
              scans each person made — this is how people are paid and how work is
              checked.
            </li>
            <li>
              <strong>Marketplace order references.</strong> Order and return
              identifiers from the marketplaces we sell on, so a machine can be matched
              to the sale it left on.
            </li>
          </ul>
        </section>

        <section className="border-t border-pane-edge pt-6">
          <h2 className="text-base font-bold tracking-tight text-slate-900 sm:text-lg">Marketplace connections</h2>
          <p className="mt-2">
            We connect to eBay, Amazon and other marketplaces to publish listings,
            keep stock counts accurate, and receive orders. Those connections are
            authorised by us, as the seller, and can be withdrawn by us at any time
            from the marketplace&rsquo;s own settings.
          </p>
          <p className="mt-2">
            <strong>We do not hold marketplace buyers&rsquo; personal details in this
            system.</strong> Orders are fulfilled through our order-management
            provider, and this system stores order identifiers rather than names,
            addresses or payment details. Where a marketplace tells us an account has
            been closed, we confirm receipt and erase anything held for it — in
            practice there is nothing to erase.
          </p>
        </section>

        <section className="border-t border-pane-edge pt-6">
          <h2 className="text-base font-bold tracking-tight text-slate-900 sm:text-lg">What we never do</h2>
          <p className="mt-2">
            We do not sell or rent data to anyone, we do not use it for advertising,
            and we do not share it beyond the marketplaces and service providers needed
            to fulfil an order and keep the books.
          </p>
        </section>

        <section className="border-t border-pane-edge pt-6">
          <h2 className="text-base font-bold tracking-tight text-slate-900 sm:text-lg">Keeping it</h2>
          <p className="mt-2">
            Records are kept while they are useful to the business and as long as tax
            and accounting rules require. Data is held in the United States. Access
            needs an account on this system, and what each account can see is limited
            by role.
          </p>
        </section>

        <section className="border-t border-pane-edge pt-6">
          <h2 className="text-base font-bold tracking-tight text-slate-900 sm:text-lg">Asking us</h2>
          <p className="mt-2">
            To ask what we hold about you, or to have it corrected or removed, write to{" "}
            <a
              className="press inline-block rounded font-semibold text-sky-700 underline decoration-sky-300 underline-offset-2 hover:text-sky-900 hover:decoration-sky-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600"
              href="mailto:judalapidus@gmail.com"
            >
              judalapidus@gmail.com
            </a>
            .
          </p>
        </section>
        </div>
      </article>
    </main>
  );
}
