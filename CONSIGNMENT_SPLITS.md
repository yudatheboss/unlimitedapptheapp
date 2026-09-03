# Brokered deals: who owns what, and who is owed what

**Superseded in part on 3 Sep 2026 (evening).** Ownership is no longer only a
percentage of a whole deal: a deal's lines each name whose goods they are, and a
partner's share is derived from what they actually paid in, with the unfunded
rest falling to us. A settlement line can name its own deal, which overrides the
inference below. `BUILD_LOG.md` for that day carries the reasoning; §§1-4 here
still describe the arithmetic, which did not change.

**Status: built.** Schema v76, the arithmetic, the ownership editor with its
pie, attribution, the owner ledger, outgoing payments and the provider selector
all exist and are covered by the smoke test. The one thing **not** built is the
manual override on an attribution (§5): FIFO decides which deal a sale came off,
and nobody can correct one chunk by hand.

Originally written Written 3 Sep 2026 from the owner's account of how
the deals actually work. Nothing in here is in the code yet. Read `§9 Open
questions` before building any of it — two of them change every figure.

---

## 0. The rule that governs all of it

**Every number on a deal is a lever, set per deal, changeable after the fact.**

This came back from the owner as a correction to a question that should not have
been asked:

> "It's not 100% set in stone. In some cases someone will provide free shipping,
> in some cases they won't. This is just a metric that has to be able to be
> changed by us to match what is happening in the real world."

> "Base cost recovery is dead for now, but it could be brought back, so the
> option needs to be there. I don't want to be stuck and have to message you when
> something comes up."

So the design rule is not "decide the policy". It is **hold no policy at all**.
The seller's cut, the freight treatment, base cost recovery, every owner's
percentage: each is stored on the deal, each is editable, and none of them is a
constant in the code or an assumption in a query. Where this document once asked
which behaviour to pick, the answer is that both behaviours exist and the deal
says which one it is under.

The two questions this document opened with are answered that way:

| Was asked | Answer |
|---|---|
| Does freight come off the pool before the pie? | **Yes by default, and it is a switch per deal.** Freight is shared by the owners, so it comes off the pool before splitting. When somebody ships free, or when we absorb it, the switch turns it off for that deal. |
| Is base cost recovery finished? | **Dead in practice, kept as an option.** `terms` already stores `waterfall` per deal. It stays on the form. Nothing is removed. |

---

## 1. What changed about the business

The consignment tab was built for one shape of deal: our goods, placed with VIP
Liquidations, split fifty-fifty. One seller, one provider, one number.

The business is now brokerage. Other people's product goes to VIP **through us**,
and each deal has its own ownership:

> "We bought a truck 50/50 with somebody else, then did consignment selling with
> VIP. He gets 50% of everything. We get the remainder 50%, and then we divide
> that with the other guy who put down 50%."

> "I bought $15,000 of product on a $115,000 deal, so I own roughly 13% of the
> deal. VIP will get 50%, and then I get my percentage based on the percentage
> of the deal that I own."

So a deal is no longer *ours*. It is a **pie**, and the software has to say who
holds each slice, what each slice earned, and who has been paid.

---

## 2. The two levels, and why they are separate

Every deal splits twice, and the two are different in kind:

| | What it is | Where it lives |
|---|---|---|
| **1. The seller's cut** | VIP takes a percentage of the gross for selling it | `consignment_placements.seller_split_pct` — **already exists**, defaults to 50 |
| **2. The owners' pie** | What is left divides between whoever funded the goods, us included | **new** — `consignment_placement_owners` |

Keeping them apart matters because they change independently. VIP's 50% is their
standing term; the pie is negotiated per truck. Collapsing both into one number
per partner is what the current schema does, and it is why it can only describe
a deal with exactly one partner.

**Neither is hardcoded.** `seller_split_pct` is stored per deal today and stays
that way — the owner was explicit that 50 must not be set in stone.

---

## 3. The model

One new table. Everything else already exists.

