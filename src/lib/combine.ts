/**
 * Adding up two buildings without pretending they are one.
 *
 * The combined dashboard runs the ordinary, warehouse-scoped queries once per
 * building and merges the results here. Nothing reads across buildings in SQL,
 * so the separation rule in `AGENTS.md` is untouched: each figure is still
 * produced by a query that names exactly one warehouse.
 *
 * **Counts add. Averages do not.** Florida testing 400 machines and New York
 * testing 3 is not "the average of two averages" — that would weight three
 * machines as heavily as four hundred. `paceByStage` already returns the sample
 * count behind each average, so the combined figure is the true weighted mean
 * rather than a plausible-looking wrong number.
 */

/** Sum every key of two stage-count maps. */
export function addStages(rows: Record<string, number>[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) for (const [k, v] of Object.entries(r)) out[k] = (out[k] ?? 0) + Number(v);
  return out;
}

type Pace = {
  repairMs: number; cleanMs: number; shipMs: number;
  samples: { repair: number; clean: number; ship: number };
};

/**
 * Weighted mean per stage, using each building's own sample count.
 *
 * A building with no samples contributes nothing rather than contributing a
 * NaN, which would poison the total.
 */
export function addPace(rows: Pace[]): Pace {
  const key = [["repairMs", "repair"], ["cleanMs", "clean"], ["shipMs", "ship"]] as const;
  const out: Pace = {
    repairMs: NaN, cleanMs: NaN, shipMs: NaN,
    samples: { repair: 0, clean: 0, ship: 0 },
  };
  for (const [ms, sample] of key) {
    let weighted = 0;
    let n = 0;
    for (const r of rows) {
      const count = r.samples[sample];
      const avg = r[ms];
      if (!count || !isFinite(avg)) continue;
      weighted += avg * count;
      n += count;
    }
    out[ms] = n ? weighted / n : NaN;
    out.samples[sample] = n;
  }
  return out;
}

type Point = { label: string; day?: string };

/**
 * Add two chart series bucket by bucket.
 *
 * Both are built from the same range, so they have the same buckets in the same
 * order. Matched on the bucket's own label rather than on position, because a
 * building with no activity in an hour can produce a shorter array, and adding
 * by index would then quietly shift one building's afternoon onto the other's
 * morning.
 */
export function addSeries<T extends Point>(all: T[][]): T[] {
  const byLabel = new Map<string, T>();
  const order: string[] = [];
  for (const series of all) {
    for (const p of series) {
      const k = String(p.label);
      if (!byLabel.has(k)) {
        byLabel.set(k, { ...p });
        order.push(k);
      } else {
        const cur = byLabel.get(k)! as unknown as Record<string, unknown>;
        for (const [field, v] of Object.entries(p)) {
          if (typeof v === "number") cur[field] = (Number(cur[field]) || 0) + v;
        }
      }
    }
  }
  return order.map((k) => byLabel.get(k)!);
}

/** Sum the per-disposition counts the losses tiles read. */
export function addDispositions<T extends Record<string, { units: number }>>(rows: T[]): T {
  const out = {} as Record<string, { units: number }>;
  for (const r of rows) {
    for (const [k, v] of Object.entries(r)) {
      out[k] = { ...v, units: (out[k]?.units ?? 0) + Number(v.units) };
    }
  }
  return out as T;
}
