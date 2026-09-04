/* scope-ok: the finance page is the owner's whole-business view and is meant
   to sum both buildings. Per-building costs are read through the scoped calls in
   metrics.ts. */
import { db } from "@/lib/db";
import { clockedHoursByDay } from "@/lib/timeclock";
import { dailyMoney } from "@/lib/amazon-money";
import { BUSINESS_START } from "@/lib/business";

/**
 * Every line on the finance page, day by day — including the ones Amazon does
 * not know about.
 *
 * `dailyMoney` covers what Amazon booked. Profit is that *minus payroll and
 * expenses, plus what we sold to clients directly*, so a profit graph cannot be
 * drawn from Amazon's data alone. This module is the join.
 *
 * Everything is bucketed on the **day the customer ordered**, the single basis
 * the whole page uses, and payroll/expenses on the day they were incurred. That
 * is the honest pairing: the wages paid on a Tuesday are what Tuesday cost.
 *
 * Postgres only, like everything that reads the `amazon` schema.
 */

export interface FinanceDay {
  day: string;
  sold: number;
  fees: number;
  refunds: number;
  payroll: number;
  expenses: number;
  clients: number;
  /** Amazon's net for the day, before our own costs. */
  net: number;
  /** The bottom line: net + client sales − payroll − expenses. */
  profit: number;
}

/** Eastern, to match `dayKey` and so a 9pm scan counts as that evening. */
const ET_DAY = (col: string) => `((${col})::timestamptz AT TIME ZONE 'America/New_York')::date`;

export async function financeSeries(start: string, end: string): Promise<FinanceDay[]> {
  const conn = await db();
  const from = start < BUSINESS_START ? BUSINESS_START : start;
  const money = await dailyMoney(from, end);

  /* **Piece pay from the scans, hours from the reader.** The hourly half used
     to be the gap between a worker's first and last scan of the day, which
     counts lunch as work and misses the hour before the first machine. Since
     4 Sep 2026 there is a fingerprint terminal and `clockedHoursByDay` is the
     one place either page gets hours from — Finance and Team reporting
     different wages for the same week is one number too many.

     Summed per day, never across days: a person's Monday and Tuesday are two
     separate shifts, and a rate change between them must land on the right one. */
  const piece = await conn.all<{ d: string; total: number }>(
    `SELECT ${ET_DAY("s.scanned_at")}::text AS d,
            SUM(COALESCE(e.per_machine, 0)) AS total
       FROM scans s
       JOIN employees e ON e.id = s.employee_id
      WHERE s.accepted = 1 AND s.bookkeeping = 0 AND e.role IN ('worker','manager')
        AND s.to_state IN ('REPAIRED','CLEANED','NEW','FULFILLED')
        AND s.scanned_at >= ? AND s.scanned_at < ?
      GROUP BY 1`,
    [from, end]
  );

  const wageByPin = new Map<string, number>(
    (
      await conn.all<{ device_pin: string; hourly_wage: number }>(
        `SELECT device_pin, hourly_wage FROM employees
          WHERE device_pin IS NOT NULL AND role IN ('worker','manager')`
      )
    ).map((r) => [String(r.device_pin), Number(r.hourly_wage ?? 0)])
  );
  const clocked = await clockedHoursByDay(0, from, end);
  const hourlyByDay = new Map<string, number>();
  for (const [key, hours] of clocked) {
    const [pin, day] = key.split("|");
    hourlyByDay.set(day, (hourlyByDay.get(day) ?? 0) + hours * (wageByPin.get(pin) ?? 0));
  }

  const pay = [...new Set([...piece.map((p) => p.d), ...hourlyByDay.keys()])].map((d) => ({
    d,
    total: (piece.find((p) => p.d === d)?.total ?? 0) + (hourlyByDay.get(d) ?? 0),
  }));

  const exp = await conn.all<{ d: string; total: number }>(
    `SELECT date AS d, SUM(amount) AS total FROM expenses
      WHERE date >= ? AND date <= ? GROUP BY 1`,
    [from.slice(0, 10), end.slice(0, 10)]
  );

  const cli = await conn.all<{ d: string; total: number }>(
    `SELECT ${ET_DAY("performed_at")}::text AS d, SUM(quantity * sale_price) AS total
       FROM bulk_moves WHERE performed_at >= ? AND performed_at < ? GROUP BY 1`,
    [from, end]
  );

  /* Postgres hands a `date` column back as a JS Date, and `String(date)` is
     "Sat Aug 01 2026 …" — slicing that gives "Sat Aug 0", which becomes an
     Invalid Date on the axis and silently forks one day into two buckets. Every
     query above casts to text; this is the belt to that pair of braces. */
  const key = (v: unknown): string =>
    v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
  const index = new Map<string, FinanceDay>();
  const at = (raw: unknown): FinanceDay => {
    const day = key(raw);
    let row = index.get(day);
    if (!row) {
      row = { day, sold: 0, fees: 0, refunds: 0, payroll: 0, expenses: 0, clients: 0, net: 0, profit: 0 };
      index.set(day, row);
    }
    return row;
  };

  for (const m of money) {
    const r = at(m.day);
    r.sold = Number(m.sold);
    // Refunds and the commission credited back are one event, as on the page.
    r.refunds = Number(m.refunds) + Number(m.credits);
    r.fees = Number(m.fees);
    r.net = Number(m.net);
  }
  for (const p of pay) at(p.d).payroll = -Math.abs(Number(p.total));
  for (const e of exp) at(e.d).expenses = -Math.abs(Number(e.total));
  for (const c of cli) at(c.d).clients = Number(c.total);

  const rows = [...index.values()].sort((a, b) => a.day.localeCompare(b.day));
  for (const r of rows) r.profit = r.net + r.clients + r.payroll + r.expenses;
  return rows;
}
