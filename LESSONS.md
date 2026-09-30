# Lessons — mistakes made on this project, and the rule each one bought

Read this before writing anything that touches money, dates, or the scanner.

Every entry below is a real mistake that shipped or nearly shipped. They are here
so the next person — or the next model — does not spend the same hours
rediscovering them. The rule matters more than the story; the story is only there
so the rule is believed.

---

## 1. A number can be right and the page still be wrong

**What happened.** The Finance page dated everything by when Amazon *settled* the
money. Every individual figure was correct. The owner compared it to Amazon's own
Business Reports for 3 July – 2 August: Amazon said **$190,848.64**, the page said
**$274,443.85**. A 44% gap.

Nothing was miscalculated. Amazon settles a median of **12 days** after a sale, so
a 30-day settlement window is mostly being paid for the *previous* month.

**The rule.** A date filter is a claim about meaning, not just a range. Before
building any period view, ask: *what does a reader assume this date means?* If the
answer differs from what the code does, the page lies no matter how correct the
arithmetic.

**The test that catches it.** Reconcile against the source system's own report for
the same window. It should agree to within a stated, explainable margin — here,
0.6% once timezone is accounted for. If it does not, the basis is wrong.

---

## 2. Reconcile every breakdown against a total computed a different way

**What happened.** The per-model table joined sales to refunds on SKU. Every sale
of a SKU paired with every refund of it — a cartesian product. It reported
**$23.6M of gross against a true $835k**, 28× inflated, on a table that looked
entirely plausible.

**The rule.** Aggregate each side *before* joining. And never trust a breakdown
until its total matches a figure computed independently. Nothing about the wrong
version looked wrong.

---

## 3. Check the field exists before matching on it

**What happened.** Refunds were matched to orders by `OrderItemId`. Refund
adjustment lines carry `OrderAdjustmentItemId` and **no `OrderItemId` at all**, so
the join matched nothing, the entire refund column silently returned **$0**, and
profit was overstated by **$117,176**.

A missing field does not error. It returns zero, and zero looks like an answer.

**The rule.** When joining on a key from a nested or third-party structure, print
one record and read its keys first. Then assert the match rate — if it is 0% or
100%, be suspicious of both.

---

## 4. Do not invent identifiers

**What happened.** Nine catalog model codes were invented for products with no
manufacturer code. They were indistinguishable from real ones and had to be
removed the same day.

**The rule.** A made-up identifier cannot be verified, will not match what the
next person invents for the same thing, and looks exactly as authoritative as a
real one. Where a product genuinely has no code, use a prefix that marks it as
ours — `UA-` on this project — so it can never be mistaken for a manufacturer's.

---

## 5. Do not name a thing from the word alone

**What happened.** `CR-SWITCHEROO` was classified as buyer fraud — "they returned
something else" — and flagged as claimable against Amazon. Both wrong. Every `CR-`
code is chosen by the *customer*, and all 52 carried `Return_type: C-Returns`,
`In_policy: Y` and the same resolutions as an ordinary defective return. The
customer was saying **we sent the wrong item**. It is a picking error: 52 of them,
$15,740.40 refunded.

The owner caught it by asking "how would I even know that?" — the question that
should have been asked before the classification was written.

**The rule.** Before assigning meaning to a code, look at what else travels with
it. If rows with that code behave identically to rows without it, the meaning
being assumed is not in the data.

---

## 6. A toggle that changes every number makes a page unreadable

