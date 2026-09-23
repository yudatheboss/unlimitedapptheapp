/* The receipt for money that arrived.
 *
 * **What this is, in the language of the trade.** A payment lands with a bank
 * confirmation the payer sends us: that is *their* proof they sent it, and it is
 * the file already uploaded against the payment. What it is not is proof we got
 * it. The document that says so is issued by the party that received the money
 * and is called a **payment receipt** — an acknowledgement of funds received.
 * The two are a pair and neither substitutes for the other: his says the money
 * left, ours says it arrived.
 *
 * ---
 *
 * **The first version asserted things the record did not know, and that is the
 * mistake this file now exists to prevent.** Reviewed against the bank on
 * 2 Sep 2026, thirteen receipts in:
 *
 * - *"'received by wire' is hardcoded on every receipt, and it's wrong on most
 *   of them."* Only the June and early-July payments were wires. Three arrived
 *   as Bank of America P2P pushes, two as internal transfers, and R-000009 said
 *   "by wire" in its body while its own Payer's reference field read "ACH,
 *   KEMAZ checking". The word was in the template, not in the data.
 * - *"'RECEIVED BY: Unlimited Appliances Corp' on R-000012 and R-000013, but
 *   that money went into Torch12 Corp's Bank of America account... this is a
 *   document asserting that an entity received funds the bank says it didn't."*
 *
 * The second one is the serious one and it is the reason for the rule below.
 *
 * **A receipt states what the record holds and nothing else.**
 *
 * - A fact the record does not have is **not printed**. No method recorded, no
 *   method named: "received on 25 Aug 2026" is true whatever the rail was.
 * - A fact the record does not have is **never defaulted**. The old template
 *   defaulted the receiving entity to our own company, which is how it came to
 *   name the wrong one twice.
 * - The one fact it cannot do without — **which account the money landed in** —
 *   makes the receipt refuse rather than guess. A receipt is the one document
 *   whose whole job is to be checkable against a bank statement, and naming the
 *   wrong entity is worse than issuing nothing.
 *
 * **Still a lens, not a second record.** Nothing here is stored: the facts live
 * on `consignment_wires`, `consignment_deposit_accounts` and the allocations
 * that already say which settlements a payment covers. The receipt number is
 * derived from the payment id, so it never changes. The issue block does change
 * between printings, and says so — a reprint is a reissue and dates itself.
 *
 * scope-ok: one payment, found by id, with its own seller and its own
 * allocations. The caller has already passed the finance guard.
 */

import { db } from "./db";
import { companyDetails } from "./document";
import { dateRange, fmtYmd } from "./format";
import type { CompanyDetails } from "./types";
import { isWireMethod, type WireMethod } from "./wire-method";

/* Re-exported so the modules that already reach for these keep one import.
   The definitions live in `wire-method.ts` because the payment form is a
   client component and this file reaches the database. */
export { METHOD_LABEL, WIRE_METHODS, isWireMethod, methodClause } from "./wire-method";
export type { WireMethod } from "./wire-method";

/* ------------------------------------------------------------- receipt ---- */

export type DepositAccount = {
  id: number;
  /** The legal entity that owns the account. This is who received the money. */
  entity_name: string;
  bank_name: string | null;
  /** Last four digits only. */
  account_hint: string | null;
  notes: string | null;
  active: number;
};

