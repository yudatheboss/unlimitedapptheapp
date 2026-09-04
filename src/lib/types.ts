/** admin = full control · partner = view-only · manager = ops, never sees money · worker = scanner only */
export type Role = "admin" | "partner" | "manager" | "worker";
/**
 * A station is the job someone does at the scanner, and **verify is one of
 * them.** It used to be the absence of one — no station meant look-but-don't-
 * touch — which made "verify only" a side effect rather than a thing you could
 * give somebody. It is now selected like any other station, so an admin or a
 * manager holds it deliberately and the account reads as what it is.
 */
export type Station = "tester" | "cleaner" | "fulfiller" | "returns" | "verify";
export type Track = "main" | "returns";
export type Language = "en" | "es";

export const STATIONS = [
  { value: "tester", label: "Technician", emoji: "🔧" },
  { value: "cleaner", label: "Cleaner", emoji: "🧼" },
  { value: "fulfiller", label: "Fulfiller / packer", emoji: "📦" },
  { value: "returns", label: "Returns", emoji: "↩️" },
  { value: "verify", label: "Verify only", emoji: "🔍" },
] as const;

export const STATION_EMOJI: Record<Station, string> = {
  tester: "🔧",
  cleaner: "🧼",
  fulfiller: "📦",
  returns: "↩️",
  verify: "🔍",
};

/** Every station this person is allowed to work, in a stable order. */
export function stationsOf(e: { station: Station | null; stations?: string | null }): Station[] {
  const raw = (e.stations ?? e.station ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean) as Station[];
  const valid = raw.filter((s) => STATIONS.some((x) => x.value === s));
  return STATIONS.map((x) => x.value as Station).filter((s) => valid.includes(s));
}

/**
 * The stations an account may scan as, which is not always what its row says.
 *
 * **The admin holds every working station.** Owner, 1 Sep 2026: *"me as the
 * admin and only the admin should have the ability in my own scanner to switch
 * between modes... I should be able to do whatever I need to do, say, testing,
 * scanning, or throwing things out."*
 *
 * This reverses a decision that was deliberate and is worth naming rather than
 * quietly overwriting: the scan route used to say *"to move machines an admin
 * must be given the station deliberately, on the employee page, like anybody
 * else."* That rule existed so admin was not a special case. It is now a
 * special case, on the owner's instruction, and only for the owner's own role.
 *
 * Derived rather than stored on `employees.stations`, because that row is read
 * by the Team page, the leaderboards and `npm run audit`. Editing it to unlock a
 * phone would change what the business thinks somebody IS in order to change
 * what they may DO.
 *
 * **It lives here so the page and the API cannot disagree.** The picker on the
 * phone is convenience; this is the permission, and the route checks it again on
 * every scan. Two copies of this rule would be one copy going stale.
 *
 * `verify` is excluded on purpose: it is the mode you are in when you are not
 * working a station, and the scanner offers it as a switch rather than a chip.
 */
export function scannerStations(e: {
  role: string; station: Station | null; stations?: string | null;
}): Station[] {
  if (e.role === "admin") {
    return STATIONS.map((x) => x.value as Station).filter((s) => s !== "verify");
  }
  return stationsOf(e);
}

/** Every position a unit can be in. UNPROCESSED = in the building, no work done yet. */
export type UnitState =
  | "UNPROCESSED"
  | "REPAIRED"
  | "CLEANED"
  /** New in box: skips repair and cleaning, ready to ship as-is. */
  | "NEW"
  | "TRASH"
  | "FULFILLED"
  | "BUYER"
  /**
   * A label cancelled before it was ever a machine. Not a place a machine can
   * be — a statement that this serial never described one. Deliberately a state
   * so that every count, which names the states it wants, leaves it out without
   * being told to.
   */
  | "VOID";

/**
 * Where a batch of machines enters the flow. Fresh trucks start UNPROCESSED;
 * the others exist for stock that was already worked before the system existed.
 */
export const START_STAGES = [
  { value: "UNPROCESSED", label: "Unprocessed — nothing done yet", hint: "Normal. Use this for every new truck." },
  { value: "REPAIRED", label: "Already tested", hint: "Skips testing. Goes straight to the cleaners." },
  { value: "CLEANED", label: "Already cleaned", hint: "Skips testing and cleaning. Ready to sell." },
  /* Broken stock bought to be sold on as broken. It goes to the salvage shelf,
     which is `state = 'TRASH'` with `disposition = 'salvage'` — the same shelf a
     client sale drains when the pool is "Sell broken".

     TRASH is not the bin. It is the scrap shelf, and `disposition` says which
     pile: sell whole, strip for parts, claim on warranty, or actually throw out.
     Only the last is a loss, which is why the Losses page counts `disposition =
     'trash'` alone and says so on the page.

     This exists because the alternative was logging a pallet of broken machines
     as unprocessed and then scanning every one of them to trash by hand before a
     single one could be sold. Thirty-two scans to record a fact already known at
     the door. */
  {
    value: "TRASH",
    label: "Broken — to sell whole",
    hint: "Straight to the salvage shelf, ready to sell to a client as broken. Never counted as a loss.",
  },
] as const;
export type StartStage = (typeof START_STAGES)[number]["value"];

