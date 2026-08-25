# A second warehouse — how New York fits

Design for adding a New York building alongside Groveland. **Nothing here is
built yet** — this is the plan and the reasoning behind it.

**All four decisions are settled (17 Aug 2026), and three of them removed work:**
eBay stays in Groveland, returns stay in Groveland, and nothing moves between the
buildings. New York buys its own new stock, holds it, and ships it.

Written 17 Aug 2026.

---

## 1. What a warehouse actually is

Following the rule that a new feature is almost always a lens on an old one:

> **A warehouse is not a second system. It is a column on the things that already
> exist, and one filter applied everywhere.**

There is no second inventory, no second dashboard, no second clients table. There
is **one** of each, with a `warehouse_id`, and a switch that says which building
you are looking at. Everything else follows, because every page already filters —
by track, by shipment, by state. Warehouse is one more.

The alternative — copying tables per site — fails the test this codebase is built
on: *if the same fact can be reached from two screens, it must be one row.* Two
inventories means two counts of a model, and the day they disagree nobody can say
which is right. It also doubles every future change forever.

### The one-sentence version

**Both buildings do the same work.** Same software, same rules, same stations.

Until 25 Aug 2026 this read "Groveland refurbishes, New York only ships", and the
difference was supposed to be enforced by the building. It never was — the two
functions that claimed to do it were never called by anything. New York was held
to finished stock by staffing alone: all three of its workers held `fulfiller`
and nothing else. New York now takes in and sells the full range, so **what a
site can do is decided by the stations its workers hold**, which is the only
thing that ever decided it.

---

## 2. What is shared and what belongs to a building

This is the whole design. Get this table right and the rest is mechanical.

| | Scope | Why |
|---|---|---|
| **Catalog** (models, UPCs, prices) | **shared** | A model is a model. It is already the source of truth for every channel; splitting it would be the catalog bug again, twice |
| **Units** | **per warehouse** | A machine is in one building. This is the whole point |
| **Batches / sources** | **per warehouse** | A truck arrives somewhere |
| **Shipments** | **per warehouse** | Same |
| **Employees** | **per warehouse** | A New York cleaner cannot scan a Florida machine. Admins and the owner see both |
| **Clients** | **shared** | The same company buys from both docks. They were per-warehouse until 25 Aug 2026, which meant a client added in Florida did not exist in New York at all — an empty list and no way to sell to somebody you already deal with |
| **Client sales** (`bulk_moves`) | **per warehouse** | A pallet leaves one dock. This is what carries the building, and what the client's history is filtered by |
| **Kiosks** | **per warehouse** | A station is a physical device on a bench |
| **Scans** | **inherited** | A scan belongs to its unit's building; no column needed |
| **Expenses** | **per warehouse** | So each site has its own P&L, and the owner can add them up |
| **Client sales** (`bulk_moves`) | **per warehouse** | The stock left *a building*. A client can buy from both — that is two orders, not one |
| **Clients** (`buyers`) | **per warehouse** | Owner's call, 17 Aug: kept separate for now, because a pallet leaves one building or the other. The column is **nullable**, so a client can be made shared later by clearing it — no migration, no second table |
| **eBay auctions** | **Groveland only** | Settled 17 Aug — see §7 |
| **Returns** | **Groveland only** | Settled 17 Aug — see §7 |
| **Trash reasons, settings** | **shared** | |

**Clients: separate now, shareable later.** The decision is separate lists, and
the reasoning holds — a pallet ships out of one building or the other, so a sale
belongs to a building.

It is built as a **nullable `warehouse_id` on the one `buyers` table**, not as two
tables. Separate today because every client carries a building; shared the day you
want it, by clearing that one field. Two client *tables* would be the thing that
cannot be undone, and would give one company two balances.

**The one thing to watch:** if the same company starts buying from both sites, it
will exist twice and neither record will show its true total. That is fine while
it is not happening, and the fix is already in the shape above.

---

## 3. New York is Groveland with two stations missing

