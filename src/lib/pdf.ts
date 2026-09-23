import PDFDocument from "pdfkit";
import type { DocInput } from "./document";
import { fmtYmd } from "./format";
import { amountInWords, type ReceiptInput } from "./receipt";
import { methodClause } from "./wire-method";

/**
 * The client document as a real PDF.
 *
 * It used to be served as HTML on the reasoning that the browser prints it. That
 * was wrong twice over: an invoice is a file somebody keeps, mails and files, and
 * "open this page and print it yourself" is not that; and an HTML page rendered
 * on a phone looks nothing like the sample it was modelled on.
 *
 * Drawn with pdfkit rather than a headless browser because this runs serverless —
 * a browser is 300MB and a cold start nobody wants on a click.
 */

const NAVY = "#1f3b63";
const INK = "#1c2430";
const MUTED = "#5b6672";
const RULE = "#e3e8ee";
const BAND = "#f4f7fa";
const TOTAL_BG = "#e8eef5";

const money = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD" });

function addressLines(a: {
  address_line1?: string | null; address_line2?: string | null;
  city?: string | null; region?: string | null; postal_code?: string | null;
}): string[] {
  const cityLine = [a.city, [a.region, a.postal_code].filter(Boolean).join(" ")]
    .filter(Boolean).join(", ");
  return [a.address_line1, a.address_line2, cityLine].filter(Boolean).map(String);
}

