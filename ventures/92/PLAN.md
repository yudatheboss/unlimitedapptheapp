# 92: business plan and roadmap

Codename 92. Written 24 Sep 2026 from the owner's brief. Nothing here is built.
This is the plan to argue with before anything is.

---

## 1. What it is, in one paragraph

92 is a platform for **syndicating liquidation deals**. Somebody needs to get rid
of inventory fast (a liquidator, a bankrupt brand, an overstocked retailer). We
underwrite the lot, investors fund it, a consignment seller with real
distribution (Whatnot live-selling today) sells it for a multiple of cost, and
the proceeds come back through one ledger that pays every party its agreed
share. We are the broker in the middle: we find the deals, set the terms, hold
the books, and take a fee.

Four parties:

| Party | What they bring | What they want | Day one? |
|---|---|---|---|
| **Supply** (liquidators, brands, bankrupt estates) | Product at 5-20 cents on the dollar | Cash, speed, discretion | No. We buy from them off-platform. |
| **Capital** (investors) | Money to buy the lot | Return, visibility, getting paid | **Yes. This is the product.** |
| **Distribution** (consignment sellers, VIP today) | Sell-through: an audience that buys | Product flow, a fair split | No. VIP is us for now. |
| **Broker** (us) | Deal flow, underwriting, logistics, the ledger | Carry and fees | Admin back end |

---

## 2. Why this can work: the proof is already in the books

This is not a pitch built on a hypothetical. `unlimitedapp.net` already runs it.

**The FANATICS deal, as filed** (`consignment_deals`, v90-v92 in
`SYSTEM_REFERENCE.md`):

- ReallyTech Corporation invoice 04538, 1 Sep 2026: **254,831 pieces at $0.50 =
  $127,415.50**, plus **$4,800** freight. Total capital: **$132,215**.
- Ownership already split three ways: **VIP 50 / Isaac 38 / Yehuda 12**. That is
  a syndicated deal. Isaac is an investor. The first 92 deal has already
  happened, by hand.
- Selling as 3 shirts for $21.

**What it returns, worked out** (assumptions labelled, not measured):

| | Value | How |
|---|---|---|
| Gross if every shirt sells | $1,783,817 | 254,831 / 3 × $21 |
| After platform fees | $1,569,759 | assume 12% Whatnot + processing |
| To owners after VIP's 50% | **$784,879** | |
| Pool ÷ capital | **5.9x** | |
| **Break-even sell-through** | **16.8%** | capital ÷ owners' pool |

That last line is the most important number in this whole document. **Sell one
shirt in six and the deal has paid for itself.** Everything after that is
profit. No real-estate deal, no private credit fund, nothing yielding 7% a year
can say that.

**The split is a fixed percentage, from the first sale** (owner, 24 Sep 2026:
*"Obviously fixed deal percentage. There is always risk."*). Nobody gets
their capital back first. Every settlement is divided by the agreed stakes the
day it lands, the same as FANATICS works today, and the investor carries the
risk alongside everybody else. It is the simpler model to explain and to
compute, and it is what the ledger already does (`distributePool`).

What an investor sees at different sell-through when they fund 100% of the
capital and hold 80% of the owners' pool, with 92 holding 20%:

| Sell-through | Owners' pool | 92 (20%) | Investor (80%) | Investor multiple |
|---|---|---|---|---|
| 100% | $784,879 | $156,976 | $627,903 | **4.75x** |
| 60% | $470,927 | $94,185 | $376,742 | **2.85x** |
| 40% | $313,952 | $62,790 | $251,161 | **1.90x** |
| 20% | $156,976 | $31,395 | $125,581 | **0.95x** |

Under a fixed split, the investor's own break-even is higher than the deal's:
**21.1% sell-through at an 80% stake, 24.1% at 70%.** 92 earns from the first
shirt, so if a deal stalls at 20% the investor is slightly down while 92 is
paid. That is the trade: simpler terms and fees from day one, in exchange for
92 being paid on deals that lose. Say it plainly in the risk disclosure, and
price stakes so the investor break-even stays well under the sell-through the
track record shows.

