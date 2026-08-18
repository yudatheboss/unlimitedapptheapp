# The returns fee matrix

Every combination a return can arrive in, so a restocking-fee policy can be
written against real cases rather than imagined ones.

Built 17 Aug 2026 from the **105 returns on file** — 99 of which carry a return
ID and therefore a reason. Counts and dollars are Amazon's own figures.

---

## The three things that decide a fee

Amazon's raw data has 11 reason codes, 6 machine states and 2 sold-conditions —
198 theoretical combinations, of which **44 have ever actually happened.** That
is too many to write a policy against, and most of the distinctions do not change
what you would charge.

Collapsed to what actually matters, there are three axes:

| Axis | Values | Why it changes the fee |
|---|---|---|
| **What it was sold as** | New · Used | A sealed machine that comes back opened has lost real value. A used one has not. |
| **Whose fault it was** | Buyer changed their mind · Our fault · Carrier or Amazon | You can only charge a fee when nothing was wrong with the machine. |
| **What the bench found** | Still sealed · Resellable after a clean · Needs work · Dead | How much value actually survived the round trip. |

That is **2 × 3 × 4 = 24 cells**, and only 17 of them have ever occurred.

---

## The label is already right — do not write a policy for it

Across all 105 returns, without exception:

- Buyer changed their mind → **the customer paid** for the return label
- Our fault, or the carrier's → **we paid**

Amazon already applies this rule and applies it correctly. There is nothing to
decide and nothing to build. The label column below is there to confirm it, not
to be acted on.

---

## The grid

Fill in the last column. Empty rows are combinations that have never occurred —
they are listed so the policy is complete, not because they need a number today.


### Sold as NEW

| Why it came back | Came back | How many | Refunded | Label | Label paid by | **Your fee?** |
|---|---|---|---|---|---|---|
| Buyer changed their mind | Still sealed | 6 | $328 | $91 | Customer |  |
| Buyer changed their mind | Resellable after a clean | 2 | $262 | $32 | Customer |  |
| Buyer changed their mind | Needs work | 11 | $531 | $84 | Customer |  |
| Buyer changed their mind | Dead — scrapped | — | — | — | — |  |
| Our fault | Still sealed | 8 | $536 | $107 | Seller |  |
| Our fault | Resellable after a clean | 7 | $2124 | $61 | Seller, Customer |  |
| Our fault | Needs work | 31 | $2866 | $345 | Seller |  |
| Our fault | Dead — scrapped | 1 | $69 | $7 | Seller |  |
| Carrier / Amazon | Still sealed | — | — | — | — |  |
| Carrier / Amazon | Resellable after a clean | 1 | $193 | $8 | Seller |  |
| Carrier / Amazon | Needs work | 8 | $242 | $57 | Seller |  |
| Carrier / Amazon | Dead — scrapped | — | — | — | — |  |
| Needs a look | Still sealed | — | — | — | — |  |
| Needs a look | Resellable after a clean | — | — | — | — |  |
| Needs a look | Needs work | — | — | — | — |  |
| Needs a look | Dead — scrapped | — | — | — | — |  |
| Unknown | Still sealed | — | — | — | — |  |
| Unknown | Resellable after a clean | — | — | — | — |  |
| Unknown | Needs work | — | — | — | — |  |
| Unknown | Dead — scrapped | — | — | — | — |  |

### Sold as USED

| Why it came back | Came back | How many | Refunded | Label | Label paid by | **Your fee?** |
|---|---|---|---|---|---|---|
| Buyer changed their mind | Still sealed | 1 | $267 | $9 | Customer |  |
| Buyer changed their mind | Resellable after a clean | 2 | $0 | $97 | Customer |  |
| Buyer changed their mind | Needs work | 1 | $0 | $11 | Customer |  |
| Buyer changed their mind | Dead — scrapped | — | — | — | — |  |
| Our fault | Still sealed | — | — | — | — |  |
| Our fault | Resellable after a clean | 2 | $155 | $41 | Seller |  |
| Our fault | Needs work | 16 | $1412 | $182 | Seller |  |
| Our fault | Dead — scrapped | 2 | $0 | $19 | Seller |  |
| Carrier / Amazon | Still sealed | — | — | — | — |  |
| Carrier / Amazon | Resellable after a clean | 1 | $331 | $13 | Seller |  |
| Carrier / Amazon | Needs work | 3 | $365 | $27 | Seller |  |
| Carrier / Amazon | Dead — scrapped | 1 | $256 | $20 | Seller |  |
| Needs a look | Still sealed | — | — | — | — |  |
| Needs a look | Resellable after a clean | — | — | — | — |  |
| Needs a look | Needs work | — | — | — | — |  |
| Needs a look | Dead — scrapped | — | — | — | — |  |
| Unknown | Still sealed | — | — | — | — |  |
| Unknown | Resellable after a clean | — | — | — | — |  |
| Unknown | Needs work | — | — | — | — |  |
| Unknown | Dead — scrapped | — | — | — | — |  |

---

## The thing worth noticing before you set any fee

**Two thirds of your returns are your own fault.**

| Whose fault | Machines | Refunded |
|---|---|---|
| **Our fault** | **67 of 99** | **~$7,162** |
| Carrier or Amazon | 14 | ~$1,387 |
| Buyer changed their mind | 23 | ~$1,388 |

The two reasons that dominate are **"Doesn't work"** and **"Not as described"** —
both of which mean a machine was graded as better than it was, or shipped without
being tested properly.

A restocking fee, charged on every single eligible return, is levied against
**$1,388** of refunds. The grading problem is costing **five times that**, and
unlike the fee it is entirely inside your control.

Worth fixing the bench before worrying about the fee. Both, ideally — but in that
order.

---

## What the app does with this today

Nothing automatic, deliberately. **Amazon gives no way to deduct a restocking fee
through the API**, so the returns ledger marks the eligible ones with a
`CHARGE A FEE` chip and the person at the desk does it in Seller Central.

When this matrix has numbers in it, the chip can carry the amount instead of just
the flag.