export type ReceiptInput = {
  /** `R-000123`, from the payment's id. Stable across every render. */
  number: string;
  /** The company issuing the document, and the dock whose address prints. */
  company: CompanyDetails;
  /**
   * Who the money reached. Never inferred, never defaulted to the company.
   * Without one there is no receipt.
   */
  receivedBy: { entity: string; bank: string | null; hint: string | null };
  /** Who paid: what we call them, and the name on their bank statement. */
  payer: { name: string; legalName: string | null };
  amount: number;
  /** The day the money landed, YYYY-MM-DD. */
  receivedOn: string;
  method: WireMethod | null;
  /** Their bank's confirmation number, when they gave one. */
  confirmationNo: string | null;
  /** Their memo, verbatim. It is usually the period the money covers. */
  memo: string | null;
  /**
   * What the payment was applied to, from the allocations already recorded when
   * it was entered. This is our side of "which sales does this cover" and it is
   * the question somebody pulling up an old receipt is usually asking.
   */
  appliedTo: { label: string; amount: number }[];
  /** Anything not applied to a settlement. Stated rather than hidden. */
  unapplied: number;
  /** The day THIS copy was produced, which is not the day the money arrived. */
  issuedOn: string;
};

/** `R-` and the payment's id, padded so a list of them sorts and aligns. */
export function receiptNumber(wireId: number): string {
  return `R-${String(wireId).padStart(6, "0")}`;
}

export type ReceiptResult =
  | { ok: true; receipt: ReceiptInput }
  | { ok: false; reason: string };

/**
 * The facts for one payment's receipt.
 *
 * Incoming only. An outgoing wire is us paying somebody, and the receipt for
 * that is theirs to issue, not ours.
 *
 * **No person is named.** The document is issued by the company, and the first
 * version signed it with whoever happened to click — which printed the login
 * "Yehuda67" on paperwork going to another company. Owner, 2 Sep 2026: *"take
 * out Yehuda67, we don't have to mention anyone."* Right, and it also makes the
 * document stable: two prints of one receipt now differ only by the day they
 * were issued.
 */
export async function receiptFor(
  wireId: number,
  today: string
): Promise<ReceiptResult> {
  const conn = await db();
  const w = await conn.get<{
    id: number; amount: number; wired_on: string; confirmation_no: string | null;
    note: string | null; warehouse_id: number; method: string | null;
    payer: string | null; payer_legal: string | null;
    entity_name: string | null; bank_name: string | null; account_hint: string | null;
  }>(
    `SELECT w.id, w.amount, w.wired_on, w.confirmation_no, w.note, w.warehouse_id,
            w.method,
            b.name AS payer, b.legal_name AS "payer_legal",
            d.entity_name, d.bank_name, d.account_hint
       FROM consignment_wires w
       LEFT JOIN buyers b ON b.id = w.seller_id
       LEFT JOIN consignment_deposit_accounts d ON d.id = w.deposit_account_id
      WHERE w.id = ? AND w.direction = 'in'`,
    [wireId]
  );
  if (!w) return { ok: false, reason: "There is no incoming payment with that number." };

  /* **The refusal.** Everything else on this document degrades quietly when a
     fact is missing; this one cannot. A receipt that names the wrong entity is
     the failure the whole rewrite is about, so no account means no receipt. */
  if (!w.entity_name) {
    /* Cash has no bank account to name, and the old message sent the owner
       looking for one. What a cash receipt needs is who holds the money, which
       is still a fact a person supplies and never a default. */
    return {
      ok: false,
      reason: w.method === "cash"
        ? "This cash payment does not say who received it. Open the payment and " +
          "choose who holds the cash, and the receipt will issue."
        : "This payment does not say which account it was deposited into, so a receipt " +
          "cannot state where the money went. Open the payment, choose the deposit " +
          "account, and the receipt will issue.",
    };
  }

  /* What it was applied to, from the allocations written when the payment was
     entered. A settlement is named by its period, which is what the payer's own
     memo refers to; a placement by its order number. */
  const applied = await conn.all<{
    amount: number; period_start: string | null; period_end: string | null;
    reported_on: string | null; order_number: string | null; placement_id: number | null;
  }>(
    `SELECT a.amount, r.period_start, r.period_end, r.reported_on,
            p.order_number, a.placement_id
       FROM consignment_wire_allocations a
       LEFT JOIN consignment_reports r ON r.id = a.report_id
       LEFT JOIN consignment_placements p ON p.id = a.placement_id
      WHERE a.wire_id = ?
      ORDER BY a.id`,
    [wireId]
  );

  const appliedTo = applied.map((a) => {
    if (a.period_start) return { label: `Settlement ${dateRange(a.period_start, a.period_end)}`, amount: Number(a.amount) };
    if (a.reported_on) return { label: `Settlement reported ${fmtYmd(a.reported_on)}`, amount: Number(a.amount) };
    if (a.order_number) return { label: `Deal ${a.order_number}`, amount: Number(a.amount) };
    if (a.placement_id) return { label: `Deal ${a.placement_id}`, amount: Number(a.amount) };
    return { label: "Unallocated", amount: Number(a.amount) };
  });

  const amount = Number(w.amount);
  const allocated = appliedTo.reduce((a, x) => a + x.amount, 0);
  /* Floored at zero and rounded to cents: a rounding tail of a fraction of a
     penny is not something to print on a receipt as money left over. */
  const unapplied = Math.max(0, Math.round((amount - allocated) * 100) / 100);

  return {
    ok: true,
    receipt: {
      number: receiptNumber(w.id),
      company: await companyDetails(w.warehouse_id),
      receivedBy: {
        entity: w.entity_name,
        bank: w.bank_name,
        hint: w.account_hint,
      },
      payer: { name: w.payer ?? "—", legalName: w.payer_legal },
      amount,
      receivedOn: String(w.wired_on).slice(0, 10),
      method: isWireMethod(w.method) ? w.method : null,
      confirmationNo: w.confirmation_no,
      memo: w.note,
      appliedTo,
      unapplied,
      issuedOn: today,
    },
  };
}