/**
 * Where a scrapped machine of this model is meant to go. It is decided by the
 * model, not the worker: a technician marks a dead machine "broken" and the
 * system files it. NULL/`trash` is the default — actually thrown out.
 *   salvage  — set aside to sell to the bulk buyer ("sell for parts")
 *   warranty — set aside to attempt a warranty claim
 */
export type ScrapRoute = "trash" | "salvage" | "warranty";

/**
 * Where a scrapped unit actually ended up. Set once, when it leaves the flow.
 * It is the model's `scrap_route`, unless the reason overrides it (a technician
 * picking "For parts" keeps the machine for himself → `parts`). NULL = a unit
 * scrapped before this existed, which was always plain trash.
 */
export type Disposition = "trash" | "parts" | "salvage" | "warranty";

/**
 * "I'm taking parts off it" — the one reason that is a destination.
 *
 * Kept `active = 0` so it never appears in a general list; it is offered by the
 * scan itself, and only on a machine worth money whole scrapped by the
 * technician. Its `disposition` is what takes the machine off the buyer's
 * pallet.
 *
 * Lives here rather than in `scan.ts` because the admin page has to show the
 * same option the scanner offers. It was invisible there while this constant was
 * private, so the screen that exists to say what a person can do was the one
 * screen that could not see the technician's most important option.
 */
export const STRIP_REASON_ID = 4;

/** How each disposition reads on screen, and a one-line note on where it goes. */
/** Every shelf a scrapped machine can be on. The order they are offered in. */
export const DISPOSITIONS = ["trash", "parts", "salvage", "warranty"] as const;

export const DISPOSITION_LABELS: Record<Disposition, { label: string; blurb: string }> = {
  trash: { label: "Thrown out", blurb: "thrown out for good" },
  parts: { label: "Strip pile", blurb: "the technician's — he takes parts off these, then they are binned" },
  salvage: { label: "Sell broken", blurb: "broken — sold whole to a client who repairs it" },
  warranty: { label: "Warranty", blurb: "set aside for a warranty claim" },
};

/**
 * Which shelf a client sale comes off. Working stock is the normal case; the
 * salvage pile lets a broken machine still be sold whole to a client, which is
 * the entire reason for setting one aside instead of throwing it out. Selling
 * from a pool deducts from that pool.
 *
 * The technician's "For parts" pile is deliberately NOT here. Those machines
 * are his to strip so he can build complete ones — they are not for sale, and
 * leaving them off this list is what makes that impossible to get wrong.
 */
export const STOCK_POOLS = [
  {
    value: "stock",
    label: "Working stock",
    hint: "cleaned and new-in-box, ready to sell",
  },
  {
    value: "salvage",
    label: "Sell broken",
    hint: "broken machines set aside to sell whole",
  },
] as const;
export type StockPool = (typeof STOCK_POOLS)[number]["value"];

/**
 * What a machine is sold as. Practically everything through this building is
 * refurbished; NEW is for stock that goes out in the box it arrived in.
 */
export type UnitCondition = "REFURBISHED" | "NEW";

export const CONDITIONS = [
  {
    value: "REFURBISHED",
    label: "Refurbished",
    hint: "Everything you take in and work on. This is the normal choice.",
  },
  {
    value: "NEW",
    label: "New in box",
    hint: "Never used, sold in its box. Runs its own two-step track: unprocessed → new → shipped.",
  },
] as const;

export interface Employee {
  /** v82 — the number the fingerprint reader knows them by. */
  device_pin?: string | null;
  id: number;
  name: string;
  /** The building this person works in. */
  warehouse_id: number | null;
  email: string | null;
  phone: string | null;
  username: string;
  password_hash: string;
  role: Role;
  /** First of `stations`, kept for older reads. */
  station: Station | null;
  /** Comma-separated stations this person may work. */
  stations: string | null;
  language: Language;
  /**
   * Job title. **Nothing prints it today.**
   *
   * Added in v75 for a signature line on the payment receipt, which was removed
   * the same day at the owner's request: a receipt is issued by the company and
   * naming whoever clicked put a login on paperwork going to another company.
   * The column stays because it is nullable and empty, and dropping a column
   * from production is a larger risk than leaving an unused one.
   */
  title: string | null;
  hourly_wage: number;
  /** Piece rate — dollars per machine moved forward, on top of any hourly wage. */
  per_machine: number;
  active: number;
  is_demo: number;
  created_at: string;
}