```sql
consignment_placement_owners
  id
  placement_id  -> consignment_placements(id)
  provider_id   -> consignment_providers(id)   -- us included; we are a provider row
  pct           DOUBLE PRECISION NOT NULL      -- share of the OWNERS' POOL, not of gross
  note          TEXT                           -- "put in $15,000 of $115,000"
  created_by, created_at
  UNIQUE (placement_id, provider_id)
```

**Why a table and not columns.** `AGENTS.md`: *prefer a new table that links to
the existing row over new columns on it.* Three partners on a truck is three
rows, not three column pairs, and a fourth partner needs no migration.

**We are a provider row.** `consignment_providers` already has `is_us = 1` for
Unlimited Appliances Corp, and the unique index guarantees exactly one. So our
own slice is an ownership row like anybody else's, and there is no special case
in the arithmetic for "our share" — we simply hold a percentage.

**`placements.provider_id` and `provider_of_remainder_pct` are superseded.** They
describe one partner and one number. They are **not dropped**: every existing
deal is migrated into one owner row (see §7), and they stay readable so an old
figure can be checked against what replaced it.

### What percentages are *of*

**Of the owners' pool — what is left after the seller's cut — not of the gross.**

This is the reading that makes both of the owner's examples come out right, and
it is the single most important sentence in this document. See §9.1.

---

## 4. The arithmetic

`splitLine()` in `src/lib/consignment-math.ts` already produces everything up to
the pie. It runs, in this order, and each step is floored at zero:

```
gross
  − refunds                        (apportioned across the settlement's lines)
  = net
  − platform fee                   (waterfall terms only, off the gross)
  − base cost recovered            (waterfall only; we are told this is retired)
  = afterFee
  = remainder                      ← NOT the pool. See the warning below.
  − seller share                   ← VIP, at seller_split_pct, taken OUT of remainder
  = the owners' pool               ← poolOf(split). This is where the pie starts.
```

> **`remainder` is a trap, and this document fell into it first.** In `Split`,
> `remainder` is the figure the seller's cut comes *out of* — not what is left
> after it. The first draft here labelled `remainder` as the pool, which hands
> every owner exactly twice what they are owed. The smoke test caught it on the
> truck deal: a $100,000 sale produced a $100,000 "pool" and two owners at
> $50,000 each, with VIP's $50,000 conjured from nowhere.
>
> `poolOf(split)` exists so nobody repeats it by reaching for the nearest
> plausible field, and the smoke test now asserts both figures separately so the
> distinction cannot quietly rot.

Everything down to the seller's cut is already computed and already tested. The
only new arithmetic is:

```
pool        = remainder − seller share − freight (when the owners share it)
owner share = pool × (pct / total pct)
```

Percentages are **normalised rather than trusted** — divided by their actual
total, not assumed to be 100 — so a deal mid-edit at 99 or 101 neither invents
nor loses money. And the pool is split by **largest remainder**, so the parts
add back to the whole to the penny: three owners on a third of $100 get 33.34,
33.33 and 33.33, not three lots of 33.33 with a cent missing.

That is the whole change to the money model. **The split logic is not being
rewritten**, which matters: `splitLine` is the one function in this app that
handles two live term regimes, refunds-before-split, and cost recovery, and it
is covered by the smoke test. It gets a distribution step after it, not surgery
inside it.

### The owner's two deals, worked

**Truck bought 50/50, VIP takes 50.** Say it sells for $100,000 gross.

| | | |
|---|---|---|
| Gross | | $100,000 |
| VIP, 50% | seller cut | −$50,000 |
| **Owners' pool** | | **$50,000** |
| Us, 50% of the pool | | $25,000 |
| Partner, 50% of the pool | | $25,000 |

Which is the owner's own description: *"we get the remainder 50%, and then we
divide that with the other guy."* Each ends up with 25% of gross.

**$115,000 deal, we funded $15,000 (13.04%).** Say it sells for $200,000 gross.

| | | |
|---|---|---|
| Gross | | $200,000 |
| VIP, 50% | seller cut | −$100,000 |
| **Owners' pool** | | **$100,000** |
| Us, 13.04% of the pool | | $13,040 |
| The other funders, 86.96% | | $86,960 |

*"VIP will get 50%, and then I get my percentage based on the percentage of the
deal that I own."*

---

## 5. The hard part: whose goods sold?

