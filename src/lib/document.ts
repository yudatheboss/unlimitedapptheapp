import { db } from "./db";
import type { Buyer, CompanyDetails, DealKind } from "./types";

/**
 * The document a client deal produces.
 *
 * Two shapes from one set of facts. A **sale** is priced per unit and totals to
 * money owed. A **consignment** hands the machines over to be sold on, so it
 * carries quantities and the split, and deliberately no per-unit price — the
 * price is not known yet, which is the whole nature of consignment. Printing a
 * price column of dashes would suggest one exists.
 *
 * Built as HTML rather than a PDF library: it prints to PDF from the browser,
 * which is how the sample was made, and it stays readable and editable by
 * somebody who is not a developer.
 */

export interface DocLine {
  item: string;
  model: string;
  qty: number;
  unitPrice: number | null;
}

export interface DocInput {
  kind: DealKind;
  orderNumber: string;
  date: string;
  client: Pick<Buyer, "name" | "address_line1" | "address_line2" | "city" | "region" | "postal_code">;
  company: CompanyDetails;
  lines: DocLine[];
  splitPct: number | null;
  note: string | null;
  /**
   * Shipping the CLIENT is paying, billed to them on this document.
   *
   * Null when we paid it. That is not a formatting choice: freight we paid is
   * our cost, not something the client owes, so putting it here would invoice
   * them for our own expense. It is booked as an ordinary expense against the
   * sale instead and never appears on their paperwork.
   *
   * It was absent entirely until 25 Aug 2026, so an invoice billed the machines
   * and nothing else while the client had agreed to pay the freight — the
   * document was short by exactly that amount. The reasoning that put it there
   * ("not our money, never an expense") is right about our books and says
   * nothing about what the client owes.
   */
  shipping: number | null;
}

/**
 * Our own details, as printed at the top of a document.
 *
 * **The name is the company's; the address is the dock's.** An invoice says
 * where the goods came from, and they came from a building — so passing the
 * building the sale was made in gets that building's address. There is still
 * exactly one company name, kept as a single settings row, because two copies of
 * one name is two names that will disagree.
 *
 * A building with a blank address falls back to the `company_*` settings rather
 * than printing nothing. That is what makes this safe to ship before anybody has
 * filled New York in: an unfilled site prints exactly what it printed before.
 *
 * `warehouseId` is optional so the Settings page can ask for the company-wide
 * fallback without naming a building.
 */
export async function companyDetails(warehouseId?: number | null): Promise<CompanyDetails> {
  const conn = await db();
  const rows = await conn.all<{ key: string; value: string }>(
    "SELECT key, value FROM settings WHERE key LIKE 'company_%'"
  );
  const g = (k: string, d = "") => rows.find((r) => r.key === k)?.value ?? d;

  let w: { address1: string | null; address2: string | null; city: string | null;
           region: string | null; postal: string | null } | undefined;
  if (warehouseId) {
    w = await conn.get(
      "SELECT address1, address2, city, region, postal FROM warehouses WHERE id = ?",
      [warehouseId]
    );
  }
  /* A blank line falls back on its own, not as a block: a site that has typed a
     street but no ZIP should print its street, not silently revert the whole
     address to the other building's. */
  const pick = (v: string | null | undefined, fallback: string) =>
    v != null && v.trim() !== "" ? v : fallback;

  return {
    name: g("company_name", "Unlimited Appliances Corp"),
    address1: pick(w?.address1, g("company_address1", "26444 CR-33")),
    address2: pick(w?.address2, g("company_address2", "")),
    city: pick(w?.city, g("company_city", "Groveland")),
    region: pick(w?.region, g("company_region", "FL")),
    postal: pick(w?.postal, g("company_postal", "34736")),
  };
}

