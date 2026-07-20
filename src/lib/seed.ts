import { db, nowIso, type Conn } from "./db";
import { hashPassword } from "./auth";

/**
 * HARD SAFETY RULE: demo data may only ever exist in the local SQLite dev
 * database. When DATABASE_URL is set (production Supabase), seeding and
 * purging refuse to run — at the server, not just in the UI.
 */
export function demoAllowed(): boolean {
  return !process.env.DATABASE_URL;
}

function assertDemoAllowed() {
  if (!demoAllowed()) {
    throw new Error("Demo data is disabled on the production database.");
  }
}

/**
 * Demo data so every page is viewable locally: employees, catalog, sources,
 * units, three weeks of realistic scan history, a buyer, expenses, returns.
 * Everything is flagged is_demo so it can be purged in one click.
 */

const DEMO_MODELS = [
  { model: "SMB5000A", name: "Specialista", profit: 22, ship: 12, skip: 0 },
  { model: "SMB6000", name: "Maestro", profit: 28, ship: 14, skip: 0 },
  { model: "VN300", name: "Nespresso Vertuo", profit: 15, ship: 8, skip: 1 },
  { model: "BES870XL", name: "Barista Express", profit: 35, ship: 15, skip: 0 },
  { model: "EC685M", name: "Dedica", profit: 12, ship: 7, skip: 1 },
];

const DEMO_WORKERS = [
  { username: "domingo", name: "Domingo Reyes", station: "tester", wage: 17, language: "es" },
  { username: "brenda", name: "Brenda Alvarez", station: "cleaner", wage: 15, language: "es" },
  { username: "marcos", name: "Marcos Silva", station: "fulfiller", wage: 16, language: "en" },
  { username: "luisa", name: "Luisa Ortega", station: "returns", wage: 16, language: "es" },
];

function iso(d: Date): string {
  return d.toISOString();
}

export async function isDemoSeeded(): Promise<boolean> {
  const conn = await db();
  const row = await conn.get<{ value: string }>("SELECT value FROM settings WHERE key = 'demo_seeded'");
  return row?.value === "1";
}

export async function purgeDemoData() {
  assertDemoAllowed();
  const conn = await db();
  await conn.tx(async (c) => {
    const demoEmployees = await c.all<{ id: number }>("SELECT id FROM employees WHERE is_demo = 1");
    const demoSources = await c.all<{ id: number }>("SELECT id FROM sources WHERE is_demo = 1");
    const empIds = demoEmployees.map((e) => e.id);
    const srcIds = demoSources.map((s) => s.id);
    const inEmp = empIds.length ? `(${empIds.join(",")})` : "(-1)";
    const inSrc = srcIds.length ? `(${srcIds.join(",")})` : "(-1)";
    const stmts = [
      `DELETE FROM scans WHERE employee_id IN ${inEmp}
        OR serial IN (SELECT serial FROM units WHERE source_id IN ${inSrc})`,
      `DELETE FROM bulk_moves WHERE performed_by IN ${inEmp}
        OR buyer_id IN (SELECT id FROM buyers WHERE is_demo = 1)`,
      `DELETE FROM units WHERE source_id IN ${inSrc}`,
      `DELETE FROM sessions WHERE employee_id IN ${inEmp}`,
      `DELETE FROM expenses WHERE is_demo = 1`,
      `DELETE FROM buyers WHERE is_demo = 1`,
      `DELETE FROM sources WHERE is_demo = 1`,
      `DELETE FROM employees WHERE is_demo = 1`,
      `DELETE FROM catalog WHERE is_demo = 1
        AND model_number NOT IN (SELECT DISTINCT model_number FROM units)`,
      `DELETE FROM settings WHERE key = 'demo_seeded'`,
    ];
    for (const s of stmts) await c.run(s);
  });
}

async function insertId(c: Conn, sql: string, params: unknown[]): Promise<number> {
  const row = await c.get<{ id: number }>(sql + " RETURNING id", params);
  return Number(row!.id);
}

