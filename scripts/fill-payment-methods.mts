/**
 * One-off: record how each of the first thirteen payments arrived, and which
 * account it landed in.
 *
 * **Every value here was read off the payer's own bank confirmation**, which is
 * already filed against the payment in `consignment_files`. Nothing is inferred
 * from a filename: eight of the thirteen proofs are named "Wire Payment" and
 * three of those are ACH transfers.
 *
 * What the documents say:
 *
 * - Payments 1-8 (10 Jun - 20 Jul) are Bank of America WIRE TRANSFER RECEIPTs
 *   to Unlimited Appliances Corp, Wells Fargo Bank NA, account ...5064.
 * - Payments 9-11 (28 Jul, 11 Aug, 17 Aug) are "Your ACH transfer is
 *   submitted", same recipient and same Wells Fargo account. These were read as
 *   "Bank of America P2P pushes" from the letterhead; the letterhead is the
 *   SENDER's bank. KEMAZ sends from Bank of America.
 * - Payments 12-13 (25 Aug, 31 Aug) are "Your payment is sent" from KEMAZ
 *   CHECKING 9987 to TORCH12 CORP ...5719, both at Bank of America, so an
 *   internal transfer with no routing number on the document. Which of online
 *   or mobile is the owner's own statement of his BofA activity log; the proofs
 *   do not distinguish the two.
 *
 * Run once. Re-running is harmless: it sets the same values.
 *
 *   node --experimental-strip-types --import ./scripts/ts-resolve.mjs \
 *     scripts/fill-payment-methods.mts
 */

import fs from "node:fs";
import { db, nowIso } from "../src/lib/db.ts";

/* Every wire, and what its own proof says. Keyed by confirmation number as
   well as id so a mismatch stops the run: an id that has moved under us would
   otherwise write the wrong method onto the wrong payment. */
const PLAN: { id: number; conf: string; method: string; account: "wf" | "torch12" }[] = [
  { id: 1, conf: "TZ2J53AER", method: "wire", account: "wf" },
  { id: 2, conf: "T8PDNB7WG", method: "wire", account: "wf" },
  { id: 3, conf: "TAZAMY684", method: "wire", account: "wf" },
  { id: 4, conf: "TX6SHCFJJ", method: "wire", account: "wf" },
  { id: 5, conf: "TMNTDL2AP", method: "wire", account: "wf" },
  { id: 6, conf: "T4CHSN8R8", method: "wire", account: "wf" },
  { id: 7, conf: "TS7GGJLKQ", method: "wire", account: "wf" },
  { id: 8, conf: "TLYKVK4ZY", method: "wire", account: "wf" },
  { id: 9, conf: "xmx2t02gw", method: "ach", account: "wf" },
  { id: 10, conf: "x1o79uovt", method: "ach", account: "wf" },
  { id: 11, conf: "xltf32fw1", method: "ach", account: "wf" },
  { id: 12, conf: "ielrl2yxl", method: "online_transfer", account: "torch12" },
  { id: 13, conf: "mfl2q0js4", method: "mobile_transfer", account: "torch12" },
];

const ACCOUNTS = {
  wf: {
    entity_name: "Unlimited Appliances Corp",
    bank_name: "Wells Fargo Bank, N.A.",
    account_hint: "5064",
    notes: "Checking. Named on every wire and ACH confirmation as the recipient account.",
  },
  torch12: {
    entity_name: "Torch12 Corp",
    bank_name: "Bank of America",
    account_hint: "5719",
    notes: "Received the 25 Aug and 31 Aug transfers from KEMAZ CHECKING 9987.",
  },
};

const conn = await db();

/* The backup taken before this run. Every field NOT being written is asserted
   byte-identical against it afterwards, which is the check that matters: a
   figure that moved without being named here is the failure mode. */
const backupPath = `${process.env.HOME}/UnlimitedAppBackups/deletions/2026-09-02-consignment-wires-before-method-account.json`;
const before = JSON.parse(fs.readFileSync(backupPath, "utf8")) as Record<string, unknown>[];
if (before.length !== 13) throw new Error(`expected 13 wires in the backup, found ${before.length}`);