**What happened.** An accrual/cash slider was added on request. It changed the
meaning of every figure on the page, its labels ("What we sold" / "What Amazon
paid") described the same thing twice, and it doubled the code paths — the second
of which held mistake #3.

**The rule.** Prefer one basis, stated once, over a switch between two. If both
views are genuinely needed, make the second a *section* with its own heading, not
a mode that silently reinterprets the first.

---

## 7. Estimates beside measurements are how two numbers start disagreeing

**What happened.** The catalog held typed prices, a platform-fee percentage and an
average shipping cost, while Amazon's ledger carried the real principal,
commission and refund per order line. Both fed reports. They could not agree.

**The rule.** When a real source arrives, retire the estimate rather than keeping
it "for comparison". Keep the *data* (never destroy it) but stop reading it, and
say in the docs that it is retired.

---

## 8. Never let a write rewrite history

**What happened.** Two features did this.

The day-price editor applied a price forward *and reached backwards* over earlier
sales left at $0, restamping what past machines had sold for. Typing a number
rewrote the past.

The fulfilment scan copied `catalog.avg_price` onto every machine shipped. When
`avg_price` was relabelled as the *client* price, every Amazon shipment silently
got stamped with a bulk-buyer figure it never sold for — 168 machines, sometimes
$100 out.

**The rule.** A record of what happened is written once. Corrections are new rows
that supersede, never edits that overwrite. If a feature makes a past number
change when you type a present one, it is a bug wearing a feature's clothes.

---

## 9. A hardcoded date in derived logic is a slow-acting bug

**What happened.** The returns import briefly carried a fixed `2026-05-01` cutoff
for what to queue. A year later that would have meant "everything", and the queue
would have filled with stale returns with nobody knowing why.

**The rule.** Rules that age must be expressed as rules. "New to us" survives;
"after May 2026" does not. A one-off backfill decision belongs in the backfill,
not in the ongoing code.

---

## 10. A precision you cannot support is worse than none

**What happened.** The returns desk showed a refund countdown. Amazon's clock
starts at *delivery*; that date arrives NULL from the connector, so the countdown
ran from when we first saw the return — 3–7 days early. A box could read "2 days
overdue" with five days still on it.

**The rule.** False urgency destroys trust in every number beside it. If the
precision is not there, show the honest coarser thing — here, plain waiting time,
oldest first.

---

## 11. Verify the scanner by running it, never by reading the diff

**What happened.** Nothing — because this rule was followed. The `sold_price`
removal was checked by driving real machines through every station in the SQLite
sandbox and asserting the audit log afterwards.

**The rule.** The scanner is the operational heart. Changes to it are proved by
scanning, not by inspection. Hide `.env.local` so the sandbox is used, seed
units, run the full path plus the rejections, then check both the units *and* the
`scans` log.

---

## 12. Environment discipline

- `.env.local` hidden before any sandbox work, restored immediately after, and
  production row counts checked afterwards to prove nothing leaked.
- Every destructive change: **export first** to
  `~/UnlimitedAppBackups/row-level-safety-copies/` with a note saying why, then
  change inside a transaction, then verify against the export.
- Retired code goes to `~/UnlimitedAppBackups/retired-code/` with a README
  entry. Deleted is not the same as gone.

---

## 13. Postgres and SQLite disagree, and this codebase runs both

- `day` is not usable as a bare column alias — `SELECT x::date day` is a syntax
  error. Use `AS d`. This cost three separate debugging rounds.
- Backticks inside a SQL template literal terminate the string. A comment
  mentioning a table name in backticks broke the build twice, months apart.
- `accepted = 1`, not `accepted = true`.
- Anything reading the `amazon` schema breaks the sandbox — that schema is
  Airbyte's and exists only on production. Fetch separately and tolerate failure.

---

## 14. A lookup table is not the same as a history

**What happened.** The per-model breakdown resolved a sale's SKU to a model
through `GET_MERCHANT_LISTINGS_ALL_DATA`. That report holds the listings that
**still exist** — not the ones that ever existed. Any SKU deleted since it sold
resolved to nothing, and $175,021 across 1,996 units, 24% of all sales, piled up
under a row called "unmapped".

It never looked like a bug. Every mapped figure was correct; the total was
correct. The failure was silent and lived entirely in one bucket.

The fix was to union the same map out of the order history, which remembers every
SKU ever sold. 47 of the 50 missing SKUs came back immediately.

**The rule.** When resolving a *past* event through a lookup, ask whether that
lookup describes the present or the past. Catalogues, listings, price lists and
active-user tables all describe now. History needs a source that also describes
then — usually the transaction records themselves.

**The tell.** A single "unknown" / "other" / "unmapped" bucket holding a large,
round-ish share. Treat any such bucket over a few percent as an unfinished join,
not a fact about the data.

---

## 15. Never derive a figure the source system states outright

**What happened.** The finance page showed "Still with Amazon" as
`net(30 days, order date) − payouts(30 days, transfer date)`. It read about
**$18,000**. Amazon's Payments page said **$3,070.82**.

Nothing was miscalculated. The two terms are different sets of money: the first
is what was *earned* on orders placed in the window, the second is cash *sent*
during the same window, most of it for sales from before it. Subtracting them
leaves a residue that means nothing.

The tell was there without any data: **the number moved when the date range
moved.** A bank balance cannot depend on which period you are looking at.

Amazon states the balance outright. Every settlement period is a row in
`ListFinancialEventGroups`; those with no `FundTransferDate` are unpaid, and
their `OriginalTotal` summed is exactly $3,070.82. The figure was in our own
database the whole time, one query away, and we computed a worse one instead.

**The rule.** If the source system publishes a figure, read it. Deriving it
creates a second version that will disagree, and the derived one will always be
the wrong one — because the source's number is what the money actually does.

**The test that catches it.** Ask what inputs the figure legitimately depends
on. If it responds to something it should not — a date filter on a balance, a
period on a headcount — the formula is wrong regardless of the total.

This is #1 again in a different costume: a correct calculation of the wrong
quantity. Both were caught by the owner reconciling against Amazon's own screen,
which is the check that should run before shipping any figure that exists on
both.

---

## 16. Postgres hands back a Date, and `String(date).slice(0,10)` is not a date

**What happened.** A new daily series joined three queries on a day key. Two of
them selected `something::date`; postgres.js returns that as a **JS `Date`
object**, not a string. The key function did `String(v).slice(0, 10)`, which on a
Date gives `"Sat Aug 0"`.

Nothing threw. The chart's x-axis read **"Invalid Date"**, and a 30-day range
quietly produced **38 buckets** — every payroll day forked into a second row that
no sales ever joined to. The totals still added up, so only the axis gave it away.

**The rule.** Cast day keys to `::text` in the SQL. If a value crosses out of the
database and is going to be used as a key, make the database state its type
rather than letting the driver choose one.

**The tell.** A row count that does not match the range. 38 days in a 30-day
window is not a rounding difference — it means something is being bucketed twice.
Print the length of a series before trusting its shape.

---

## 17. Infer direction from meaning, not from sign

**What happened.** The waterfall decided whether to print `−` or `+` between
tiles with `value < 0`. Expenses for the period were exactly **$0.00**, which is
not less than zero, so the row read `… − Payroll $4,977.66 + Expenses $0.00` —
claiming an empty expense line was income.

**The rule.** When a property is a fact about *what a thing is* rather than about
its current value, pass it explicitly. A cost is a cost at zero. Deriving it from
the data works for every value except the one that matters.

---

## 18. Verify the query you are shipping, not one like it

**What happened.** The SKU-mapping fix aliased a subquery `both`. `both` is a
**reserved word** in Postgres, so `moneyByModel` threw `syntax error at or near
"both"` on every call.

It was "verified" before shipping — but the verification script had been written
separately and used the alias `b`. Two queries that differed in one word: the one
that was tested and the one that was deployed.

It stayed hidden for one commit because `moneyByModel` only ran when you clicked
a drill-down. The next commit made profit the default view, `moneyByModel` ran on
every load, and **the finance page died completely**.

**The rule.** Verify by executing the code path, not by re-running a copy of its
SQL. If a query must be tested standalone, copy it out of the file at test time —
never retype it, never paraphrase it. A test of a near-identical query proves
nothing about the one that ships.

**Reserved words that read like column names:** `both`, `end`, `order`, `user`,
`limit`, `all`, `case`, `check`, `column`, `default`, `desc`, `table`. `day` is
already lesson #13 on this list. When naming an alias, use something no-one would
put in a grammar.

---

## 19. Concurrency is not free when the pool is small

**What happened.** The finance page ran ten queries one after another, so the
page took the *sum* of them. The obvious fix was `Promise.all`, plus another
inside `payrollInRange`, which runs one three-table join per worker.

It made things far worse. The connection pool is **five**. Ten top-level queries,
two of which fanned out further, exhausted it; backends sat in `ClientRead` for
over two minutes and the page stopped responding at all rather than merely being
slow. Every wedged attempt left a stuck backend behind, so each retry started
from a worse position — which is what made it look intermittent.

The actual win was elsewhere: `settledShare` was a semi-join written as
`IN (SELECT …)` over an unnested CTE that read **every financial event ever
received**, on every page load. Rewritten as a `LEFT JOIN` onto a `DISTINCT` set,
bounded to events that could possibly settle the window, it went from **10.5
seconds to 148ms** — identical results on all four windows tested.

**The rule.** Make the slow thing fast before making everything simultaneous.
Parallelism trades connections for latency, and if you do not have the
connections to trade, it converts slowness into a hang. Check the pool size
before reaching for `Promise.all`.

**The tell.** A page that is slow is a query problem. A page that hangs, and
hangs worse each time you retry it, is a resource problem — look at
`pg_stat_activity` for `state = active` with a long `query_start`, not at the
query plans.

---

## 20. Work out what the new thing is a lens on, before building it

**What happened.** Every feature on this project that looked new turned out to be
a view of something already there — and the ones built as though they were new
had to be torn out.

A returns *queue* was built with its own table, its own desk and its own import.
It was deleted: a return is an intake batch whose units carry `returned_at`,
walking the ordinary flow. The catalog held typed prices beside Amazon's real
ones; they disagreed, and the typed ones were retired. A shipment was nearly
given its own money table before it became clear a truck's cost is an ordinary
expense with a `shipment_id`, counting on the Finance page like any other.

**The rule.** Before building, name the existing thing the new one is a view of,
and say so out loud. **If the same fact can be reached from two screens, it must
be one row** — not two rows kept in step. Two rows drift, and the day they
disagree nobody can say which is right.

**The tell.** Reaching for a new table. Sometimes that is correct, but it is
always the moment to stop and ask whether a nullable foreign key and a `WHERE`
clause would do instead. A per-shipment stock count that could differ from the
inventory count is a bug waiting to be written; a `WHERE shipment_id = ?` cannot
be.

---

## 21. A form that promises 25MB must be allowed to receive 25MB

**What happened.** The truck page crashed every time an invoice was saved. The
storage bucket was fine — a probe upload returned 200. The database insert was
fine — the same statement ran and committed in a transaction. The action's own
error handling was fine.

None of it ever ran. **Server actions cap the request body at 1MB by default**,
and every upload form in this app says 25MB. A scanned invoice is bigger than
1MB, so the request was rejected by the framework before a line of our code
executed: no validation message, no failed-save redirect, just a crashed page.

Two hours went into the code inside the action. The limit was in `next.config.ts`
— or rather, it was not, which is the same thing.

**The rule.** When a form states a size, find the ceiling every layer imposes and
raise it to match: the framework's action limit, the proxy's, the storage
provider's. A promise in the UI that the platform will not honour fails in the
worst possible way — silently, and nowhere near the code that made the promise.

**The tell.** An error with no error. If the handler's own failure paths would
have produced a message and none appeared, the request never reached the handler.
Stop reading the handler and go up a layer.

---

## 22. A reference that creates something must be spendable once

**What happened.** The kiosk let the same return label be scanned twice, and
printed a second sticker for it. Two machines in the system where one came back —
inventory that does not exist, and one refund counted against both.

Nothing stopped it. There was a unique index making sure one *machine* has one
live reference, which is a different sentence: it never asked whether that
*reference* had already been used.

**The rule.** Anything scanned that creates a record has to be checked for having
already been spent, **before** the record exists. Checking afterwards means the
row is already there when the answer arrives.

**And not a flat "once".** Amazon says how many return lines a reference covers —
an order id covers two or three on 3.8% of orders. The allowance is the number of
lines it actually names, so a genuine two-item return still works and a
double-scan still does not. A guard that stops legitimate work gets switched off.

---

## 23. An inner join on the actor silently deletes rows from a log

**What happened.** The scan log read `JOIN employees e ON e.id = s.employee_id`.
A station has no employee id, so **every scan the kiosk had ever made — all 129,
its entire working history — was absent from the page that exists to show who
did what.** No error, no empty state, no gap in the numbering. The page looked
complete.

It had been correct right up until stations became able to scan. Adding a second
kind of actor did not break the query; it made the query quietly answer a
narrower question than the one the page was asking.

**The rule.** A log joins to its actor with a **LEFT JOIN**, always, and names
whatever it finds — a person, a station, or nothing. An inner join in a listing
is a filter wearing a join's clothes: it decides which rows exist, and the rows
it removes are exactly the ones nobody thought about.

**The tell.** The moment a column becomes nullable — `employee_id` did, at v42 —
every inner join on it is now a row filter. Grep for them in the same change,
not later. The migration is the warning.

---

## 24. "Everyone's list" is not the list everyone sees

**What happened.** The kiosk needed the trash reasons a cleaner sees, so it
selected the reasons belonging to nobody in particular: no named employees, no
station. That returned exactly one — "Extremely dirty". The reason the bench
needs most, "Broken beyond repair", is pinned to five named cleaners, so it
looked like a restricted reason and was filtered out.

The rule the filter implemented was right. The assumption underneath it — that
the general list is the union of what people see — was wrong. In practice almost
every reason is aimed at *someone*, so "aimed at nobody" is close to empty.

**The rule.** When narrowing a list for a new kind of actor, **run the query and
read the rows** before wiring it up. A permission filter that returns one item
out of four is not a filter working, it is a filter that has eaten the feature —
and it fails silently, because a short list looks like a short list.

---

## 25. A rate needs the time worked, not the time elapsed

*(Corrected 6 Aug 2026 — see the addendum at the end of this entry.)*

**What happened.** Labels per hour was measured from the first sticker of the
range to the last. Correct for one day. For a week it spanned 169 hours of wall
clock — nights, weekends, everything — and reported **6 an hour for a bench
doing 77**. The metric was not wrong by a little; it was measuring a different
thing and looked plausible enough to ship.

**The rule.** Any per-hour figure divides by time *spent doing the thing*. Group
by day, take each day's own first-to-last stretch, and sum. The hours nobody was
working are not slow work.

**And check it across ranges before believing it.** One day looked perfect. The
error only appeared at seven days, which is the range anybody actually uses to
judge a bench. A metric verified on a single window has been verified on the
window least likely to expose it.

---

## 26. A list that hides results must say so

**What happened.** The kiosk's model search showed the first eight matches,
alphabetically, with nothing on screen to say there were more. A newly added
travel mug came up as **#55 of 99** for the word "espresso" — because
"N-espresso" contains "espresso", so nearly the whole catalog matches it. From
the bench the product simply did not exist.

Two separate faults, and the second is the dangerous one:

1. **Alphabetical is not relevance.** A common word buried a specific one.
   Ranking now goes: exact code, then starts-with, then a word starting with it,
   then contains.
2. **Silent truncation.** "8 results" and "8 of 99" look identical when the
   count is never shown. The user concludes the record is missing and goes
   looking for a bug in the data.

**The rule.** Any capped list states its cap against the true total. If a screen
can only show part of an answer, showing part of it without saying so is worse
than showing none — it converts "look harder" into "it isn't there".

**A stale list fails the same way.** The station is opened in the morning and
left open, so its copy of the catalog was as old as the page; a model added at
lunchtime was invisible until somebody happened to know to refresh. A search that
finds nothing now re-reads the catalog once before believing itself. Knowing to
press refresh is not a thing a person at a labelling station should have to know.

---

## 27. Dropping a table means grepping for its name

**What happened.** v35 dropped the `returns` table when a return stopped being a
record of its own and became ordinary stock carrying `returned_at`. One
`INSERT INTO returns` was left behind in `scan.ts`, on the path that books a sold
machine back in.

That path threw and rolled back from that day on. A machine coming home still
wearing our sticker **could not be received at all** — and nobody noticed,
because the failure looked like a refused scan, which is an ordinary thing at a
bench. The data says it plainly: six scans ever came from `FULFILLED`, all
before the drop, and zero units are both once-sold and marked returned.

**The rule.** A migration that drops a table is not finished when the migration
is written. Grep the whole codebase for the table's name and delete every
reference in the same commit. A dropped table fails at *run* time, on whichever
path happens to touch it — which may be a path nobody walks for weeks.

**And rarely-walked paths need a test, not a reading.** This one was reviewed
several times over. Reading it never caught it, because the line looked exactly
like the working code around it. Running it caught it in a second.

---

## 28. A history built from the wrong noun goes blind to half its subject

**What happened.** The returns screen listed **batches**. That was right while
every return got a fresh label, because a label run *is* a batch. Then returns
gained a second route — a machine coming back on the sticker it left with — and
that route deliberately creates no batch: the machine already exists and stays
in whichever batch first labelled it.

So a Pixie was booked in correctly, with its tracking number and its order, and
**did not appear on the screen whose entire job is to show what came in.** The
data was right. The question the page asked was wrong.

**The rule.** A list must be built from the noun it claims to show. "Returns
today" is a list of *machines that came back*, not of *batches of returns* —
those coincided until they didn't. When a feature grows a second path to the
same outcome, check every screen that counts the outcome: the ones that count a
side effect of the old path will quietly under-report and never error.

**The tell:** the fix changed a `FROM sources` into a `FROM units WHERE
returned_at IS NOT NULL`. If a list's FROM clause is not the thing in its title,
it is counting a proxy.

---

## 29. Moving a check to the server means deleting it from the client

**What happened.** The trash reason moved from *before* the scan to *after* it,
so the server could offer a list that fits the machine. The client-side guard
that had enforced the old order was left behind:

```js
if (useTrash && !useReason) { setResult({ title: "Select a reason first" }); return; }
```

It returned **before the request was sent**. So the server was never asked, the
prompt it would have replied with never came back, and the technician sat looking
at "select a reason first" with no way to select one — the control that used to
do it had been removed in the same change. The feature was dead from the moment
it shipped, and it typechecked and built cleanly the whole way.

**The rule.** When a decision moves from the client to the server, **grep for
every client-side check of that decision and delete it in the same commit.** A
stale guard does not conflict with the new code, it silently pre-empts it.

**The tell:** a check that returns early, on a condition the new design *expects*
to be true. `!useReason` was the normal state of the world afterwards, not an
error — which is exactly why nothing ever reached the server.

**And test the path a person takes, not the layer you changed.** The server side
was tested and correct. Nobody ran "swipe, then scan", which is the only thing
that mattered.

---

## 30. One switch means one switch — no string may opt out

**What happened.** Every employee has a language flag, and the scanner has a
phrasebook. But strings kept escaping it: the removal reasons were selected
*with* their Spanish column and then returned in English; the station
descriptions, "Not in the system", "Never scanned yet", "Live — scans move
machines", the zoom label and half a dozen others were written inline in
English. A Spanish-speaking technician got a Spanish screen with English
scattered through it, and the owner had to report it in pieces, feature by
feature, because each one leaked separately.

**The rule.** **Nothing a worker reads is written inline.** Not a fallback, not
a one-word label, not an error nobody expects to see. If it reaches a person, it
goes through the phrasebook — and if it is data rather than copy, the *server*
sends the right language, because the phone's phrasebook cannot translate a
database row.

**The specific trap:** `SELECT label, label_es` and then returning `label`. The
translation was fetched and thrown away, so the code looked bilingual and
behaved monolingually.

**How to check it, rather than trusting a reading:** run the same action as two
workers, one of each language, and diff what comes back. Both must be entirely
in their own language, including the parts that come out of the database.


---

## 31. A rate that divides by a span breaks at small spans

**What happened.** Labels-per-hour divided by first-sticker-to-last. Lesson #25
had already fixed it once, by measuring per day instead of across a whole range.
It was still wrong, and the second failure was worse: **81 labels between 8:32
and 8:37 read as 973 an hour.** Correct arithmetic, useless number, and it only
appeared early in the day — the exact moment somebody looks to see how the shift
is starting.

The measure was fine at nine hours and absurd at five minutes. A span in the
denominator gets small faster than the numerator does, so the answer runs away.

**The rule.** For a rate over bursty work, divide by **units of time that had
work in them** — count the clock hours with any activity — not by the elapsed
distance between first and last. It is stable from the first burst, it does not
punish lunch, and a day with one label honestly reads as one an hour.

**And check a metric at its smallest window, not its largest.** Both versions of
this were verified against a full day, which is the window least able to expose
the flaw. Five minutes of data would have caught it either time.

## 32. A correction must not invent labour

**What happened.** 115 Braun machines had been logged into inventory on 5 August
with the wrong condition, because the kiosk dropped the grade. Reconstructing the
right grades from the owner's sheet was correct and the stock ended up accurate.
Writing the change as **115 fresh scans, timestamped now, against the owner's
account** was not.

The dashboard then reported 152 machines handled before ten in the morning. The
owner spotted it immediately: physically impossible, and it claimed his people had
checked in a day's work they never touched.

Each machine also ended up with **two** records — a wrong one from the day it
arrived, and a fake one from today.

**Why it was wrong.** The machines were not handled today. Nothing moved, nobody
opened a box. The only untrue thing in the database was what the kiosk had
recorded on 5 August, and that is the row that should have been corrected.

A scan is a claim that a person did something to a machine at a time. Inventing
one to carry a correction pollutes every number built on scans — machines per
day, labels per hour, who did what, piece-rate pay.

**The rule.** When fixing a value that a bug recorded wrongly, **correct the row
that was wrong.** Do not append a new event dated today. Ask: *did something
actually happen, or is the record simply wrong?*

- A machine trashed today because the owner decided today → a real scan today.
- A machine mis-graded by a bug three days ago → fix the three-day-old row.

Afterwards it must read exactly like a batch where the bug never happened: **one
intake scan, on the day it arrived, with the right condition.** That is the same
rule as never annotating a corrected record — a repaired row reads like an
ordinary one, and it also carries an ordinary *date*.

---

## 33. A screen that explains a rule must read the rule, not restate it

`/admin/trash-reasons` exists to answer one question: *what does each person see
on their phone, and where does the machine go?* It answered it wrongly in two
ways at once, and both had the same cause.

**What it got wrong.**

- *"I took parts off it, now I'm throwing it out"* was listed under Domingo as
  though it were always on his phone. It is not — it carries
  `requires_disposition = 'parts'`, so the scanner offers it only on a machine
  already in the strip pile.
- *"I'm taking parts off it"* — the single most important thing the technician
  can do — was not on the page at all. The row is `active = 0` by design, the
  page filtered on `active`, and the scanner appends it by hand. So the one
  option that needed explaining was the one option that could not be seen.
- The destination note read *"Magnifica → Sell broken · Specialista → Warranty"*.
  True the day it was typed. The catalog is editable, so it stops being true
  silently, and nothing ever tells you.

**Why it happened.** The page described the scanner from memory instead of
reading what the scanner reads. `STRIP_REASON_ID` was private to `scan.ts`, so
the page *could not* have read it even if it had tried, and the model routing was
prose where it should have been a query.

**The rule.** When a screen explains a rule that lives somewhere else, it must
read that rule from the same source the enforcer reads — the same constant, the
same column, the same table. A restatement is a second copy, and
[[the two-rows rule]] applies to sentences exactly as it applies to data: two
copies always drift, and the day they disagree the screen that is *supposed* to
be authoritative is the one telling the lie.

Concretely: `STRIP_REASON_ID` now lives in `types.ts` and both the scanner and
the page import it; the model routing is counted from `catalog` on each render;
and every condition the scanner applies is printed under the option it applies
to. If a condition cannot be stated on the page, that is a sign it should be a
column rather than code.

---

## 34. A migration under an already-reached version number never runs

`/admin/clients` crashed live on `column m.deal_kind does not exist`. The column
had been written, reviewed, committed and deployed. It had simply never been
created.

**Why.** `db.ts` gates the whole schema pass on one comparison:

```
if (stored === SCHEMA_VERSION) { bootstrap(); return; }
```

The columns went in under **v51**. Another session then landed **v55** and
production migrated to 55. From that moment the gate matched on every boot, and
the pass — including those `ALTER`s — was skipped forever. Nothing errored.
Nothing logged. The code was present and correct and did nothing.

**The rule.** Adding a migration means **bumping `SCHEMA_VERSION`**, even when
the number in the file looks current. It is not current if somebody else moved it
while you were working, and with two people on one repo that is the normal case,
not the unusual one.

Corollary worth keeping: **every `ALTER` in that file is idempotent**, so
re-running the pass is free. When unsure whether the number needs bumping, bump
it. The cost of a needless bump is one extra pass; the cost of a missed one is a
column that silently never exists.

The failure mode to recognise: *the code is right, the deploy succeeded, and
production behaves as though the change was never made.* Check what
`settings.schema_version` actually says before assuming the migration ran.

## The scanner can eat a clean, and nobody finds out

**13 Aug 2026.** The owner counted 27 Rapid Crisps on the finished shelf. The
system said 25.

Both missing machines were real. What happened is worth understanding, because
the scanner behaved exactly as written and still lost work:

1. A cleaner finishes machine A, scans it. Accepted. A goes on the done pile.
2. They pick up machine B and raise the phone — and the camera catches **A's
   label**, sitting right there on the pile, before it finds B's.
3. The system refuses: *"Already done."*
4. The cleaner sees a message about a machine that genuinely is done, reads it as
   a harmless duplicate, and moves on.
5. **Machine B is clean and recorded as UNPROCESSED.** Nobody will know until
   somebody counts the shelf by hand.

The 3-second guard against repeat reads does not help here — the second read is
5 to 60 seconds later, long past it. Worse, *inside* those 3 seconds the repeat
is swallowed in silence, so the worker gets no feedback at all and assumes the
scan landed.

**107 of these across the warehouse**, every worker, worst on the highest-volume
models: ENV120C 56, EC9255M 15, ECP3220 6, CAM51025MB 6.

Not every one lost a machine — some are a genuine double-tap on one box — but
nothing in the record tells the two apart, and the Rapid Crisp proves at least
some are real losses.

**The rule this buys:** *"Already done" is not a harmless message.* When a scan
is refused because the machine is already past that station, the most likely
explanation is not that the worker scanned twice — it is that **the machine in
their hands was never scanned at all.** The refusal has to say so, in those
words, and has to be impossible to walk past.

A silent ignore is worse than a refusal. If the system will not act on a scan, it
must say which machine it is talking about and what to do next.

## Correct numbers are not a working page

**17 Aug 2026.** The dashboard was made fast, the figures were verified against
the database figure by figure, and it was shipped. It then would not load at all.

The numbers were right. The page was dead.

The cause was concurrency, not speed. `scansInRange` fetched its five lookup
tables in a `Promise.all` — six queries — and the dashboard wrapped that inside a
`Promise.all` of its own. Eleven queries wanting a pool of five: the outer ones
took connections and waited on inner ones that could never get one. Nothing was
slow. Everything was waiting.

That is why it hung rather than dragged, and why every other page was fine —
none of them nest concurrency like that.

**The rule this buys:** *never call a page done without opening it.* Verifying
the arithmetic proves the arithmetic. It says nothing about whether the page
renders, and those are different failures with different causes. A page that
loads with a wrong number is a bug; a page that never loads is an outage.

Two smaller lessons underneath it:

- **Do not nest `Promise.all` across a connection pool.** Concurrency inside a
  function is invisible to the caller who wraps it in more concurrency. The pool
  was 5; it is now 12, but the shape is the real fix.
- **Laptop timings are for spotting deadlocks, not judging speed.** The same
  trivial query measured 121ms and 558ms twenty minutes apart from this machine.
  Vercel and Supabase are both in `us-east-1` and pay neither. One run of this
  work read 17 seconds and was entirely home wifi.

## A bad error message hid a broken write for who knows how long

**19 Aug 2026.** Adding a team member was impossible. The `INSERT` named
thirteen columns and gave twelve values, so Postgres refused every single
attempt.

Nobody knew, because the page had a three-branch error banner whose `else` read
"Name, username and password are required." The action had done the right thing
and passed the real database error up; the page threw it away and printed that
sentence. So a completely broken write path presented as a nagging form
validation message, and the natural response — check the three fields, they look
filled in, try again — could never work.

**The rule this bought: a catch-all error branch must never assert a specific
cause.** If the code does not know what went wrong, it says what it was told,
verbatim. Guessing produces a message that is confidently wrong, and a
confidently wrong message is worse than a raw one — it sends the reader to
investigate something that is not the problem.

Also: `scripts/check-inserts.mjs` now fails the build on any column/value
mismatch, because TypeScript cannot see inside a SQL string.

## I called a build clean when it had refused to ship

**20 Aug 2026.** The label-cancel fix was committed, pushed, and reported as
live. It was none of those things in production: the Vercel deployment had
**failed**, and the owner spent several messages looking for a card that was
never deployed.

The build did fail locally too. I did not notice, because I had been checking
builds with `npm run build 2>&1 | grep -icE "^error|failed"` — and the message
that stopped it was my own prebuild guard, which says neither word:

    1 query count scans without excluding bookkeeping rows.

A guard I had added the day before, doing exactly its job, and I had been
grepping in a way that could not see it.

**The rule: verify a build by its exit code, never by grepping its output.**

    npm run build > /tmp/build.log 2>&1; echo "exit: $?"

Any check that can only see failures it already knows how to spell will miss the
next new kind. The exit code is the whole answer and it costs nothing.

**Second rule, from the same hour: a push is not a deploy.** `git push` succeeding
says the commit reached GitHub. Whether it reached the site is a separate fact
with a separate answer:

    gh api repos/<owner>/<repo>/deployments --jq '.[0].id'
    gh api repos/<owner>/<repo>/deployments/<id>/statuses --jq '.[0].state'

Saying "it is live" without checking that is a guess presented as a fact, and it
sends whoever is waiting to go hunting for something that is not there.

## A station is a worker, and an inner join forgets that

**21 Aug 2026.** The returns ledger said "not processed yet" under machines that
had been assessed, scrapped, cleaned and shelved. The owner asked whether it was
just bad copy. It was not — three separate faults stacked on the same line.

**The big one: the returns bench is a kiosk, not a person.** A kiosk scan carries
`kiosk_id` and no `employee_id`, and the query read
`JOIN employees e ON e.id = s.employee_id`. An inner join, so every kiosk scan
vanished, the name came back null, and the page printed "not processed yet" over
work somebody had already done. **46 of 127 returns** were mislabelled by this
alone.

**The subtle one: strictly-greater on two timestamps written from one clock
read.** Booking a return in and putting it on the shelf happen in one transaction
off a single `nowIso()`, so `returned_at` and the assessment scan are identical
to the millisecond — `2026-08-04T17:18:52.471Z` on both. `scanned_at > returned_at`
excluded the very scan that did the work. `>=` is correct whenever the two
values can be written from the same instant, which is any two things set in one
transaction.

**The third: scrapping is an assessment.** TRASH was not in the list of states
that count as processed, so deciding a returned machine was a write-off read as
never having looked at it.

**The rule: when a query asks WHO did something, it must consider every kind of
actor the system has.** This codebase has two — people and stations — and
`stationOfScan`, the leaderboards and the pay queries all know that. This one
query did not. Grep for `JOIN employees` before trusting any "who did this"
figure; if it cannot also reach `kiosks`, it is undercounting.

Verified by the numbers agreeing afterwards: 71 returns read "not processed yet",
and exactly 71 are genuinely still UNPROCESSED.

## A self-cleaning test cannot audit its own cleanup — 3 Sep 2026

The consignment smoke test builds a seller, a source, five units, six deals, two
providers and a settlement, asserts against them, and deletes it all. Its final
check compared every figure to a baseline captured at the start and passed.

One run was started while a dev server held the same SQLite file. Its cleanup
transaction lost the write lock, and the run exited without saying so. Six
placements, two providers, a seller, a source and five units stayed in the
sandbox — and **every run after that captured its baseline including the leak**,
so "our still out is back where it started" kept passing about a warehouse that
was not where it started.

**A test that measures itself against a baseline taken after its own leak cannot
see the leak.** The fix is an assertion that does not go through the run's
bookkeeping: nothing named `Smoke%` and none of the ids this run created may
exist when it finishes. It names the survivors when it fails, so the next person
knows what to delete.

Two rules fall out of it:

- **Never run the smoke test while a dev server is up.** They share one SQLite
  file and the loser of the lock is usually the cleanup, which is the one part
  whose failure is invisible.
- **Assert the absence of your fixtures, not the presence of your baseline.**

## Copying a SQLite file without checkpointing copies an older database — 3 Sep 2026

Immediately after the above, a restore point was taken with `cp data/app.db`,
the sandbox was seeded to photograph a screen, and the file was copied back.
`shasum` matched, and the leak cleanup had been **undone** — along with the seed.

In WAL mode the `.db` file is not the database. Committed pages live in
`app.db-wal` until a checkpoint folds them in, so `cp` of the main file alone
captures whatever was last checkpointed, which can be hours of work behind. The
copy back then discarded the WAL and the database went with it.

**Checkpoint before you copy**: `PRAGMA wal_checkpoint(TRUNCATE)`, then copy —
or copy `app.db`, `app.db-wal` and `app.db-shm` together. And verify a restore by
reading a row you know changed, not by comparing checksums: the checksums matched
perfectly while the contents were wrong.

## A scroll box inside a flex column is the first thing flexbox squashes

*14 Sep 2026.* Iris had never scrapped a machine. When she slid to remove one
and scanned, the reason panel showed her one pixel of the white confirm button.
Android only, in practice, because the 4:3 camera box on her phone is 246px
tall and on an iPhone it is tall enough that the same CSS never triggered.

The panel was a centred flex column pinned inside that box, with the reason
buttons in their own scroll box capped at 48% of the panel. When the icon, the
title, the subtitle and the serial left less than 48% free, flexbox took the
height from the one child whose minimum height is nothing: the scroll box.
Everything else kept its size. The buttons got a pixel.

**Rules:**

- **A flex child with `overflow: auto` has `min-height: 0`.** It is the one
  thing in the column that will be squashed to nothing. Never put the thing
  somebody has to tap inside one.
- **If a panel can overflow, the panel scrolls, not a box inside it.** Centre
  its content with `margin: auto` on one inner block, which centres when it
  fits and scrolls from the top when it does not.
- **A fixed-aspect box cannot hold a question.** If there is something to tap,
  let the panel size the box. Keep the aspect for the verdict that just fades.
- **Test the narrowest phone on the floor, not the one in your pocket.** 360px
  wide, and read the button heights, not the screenshot.

## A cached connection must forget a failure (30 Sep 2026)

The Supabase project was paused by mistake at about 4pm on 29 Sep and unpaused
at 07:10 the next morning. The database answered again from 07:13, and the site
still failed every page. `db()` keeps its opening promise on `globalThis` so a
warm server connects once; when that first attempt failed, the **rejected**
promise was kept too, and every later request was handed the same error in
0.13 seconds without trying again. It would have stayed down until the servers
were recycled.

**Rule:** anything that caches a promise to share a connection, a token or a
client must drop the cached value when it rejects. A cache that remembers a
failure turns a fifteen-minute outage into one that lasts until a redeploy.