export function buildPdf(d: DocInput): Promise<Buffer> {
  const consignment = d.kind === "consignment";
  const doc = new PDFDocument({ size: "LETTER", margin: 54 });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((res) => doc.on("end", () => res(Buffer.concat(chunks))));

  const L = doc.page.margins.left;
  const R = doc.page.width - doc.page.margins.right;
  const W = R - L;

  doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(26).text(d.company.name, L, 54);
  doc.fillColor("#7b8794").font("Helvetica").fontSize(12)
     .text(consignment ? "Sale & Profit-Share Agreement" : "Invoice");
  doc.moveDown(1.2);

  /* Both parties side by side. Two columns rather than stacked because the
     sample is, and because an invoice is read by glancing, not by scrolling. */
  const partyTop = doc.y;
  const colW = W / 2 - 10;
  const party = (x: number, label: string, name: string, lines: string[]) => {
    doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(8).text(label, x, partyTop, { width: colW });
    doc.fillColor(INK).font("Helvetica-Bold").fontSize(11).text(name, x, doc.y + 1, { width: colW });
    doc.fillColor(MUTED).font("Helvetica").fontSize(9.5);
    for (const l of lines) doc.text(l, x, doc.y, { width: colW });
    return doc.y;
  };
  const yA = party(L, "SUPPLIER", d.company.name, addressLines({
    address_line1: d.company.address1, address_line2: d.company.address2,
    city: d.company.city, region: d.company.region, postal_code: d.company.postal,
  }));
  const yB = party(L + colW + 20, consignment ? "SALES PARTNER" : "BILL TO",
    d.client.name, addressLines(d.client));
  doc.y = Math.max(yA, yB) + 14;

  doc.fillColor(INK).font("Helvetica-Bold").fontSize(9.5).text("Date: ", L, doc.y, { continued: true })
     .font("Helvetica").text(d.date);
  doc.moveDown(0.9);

  /* Column geometry. The item column takes what is left after the numeric ones,
     so a 90-character catalog name wraps inside its own cell instead of pushing
     the quantity off the page — which is exactly how the HTML version broke. */
  const numW = consignment ? [46, 60] : [46, 52, 74, 82];
  const itemW = W - numW.reduce((a, b) => a + b, 0);
  const xs: number[] = [L, L + numW[0]];
  xs.push(xs[1] + itemW);
  for (let i = 1; i < numW.length - 0; i++) if (xs.length < numW.length + 1) xs.push(xs[xs.length - 1] + numW[i]);

  const cols = consignment
    ? [{ w: numW[0], t: "#", a: "left" as const }, { w: itemW, t: "Item", a: "left" as const },
       { w: numW[1], t: "Qty", a: "right" as const }]
    : [{ w: numW[0], t: "#", a: "left" as const }, { w: itemW, t: "Item", a: "left" as const },
       { w: numW[1], t: "Qty", a: "right" as const }, { w: numW[2], t: "Unit", a: "right" as const },
       { w: numW[3], t: "Amount", a: "right" as const }];

  const caption = [d.orderNumber, d.date].filter(Boolean).join("   —   ");
  doc.rect(L, doc.y, W, 22).fill(NAVY);
  doc.fillColor("#fff").font("Helvetica-Bold").fontSize(10.5)
     .text(caption, L + 9, doc.y + 6.5, { width: W - 18 });
  doc.y += 22;

  const header = doc.y;
  doc.rect(L, header, W, 19).fill(NAVY);
  let cx = L;
  doc.fillColor("#fff").font("Helvetica-Bold").fontSize(8.5);
  for (const c of cols) {
    doc.text(c.t, cx + 8, header + 5.5, { width: c.w - 16, align: c.a });
    cx += c.w;
  }
  doc.y = header + 19;

  const row = (cells: string[], i: number, bold = false, bg?: string) => {
    doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(9.5);
    /* Measure first: the tallest cell decides the row, so a wrapped name gets
       the height it needs and the numbers stay on its first line. */
    let h = 0;
    cx = L;
    cols.forEach((c, k) => {
      h = Math.max(h, doc.heightOfString(cells[k] ?? "", { width: c.w - 16 }));
      cx += c.w;
    });
    h = Math.max(h + 10, 22);
    if (doc.y + h > doc.page.height - doc.page.margins.bottom) { doc.addPage(); doc.y = 54; }
    const top = doc.y;
    if (bg) doc.rect(L, top, W, h).fill(bg);
    else if (i % 2 === 1) doc.rect(L, top, W, h).fill(BAND);
    cx = L;
    doc.fillColor(INK);
    cols.forEach((c, k) => {
      doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(9.5)
         .text(cells[k] ?? "", cx + 8, top + 5, { width: c.w - 16, align: c.a });
      cx += c.w;
    });
    doc.y = top + h;
    doc.moveTo(L, doc.y).lineTo(R, doc.y).lineWidth(0.5).strokeColor(RULE).stroke();
  };

  d.lines.forEach((l, i) => {
    row(consignment
      ? [String(i + 1), l.item, String(l.qty)]
      : [String(i + 1), l.item, String(l.qty),
         l.unitPrice != null ? money(l.unitPrice) : "—",
         money((l.unitPrice ?? 0) * l.qty)], i);
  });

  const totQty = d.lines.reduce((a, l) => a + l.qty, 0);
  const goods = d.lines.reduce((a, l) => a + (l.unitPrice ?? 0) * l.qty, 0);
  /* Shipping the client agreed to pay, billed as its own row and counted in the
     total — which is what a total is. It carries no quantity and no unit price
     because it is a charge, not a machine; the columns are left empty rather
     than filled with a 1 that would read as one unit of something.

     Freight WE paid never reaches here (it is null), so this row simply does not
     appear on a sale where the client owes nothing for shipping. */
  const shipping = consignment ? 0 : Number(d.shipping ?? 0);
  if (shipping > 0) {
    row(["", "Shipping", "", "", money(shipping)], d.lines.length);
  }
  const totMoney = goods + shipping;
  row(consignment
    ? ["", "TOTAL", String(totQty)]
    : ["", "TOTAL", String(totQty), "", money(totMoney)], 0, true, TOTAL_BG);

  doc.moveDown(1.4);
  if (consignment) {
    const split = d.splitPct ?? 50;
    doc.fillColor(INK).font("Helvetica-Bold").fontSize(9.5)
       .text(`${split}/${100 - split} split.`, L, doc.y, { continued: true });
    doc.fillColor("#3a4552").font("Helvetica").text(
      ` All proceeds from the sale are split ${split === 50 ? "fifty-fifty (50%)" : `${split}/${100 - split}`}` +
      ` between ${d.company.name} and ${d.client.name}.`,
      { width: W }
    );
  }
  if (d.note) {
    doc.moveDown(0.6);
    doc.fillColor("#3a4552").font("Helvetica").fontSize(9.5).text(d.note, L, doc.y, { width: W });
  }

  doc.end();
  return done;
}

