import PDFDocument from "pdfkit";
import type { DocInput } from "./document";
import { fmtYmd } from "./format";
import { amountInWords, type ReceiptInput } from "./receipt";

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
 * Why not the invoice builder: `DocInput` is a table of goods with a total
 * underneath. A receipt is one number and the facts identifying it. Forcing it
 * through the table would print an empty grid and a column of dashes.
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
  /* Received-from on the left, us on the right. The payer leads because the
     question this document answers is whose money it was. */
  const yA = party(L, "RECEIVED FROM", r.payer.name, []);
  const yB = party(L + colW + 20, "RECEIVED BY", r.company.name, addressLines({
    address_line1: r.company.address1, address_line2: r.company.address2,
    city: r.company.city, region: r.company.region, postal_code: r.company.postal,
  }));
  doc.y = Math.max(yA, yB) + 16;

  /* The facts that identify this payment, as labelled rows rather than a table.
     Their confirmation number is the join between this receipt and the proof
     they sent us, so it is printed whether or not anybody asks. */
  /* Written the way a person writes a date. "2026-07-20" is a database value,
     and this document is read by somebody at the other company. */
  const received = fmtYmd(r.receivedOn);
  const facts: [string, string][] = [
    ["Receipt no.", r.number],
    ["Date received", received],
  ];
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

  doc.moveDown(1.2);
  doc.moveTo(L, doc.y).lineTo(R, doc.y).lineWidth(0.5).strokeColor(RULE).stroke();
  doc.moveDown(0.8);

  doc.fillColor(INK).font("Helvetica").fontSize(9.5).text(
    `${r.company.name} acknowledges receipt of the sum above from ${r.payer.name}, ` +
    `received by wire on ${received}. Received with thanks.`,
    L, doc.y, { width: W }
  );
  doc.moveDown(0.5);
  /* What it is not. A receipt arriving unannounced beside a book of invoices
     gets paid twice by somebody not reading carefully. */
  doc.fillColor(MUTED).font("Helvetica").fontSize(8.5).text(
    "This is a receipt for funds already received. It is not an invoice and no payment is due on it.",
    L, doc.y, { width: W }
  );

  doc.end();
  return done;
}