New York holds only **NEW** and **CLEANED**. No unprocessed, no repaired, no
testing, no cleaning, no scrapping.

That is not a new state machine — it is the existing one with fewer doors:

| Station | Groveland | New York |
|---|---|---|
| Tester | yes | **no** |
| Cleaner | yes | **no** |
| Fulfiller (packs and ships) | yes | **yes** |
| Returns | yes | **no** — settled 17 Aug |
| Verify | yes | yes |

New York therefore runs **two** stations: fulfiller and verify. Nothing else.

So the rule is one line on the warehouse: **which stations may exist here.** The
scanner already refuses a station a worker does not hold; this refuses a station
the *building* does not have. Stock arrives finished and leaves shipped.

**A machine can never be UNPROCESSED in New York.** That is worth enforcing in the
database, not just the UI — it is the invariant that keeps New York a fulfilment
centre instead of quietly becoming a second workshop.

---

## 4. Moving stock between buildings — NOT BUILT

**Settled 17 Aug: New York buys its own new stock. We never move stock between
the two buildings.** So there is no transfer feature, no cross-warehouse move, and
no extra scan type. Each building receives its own trucks and ships its own orders,
and the two sites never contend for the same machine.

### Except through the customer — returns flow New York → Florida

**A machine New York ships, the customer returns to Groveland.** That is a real
movement between the buildings, and it happens by itself:

```
New York ships it        -> leaves New York's count, for good
customer sends it back   -> arrives at Groveland
Groveland receives it    -> becomes GROVELAND's stock, untested, on the returns track
```

Nothing special is needed for this and nothing should be added. A return is a
machine *arriving* at the building that received it; the returns bench already
books it in as a returns-track machine of the right model with a fresh sticker,
and it neither knows nor needs to know which building shipped it. That is the
serial rule doing its job — serials matter inside a building, and this machine is
starting a new life inside a different one.

**Two consequences worth stating plainly:**

- **New York's stock only ever goes down.** It buys new and it ships. Nothing
  returns to it.
- **Groveland slowly gains machines New York sold.** They arrive untested and go
  through testing and cleaning like any other return, and they are Florida's
  stock from that moment on. There is no "belongs to New York" to track, and
  inventing one would be two counts of one machine.

<details>
<summary>If stock ever does need to move, here is the shape it should take</summary>

A transfer is **a shipment out of one building and an intake into the other** —
not a new concept. The unit's `warehouse_id` changes and the move is written to
`scans` like any other movement, so the machine reads as one story across two
buildings: tested in Groveland, cleaned in Groveland, transferred, shipped from
New York.

**What it must never be:** a delete in Florida and a create in New York. That
breaks the history and invents a machine.
</details>

---

## 5. Switching between them

A **warehouse switch in the header**, next to the account menu, holding the
choice in the session exactly as the returns/stock track already works.

- **Owner and admins** — switch freely, plus an **"All warehouses"** setting that
  sums both. That combined view is the one you will actually live in.
- **Managers and workers** — pinned to their own building. Not a filter they can
  change; New York staff have no business seeing Florida's floor.
- The scanner takes the warehouse **from the kiosk**, never from a person. A bench
  device is bolted to a building.

**The guardrail that matters:** a scan may only touch a unit in the scanner's own
warehouse. Without it a mis-typed serial in New York could move a Florida machine,
and nobody would ever find it.

---

## 6. Goflow

Goflow has exactly **one** warehouse today — "Default", at 26444 County Rd 33,
Groveland. A New York warehouse has to be created there too, and mapped:

```
our warehouse  ->  goflow warehouse id
Groveland           02050cb9-a0ae-4a15-a455-55e13d772f67
New York            (to be created)
```

Every push and pull then carries a warehouse id, and New York publishes **only
NEW and CLEANED** — which is already what `availabilityByModel()` computes, just
filtered by building.