The honest version of the pitch is not "5x". It is **"you are made whole at
about 21% sell-through, and our track record is X% sell-through in Y months."**
That is both more believable and legally safer (§5). The track record is the
thing to start measuring now: sell-through % and days-to-sell, per deal, per
category.

---

## 3. The moat, and where I disagree with the brief

**Agreed:** the cold-start problem kills most multi-sided marketplaces, and we
start with two of three sides owned (deal flow and distribution) plus a network
of capital. That is real and rare.

**Where I'd push back: capital is the easiest side, not the hardest.** Money is
the most commoditised thing in the world. Once returns like the table above are
proven, capital will line up. The two things that actually cap how big this gets:

1. **Distribution capacity.** VIP can only sell so many shirts a week. $2M of
   capital in slow-moving product is $2M sitting in a warehouse, and the
   investor's multiple is fine but their *annualised* return collapses. The
   investor cares about IRR, not just multiple. **Recruiting a second and third
   consignment seller should come earlier than the brief puts it.**
2. **Underwriting data.** What does a pallet of licensed apparel actually
   recover? Kitchen appliances? Beauty? At what speed, on which channel? Every
   deal we run is a data point nobody else has. After a hundred deals, 92 can
   price a lot better than anyone bidding against us. **That dataset is the
   billion-dollar asset, not the website.** Every deal must record: category,
   brand, cost per unit, units, channel, price achieved, days to 25/50/75%
   sell-through, returns, freight.

**Concentration risk to state plainly:** today every deal depends on one seller
(VIP) who also reports their own sales. An investor will ask "how do you know
what VIP sold?" The answer needs to be independent: Whatnot's own payout
reports reconciled against VIP's settlements, which the consignment ledger
already half does.

---

## 4. How money moves

```
 Investors ──wire──▶  Deal SPV (one LLC per deal, its own bank account)
                          │
                          ├──▶ pays liquidator for the lot
                          ├──▶ pays freight
                          │
      goods ──▶ our warehouse ──▶ consignment seller (VIP)
                                          │
                              sells on Whatnot, keeps their split
                                          │
                          ◀──── wires settlements to SPV
                          │
                          ├──▶ every settlement split by fixed stakes:
                          │      investors 70-90%, 92 10-30%
                          └──▶ statements + tax docs to each investor
```

**Why an SPV per deal:** each deal's money stays walled off. A bad deal cannot eat
a good one's proceeds, an investor owns exactly what they bought, and our
operating company (Unlimited Appliances Corp) never holds investor cash.

**Fees 92 can take**, all set per deal, none hardcoded (same rule as
`CONSIGNMENT_SPLITS.md` §0):

- **Stake**: 10-30% of the owners' pool, from the first sale. The main one.
  92 holds it as a party in the deal, exactly like `is_us` in the ledger today.
- **Sourcing fee**: 1-3% of purchase price, charged to the SPV at close.
- **Logistics fee**: receiving, storage, shipping to the seller, at cost plus.
- Later: a fee on the consignment seller side for product flow, insurance
  margin, a small admin fee on distributions.

The stake is fixed per deal and set when the raise opens. There is no
capital-first waterfall; the ledger's `waterfall` term stays available as an
option per deal, as it is today, but is not the default.

---

## 5. The legal part, which decides the architecture

This has to be settled with a securities lawyer **before the first outside dollar,
and before the public website.** Not after. It shapes the product, so it is in
the plan rather than a footnote.

- **Selling a share of a deal's profits to a passive investor is a security.**
  Under the Howey test, money invested in a common enterprise expecting profit
  from someone else's work is an investment contract. That describes 92 exactly.
  It is fine; it just has to be done under an exemption.
- **Reg D 506(b)**: accredited investors only (roughly $1M net worth excluding
  home, or $200K income), unlimited amount, **no public advertising**. Fits
  day one perfectly: the people you already know, invite-only.
- **Reg D 506(c)**: allows the public website and advertising, but we must
  *verify* each investor is accredited (documents or a third-party letter).
  This is what the sleek public site needs.
- **"Promises these returns" cannot be on the website.** Showing past deals with
  real numbers and risk disclosure is fine. Promising future returns is how
  platforms get sued. The break-even framing in §2 is the compliant version.