A settlement says **what sold**. It does not say **which deal it came from**, and
therefore not whose pie it belongs to. Without solving that, per-provider money
is not computable and the provider selector cannot honestly show anything but
placed quantities.

**Line-to-line matching was tried and retired**, correctly: VIP's settlements
carry no SKU, and 0 of 199 lines ever matched. Do not rebuild it — see
`KNOWN_ISSUES.md`.

**But the bridge now exists, and it did not when matching was abandoned.** Both
sides link to the same master model list:

```
  our deal line ──→ consignment_skus ←── their settlement line
                    (consignment_line_sku, confirmed by a person)
```

So a settlement line that a person has confirmed as *Nespresso Vertuo Pop* can be
attributed to the deals that placed Vertuo Pops. Oldest deal first — the ordinary
reading of consignment stock, and the same FIFO rule `allocateFifo` already uses
for wires.

```
settlement line: 30 × ENV120C sold
  ↓ which deals placed ENV120C, oldest first, minus what has already sold
  VIP Order #002 placed 100, 80 already attributed  → 20 from #002
  VIP Order #005 placed  50,  0 already attributed  → 10 from #005
  ↓ each chunk carries that deal's pie
  20 units of money × #002's owners
  10 units of money × #005's owners
```

**This is an inference, and it must be labelled one.** The repo's own rule:
*carry a confidence marker when the data is inferred.* So each attribution row
stores `basis = 'fifo' | 'manual'`, a person can override any chunk, and every
screen showing owed money says whether it rests on inference. A figure that says
"we owe Avi $4,300" must be able to answer *why*.

---

## 6. Who we owe, and who owes us

Three ledgers, all derived — nothing stored that can be computed.

**What each owner has earned.** Sum of their slice of every attributed
settlement line. Only from settlements, only from confirmed links, only from
attributed chunks.

**What each owner has been paid.** Outgoing wires. `consignment_wires` already
has `direction = 'out'` and a `provider_id`, described in the schema as
*"schema-ready, first UI is incoming"*. So the table is there; it needs a form,
an allocation, and a place on screen.

**Therefore:**

```
owed to a partner  = their earned share − wires we have sent them
owed to us by VIP  = every owner's earned share − wires received from VIP
                     (VIP owes the whole pool, not just our slice)
```

That last line is worth stating plainly: when VIP pays late, they owe money that
is partly other people's. The tab should never show that as ours.

---

## 7. Migrating what exists

Checked against production, 3 Sep 2026. Eleven deals, and they are uniform:
every one is `provider_id = 1` (us), `provider_of_remainder_pct = 0`,
`seller_split_pct = 50`. Orders #001–#005 are `waterfall`, #006 onward are
`straight`. Not one carries a freight figure.

So the migration is exact and needs no judgement: **one owner row per existing
placement, us at 100%**. That reproduces every current figure — we keep the whole
remainder today — and it is verifiable: every total on the tab must be unchanged
by the migration. If one moves, the migration is wrong.

Backfill is safe here precisely because there is nothing to guess. Any deal with
a real partner is a deal that has not been entered yet.

---

## 8. What got built

1. **The owners table and the migration** — done. `consignment_placement_owners`,
   backfilled to one owner at 100% per deal, every figure verified unchanged.
   `insertPlacement` also seeds a row, so a deal created after the migration is
   never without a pie — the smoke test caught that hole.
2. **The pie on a deal** — done. `OwnersEditor` on the deal page: rows of owner
   and percent, a running total that must reach 100, a donut, and the
   share-of-gross column beside every row so 40% of the pool is visibly 20% of
   the sale before anybody saves.
3. **Attribution** — done, by model and oldest deal first, derived on read.
   `attribute()` returns what it could not trace as well as what it could.
   **The manual override is not built**: FIFO decides and there is no way to
   correct one chunk by hand yet.
4. **The owner ledger** — done. Earned, paid and owed per owner, on the tab and
   on each provider's page.
5. **Outgoing wires** — done. A payment form on the provider page, recorded
   against the running balance rather than allocated.