export type ManifestPallet = {
  /** What is written on the pallet: "1", "10", "3 of 12". */
  label: string;
  /** One entry per kind of thing on it. */
  items: { what: string; qty: number }[];
};

export type ManifestInput = {
  orderNumber: string;
  date: string;
  company: DocInput["company"];
  client: DocInput["client"];
  pallets: ManifestPallet[];
  /** Things that shipped on no pallet at all: cartons of pods on the truck
      floor, a loose case. Listed after the pallets with no pallet number, and
      in the total, and not in the pallet count. Owner, 17 Sep 2026: *"add line
      item for pods, just don't palletize it."* */
  loose?: { what: string; qty: number }[];
  note?: string | null;
};

/**
 * The pallet manifest.
 *
 * **The invoice says what was sold. This says which pallet it is on**, which is
 * the question asked at a loading dock and nowhere else. Same letterhead and
 * same table as the invoice on purpose: it travels with it, to the same
 * counterparty, and paperwork that looked like it came from somewhere else is
 * paperwork somebody queries.
 *
 * **No money anywhere.** A manifest is checked by whoever is unloading, and a
 * price on it is both none of their business and a number nobody wants read
 * aloud in a warehouse. It carries counts and nothing else.
 */
export function buildManifestPdf(m: ManifestInput): Promise<Buffer> {
  const doc = new PDFDocument({ size: "LETTER", margin: 54 });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((res) => doc.on("end", () => res(Buffer.concat(chunks))));

  const L = doc.page.margins.left;
  const R = doc.page.width - doc.page.margins.right;
  const W = R - L;

  doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(26).text(m.company.name, L, 54);
  doc.fillColor("#7b8794").font("Helvetica").fontSize(12).text("Pallet Manifest");
  doc.moveDown(1.2);

  const partyTop = doc.y;
  const colW = W / 2 - 10;
  const party = (x: number, label: string, name: string, lines: string[]) => {
    doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(8).text(label, x, partyTop, { width: colW });
    doc.fillColor(INK).font("Helvetica-Bold").fontSize(11).text(name, x, doc.y + 1, { width: colW });
    doc.fillColor(MUTED).font("Helvetica").fontSize(9.5);
    for (const l of lines) doc.text(l, x, doc.y, { width: colW });
    return doc.y;
  };
  const yA = party(L, "SHIPPED BY", m.company.name, addressLines({
    address_line1: m.company.address1, address_line2: m.company.address2,
    city: m.company.city, region: m.company.region, postal_code: m.company.postal,
  }));
  const yB = party(L + colW + 20, "SHIPPED TO", m.client.name, addressLines(m.client));
  doc.y = Math.max(yA, yB) + 14;

  /* Both captions on one baseline and both values on the next. Positions are
     taken once and reused: reading `doc.y` again after writing moves it, which
     is what printed the word DATE through the middle of the date. */
  const capY = doc.y;
  const valY = capY + 11;
  doc.fillColor(MUTED).font("Helvetica-Bold").fontSize(8).text("ORDER", L, capY);
  doc.fillColor(MUTED).font("Helvetica-Bold").fontSize(8).text("DATE", L + colW + 20, capY);
  doc.fillColor(INK).font("Helvetica-Bold").fontSize(11).text(m.orderNumber, L, valY);
  doc.fillColor(INK).font("Helvetica-Bold").fontSize(11).text(fmtYmd(m.date), L + colW + 20, valY);
  doc.y = valY + 22;

  const loose = m.loose ?? [];
  const looseUnits = loose.reduce((a, i) => a + i.qty, 0);
  const totalUnits = m.pallets.reduce((a, p) => a + p.items.reduce((b, i) => b + i.qty, 0), 0) + looseUnits;
  doc.rect(L, doc.y, W, 22).fill(NAVY);
  doc.fillColor("#fff").font("Helvetica-Bold").fontSize(10.5)
     .text(`${m.pallets.length} pallets${loose.length ? " + loose" : ""} · ${totalUnits.toLocaleString("en-US")} units`,
           L + 9, doc.y + 6.5, { width: W - 18 });
  doc.y += 22;

  const cols = [
    { t: "PALLET", w: 70, a: "left" as const },
    { t: "CONTENTS", w: W - 70 - 80, a: "left" as const },
    { t: "UNITS", w: 80, a: "right" as const },
  ];
  const header = doc.y;
  doc.rect(L, header, W, 19).fill(NAVY);
  let cx = L;
  doc.fillColor("#fff").font("Helvetica-Bold").fontSize(8.5);
  for (const c of cols) {
    doc.text(c.t, cx + 8, header + 5.5, { width: c.w - 16, align: c.a });
    cx += c.w;
  }
  doc.y = header + 19;

  const row = (cells: string[], i: number, bold = false, bg?: string) => {
    doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(9.5);
    let h = 0;
    cols.forEach((c, k) => {
      h = Math.max(h, doc.heightOfString(cells[k] ?? "", { width: c.w - 16 }));
    });
    h = Math.max(h + 10, 22);
    if (doc.y + h > doc.page.height - doc.page.margins.bottom) { doc.addPage(); doc.y = 54; }
    const top = doc.y;
    if (bg) doc.rect(L, top, W, h).fill(bg);
    else if (i % 2 === 1) doc.rect(L, top, W, h).fill(BAND);
    cx = L;
    doc.fillColor(INK);
    cols.forEach((c, k) => {
      doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(9.5)
         .text(cells[k] ?? "", cx + 8, top + 5, { width: c.w - 16, align: c.a });
      cx += c.w;
    });
    doc.y = top + h;
    doc.moveTo(L, doc.y).lineTo(R, doc.y).lineWidth(0.5).strokeColor(RULE).stroke();
  };

  m.pallets.forEach((p, i) => {
    /* A mixed pallet lists each thing on its own line inside the one row, so
       the pallet stays one thing to find and its contents stay countable. */
    const contents = p.items.map((it) => `${it.qty.toLocaleString("en-US")} × ${it.what}`).join("\n");
    const units = p.items.reduce((a, it) => a + it.qty, 0);
    row([p.label, contents, units.toLocaleString("en-US")], i);
  });
  /* Each loose thing on its own row with no pallet number, so whoever unloads
     knows to look for it on the floor rather than on a skid. */
  loose.forEach((it, i) => {
    row(["—", `${it.qty.toLocaleString("en-US")} × ${it.what}`, it.qty.toLocaleString("en-US")], m.pallets.length + i);
  });
  row(["", "TOTAL", totalUnits.toLocaleString("en-US")], 0, true, TOTAL_BG);

  if (m.note) {
    doc.moveDown(1.2);
    doc.fillColor("#3a4552").font("Helvetica").fontSize(9.5).text(m.note, L, doc.y, { width: W });
  }

  doc.moveDown(1.4);
  doc.fillColor(MUTED).font("Helvetica").fontSize(8.5)
     .text("Counts are as loaded. Check against this sheet on arrival and report any difference before the pallets are broken down.",
           L, doc.y, { width: W });

  doc.end();
  return done;
}