- **Broker-dealer risk.** Taking a fee for placing *other people's* securities
  needs a broker-dealer licence. Structuring 92 as the **sponsor/manager of each
  SPV** (earning carry and management fees as the issuer, like a real-estate
  syndicator) is the common path around this. Lawyer decides.
- **Don't hold deposits.** "Investor deposits funds into a balance" makes 92 a
  money transmitter, which is a licence in nearly every state. Day one: investors
  commit to a deal and wire directly into that deal's SPV account (or an escrow
  agent). No platform wallet until there is a bank or regulated partner behind it.
- **Non-accredited / retail money** is later: Reg CF (up to ~$5M/year, through a
  registered funding portal) or Reg A+ (up to $75M/year, SEC-qualified). That is
  the path to "anyone can invest", and it is a year-two decision.
- **Brand and resale restrictions.** Some liquidation buys come with limits on
  where or how branded goods can be sold. Each deal's purchase paperwork needs
  checking for them, because an investor who funded unsellable goods has a claim.

---

## 6. Build: 92 is a lens on the consignment ledger

Per `AGENTS.md`: *a new feature is almost always a lens on an old one.* 92 day one
is exactly that. The ledger already knows, per deal:

- who owns what (`consignment_deal_owners`, with `pct` and `invested`)
- what was bought and what it cost (`consignment_deal_docs`, purchase + freight invoices)
- how many units were placed with the seller, and how many have sold (the deal
  page funnel: in the deal → sent → sold)
- what each settlement paid and who it is owed to (`dealBook()`, `distributePool`)
- what has been paid out (outgoing payments)

**An investor is a `consignment_providers` row with a login.** Their portfolio is
`dealBook()` filtered to them. Nothing about the money should be computed twice.

**Proposed shape:**

- **92 is a separate app, separate domain, separate brand.** Investors should
  never see a warehouse, and the warehouse app should not grow investor auth,
  KYC, and legal documents.
- **The ledger stays single source of truth.** 92 reads deal performance (units,
  sold, settlements, amounts owed) from the existing ledger through a small
  read-only API. It never keeps its own copy of what sold. *If the same fact can
  be reached from two screens, it must be one row.*
- **92 owns only what is new:** investor accounts, accreditation/KYC status,
  commitments, subscription documents, SPV records, capital calls, distributions
  and tax documents.

**This needs your confirmation before any code**, per the same rule: is 92 a lens
on the consignment ledger (my read), or a clean-slate system that the ledger
eventually feeds into?

---

## 7. Roadmap

### Phase 0: now to ~4 weeks. Prove it on paper

No code. This is the part that makes everything after it possible.

- [ ] Securities lawyer engaged. Decide: 506(b) now, 506(c) later; sponsor
      structure; SPV template (series LLC is cheapest per deal).
- [ ] Entity: 92 Management LLC (sponsor), separate from Unlimited Appliances Corp.
- [ ] Standard documents: subscription agreement, operating agreement per SPV,
      risk disclosure, investor questionnaire.
- [ ] Bank / escrow for SPV accounts.
- [ ] **Track record sheet** from the deals already in the ledger (FANATICS,
      Coffee Appliances, PSUDO, VIP PODS): cost, units, sold, days, return. This
      is the pitch.
- [ ] Run the next 1-2 deals with people you know, by hand, under the new
      documents. Use the existing ledger to report to them.

### Phase 1: Day one product, ~6-10 weeks. The investor portal

Invite-only. Accredited investors from your network. Everything else is manual
behind the scenes.

**Investor side**
- Invite link → account → accreditation questionnaire → KYC check (third-party
  service, e.g. Persona or Parallel Markets).
- **Deal room**: open deals. Product photos, the purchase invoice, units, cost,
  terms (carry, fees, split with the seller), size of the raise, amount
  committed so far, **break-even sell-through**, and the track record of similar
  past deals.
- **Commit**: choose an amount → e-sign subscription documents → wiring
  instructions for that deal's SPV → status goes pending → funded when we
  confirm the wire landed.
- **Portfolio**: every deal they're in, very visual.
  - Ownership pie (they already exist on the deal page).
  - The funnel: units in the deal → placed with seller → sold, as bars.
  - Money: invested, returned so far, still owed, projected at current pace.
  - Break-even line on the chart so they watch the deal cross it.