6. **The provider selector** — done, on the third attempt. `providerBook()`
   weights every figure by the share that provider holds, so a partner on 40% of
   a truck placed 40% of it and sold 40% of what came off it. Weighting matters:
   counting whole deals per owner makes the tab's totals exceed what exists the
   moment two people share a truck.

   Three figures deliberately do **not** narrow, and the screen says so rather
   than showing the book's version under one person's name:

   - **Refunds.** A refund names no deal, so it cannot be split by ownership.
   - **Unlinked settlement lines.** A line with no model belongs to nobody yet;
     it is the book's job, not this provider's figure.
   - **Money in from the seller.** A wire names no deal either. Narrowed, that
     pane switches to money *out* to this provider — "what have we paid them"
     has an exact answer where "what did VIP pay us for their goods" does not —
     and the noun under the figure changes with it.

   The still-out card also prints how many sold units traced to no deal at all,
   so the gap between the narrowed and unnarrowed totals reads as a linking job
   rather than as a discrepancy.

### The original order, for reference

Each step leaves the app working and every figure checkable.

1. **The owners table, and the migration.** Ship it with the UI reading it but
   nothing writing it yet. Assert every tab figure is unchanged.
2. **The pie on a deal.** Create and edit ownership: rows of provider + percent,
   a running total that must reach 100, and a share-of-gross column so
   *13% of the pool* is visibly *6.5% of gross* before anybody saves. A donut
   beside it, because the owner asked and because a pie is the one chart that
   suits a set of parts summing to a whole.
3. **Attribution.** Model + FIFO, `basis` recorded, manual override, and a
   screen that shows which deals a settlement was attributed to.
4. **The owner ledger.** Earned, paid, owed — per provider, on the provider page
   that already exists.
5. **Outgoing wires.** The form, allocation against what is owed, and the
   receipt-shaped document if one is wanted.
6. **The provider selector, honestly.** With attribution in place it can finally
   narrow settlements and money as well as deals, which is what was asked for
   twice and refused twice for lack of this.

Steps 1 and 2 are worth having on their own: the pie is recorded and visible even
before the money follows it.

---

## 9. Open questions — read before building

**9.1 Are the percentages of the pool or of the gross?**

This document assumes **of the pool** (after VIP's cut), because it is the only
reading under which both worked examples in §4 match the owner's own description.
If percentages are meant to be of the **gross**, every owner figure in this
design is wrong by a factor of two on a 50/50 deal.

Stated as a question to answer once: *on the truck deal, does the partner get
$25,000 of a $100,000 sale (of the pool) or $50,000 (of the gross)?*

**9.2 — ANSWERED.** Freight comes off the pool before the pie by default, and
that is a per-deal switch. See §0. Original question kept below for the
reasoning.



A truck carries freight and product cost. Today `placements.freight` is
**recorded and deliberately not netted off anybody's share**, marked open in
`GUARDRAILS.md` because nobody had decided — and in fact **no deal in the book
carries a freight figure at all**, so nothing is currently affected either way.
On a brokered deal it matters much more: if we paid the freight on somebody else's goods, taking it off the pool
before the pie is how we get it back.

**9.3 — ANSWERED.** Dead in practice, kept as an option on the form, because it
could come back. See §0.



The owner said *"we used to do base cost, but we're not doing that now, it's all
percentage based."* That matches the data exactly: orders #001–#005 are
`waterfall` and recover base cost first, #006 onward are `straight` and do not. Those stay as they are — the terms are stored per deal
and never assumed — but new deals presumably never use it. Worth confirming so
the deal form can stop offering it.

**9.4 The two deal photographs — dropped.**

The owner offered pictures of two real deals; they never arrived and he does not
recall offering them. Not needed: §4 is worked from his own spoken description of
both deals and comes out matching it. If a real payout ever disagrees with §4,
that is the moment to look at a photograph.

---

## 10. What this does not change

- **`splitLine()` is not rewritten.** It gains a distribution step after it.
- **No document line is ever edited.** Placement and report lines still record
  what a document said, and ownership is a row beside them.
- **Line-to-line matching stays retired.** Attribution goes through the model
  list, which is a link a person already confirmed for another purpose.
- **Money still stays off Finance.** Consignment money is its own book.
