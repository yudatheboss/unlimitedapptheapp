# Before you build anything

The checklist. Read it before adding a feature, and run the audit before shipping
one. It exists because the second warehouse was added by hand, function by
function, and the result was a New York screen offering a Florida truck — nobody
had a list, so nobody could check.

---

## 1. Which building is this about?

Almost every screen is about **one building**. Ask the question before writing
the query, not after somebody reports the wrong number.

```ts
const me = await requireView();
const here = await currentWarehouse(me);
// …then pass here.id into whatever you are asking
```

**These tables belong to a building.** A query that reads them and does not say
which one will show both:

`units` · `sources` · `shipments` · `employees` · `kiosks` · `expenses` ·
`bulk_moves` · `buyers`

**These are shared on purpose** and must NOT be split:

`catalog` · `trash_reasons` · `settings` · `platform_map` · `auction_slots` ·
`auction_listings` · `scans` · `warehouses`

A model is a model in both buildings. Splitting the catalog gives you two prices
for one machine and no way to say which is right.

### Run the check

```
node scripts/scope-audit.js          # the list
node scripts/scope-audit.js --fail   # exit 1 if anything is unaccounted for
```

Every query ends up in one of three piles: **scoped** (it names a building),
**reviewed** (it does not need to, and says why), or **unaccounted for**. The
third pile should be empty. That is the whole system — no unknowns, rather than
everybody hoping.

### When a query genuinely does not need a building

Write the reason above it, or at the top of the file if the whole file is like
that:

```ts
/* scope-ok: one truck, found by id, and the batches that came in on it. */
```

Legitimate reasons, all of them already in use:

- **one thing, found by id** — one client, one batch, one machine, one truck
- **Groveland's by decision** — eBay auctions, and returns of Amazon orders
- **whole-business on purpose** — the Finance page sums both sites deliberately
- **shared reference data** — the catalog, scrap reasons

"It is probably fine" is not on that list. That is exactly what left the truck
picker leaking.

---

## 2. What counts as work, and what does not

**Printing or scanning a QR code is not handling a machine.**

Five hundred labels printed is five hundred stickers, not five hundred machines
touched. Booking a batch in creates records; it does not test, clean or pack
anything. If either ever counts toward a person's output, their numbers are
inflated and — because pay is per machine — so is their pay.

**Work is only:**

| Counts | Why |
|---|---|
| `REPAIRED` | a technician tested it |
| `CLEANED` | a cleaner cleaned it |
| `NEW` | marked new-in-box, a judgement somebody made |
| `FULFILLED` | a packer shipped it |
| `TRASH` | somebody decided it was scrap |

**Does not count:** printing labels, creating a batch, logging stock in,
verifying a sticker, or any scan the system refused. `UNPROCESSED` is a machine
arriving, not a machine handled — which is why it is absent from the list above
and must stay absent.

The verify station exists so a thousand stickers can be checked without any of it
touching anybody's numbers. Keep it that way.

---

## 3. Who is allowed to see it

| Guard | Lets through |
|---|---|
| `requireUser` | anybody signed in |
| `requireView` | admin, partner, manager |
| `canManageInventory` | admin, manager |
| `canSeeFinance` | admin, partner — **never a manager** |
| `canSwitchWarehouse` | admin, partner |
| `requireAdmin` | admin |

**A manager never sees money** — not on screen and not in the page source, since
every prop a client component receives is serialised into the HTML. Strip the
figures server-side.

**Only admins and partners can switch building.** Everybody else is pinned to
their own; a New York manager has no business reading Florida's floor.

---

## 4. The rules that keep the numbers true

- **Data is added, never replaced.** A correction goes beside what it corrects.
- **A count is derived, never stored.** Available is on-hand minus reserved,
  computed each time. Two stored numbers disagree eventually, and then nobody can
  say which is right.
- **Stock leaves when a machine ships, not when it sells.** A sale is a promise;
  a scan is a machine going out of the door.
- **Serials matter inside the building only.** They answer where a machine came
  from and what was done to it. They are not an identity other systems share, and
  nothing should ever *guess* one — a serial the system proposes is a machine
  somebody books in without checking.
- **Back up before any write**, to a named file, before the transaction opens.

---

## 5. New York is not a second system

It is the same software with two stations missing.

| | Groveland | New York |
|---|---|---|
| Tester | yes | **no** |
| Cleaner | yes | **no** |
| Fulfiller | yes | yes |
| Returns | yes | yes — it books in what it sold |
| Verify | yes | yes |

New York's **shelf** is finished stock only, because nothing there can be worked
on. Its **returns bench** is the exception: a return arrives untested by
definition, so that is the one place it holds unfinished stock.

Never build a New York copy of anything. If you are writing a second version of a
screen, a table or a state machine, stop — the answer is a column and a filter.