export async function seedDemoData() {
  assertDemoAllowed();
  if (await isDemoSeeded()) return;
  const conn = await db();

  await conn.tx(async (c) => {
    // Catalog
    for (const m of DEMO_MODELS) {
      await c.run(
        `INSERT INTO catalog (model_number, item_name, avg_net_profit, avg_shipping_cost, skip_testing, is_demo)
         VALUES (?, ?, ?, ?, ?, 1) ON CONFLICT (model_number) DO NOTHING`,
        [m.model, m.name, m.profit, m.ship, m.skip]
      );
    }

    // Workers
    const pw = hashPassword("demo123");
    const workerIds: Record<string, number> = {};
    for (const w of DEMO_WORKERS) {
      workerIds[w.station] = await insertId(
        c,
        `INSERT INTO employees (name, email, phone, username, password_hash, role, station, language, hourly_wage, is_demo, created_at)
         VALUES (?, ?, ?, ?, ?, 'worker', ?, ?, ?, 1, ?)`,
        [w.name, `${w.username}@example.com`, "555-0100", w.username, pw, w.station, w.language, w.wage, nowIso()]
      );
    }
    const adminRow = await c.get<{ id: number }>(
      "SELECT id FROM employees WHERE role='admin' ORDER BY id LIMIT 1"
    );
    const adminId = Number(adminRow!.id);

    // Sources
    const mkSource = (name: string, track: string) =>
      insertId(c, "INSERT INTO sources (name, track, is_demo, created_at) VALUES (?, ?, 1, ?)", [
        name, track, nowIso(),
      ]);
    const warehouseId = await mkSource("Warehouse Inventory", "main");
    const ship1Id = await mkSource("Shipment 1", "main");
    const ship2Id = await mkSource("Shipment 2", "main");
    const returnsSrcId = await mkSource("Returns Intake", "returns");

    // Buyer
    const buyerId = await insertId(
      c,
      "INSERT INTO buyers (name, notes, is_demo, created_at) VALUES ('Miami Wholesale LLC', '12-pallet buyer', 1, ?)",
      [nowIso()]
    );

    // Expenses
    const today = new Date();
    const firstOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);
    const addExpense = (desc: string, amount: number, date: string) =>
      c.run(
        "INSERT INTO expenses (description, amount, date, entered_by, is_demo, created_at) VALUES (?, ?, ?, ?, 1, ?)",
        [desc, amount, date, adminId, nowIso()]
      );
    await addExpense("Warehouse rent", 3000, firstOfMonth.toISOString().slice(0, 10));
    await addExpense("Utilities", 420, firstOfMonth.toISOString().slice(0, 10));
    await addExpense("Packing supplies", 260, new Date(Date.now() - 5 * 86400000).toISOString().slice(0, 10));

    const insUnit = (serial: string, model: string, sourceId: number, track: string, state: string, untestedAt: string | null, createdAt: string) =>
      c.run(
        `INSERT INTO units (serial, model_number, source_id, track, state, untested_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [serial, model, sourceId, track, state, untestedAt, createdAt]
      );
    const insScan = (serial: string, model: string, empId: number, at: string, from: string, to: string, reasonId: number | null, msg: string) =>
      c.run(
        `INSERT INTO scans (serial, model_number, employee_id, scanned_at, from_state, to_state, trash_reason_id, accepted, message)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
        [serial, model, empId, at, from, to, reasonId, msg]
      );
    const reasons = await c.all<{ id: number }>("SELECT id FROM trash_reasons");

    const CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    const suffix = () =>
      Array.from({ length: 4 }, () => CHARS[Math.floor(Math.random() * CHARS.length)]).join("");

    // A worker's scan moment on a given day: 7:30-12:00 or 13:00-16:00 (lunch gap shows on the graph)
    const workMoment = (daysAgo: number) => {
      const d = new Date();
      d.setDate(d.getDate() - daysAgo);
      const morning = Math.random() < 0.55;
      const startMin = morning ? 450 : 780; // 7:30 / 13:00
      const endMin = morning ? 720 : 960; // 12:00 / 16:00
      d.setHours(0, Math.floor(startMin + Math.random() * (endMin - startMin)), Math.floor(Math.random() * 60), 0);
      if (d > new Date()) d.setTime(Date.now() - 60000);
      return d;
    };

    const sources = [
      { id: warehouseId, prefix: "WH", perModel: 30 },
      { id: ship1Id, prefix: "S1", perModel: 25 },
      { id: ship2Id, prefix: "S2", perModel: 20 },
    ];

    for (const src of sources) {
      for (const m of DEMO_MODELS) {
        for (let i = 1; i <= src.perModel; i++) {
          const serial = `${src.prefix}-${m.model}-${String(i).padStart(4, "0")}-${suffix()}`;
          // Age of the unit: warehouse oldest, shipment 2 newest
          const baseAge = src.id === warehouseId ? 20 : src.id === ship1Id ? 14 : 7;
          const untestedDay = baseAge - Math.floor(Math.random() * 3);
          const untestedAt = new Date();
          untestedAt.setDate(untestedAt.getDate() - untestedDay);
          untestedAt.setHours(8, 0, 0, 0);

          // Decide the unit's journey
          const roll = Math.random();
          // 55% fulfilled, 12% cleaned, 8% repaired, 7% trash, 15% untested, 3% still labeled
          let journey: "full" | "cleaned" | "repaired" | "trash" | "untested" | "labeled";
          if (roll < 0.55) journey = "full";
          else if (roll < 0.67) journey = "cleaned";
          else if (roll < 0.75) journey = "repaired";
          else if (roll < 0.82) journey = "trash";
          else if (roll < 0.97) journey = "untested";
          else journey = "labeled";

          if (journey === "labeled") {
            await insUnit(serial, m.model, src.id, "main", "LABELED", null, iso(untestedAt));
            continue;
          }

          const skip = m.skip === 1;
          let state = "UNTESTED";
          const events: { emp: number; from: string; to: string; day: number; reason?: number }[] = [];
          const d1 = Math.max(0, untestedDay - 1 - Math.floor(Math.random() * 2)); // test day
          const d2 = Math.max(0, d1 - 1); // clean day
          const d3 = Math.max(0, d2 - 1); // pack day

          if (journey === "trash") {
            events.push({
              emp: workerIds["tester"], from: "UNTESTED", to: "TRASH", day: d1,
              reason: reasons[Math.floor(Math.random() * reasons.length)].id,
            });
            state = "TRASH";
          } else if (journey !== "untested") {
            if (!skip) {
              events.push({ emp: workerIds["tester"], from: "UNTESTED", to: "REPAIRED", day: d1 });
              state = "REPAIRED";
            }
            if (journey === "cleaned" || journey === "full") {
              events.push({ emp: workerIds["cleaner"], from: skip ? "UNTESTED" : "REPAIRED", to: "CLEANED", day: d2 });
              state = "CLEANED";
            }
            if (journey === "full") {
              events.push({ emp: workerIds["fulfiller"], from: "CLEANED", to: "FULFILLED", day: d3 });
              state = "FULFILLED";
            }
            if (journey === "repaired" && skip) state = "UNTESTED"; // skip-models have no repair stage
          }

          await insUnit(serial, m.model, src.id, "main", state, iso(untestedAt), iso(untestedAt));
          for (const ev of events) {
            const t = workMoment(ev.day);
            await insScan(serial, m.model, ev.emp, iso(t), ev.from, ev.to, ev.reason ?? null, `${m.name}: ${ev.from} → ${ev.to}`);
          }
        }
      }
    }

    // Bulk move 40 cleaned Vertuos to the buyer
    const cleanedUnits = await c.all<{ serial: string }>(
      "SELECT serial FROM units WHERE state='CLEANED' AND model_number='VN300' LIMIT 40"
    );
    for (const u of cleanedUnits) {
      await c.run("UPDATE units SET state='BUYER', buyer_id=? WHERE serial=?", [buyerId, u.serial]);
      const t = workMoment(3);
      await insScan(u.serial, "VN300", adminId, iso(t), "CLEANED", "BUYER", null, "Bulk move to buyer");
    }
    if (cleanedUnits.length) {
      await c.run(
        "INSERT INTO bulk_moves (buyer_id, model_number, quantity, performed_by, performed_at) VALUES (?, 'VN300', ?, ?, ?)",
        [buyerId, cleanedUnits.length, adminId, nowIso()]
      );
    }

    // Returns: 12 units on the returns track worked by Luisa
    for (let i = 1; i <= 12; i++) {
      const m = DEMO_MODELS[i % DEMO_MODELS.length];
      const serial = `RT-${m.model}-${String(i).padStart(4, "0")}-${suffix()}`;
      const untestedAt = new Date();
      untestedAt.setDate(untestedAt.getDate() - (6 - (i % 5)));
      untestedAt.setHours(9, 0, 0, 0);
      const stagesDone = i % 4; // 0 untested, 1 repaired, 2 cleaned, 3 fulfilled
      const skip = m.skip === 1;
      let state = "UNTESTED";
      const events: { from: string; to: string; day: number }[] = [];
      const day = Math.max(0, 5 - (i % 5));
      if (stagesDone >= 1 && !skip) { events.push({ from: "UNTESTED", to: "REPAIRED", day }); state = "REPAIRED"; }
      if (stagesDone >= 2) { events.push({ from: skip ? "UNTESTED" : "REPAIRED", to: "CLEANED", day: Math.max(0, day - 1) }); state = "CLEANED"; }
      if (stagesDone >= 3) { events.push({ from: "CLEANED", to: "FULFILLED", day: Math.max(0, day - 2) }); state = "FULFILLED"; }
      await insUnit(serial, m.model, returnsSrcId, "returns", state, iso(untestedAt), iso(untestedAt));
      for (const ev of events) {
        const t = workMoment(ev.day);
        await insScan(serial, m.model, workerIds["returns"], iso(t), ev.from, ev.to, null, `${m.name} (returns): ${ev.from} → ${ev.to}`);
      }
    }

    await c.run(
      "INSERT INTO settings (key, value) VALUES ('demo_seeded', '1') ON CONFLICT (key) DO UPDATE SET value = '1'"
    );
  });
}