export interface CatalogModel {
  /** coffee | appliance | accessory | electronics. Decides if it can be scrapped. */
  category?: string | null;
  model_number: string;
  item_name: string;
  /** The live sale price refurbished, stamped onto each sale. Derived: it is the
   *  channel price the switch points at, pushed through the price timeline. */
  avg_price: number;
  /** Sale price when sold new. Null means new units are worth the normal price. */
  price_new: number | null;
  /** Barcode, for looking the model up. Reference only — nothing reads it. */
  upc: string | null;
  /** Channel prices. The switch (`price_channel`) picks which one is live; the
   *  other two are kept so flipping back and forth loses nothing. */
  price_amazon: number | null;
  price_ebay: number | null;
  price_single: number | null;
  price_channel: "amazon" | "ebay" | "single";
  /** Average shipping cost per unit (same for every platform). Reporting only:
   *  subtracted in the finance math, never stamped onto a sale. Null = $0. */
  ship_avg: number | null;
  /** Where a scrapped one of these goes. NULL = plain trash (the default). */
  scrap_route: ScrapRoute | null;
  is_demo: number;
}

/**
 * Where a batch came from. `existing` is stock that was already in the building
 * before it was ever entered here — it runs the normal flow, it just didn't
 * arrive on a truck.
 */
/* Must list every value in SOURCE_KINDS. `delivery` was missing here while
   being offered on the form and stored in the database, so any code branching on
   kind could not see it — a type that quietly disagreed with the data. */
export type SourceKind = "shipment" | "existing" | "delivery" | "returns";

export const SOURCE_KINDS = [
  {
    value: "shipment",
    label: "Shipment — came in on a truck",
    short: "Shipment",
    hint: "A delivery that just arrived.",
  },
  {
    value: "existing",
    label: "Existing stock — already in the building",
    short: "Existing stock",
    hint: "Machines you already have. Set the starting stage to match the work already done.",
  },
  {
    value: "delivery",
    label: "Delivery — stock we ordered in",
    short: "Delivery",
    hint: "Goods you bought to resell, arriving as an order. Handled exactly like existing stock — the label is only so you know where it came from.",
  },
  {
    value: "returns",
    label: "Returns batch",
    short: "Returns",
    hint: "Customer returns. Only returns staff can scan these.",
  },
] as const;

export interface Source {
  id: number;
  name: string;
  track: Track;
  kind: SourceKind;
  excel_filename: string | null;
  is_demo: number;
  created_at: string;
}

export interface Unit {
  serial: string;
  model_number: string;
  source_id: number;
  track: Track;
  state: UnitState;
  buyer_id: number | null;
  /** Who cancelled this label, when state is VOID. */
  voided_by: number | null;
  untested_at: string | null;
  sold_price: number | null;
  condition: UnitCondition;
  /** For a scrapped unit (state TRASH): where it actually went. NULL = plain
   *  trash — the value for anything scrapped before dispositions existed. */
  disposition: Disposition | null;
  created_at: string;
}

export interface Scan {
  id: number;
  serial: string;
  model_number: string | null;
  /** One of these two, never both — a person or the station that did it (v42). */
  employee_id: number | null;
  kiosk_id: number | null;
  scanned_at: string;
  from_state: string | null;
  to_state: string | null;
  trash_reason_id: number | null;
  accepted: number;
  message: string | null;
}

export interface TrashReason {
  id: number;
  label: string;
  /** Spanish wording. NULL/empty falls back to `label`. */
  label_es: string | null;
  /** Which station may pick it. NULL/empty = every station. */
  station: Station | null;
  /** If set, picking this reason forces the unit's disposition, overriding the
   *  model's route. "For parts" carries `parts` so the technician keeps it. */
  disposition: Disposition | null;
  /** Comma-separated employee ids. Empty = fall back to `station`. */
  employee_ids: string | null;
  /** Only offer this reason on a machine already on that shelf. NULL = offer it
   *  anywhere, which is every ordinary reason. Set to `parts` it becomes the way
   *  *out* of the strip pile — a machine the technician has finished with. */
  requires_disposition: Disposition | null;
  active: number;
}

/**
 * Who may pick a trash reason, most specific rule first.
 *
 * Naming people wins over naming a station, and a reason that names neither is
 * for everyone. Layered this way so adding people to one reason cannot change
 * what anybody else already sees.
 */
