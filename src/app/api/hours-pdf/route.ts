import { NextResponse } from "next/server";
import { canSeeFinance, getCurrentUser } from "@/lib/auth";
import { currentView, currentWarehouse } from "@/lib/warehouse";
import { companyDetails } from "@/lib/document";
import { buildHoursPdf } from "@/lib/pdf";
import { scanGroups } from "@/lib/dashboard-sql";
import { STATION_DID, workByEmployee } from "@/lib/metrics";
import type { Station } from "@/lib/types";
import { etDayStartOf, etToday, shiftYmd } from "@/lib/format";
import { ingestPunches, isPayrollRole, payrollWeek, timesheet, weekExportGate } from "@/lib/timeclock";

/**
 * The week's hours, as a PDF.
 *
 * Owner, 11 Sep 2026: *"For the admin and partner, a button that exports the
 * week's hours. Only available on Friday after everyone checks out."*
 *
 * **The gate is checked here, not only on the button.** A page hiding a link is
 * not a guard: a bookmarked URL reaches this route with no page involved, and
 * a timesheet exported on a Wednesday with half the team still inside it is a
 * document somebody will act on. So the same test the button runs is run again
 * before a byte is drawn, and a refusal says why in words.
 *
 * Rendered on the way out, never stored. Every figure on it is derived from
 * the punches the reader sent, so there is nothing to keep and nothing that
 * can drift from the record. Served inline so it opens in the tab.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function text(message: string, status: number) {
  return new NextResponse(message, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

export async function GET() {
  const user = await getCurrentUser();
  /* Admin and partner, and nobody else. Hours are pay, and pay is finance. */
  if (!user || !canSeeFinance(user)) return text("Not permitted.", 403);

  const here = await currentWarehouse(user);
  const view = await currentView(user);
  const scope = view.all ? 0 : here.id;

  /* Fresh, the same way the Team page reads: whatever the reader has sent
     since the last load is parsed first, so a Friday export never misses the
     last clock-out of the day. */
  await ingestPunches();

  const now = new Date();
  /* "Is anybody still on the clock" is a question about today, and the sheet
     only answers it when today is inside the window it was asked for. So the
     probe runs from the week's Sunday through today, which on a Saturday is one
     day past the Friday the export covers. */
  /* **timesheet() ends are exclusive.** It compares punched_at < end, and a
     Friday punch reads 2026-09-11T07:25, which is not less than 2026-09-11. So
     the day after the last day is what gets passed, the same way resolveRange
     hands the Team page midnight after its last selected day. The first
     version of this passed Friday itself and exported Sunday to Thursday. */
  const week = payrollWeek(now);
  const probe = await timesheet(scope, week.start, shiftYmd(etToday(now), 1));
  const gate = weekExportGate(now, probe.rows);
  if (!gate.available) return text(gate.reason ?? "Not available yet.", 409);

  const { rows, unclaimed } = await timesheet(scope, gate.start, shiftYmd(gate.end, 1));
  const company = await companyDetails(here.id);

  /* **What each person did, from the scans, under the one rule the dashboard
     uses.** Owner, 11 Sep 2026: *"Make sure it pulls from the code."* The week
     in East Coast days, converted to the instants the scans are stamped in;
     accepted moves only, bookkeeping rows excluded, QR coding not credited,
     and a scrapped machine never counted as fixed, all because scanGroups and
     stationOfScan already say so. */
  const did = workByEmployee(
    await scanGroups(
      scope,
      etDayStartOf(gate.start).toISOString(),
      etDayStartOf(shiftYmd(gate.end, 1)).toISOString()
    )
  );
  const ORDER: Station[] = ["tester", "cleaner", "fulfiller", "returns"];
  const phrase = (employeeId: number) =>
    ORDER
      .map((st) => [st, did.get(employeeId)?.[st] ?? 0] as const)
      .filter(([, n]) => n > 0)
      .map(([st, n]) => `${n.toLocaleString("en-US")} ${STATION_DID[st]}`)
      .join(" · ");

  const pdf = await buildHoursPdf({
    company: company.name,
    weekStart: gate.start,
    weekEnd: gate.end,
    generatedAt: now.toLocaleString("en-US", { timeZone: "America/New_York" }),
    /* The people paid by the hour. Principals are on the reader too and are
       deliberately not on this paper, for the same reason they are not in the
       "here now" count: they are not what a payroll sheet is about. */
    rows: rows
      .filter((r) => isPayrollRole(r.role))
      .map((r) => ({
        name: r.name,
        role: r.role,
        hours: r.hours,
        openDays: r.openDays,
        days: r.days.map((d) => ({ day: d.day, hours: d.hours, open: d.open, sessions: d.sessions })),
        did: phrase(r.employeeId),
      })),
    unclaimed,
  });

  const name = `hours-${gate.start}-to-${gate.end}.pdf`;
  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `inline; filename="${name}"`,
      "cache-control": "no-store",
    },
  });
}
