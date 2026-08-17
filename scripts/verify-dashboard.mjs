/**
 * Do the database's figures match the ones JavaScript has always produced?
 *
 * Run over a window that is FINISHED, so both sides see identical rows — a
 * rolling window moves while the warehouse scans, and four new machines look
 * exactly like a bug.
 */
import fs from 'fs';
for (const l of fs.readFileSync('.env.local','utf8').split('\n')) {
  const i = l.indexOf('='); if (i<1 || l.startsWith('#')) continue;
  process.env[l.slice(0,i)] = l.slice(i+1).replace(/^["']|["']$/g,'').trim();
}
const M = await import('../src/lib/metrics.ts');
const S = await import('../src/lib/dashboard-sql.ts');

const WINDOWS = [
  ['1–10 Aug',  '2026-08-01T00:00:00.000Z', '2026-08-10T00:00:00.000Z'],
  ['10–16 Aug', '2026-08-10T00:00:00.000Z', '2026-08-16T00:00:00.000Z'],
  ['July',      '2026-07-01T00:00:00.000Z', '2026-08-01T00:00:00.000Z'],
];
let bad = 0;
const near = (a, b, tol = 0.51) => (isNaN(a) && isNaN(b)) || Math.abs(a - b) <= tol;

for (const [label, start, end] of WINDOWS) {
  console.log('\n' + label);
  const scans = await M.scansInRange(1, start, end);
  const js = M.itemsProcessed(scans), jsPace = M.stageAverages(scans), jsBoard = M.leaderboard(scans);
  const sq = await S.stageCounts(1, start, end), sqPace = await S.paceByStage(1, start, end), sqBoard = await S.boardByStation(1, start, end);

  for (const st of ['REPAIRED','CLEANED','NEW','FULFILLED','TRASH']) {
    const ok = js.byStage[st] === sq[st]; if (!ok) bad++;
    console.log('  ' + st.padEnd(10) + 'js ' + String(js.byStage[st]).padStart(5) + '   sql ' + String(sq[st]).padStart(5) + '   ' + (ok?'ok':'** DIFF **'));
  }
  for (const k of ['repairMs','cleanMs','shipMs']) {
    const ok = near(jsPace[k], sqPace[k], 1); if (!ok) bad++;
    console.log('  ' + k.padEnd(10) + 'js ' + Math.round(jsPace[k]||0) + '   sql ' + Math.round(sqPace[k]||0) + '   ' + (ok?'ok':'** DIFF **'));
  }
  for (const k of ['repair','clean','ship']) {
    const ok = jsPace.samples[k] === sqPace.samples[k]; if (!ok) bad++;
    if (!ok) console.log('  samples.' + k + '  js ' + jsPace.samples[k] + '  sql ' + sqPace.samples[k] + '  ** DIFF **');
  }
  for (const [st, rows] of jsBoard) {
    const mine = sqBoard.get(st) ?? [];
    for (const r of rows) {
      const m = mine.find(x => x.employeeId === r.employeeId);
      const jsCount = r.count ?? r.machines;
      const ok = m && m.count === jsCount && near(m.value, r.value, 0.02);
      if (!ok) { bad++; console.log('  board ' + st + ' ' + r.name + '  js ' + jsCount + '/$' + Math.round(r.value) + '  sql ' + (m ? m.count + '/$' + Math.round(m.value) : 'missing') + '  ** DIFF **'); }
    }
  }
}
console.log('\n=== ' + (bad === 0 ? 'IDENTICAL — the database agrees with the app on every figure' : bad + ' DIFFERENCES — do not ship') + ' ===');
process.exit(bad === 0 ? 0 : 1);