const esc = (s: string) =>
  s.replace(/[&<>"]/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[m]!));
const money = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD" });

/** Address lines, with the blanks left out rather than printed empty. */
function addressLines(a: {
  address_line1?: string | null; address_line2?: string | null;
  city?: string | null; region?: string | null; postal_code?: string | null;
}): string[] {
  const cityLine = [a.city, [a.region, a.postal_code].filter(Boolean).join(" ")]
    .filter(Boolean).join(", ");
  return [a.address_line1, a.address_line2, cityLine].filter(Boolean).map(String);
}

export function renderDocument(d: DocInput): string {
  const consignment = d.kind === "consignment";
  const title = consignment ? "Sale &amp; Profit-Share Agreement" : "Invoice";
  const partyLabel = consignment ? "SALES PARTNER" : "BILL TO";
  const totalQty = d.lines.reduce((a, l) => a + l.qty, 0);
  const totalMoney = d.lines.reduce((a, l) => a + (l.unitPrice ?? 0) * l.qty, 0);
  const split = d.splitPct ?? 50;

  const head = [
    `<div class="party"><div class="lab">SUPPLIER</div><div class="nm">${esc(d.company.name)}</div>` +
      addressLines({
        address_line1: d.company.address1, address_line2: d.company.address2,
        city: d.company.city, region: d.company.region, postal_code: d.company.postal,
      }).map((l) => `<div>${esc(l)}</div>`).join("") + `</div>`,
    `<div class="party"><div class="lab">${partyLabel}</div><div class="nm">${esc(d.client.name)}</div>` +
      addressLines(d.client).map((l) => `<div>${esc(l)}</div>`).join("") + `</div>`,
  ].join("");

  const cols = consignment
    ? `<th class="n">#</th><th>Item</th><th class="q">Qty</th>`
    : `<th class="n">#</th><th>Item</th><th class="q">Qty</th><th class="q">Unit</th><th class="q">Amount</th>`;

  const rows = d.lines.map((l, i) => consignment
    ? `<tr><td class="n">${i + 1}</td><td>${esc(l.item)}</td><td class="q">${l.qty}</td></tr>`
    : `<tr><td class="n">${i + 1}</td><td>${esc(l.item)}</td><td class="q">${l.qty}</td>` +
      `<td class="q">${l.unitPrice != null ? money(l.unitPrice) : "—"}</td>` +
      `<td class="q">${money((l.unitPrice ?? 0) * l.qty)}</td></tr>`
  ).join("");

  const totalRow = consignment
    ? `<tr class="tot"><td colspan="2">TOTAL</td><td class="q">${totalQty}</td></tr>`
    : `<tr class="tot"><td colspan="2">TOTAL</td><td class="q">${totalQty}</td><td></td><td class="q">${money(totalMoney)}</td></tr>`;

  const footer = consignment
    ? `<p class="terms"><b>${split}/${100 - split} split.</b> All proceeds from the sale are split ` +
      `${split === 50 ? "fifty-fifty (50%)" : `${split}/${100 - split}`} between ` +
      `${esc(d.company.name)} and ${esc(d.client.name)}.</p>`
    : "";

  const note = d.note ? `<p class="terms">${esc(d.note)}</p>` : "";

  return `<!doctype html><html><head><meta charset="utf-8">
<title>${esc(d.orderNumber || title)}</title>
<style>
  @page { size: letter; margin: 22mm 18mm; }
  body { font: 11pt/1.45 -apple-system, "Segoe UI", Roboto, sans-serif; color:#1c2430; margin:0; }
  h1 { font-size: 27pt; color:#1f3b63; margin:0; letter-spacing:-.5pt; }
  .sub { color:#7b8794; font-size:12pt; margin:2pt 0 20pt; }
  .party { margin-bottom: 13pt; }
  .lab { color:#1f3b63; font-size:8.5pt; font-weight:800; letter-spacing:.08em; }
  .nm { font-weight:700; }
  .party div:not(.lab):not(.nm) { color:#5b6672; font-size:10pt; }
  .meta { margin:12pt 0 4pt; font-size:10pt; }
  table { width:100%; border-collapse:collapse; margin-top:12pt; }
  caption { background:#1f3b63; color:#fff; font-weight:700; text-align:left;
            padding:7pt 10pt; font-size:11pt; }
  th { background:#1f3b63; color:#fff; text-align:left; padding:6pt 10pt; font-size:9.5pt; }
  td { padding:6pt 10pt; border-bottom:1px solid #e3e8ee; font-size:10pt; }
  tr:nth-child(even) td { background:#f4f7fa; }
  .n { width:26pt; } .q { text-align:right; white-space:nowrap; }
  .tot td { font-weight:800; background:#e8eef5 !important; border-bottom:0; }
  .terms { margin-top:20pt; font-size:10pt; color:#3a4552; }
  .terms b { color:#1c2430; }
</style></head><body>
<h1>${esc(d.company.name)}</h1>
<div class="sub">${title}</div>
${head}
<div class="meta"><b>Date:</b> ${esc(d.date)}</div>
<table>
  <caption>${esc(d.orderNumber)}${d.orderNumber && d.date ? "  —  " : ""}${esc(d.date)}</caption>
  <thead><tr>${cols}</tr></thead>
  <tbody>${rows}${totalRow}</tbody>
</table>
${footer}${note}
</body></html>`;
}