This also fixes something outstanding: Goflow currently holds **no stock counts
at all**, so nothing bounds what Amazon offers by what is on a shelf. Doing that
per-warehouse from the start is barely more work than doing it for one, and doing
it for one now and retrofitting later is how the counts drift.

---

## 7. Decisions — settled 17 Aug 2026

**1. eBay is Groveland only.** ✅ *Settled.*

This removes a large piece of work. `auction_slots`, `auction_listings` and the
relister need **no warehouse column at all** — they are Groveland's by definition.
The single change is that the relister's stock query is pinned to Groveland, so a
New York machine can never be drawn onto an auction. One clause, not a feature.

**2. All returns go to Groveland.** ✅ *Settled.*

Also removes work, and removes a contradiction. A return arrives untested, and New
York has nobody to judge a machine — so a returns bench there would have created
exactly the unprocessed stock the site is meant never to hold. Returns, the
returns track, the returns kiosk and the Amazon/eBay label lookups all stay
Groveland-only and are untouched by any of this.

It also means New York's rule is absolute rather than a guideline: **there is no
route by which a machine can be UNPROCESSED or REPAIRED in New York.** That is
worth a database constraint, because an invariant with no exceptions is the kind
worth enforcing.

**3. Clients are separate per warehouse, for now.** ✅ *Settled* — see §2 for how
that is built so it can be undone.

**4. New York buys its own new stock. Nothing moves between buildings.**
✅ *Settled.*

Transfers are **not built** — see §4. Each site receives its own trucks and ships
its own orders, and the two never contend for the same machine.

In practice New York's stock will therefore be **NEW**. `CLEANED` stays permitted,
because you named both and a supplier selling refurbished stock is an ordinary
thing; nothing has to change if that day comes.

**All four decisions are settled. The design is complete.**

## 8. How I would build it, in order

Each step is shippable and leaves the system working.

1. **`warehouses` table, and `warehouse_id` on everything in §2**, with every
   existing row backfilled to Groveland. Nothing changes on screen. This is the
   only schema-heavy step, and it must be one migration, backed up first.
2. **Everything reads Groveland.** Queries take a warehouse and are given
   Groveland everywhere. Still nothing visible. This is where the bugs would be,
   so it lands with no second building to confuse it.
3. **The switch**, with only one thing to switch to. Proves the plumbing.
4. **Create New York**, empty, with its station rules. It appears in the switcher
   and shows nothing, which is correct.
5. **Goflow's second warehouse**, push and pull scoped.
6. **The combined view** for the owner.

*(Transfers were step five and are no longer needed — §4.)*

Steps 1 and 2 are the risky ones and touch the scanner. They need an explicit go
ahead, a backup taken first, and ideally a quiet day.

---

## 9. What this must not become

- **Two of anything that holds a count.** One units table, one catalog. Ever.
- **A New York fork of the scanner.** Same state machine, fewer stations.
- **A per-warehouse copy of the catalog or the trash reasons.** They are business
  rules, not building rules.
- **Silent cross-building writes.** A scan that reaches into the wrong warehouse
  must be refused loudly, not merely improbable.

---

## Goflow: one warehouse there per building here

Goflow counts inventory **per warehouse**, and a product's id is global — so one
`UVG-EC685M` product holds a Groveland number and a New York number at once,
neither touching the other. `warehouses.goflow_warehouse_id` is the link.

| Building | Goflow warehouse |
|---|---|
| Groveland, FL | `02050cb9-a0ae-4a15-a455-55e13d772f67` ("Default") |
| New York, NY | **none yet** — needs its own, with its real address, because that address sets the shipping rates |

**A building with no `goflow_warehouse_id` cannot push, whatever its switch says.**
That is deliberate: it makes New York off *by construction* rather than by a flag
somebody has to remember to leave alone.

**One listing is supplied by exactly one warehouse.** If both fed one listing,
Goflow could hold Groveland stock against an order New York ships, the reservation
would never release, and the listing would quietly shrink toward zero — the silent
failure, so the boundary matters more than it looks.

Full detail in `GOFLOW.md`.