export function reasonVisibleTo(
  reason: { station: string | null; employee_ids: string | null },
  employee: { id: number; station: Station | null; stations?: string | null }
): boolean {
  const ids = (reason.employee_ids ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  if (ids.length) return ids.includes(String(employee.id));
  if (!reason.station) return true;
  return stationsOf(employee).includes(reason.station as Station);
}

export interface Buyer {
  id: number;
  name: string;
  notes: string | null;
  /** Where the paperwork goes. All optional — a client who collects in person
   *  needs none of it, and an invoice simply omits the lines that are blank. */
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  region: string | null;
  postal_code: string | null;
  email: string | null;
  phone: string | null;
  is_demo: number;
  created_at: string;
}

/** Our own end of the paperwork, from `settings`. One of us, so key/value. */
export interface CompanyDetails {
  name: string;
  address1: string;
  address2: string;
  city: string;
  region: string;
  postal: string;
}

/**
 * How a client deal is written up.
 *
 * A **sale** is ordinary: we are paid a price per unit and that is the end of
 * it. A **consignment** hands the machines over to be sold on, and the proceeds
 * are split — which is why the document is a Sale & Profit-Share Agreement
 * rather than an invoice, carries no per-unit price, and states the split.
 * Same machines, same move, different piece of paper.
 */
export const DEAL_KINDS = [
  { value: "sale", label: "Sale", blurb: "priced per unit, paid on invoice" },
  { value: "consignment", label: "Consignment", blurb: "they sell it on, proceeds split" },
] as const;
export type DealKind = (typeof DEAL_KINDS)[number]["value"];

export interface BulkMove {
  id: number;
  buyer_id: number;
  model_number: string;
  quantity: number;
  /** Which shelf it came off. NULL = working stock, the only option before pools. */
  pool: StockPool | null;
  performed_by: number;
  performed_at: string;
}

export const EXPENSE_CATEGORIES = [
  "Rent",
  "Utilities",
  "Supplies",
  "Payroll",
  "Shipping",
  "Equipment",
  "Other",
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export interface Expense {
  id: number;
  description: string;
  category: string;
  amount: number;
  date: string; // YYYY-MM-DD
  entered_by: number;
  is_demo: number;
  created_at: string;
}

export type ScanResultCode =
  | "CHOOSE_REASON"
  /** Mark-new armed, machine read, waiting on the one confirmation. */
  | "CONFIRM_MARK_NEW"
  | "VERIFY_ONLY"
  | "MOVED"
  | "TRASHED"
  | "UNKNOWN_CODE"
  /** The label was cancelled before it was ever a machine. */
  | "VOIDED"
  | "ALREADY_PAST"
  | "NEEDS_TESTING"
  | "NOT_READY"
  | "WRONG_TRACK"
  | "TRASH_REASON_REQUIRED"
  | "TRASH_NOT_ALLOWED"
  | "NO_STATION"
  /** Fulfiller scanned a NEW unit — confirm it's new-in-box before shipping. */
  | "CONFIRM_NEW"
  /** A mark-new / not-new action couldn't apply (wrong station or state). */
  | "MARK_NEW_BAD"
  /** A unit was scanned back as a return implausibly soon after it shipped. */
  | "TOO_SOON"
  /**
   * A machine marked sold to a client turned up in our hands, and there is
   * nothing left of that model to take its place in the sale.
   *
   * There is no matching "swapped" code on purpose: when the swap *can* happen
   * it is silent and the scan carries on normally, because which serial hangs
   * off a client's invoice is bookkeeping and the person holding the machine
   * has nothing to do about it. Only the dead end needs saying out loud —
   * nothing was changed, and the sale was booked for more machines than left.
   */
  | "SOLD_NO_SWAP";

export interface ScanResult {
  accepted: boolean;
  code: ScanResultCode;
  serial: string;
  itemName?: string;
  modelNumber?: string;
  fromState?: UnitState;
  toState?: UnitState;
  /** current state of the unit (for rejections) */
  state?: UnitState;
  /**
   * On a rejection, the station that *would* accept this machine right now.
   * The scanner uses it to say exactly what to do, and to offer a one-tap
   * switch when the worker already covers that station.
   */
  nextStation?: Station | null;
  /**
   * Set on a rejection when the same worker cleaned this unit within the last
   * few minutes and could still scrap it. The scanner turns the dead-end
   * "already cleaned" into a one-tap "you just cleaned this — trash it instead?"
   * so an accidental clean can be corrected without an admin.
   */
  canScrap?: boolean;
  /**
   * The reasons this worker may give for removing **this** machine, returned
   * when remove mode was armed but no reason chosen yet.
   *
   * The list depends on the machine, which is why it comes back from the scan
   * rather than being fixed on the phone: a machine worth money whole carries
   * an extra option — stripping it for parts, which takes it off the buyer's
   * pallet — and a cheap one does not, because stripping something already
   * bound for the bin changes nothing.
   */
  choices?: { id: number; label: string; note?: string }[];
  message: string; // english message, also stored in the log
}