- **Distributions**: history of every payout, with a statement per payment.
- **Documents**: signed agreements, statements, K-1s at tax time.

**Admin side (us)**
- Create a deal: link it to a ledger deal, set raise size, minimum ticket, terms.
- See commitments, confirm wires, close the raise, lock the cap table (which
  writes the owner rows in the ledger, the one place ownership lives).
- Trigger distributions from what the ledger says is owed; record payouts.
- Upload documents to a deal or to an investor.

**Explicitly not day one:** platform wallet or deposits, bidding, public signup,
the liquidator or consignment-seller portals, secondary sales of stakes,
non-accredited investors, mobile app.

### Phase 2: months 3-9. Make it scale past you

- **Public marketing site** (506(c) by now): case studies with real figures,
  logos of brands moved, how it works, the break-even pitch. Verified
  accreditation gate before any deal detail.
- **Oversubscription and allocation.** When a deal has more demand than room:
  first-come, pro rata, or a sealed bid on carry (investors offer to give up
  more profit for a larger allocation). This is the "bidding" from the brief,
  and it's the version that doesn't need an exchange licence.
- **Automated distributions** by ACH when settlements land.
- **Consignment seller portal.** VIP uploads Whatnot sales reports directly;
  the ledger attributes them; investors see sales within a day. Independent
  reconciliation against Whatnot payouts.
- **Second and third consignment seller.** Scorecards: sell-through %, average
  price vs cost, days to sell, by category. This is where distribution stops
  being a single point of failure.
- **Supply intake.** A private form for liquidators to submit lots (manifest,
  photos, asking price). We bid; they see our offer. No public marketplace yet.
- **Reinvest button.** Roll a distribution straight into the next deal.

### Phase 3: year 1-2. The three-way marketplace

- **Liquidator portal**: list a lot, see bids from 92, see which sellers could
  move it and at what projected recovery.
- **Matching**: each deal is routed to the consignment seller with the best
  record for that category. Sellers bid for product flow.
- **Underwriting model**: recovery forecast for a new lot from every past deal.
  This is the pricing engine and the moat.
- **Deal insurance / first-loss**: 92 or a partner covers the first X% of loss
  for a fee. Makes deals sellable to more conservative money.
- **Fund vehicle**: a blind pool across many deals for investors who want
  diversification instead of picking. Management fee + carry.
- **Retail access**: Reg CF or Reg A+ so non-accredited investors can buy in.
- **Mobile app**: portfolio and notifications first.

### Phase 4: year 2+. The economy-sized version

- **More channels**: TikTok Shop, eBay, Amazon, B2B wholesale, export. The
  consignment seller becomes any channel that can prove sell-through.
- **Inventory credit**: lend against inventory in the ledger, since 92 knows
  better than any bank what it will recover.
- **Secondary market** for deal stakes (needs an ATS partner; heavy regulation).
- **Recovery index**: a published benchmark of what liquidated inventory
  recovers, by category. Makes 92 the reference price for the industry.

---

## 8. What I'd do this week

1. Book the securities lawyer. Everything in §5 is their call and it gates the
   public site.
2. Pull the track record from the ledger for the four existing deals.
3. Start recording sell-through speed on every deal (days to 25/50/75%). It is
   the one number investors will ask for that we don't show yet.
4. Confirm §6: 92 as a lens on the consignment ledger.

---

## 9. Open questions for the owner

1. **Who holds the investor relationship legally**: a new 92 entity, or
   Unlimited Appliances Corp to start?
2. **Carry model**: carry after capital return (recommended), or the current
   pie model where investors hold a fixed % of gross from the first sale
   (how FANATICS works today)? The pie is simpler; carry-after-return is what
   serious money expects and protects them on a slow deal.
3. **Minimum ticket** for day one: $25K? $100K?
4. **Does VIP get a say or a cut on 92**, or do they stay a seller with a
   per-deal split? If 92 brings them product flow at scale, a small equity
   stake could lock them in, and lock-in is the concentration risk in §3.
5. **Name.** 92 stays as codename until the lawyer and a trademark search clear
   one.