/**
 * The receipt for money that arrived.
 *
 * **Same letterhead as the invoice on purpose.** It goes to the same
 * counterparty from the same company, and a document that looked like it came
 * from somewhere else would be the one thing a receipt cannot afford to be. So
 * it shares this file, the palette above and the two-column party block, and
 * differs where it has to: no line items, because a payment has none, and one
 * amount stated twice — as a figure and in words.
 *
 * **Nothing here is a constant that should have been a fact.** The first
 * version printed "received by wire" and named our own company as the receiver
 * on every payment; both were words typed into the template, and both were
 * wrong on real payments. Every clause below is either read from the record or
 * left off. See `src/lib/receipt.ts` for the review that produced that rule.
 */
export function buildReceiptPdf(r: ReceiptInput): Promise<Buffer> {
  const doc = new PDFDocument({ size: "LETTER", margin: 54 });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((res) => doc.on("end", () => res(Buffer.concat(chunks))));

  const L = doc.page.margins.left;
  const R = doc.page.width - doc.page.margins.right;
  const W = R - L;

  doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(26).text(r.company.name, L, 54);
  doc.fillColor("#7b8794").font("Helvetica").fontSize(12).text("Receipt for Payment");
  doc.moveDown(1.2);

  const partyTop = doc.y;
  const colW = W / 2 - 10;
  const party = (x: number, label: string, name: string, lines: string[]) => {
    doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(8).text(label, x, partyTop, { width: colW });
    doc.fillColor(INK).font("Helvetica-Bold").fontSize(11).text(name, x, doc.y + 1, { width: colW });
    doc.fillColor(MUTED).font("Helvetica").fontSize(9.5);
    for (const l of lines) doc.text(l, x, doc.y, { width: colW });
    return doc.y;
  };

  /* Received-from on the left, because the question this document answers is
     whose money it was. The legal name goes underneath when it differs: the
     bank statement says KEMAZ GROUP INC and we say VIPLiquidations, and a
     receipt carrying only one of those cannot be tied to the other. */
  const payerLines: string[] = [];
  if (r.payer.legalName && r.payer.legalName.trim() &&
      r.payer.legalName.trim().toLowerCase() !== r.payer.name.trim().toLowerCase()) {
    payerLines.push(r.payer.legalName.trim());
  }
  const yA = party(L, "RECEIVED FROM", r.payer.name, payerLines);

  /* **"Deposited to", not "received by".** The account the money reached is a
     fact we can check against a statement; who "received" it is a claim about a
     legal entity, and the old template made that claim about our own company on
     every payment while two of them landed in another company's account.
     Naming the destination says the checkable thing and asserts nothing on
     anybody else's behalf. The acknowledgement below is then made by the
     company issuing the document, which is the only party whose words these
     are. */
  const intoLines = [
    r.receivedBy.bank,
    r.receivedBy.hint ? `Account ending ${r.receivedBy.hint}` : null,
  ].filter(Boolean) as string[];
  /* **Cash kept, not banked.** An account with no bank and no number is a
     company holding cash, and "deposited to" would claim a deposit that never
     happened. The entity is still the one a person chose on the payment, so
     "received by" here names what the record holds and nothing more. */
  const heldAsCash = !r.receivedBy.bank && !r.receivedBy.hint;
  const yB = party(L + colW + 20, heldAsCash ? "RECEIVED BY" : "DEPOSITED TO", r.receivedBy.entity, intoLines);
  doc.y = Math.max(yA, yB) + 16;

  /* The facts that identify this payment, as labelled rows rather than a table.
     Their confirmation number is the join between this receipt and the proof
     they sent us, so it is printed whether or not anybody asks. */
  const received = fmtYmd(r.receivedOn);
  const facts: [string, string][] = [
    ["Receipt no.", r.number],
    ["Date received", received],
  ];
  const method = methodClause(r.method);
  if (method) facts.push(["Method", method.replace(/^by /, "").replace(/^in /, "")]);
  if (r.confirmationNo) facts.push(["Bank confirmation", r.confirmationNo]);
  if (r.memo) facts.push(["Payer's reference", r.memo]);

  doc.fontSize(9.5);
  for (const [k, v] of facts) {
    const top = doc.y;
    doc.fillColor(MUTED).font("Helvetica").text(k, L, top, { width: 120 });
    doc.fillColor(INK).font("Helvetica-Bold").text(v, L + 128, top, { width: W - 128 });
    doc.y = Math.max(doc.y, top) + 4;
  }

  doc.moveDown(0.8);

  /* The amount, in a band, because it is the only thing on the page somebody is
     looking for. */
  const bandTop = doc.y;
  doc.rect(L, bandTop, W, 40).fill(TOTAL_BG);
  doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(9)
     .text("AMOUNT RECEIVED", L + 12, bandTop + 9, { width: W - 24 });
  doc.fillColor(INK).font("Helvetica-Bold").fontSize(17)
     .text(money(r.amount), L + 12, bandTop + 19, { width: W - 24, align: "right" });
  doc.y = bandTop + 40;

  doc.moveDown(0.7);
  doc.fillColor(MUTED).font("Helvetica-Oblique").fontSize(9.5)
     .text(amountInWords(r.amount), L, doc.y, { width: W });

  /* **What the payment covers.** The question somebody pulling up an old
     receipt is usually asking, and it was missing entirely. Read from the
     allocations recorded when the payment was entered, so it is our own
     statement of what it settles rather than a reading of the payer's memo. */
  if (r.appliedTo.length > 0) {
    doc.moveDown(1);
    doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(9).text("APPLIED TO", L, doc.y, { width: W });
    doc.moveDown(0.35);
    for (const a of r.appliedTo) {
      const top = doc.y;
      doc.fillColor(INK).font("Helvetica").fontSize(9.5).text(a.label, L, top, { width: W - 110 });
      doc.fillColor(INK).font("Helvetica-Bold").fontSize(9.5)
         .text(money(a.amount), R - 100, top, { width: 100, align: "right" });
      doc.y = Math.max(doc.y, top) + 3;
    }
    if (r.unapplied > 0) {
      const top = doc.y;
      doc.fillColor(MUTED).font("Helvetica").fontSize(9.5)
         .text("Not yet applied to a settlement", L, top, { width: W - 110 });
      doc.fillColor(MUTED).font("Helvetica-Bold").fontSize(9.5)
         .text(money(r.unapplied), R - 100, top, { width: 100, align: "right" });
      doc.y = Math.max(doc.y, top) + 3;
    }
  }

  doc.moveDown(1.2);
  doc.moveTo(L, doc.y).lineTo(R, doc.y).lineWidth(0.5).strokeColor(RULE).stroke();
  doc.moveDown(0.8);

  /* The acknowledgement, made by the company issuing the document. It states
     the rail when the record knows it and names the destination account, so
     every clause is something that can be checked against a bank statement.
     With no method recorded the sentence simply does not claim one. */
  const into = [
    r.receivedBy.entity,
    r.receivedBy.bank ? `at ${r.receivedBy.bank}` : null,
    r.receivedBy.hint ? `(ending ${r.receivedBy.hint})` : null,
  ].filter(Boolean).join(" ");
  doc.fillColor(INK).font("Helvetica").fontSize(9.5).text(
    `${r.company.name} confirms that the sum above was received from ${r.payer.name}` +
    `${method ? ` ${method}` : ""} on ${received}, ` +
    (heldAsCash ? `by ${into}. ` : `deposited to the account of ${into}. `) +
    "Received with thanks.",
    L, doc.y, { width: W }
  );
  doc.moveDown(0.5);
  /* What it is not. A receipt arriving unannounced beside a book of invoices
     gets paid twice by somebody not reading carefully. */
  doc.fillColor(MUTED).font("Helvetica").fontSize(8.5).text(
    "This is a receipt for funds already received. It is not an invoice and no payment is due on it.",
    L, doc.y, { width: W }
  );

  /* **Issued, and when.** Separate from the date received on purpose: these went
     out two months after some of the money landed, and a single date would have
     implied otherwise.

     **Nobody is named.** This was a signature block carrying whoever clicked,
     which printed the login "Yehuda67" on paperwork going to another company.
     The document is issued by the company and says so; a person's name adds
     nothing a counterparty can check and made two prints of one receipt differ
     for no reason. */
  doc.moveDown(1.1);
  doc.fillColor(MUTED).font("Helvetica").fontSize(8.5)
     .text(`Issued ${fmtYmd(r.issuedOn)} by ${r.company.name}`, L, doc.y, { width: W });

  doc.end();
  return done;
}

