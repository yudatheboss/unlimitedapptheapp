# A second warehouse — how New York fits

Design for adding a New York building alongside Groveland. **Nothing here is
built yet.** It is the plan, the reasoning, and the decisions that need making
before any code is written.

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

**Groveland refurbishes. New York only ships.** Same software, same rules, fewer
stations.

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
| **Kiosks** | **per warehouse** | A station is a physical device on a bench |
| **Scans** | **inherited** | A scan belongs to its unit's building; no column needed |
| **Expenses** | **per warehouse** | So each site has its own P&L, and the owner can add them up |
| **Client sales** (`bulk_moves`) | **per warehouse** | The stock left *a building*. A client can buy from both — that is two orders, not one |
| **Clients** (`buyers`) | **shared** | The same company buys from both sites. Their *deals* are scoped, so each warehouse's page shows its own |
| **eBay auctions** | **decide — see §7** | |
| **Trash reasons, settings** | **shared** | |

**Clients are the one I would push back on.** You asked for a second clients
list, but a client is a company, not a location — VIPLiquidations buying from New
York is the same VIPLiquidations. Sharing the record and scoping the *sales* gives
you a separate list per warehouse **and** a true total per client. Two client
tables would mean two balances for one company.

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
| Returns | yes | decide — §7 |
| Verify | yes | yes |

So the rule is one line on the warehouse: **which stations may exist here.** The
scanner already refuses a station a worker does not hold; this refuses a station
the *building* does not have. Stock arrives finished and leaves shipped.

**A machine can never be UNPROCESSED in New York.** That is worth enforcing in the
database, not just the UI — it is the invariant that keeps New York a fulfilment
centre instead of quietly becoming a second workshop.

---

## 4. Moving stock from Groveland to New York

Also not new. **A transfer is a shipment out of one building and an intake into
the other**, and the machines keep their serials and their history — which is the
whole reason serials exist inside a building.

```
Groveland: fulfiller scans each machine out   -> leaves Groveland's count
New York:  it arrives and is received          -> enters New York at CLEANED or NEW
```

The unit's `warehouse_id` changes and the move is written to `scans` like every
other movement, so the machine's history reads continuously: tested in Groveland
by Domingo, cleaned by Magaly, transferred, shipped from New York. One machine,
one story, two buildings.

**What it must not be:** a delete in Florida and a create in New York. That breaks
the history and invents a machine.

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

## 7. What I need you to decide

These change the shape of the work, so I would rather ask than guess.

**1. Does New York run eBay auctions?** Today the relister draws from "the
building" with no idea there is more than one. If New York also auctions, every
slot needs a warehouse and the reservations need to know which shelf they hold.
If eBay stays Florida-only, the relister just gets `warehouse = Groveland` and
nothing else changes. **Florida-only is much simpler.**

**2. Do returns arrive in New York?** An Amazon or eBay return goes to whichever
address is on the label. If New York receives returns, it needs a returns station
and returned machines will arrive *unprocessed* — which contradicts §3. The clean
answer is that **all returns go to Groveland**, because that is where anybody
capable of judging a machine works.

**3. Do clients belong to a warehouse, or are they shared?** My recommendation is
§2: shared client, scoped deals.

**4. Is New York's stock New-in-box only, or genuinely both?** You said new and
cleaned. If cleaned machines are transferred there, §4 applies. If New York only
ever holds sealed stock bought new, it is simpler still.

---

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
5. **Transfers** (§4), so stock can get there.
6. **Goflow's second warehouse**, push and pull scoped.
7. **The combined view** for the owner.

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
