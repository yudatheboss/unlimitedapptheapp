# Goflow evaluation — should we integrate, and how?

Research date: **July 2026**. Sources are public docs, their API spec, their public
roadmap, and pricing pages (linked at the bottom). Nothing here came from a sales
call — treat the open questions as things to confirm with them directly.

---

## Verdict in one paragraph

**Yes — Goflow is very likely the right "back half," and the owner's instinct
about where the seam sits is correct.** Our system should own everything from
intake through *"this physical unit is refurbished and sellable."* Goflow should
own everything after that: listing across channels, orders, shipping, returns
intake, refunds and settlement. **But one critical caveat: Goflow will NOT solve
the buyer↔unit matching problem (R1), because Goflow does not track serial
numbers — it tracks SKU quantities.** We must still build the serial↔order
binding ourselves. Goflow makes that binding *more* valuable, not unnecessary.

---

## What Goflow actually is

A cloud multichannel ecommerce OMS/WMS: one place for listings, orders,
inventory sync, purchasing, shipping and returns across **250+ channels**
(Amazon 21 regions, eBay, Walmart, Target Plus, Best Buy, Home Depot, TikTok
Shop, Etsy…). Positioned for sellers who have outgrown ShipStation but are not
ready for NetSuite. QuickBooks Desktop/Online for accounting.

## Where it is genuinely strong for us

| Need | Goflow |
|---|---|
| Push sellable stock to Amazon + eBay + others | ✅ core competence; auto-sync every ~15 min |
| One queue for orders from all channels | ✅ |
| Shipping: labels, rate shopping, pick/pack | ✅ incl. hazmat, 3PL |
| Returns intake with **RMA linked to the original order** | ✅ search a return by RMA *or* original order number |
| Condition grading on a return | ✅ "restock, quarantine or dispose"; grading criteria |
| **Resell a return as used** | ✅ **"convert received returns to a different SKU… if you want to resell or refurbish the item as used"** — this is exactly our recovery flow |
| Refunds / store credit / customer notification | ✅ |
| Accounting handoff | ✅ QuickBooks |

That returns feature set is close to a direct hit on our P0. Building it
ourselves would be months of work.

## Where it does NOT solve our problem

**1. No serial-number / per-unit tracking. This is the big one.**
- Their docs: inventory is **"tracked by SKU quantity per warehouse."**
- Their own docs acknowledge the *concept* of "unit identifiers, such as serial
  numbers and lot numbers" but document no functionality for it.
- Lot/serial tracking is a **public feature request marked `planned` since
  26 Nov 2021** — ~5 years, 13 votes, **no timeline, no official response.**
  Treat it as *not coming*.

**What that means concretely:** if we ship two Theraguns, Goflow knows order A
got one and order B got one. It does **not** know *which physical machine* went
where. So Goflow alone still cannot tell us which buyer's unit came back broken.

**2. No returns endpoint in the public API.** Returns exist in their UI, but the
API spec documents orders, inventory adjustments, products and shipments —
**no returns resource.** If we want returns data flowing into our system
automatically, that is an open question for them.

**3. No documented webhooks.** We may have to poll their API rather than be
pushed to. Workable, but worth confirming.

## The API, concretely

    https://{subdomain}.api.goflow.com/v1/{resource}
    Authorization: Bearer <token>        (Settings > API Tokens)

| Resource | Read | Write | Notes |
|---|---|---|---|
| Orders | ✅ | ✅ | **includes buyer details** (name/email/phone, ship+bill address) and line items — this is what we bind serials to |
| Inventory (adjustments) | ✅ | ✅ | how we push "this is now sellable" |
| Products | ✅ | ✅ | create/maintain SKUs, pricing |
| Shipments | ✅ | ✅ | nested under Orders; tracking numbers, boxes |
| Returns | ❌ not documented | ❌ | **open question** |
| Serial / per-unit fields | ❌ | ❌ | does not exist |

## Pricing (verify with them — public tiers)

| Tier | Cost | Orders/mo |
|---|---|---|
| Core | Free | up to 500 |
| Launch | ~$499/mo | up to 750 |
| Scale | from ~$1,449/mo | up to 10,000 |

Plus a one-time onboarding fee at all tiers. **We can start on the free tier to
prove the integration before paying anything** — a genuinely low-risk way in.

---

## The proposed architecture

The seam the owner described is right. Formalised:

```
  OUR SYSTEM (system of record for PHYSICAL UNITS)
  intake -> QR serial -> test -> clean -> "sellable"
      |
      |  (A) unit becomes sellable  ->  increment SKU qty in Goflow   [API: inventory adjustments]
      v
  GOFLOW (system of record for COMMERCE)
  listings -> orders across channels -> pick/pack/ship -> returns/RMA -> refunds -> QuickBooks
      |
      |  (B) order to fulfil  ->  pulled into our packer's screen     [API: orders]
      v
  OUR SYSTEM
  packer scans ORDER + UNIT  ->  binds serial <-> goflow order <-> buyer     <-- THIS IS OURS. R1.
      |
      |  (C) return arrives -> scan our QR -> serial -> order -> buyer -> full history
      v
  disposition: back to stock | resell as used (Goflow "convert to different SKU") | parts | warranty
```

**Division of responsibility, stated plainly:**
- **Ours:** every physical machine, its serial, its condition, who worked on it,
  and — critically — **which order/buyer each serial went to.**
- **Goflow's:** listings, orders, shipping, returns paperwork, refunds, money.
- **The bridge:** SKU quantity out (A), orders in (B), serial↔order binding held
  by us (C).

Goflow never needs to know our serials. We never need to rebuild marketplace
plumbing. Each system does what it is good at.

## Risks / things to confirm before committing

1. **Returns API** — can we pull returns (with the originating order) via API, or
   is it UI-only? *This materially changes how automatic the returns desk can be.*
2. **Webhooks vs polling** — is there any push notification for new orders/returns?
3. **Order identifier on the packing slip** — is there a scannable barcode on the
   pick/pack document? R1's one-extra-scan design depends on it.
4. **Serial numbers** — ask directly: any real roadmap date? (Assume no.)
5. **Our actual monthly order volume** → which tier, and the onboarding fee.
6. **Lock-in** — if we later leave, we keep our unit history (it is ours), but
   listings/orders/returns history lives with them. Acceptable, but know it.

Alternatives worth one look if Goflow's returns API is a dead end: Extensiv
(Skubana), Sellercloud, Linnworks. Sellercloud in particular is known for
serialized inventory — worth a single comparison call, no more.

## Recommendation

1. **Build R1 (serial ↔ order binding) regardless of what we decide about
   Goflow.** It is ours in every scenario, and nothing else in returns works
   without it.
2. **Get a Goflow demo** and ask the six questions above.
3. **Start on the free tier** and prove one loop end to end: push a sellable SKU
   qty → list it → take one real order → bind the serial at pack time → process
   one return. If that loop works, commit. If the returns API is missing and they
   have no answer, re-evaluate against Sellercloud.

---

### Sources
- https://goflow.com/ · https://goflow.com/docs · https://goflow.com/api-spec
- https://goflow.com/integrations · https://goflow.com/product/order-management-software
- https://goflow.com/docs/inventory/inventory-allocation · https://goflow.com/docs/products/product-identifiers
- https://goflow.com/blog/5-actionable-tips-to-master-ecommerce-returns-and-cut-costs
- https://roadmap.goflow.com/feature-requests/p/lot-number-tracking (status `planned`, 26 Nov 2021)
- Pricing via Capterra / SoftwareAdvice / GetApp listings, July 2026