/* ------------------------------------------------------------ the hours ----
 * Owner, 11 Sep 2026: *"A simple PDF with the names, the hours, and then maybe
 * a little bit of a longer breakdown by day."*
 *
 * Two parts, in that order. The first page answers the payroll question in one
 * table: each person and their hours for the week. What follows is the working:
 * every day, every shift, in and out, so a number on page one can be checked
 * against the presses that made it. No pay on it: hours are the fact the reader
 * recorded, and the wage is a separate thing the page already shows.
 */

export type HoursDay = {
  day: string;
  hours: number;
  open: boolean;
  sessions: { in: string; out: string | null; hours: number }[];
};

export type HoursRow = {
  name: string;
  role: string;
  hours: number;
  openDays: number;
  days: HoursDay[];
  /** What they did, already in words: "41 cleaned · 12 shipped". Empty is honest. */
  did: string;
};

export type HoursInput = {
  company: string;
  weekStart: string;
  weekEnd: string;
  generatedAt: string;
  rows: HoursRow[];
  /** PINs that punched but belong to nobody. Said on the paper, not hidden. */
  unclaimed: { pin: string; punches: number }[];
};

const hhmm = (iso: string) => iso.slice(11, 16);
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const dayName = (ymd: string) => DAYS[new Date(`${ymd}T12:00:00Z`).getUTCDay()];

