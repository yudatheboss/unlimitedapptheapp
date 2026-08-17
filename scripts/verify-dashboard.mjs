/**
 * Does the database agree with the app?
 *
 * Run over windows that are FINISHED. A rolling window moves while the warehouse
 * scans, and four new machines look exactly like a defect — that happened once
 * and cost an hour of chasing a bug that was not there.
 *
 *   npx tsx scripts/verify-dashboard.mjs
 *
 * One day at a time on purpose: the old path pulls every scan row, which is the
 * slow thing being replaced, so asking it for a month takes longer than the
 * question is worth.
 */
import fs from 'fs';
for (const l of fs.readFileSync('.env.local', 'utf8').split('\n')) {
  const i = l.indexOf('='); if (i < 1 || l.startsWith('#')) continue;
  process.env[l.slice(0, i)] = l.slice(i + 1).replace(/^["']|["']$/g, '').trim();
}
const M = await import('../src/lib/metrics.ts');
const S = await import('../src/lib/dashboard-sql.ts');

const DAYS = ['2026-08-11', '2026-08-12', '2026-08-13', '2026-08-14'];
let bad = 0;

for (const day of DAYS) {
  const start = day + 'T00:00:00.000Z';
  const end = new Date(Date.parse(start) + 864e5).toISOString();
  const scans = await M.scansInRange(1, start, end);
  const [sq, sqPace, groups] = await Promise.all([
    S.stageCounts(1, start, end), S.paceByStage(1, start, end), S.scanGroups(1, start, end),
  ]);
  const js = M.itemsProcessed(scans), jsPace = M.stageAverages(scans), jsBoard = M.leaderboard(scans);
  const sqBoard = M.leaderboardFromGroups(groups);

  const problems = [];
  for (const st of ['REPAIRED', 'CLEANED', 'NEW', 'FULFILLED', 'TRASH'])
    if (js.byStage[st] !== sq[st]) problems.push(`${st} ${js.byStage[st]} vs ${sq[st]}`);
  for (const k of ['repairMs', 'cleanMs', 'shipMs']) {
    const a = jsPace[k], b = sqPace[k];
    if (!((isNaN(a) && isNaN(b)) || Math.abs(a - b) <= 1)) problems.push(`${k} ${Math.round(a)} vs ${Math.round(b)}`);
  }
  for (const st of new Set([...jsBoard.keys(), ...sqBoard.keys()])) {
    const a = (jsBoard.get(st) || []).map(r => r.name + ':' + r.units).sort().join(' ');
    const b = (sqBoard.get(st) || []).map(r => r.name + ':' + r.units).sort().join(' ');
    if (a !== b) problems.push(`board ${st}\n      app: ${a}\n      sql: ${b}`);
  }
  bad += problems.length;
  console.log('  ' + day + '  ' + String(scans.length).padStart(5) + ' scans   ' + (problems.length ? 'MISMATCH' : 'identical'));
  for (const p of problems) console.log('     ' + p);
}
console.log('\n=== ' + (bad === 0 ? 'the database agrees with the app on every figure' : bad + ' DIFFERENCES — do not ship') + ' ===');
process.exit(bad === 0 ? 0 : 1);
