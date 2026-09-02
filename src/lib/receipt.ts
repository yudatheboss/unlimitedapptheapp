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
 * Owner, 2 Sep 2026: *"she sends me a proof of funds, I upload it to the
 * payments tab, and then I want to generate and store a sort of file that I can
 * send to him which says hey, thank you, we received the funds."*
 *
 * **It is a lens on the payment, not a second record of it.** Every fact on the
 * receipt is already on the `consignment_wires` row: the amount, the day, their
 * confirmation number, their memo, who paid, which building. So there is nothing
 * to store and nothing to keep in step — it is rendered from that row on the way
 * out, the same way a page is. `AGENTS.md` rules out storing a figure that can
 * be derived, and every figure here can be.
 *
 * That holds because a wire row does not change. An invoice is stored (see
 * `sale-document.ts`) because it quotes a client address and prices that do
 * change, and paperwork somebody holds must not silently rewrite itself. A wire
 * is an amount that arrived on a day; correct it and the receipt *should*
 * follow, because the earlier one was wrong.
 *
 * **The receipt number is derived too**, from the payment's own id, so it is the
 * same number every time it is produced and two prints of one receipt can never
 * disagree.
 *
 * scope-ok: one payment, found by id, and its own seller. The caller has already
 * passed the finance guard.
 */

import { db } from "./db";
import { companyDetails } from "./document";
import type { CompanyDetails } from "./types";

export type ReceiptInput = {
  /** `R-000123`, from the payment's id. Stable across every render. */
  number: string;
  /** Who received it, and the dock whose address prints. */
  company: CompanyDetails;
  /** Who paid. */
  payer: { name: string };
  amount: number;
  /** The day the money landed, YYYY-MM-DD. */
  receivedOn: string;
  /** Their bank's confirmation number, when they gave one. */
  confirmationNo: string | null;
  /** Their memo, verbatim. It is usually the period the money covers. */
  memo: string | null;
};

/** `R-` and the payment's id, padded so a list of them sorts and aligns. */
export function receiptNumber(wireId: number): string {
  return `R-${String(wireId).padStart(6, "0")}`;
}

/**
 * The facts for one payment's receipt, or null when there is no such payment.
 *
 * Incoming only. An outgoing wire is us paying somebody, and the receipt for
 * that is theirs to issue, not ours.
 */
export async function receiptFor(wireId: number): Promise<ReceiptInput | null> {
  const conn = await db();
  const w = await conn.get<{
    id: number; amount: number; wired_on: string; confirmation_no: string | null;
    note: string | null; warehouse_id: number; payer: string | null;
  }>(
    `SELECT w.id, w.amount, w.wired_on, w.confirmation_no, w.note, w.warehouse_id,
            b.name AS payer
       FROM consignment_wires w
       LEFT JOIN buyers b ON b.id = w.seller_id
      WHERE w.id = ? AND w.direction = 'in'`,
    [wireId]
  );
  if (!w) return null;

  return {
    number: receiptNumber(w.id),
    company: await companyDetails(w.warehouse_id),
    payer: { name: w.payer ?? "—" },
    amount: Number(w.amount),
    receivedOn: String(w.wired_on).slice(0, 10),
    confirmationNo: w.confirmation_no,
    memo: w.note,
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