/* ------------------------------------------------------------- in words ----
 * The amount spelled out, which is what makes a receipt a receipt.
 *
 * It is on every official receipt for the same reason cheques carry it: a digit
 * can be altered after the fact and a sentence cannot, so the two together say
 * the figure twice and disagree loudly if anybody edits one. Ours is a PDF
 * nobody is going to doctor, and it is still the thing that makes the document
 * read as a real receipt to whoever it is sent to.
 * ------------------------------------------------------------------------ */

const ONES = [
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
  "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen",
  "seventeen", "eighteen", "nineteen",
];
const TENS = [
  "", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety",
];

function under1000(n: number): string {
  if (n < 20) return ONES[n];
  if (n < 100) {
    const t = TENS[Math.floor(n / 10)];
    return n % 10 ? `${t}-${ONES[n % 10]}` : t;
  }
  const rest = n % 100;
  return `${ONES[Math.floor(n / 100)]} hundred${rest ? ` ${under1000(rest)}` : ""}`;
}

/**
 * `6543.00` -> `Six thousand five hundred forty-three and 00/100 dollars`.
 *
 * The cents are written as a fraction rather than in words, which is the
 * convention and is also the only form that cannot be read as another dollar.
 */
export function amountInWords(amount: number): string {
  const safe = Number.isFinite(amount) && amount > 0 ? amount : 0;
  /* Rounded to cents first. Working from the float would let 6543.005 print
     "three" dollars and "01/100", which are two different roundings of one
     number. */
  const cents = Math.round(safe * 100);
  const whole = Math.floor(cents / 100);
  const part = cents % 100;

  const groups: [number, string][] = [
    [1_000_000_000, "billion"], [1_000_000, "million"], [1_000, "thousand"],
  ];
  let left = whole;
  const said: string[] = [];
  for (const [size, name] of groups) {
    if (left >= size) {
      said.push(`${under1000(Math.floor(left / size))} ${name}`);
      left %= size;
    }
  }
  if (left > 0 || said.length === 0) said.push(under1000(left));

  const words = said.join(" ");
  return `${words.charAt(0).toUpperCase()}${words.slice(1)} and ${String(part).padStart(2, "0")}/100 dollars`;
}