export function buildHoursPdf(h: HoursInput): Promise<Buffer> {
  const doc = new PDFDocument({ size: "LETTER", margin: 54 });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((res) => doc.on("end", () => res(Buffer.concat(chunks))));

  const L = doc.page.margins.left;
  const R = doc.page.width - doc.page.margins.right;
  const W = R - L;
  const bottom = () => doc.page.height - doc.page.margins.bottom;
  const need = (px: number) => { if (doc.y + px > bottom()) { doc.addPage(); doc.y = 54; } };

  doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(26).text(h.company, L, 54);
  doc.fillColor("#7b8794").font("Helvetica").fontSize(12).text("Hours for the week");
  doc.moveDown(0.6);
  doc.fillColor(INK).font("Helvetica-Bold").fontSize(11)
     .text(`${fmtYmd(h.weekStart)} to ${fmtYmd(h.weekEnd)}`);
  doc.fillColor(MUTED).font("Helvetica").fontSize(9)
     .text(`Exported ${h.generatedAt}. Hours count from a clock-in to a clock-out. A day with a clock-in and no clock-out counts as zero and is marked.`);
  doc.moveDown(1);

  const total = h.rows.reduce((a, r) => a + r.hours, 0);
  doc.rect(L, doc.y, W, 22).fill(NAVY);
  doc.fillColor("#fff").font("Helvetica-Bold").fontSize(10.5)
     .text(`${h.rows.length} people · ${total.toFixed(2)} hours`, L + 9, doc.y + 6.5, { width: W - 18 });
  doc.y += 22;

  /* Page one: the answer. */
  /* The work sits beside the name, in words, because a person does different
     things on different days and a column per station would be mostly blank.
     Owner, 11 Sep 2026: *"Next to everyone's name, what they did."* */
  const cols = [
    { t: "NAME", w: 150, a: "left" as const },
    { t: "WHAT THEY DID", w: W - 150 - 50 - 90 - 70, a: "left" as const },
    { t: "DAYS", w: 50, a: "right" as const },
    { t: "NO CLOCK-OUT", w: 90, a: "right" as const },
    { t: "HOURS", w: 70, a: "right" as const },
  ];
  const header = (c: typeof cols) => {
    const top = doc.y;
    doc.rect(L, top, W, 19).fill(NAVY);
    let x = L;
    doc.fillColor("#fff").font("Helvetica-Bold").fontSize(8.5);
    for (const col of c) { doc.text(col.t, x + 8, top + 5.5, { width: col.w - 16, align: col.a }); x += col.w; }
    doc.y = top + 19;
  };
  const row = (c: typeof cols, cells: string[], i: number, bold = false, bg?: string) => {
    doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(9.5);
    let hgt = 0;
    c.forEach((col, k) => { hgt = Math.max(hgt, doc.heightOfString(cells[k] ?? "", { width: col.w - 16 })); });
    hgt = Math.max(hgt + 10, 22);
    need(hgt);
    const top = doc.y;
    if (bg) doc.rect(L, top, W, hgt).fill(bg);
    else if (i % 2 === 1) doc.rect(L, top, W, hgt).fill(BAND);
    let x = L;
    doc.fillColor(INK);
    c.forEach((col, k) => {
      doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(9.5)
         .text(cells[k] ?? "", x + 8, top + 5, { width: col.w - 16, align: col.a });
      x += col.w;
    });
    doc.y = top + hgt;
  };

  header(cols);
  h.rows.forEach((r, i) => {
    const worked = r.days.filter((d) => d.hours > 0 || d.open).length;
    row(cols, [r.name, r.did, String(worked), r.openDays > 0 ? String(r.openDays) : "", r.hours.toFixed(2)], i);
  });
  row(cols, ["Total", "", "", "", total.toFixed(2)], 0, true, TOTAL_BG);

  if (h.unclaimed.length > 0) {
    doc.moveDown(0.8);
    doc.fillColor("#9a3412").font("Helvetica-Bold").fontSize(9)
       .text("Punches on PINs that belong to nobody yet", L, doc.y, { width: W });
    doc.fillColor(MUTED).font("Helvetica").fontSize(9)
       .text(h.unclaimed.map((u) => `PIN ${u.pin}: ${u.punches} presses`).join("   ·   "), L, doc.y, { width: W });
  }

  /* The working: each person, each day, each shift. */
  const dcols = [
    { t: "DAY", w: 110, a: "left" as const },
    { t: "IN", w: 70, a: "left" as const },
    { t: "OUT", w: 70, a: "left" as const },
    { t: "SHIFT", w: 80, a: "right" as const },
    { t: "DAY TOTAL", w: W - 110 - 70 - 70 - 80, a: "right" as const },
  ];
  for (const r of h.rows) {
    if (r.days.length === 0) continue;
    need(80);
    doc.moveDown(1.2);
    doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(12).text(r.name, L, doc.y);
    doc.fillColor(MUTED).font("Helvetica").fontSize(9)
       .text(`${r.hours.toFixed(2)} hours this week${r.did ? ` · ${r.did}` : ""}`, L, doc.y);
    doc.moveDown(0.4);
    header(dcols);
    let i = 0;
    /* Oldest first. The screen lists newest first because that is what
       somebody checking today wants; a week on paper reads Sunday to Friday. */
    for (const d of [...r.days].sort((a, b) => a.day.localeCompare(b.day))) {
      const label = `${dayName(d.day)} ${fmtYmd(d.day)}`;
      if (d.sessions.length === 0) {
        row(dcols, [label, "", "", "", "0.00"], i++);
        continue;
      }
      d.sessions.forEach((s, k) => {
        row(dcols, [
          k === 0 ? label : "",
          hhmm(s.in),
          s.out ? hhmm(s.out) : "no clock-out",
          s.out ? s.hours.toFixed(2) : "",
          k === d.sessions.length - 1 ? (d.open ? `${d.hours.toFixed(2)} (no clock-out)` : d.hours.toFixed(2)) : "",
        ], i++);
      });
    }
  }

  doc.end();
  return done;
}