await conn.tx(async (c) => {
  for (const key of ["wf", "torch12"] as const) {
    const a = ACCOUNTS[key];
    const existing = await c.get<{ id: number }>(
      `SELECT id FROM consignment_deposit_accounts
        WHERE LOWER(TRIM(entity_name)) = LOWER(TRIM(?))
          AND LOWER(TRIM(COALESCE(account_hint,''))) = LOWER(TRIM(?))`,
      [a.entity_name, a.account_hint]
    );
    if (!existing) {
      await c.run(
        `INSERT INTO consignment_deposit_accounts
           (entity_name, bank_name, account_hint, notes, active, created_by, created_at)
         VALUES (?, ?, ?, ?, 1, 1, ?)`,
        [a.entity_name, a.bank_name, a.account_hint, a.notes, nowIso()]
      );
    }
  }
});

const ids: Record<string, number> = {};
for (const key of ["wf", "torch12"] as const) {
  const a = ACCOUNTS[key];
  const row = await conn.get<{ id: number }>(
    `SELECT id FROM consignment_deposit_accounts
      WHERE LOWER(TRIM(entity_name)) = LOWER(TRIM(?))
        AND LOWER(TRIM(COALESCE(account_hint,''))) = LOWER(TRIM(?))`,
    [a.entity_name, a.account_hint]
  );
  if (!row?.id) throw new Error(`deposit account missing after insert: ${a.entity_name}`);
  ids[key] = row.id;
}
console.log("deposit accounts:", ids);

let written = 0;
await conn.tx(async (c) => {
  for (const p of PLAN) {
    /* The confirmation number has to match, or this is not the payment the
       document was read against. */
    const row = await c.get<{ id: number; confirmation_no: string | null }>(
      "SELECT id, confirmation_no FROM consignment_wires WHERE id = ? AND direction = 'in'",
      [p.id]
    );
    if (!row) throw new Error(`payment ${p.id} not found`);
    if ((row.confirmation_no ?? "").trim() !== p.conf) {
      throw new Error(
        `payment ${p.id} confirmation is "${row.confirmation_no}", expected "${p.conf}" — refusing`
      );
    }
    const r = await c.run(
      "UPDATE consignment_wires SET method = ?, deposit_account_id = ? WHERE id = ? AND direction = 'in'",
      [p.method, ids[p.account], p.id]
    );
    written += r.changes ?? 1;
  }
  if (written !== 13) throw new Error(`expected 13 updates, made ${written} — rolling back`);
});
console.log("payments updated:", written);

/* Nothing but the two new columns may have moved. */
const after = await conn.all<Record<string, unknown>>("SELECT * FROM consignment_wires ORDER BY id");
const untouched = ["id", "seller_id", "provider_id", "direction", "amount", "wired_on",
  "confirmation_no", "note", "warehouse_id", "created_by", "created_at"];
let drift = 0;
for (const b of before) {
  const a = after.find((x) => Number(x.id) === Number(b.id));
  if (!a) { console.log("MISSING after:", b.id); drift++; continue; }
  for (const k of untouched) {
    if (String(a[k] ?? "") !== String(b[k] ?? "")) {
      console.log(`DRIFT wire ${b.id}.${k}: ${JSON.stringify(b[k])} -> ${JSON.stringify(a[k])}`);
      drift++;
    }
  }
}
console.log(drift === 0 ? "no drift: every other field is byte-identical to the backup" : `DRIFT: ${drift}`);
console.log("\nfinal state:");
for (const a of after) {
  console.log(`  ${String(a.id).padStart(2)} ${String(a.wired_on).slice(0,10)} ${String(a.confirmation_no).padEnd(10)} ${String(a.method).padEnd(16)} acct ${a.deposit_account_id}`);
}
process.exit(drift === 0 ? 0 : 1);
