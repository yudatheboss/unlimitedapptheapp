/* Is the fingerprint reader actually sending punches?
 *
 * Read-only, and it answers two different questions on purpose. A device polls
 * us every few seconds whether or not it has anything to say, so "connected"
 * and "recording payroll" are not the same fact — on 6 Sep 2026 it had polled
 * 11,943 times and not uploaded a punch since the 4th, through a working Friday.
 *
 *   npm run reader
 */
import fs from 'fs';
import postgres from 'postgres';

const url = fs.readFileSync('.env.local', 'utf8')
  .match(/^DATABASE_URL=(.*)$/m)[1].trim().replace(/^["']|["']$/g, '');
const sql = postgres(url, { prepare: false, max: 1 });

const [poll] = await sql`SELECT MAX(received_at) last, COUNT(*)::int n
                           FROM device_pushes WHERE method = 'GET' AND path LIKE '%getrequest%'`;
const [att] = await sql`SELECT MAX(received_at) last FROM device_pushes WHERE table_name = 'ATTLOG'`;

console.log('last poll from the device :', poll.last, '(' + poll.n + ' polls)');
console.log('last punch upload         :', att.last ?? 'never');
if (att.last) {
  const hours = Math.floor((Date.now() - +new Date(att.last)) / 3_600_000);
  console.log(hours >= 24
    ? `  QUIET FOR ${hours} HOURS — connected but not recording. Check attendance upload at the device.`
    : `  ${hours}h since the last punch.`);
}

const devices = await sql`SELECT sn, COUNT(*)::int n, MAX(received_at) last
                            FROM device_pushes GROUP BY sn ORDER BY MAX(received_at) DESC`;
console.log('\ndevices seen:');
for (const d of devices) console.log('   ' + (d.sn ?? 'no serial'), d.n + ' requests, last ' + d.last);

const users = await sql`SELECT pin, name FROM device_users ORDER BY (pin)::int`;
console.log('\nenrolled on the reader (' + users.length + '):');
for (const u of users) console.log('   pin=' + u.pin, u.name);

const bodies = await sql`SELECT id, received_at, table_name, body FROM device_pushes
                          WHERE body_bytes > 0 ORDER BY id DESC LIMIT 3`;
console.log('\nnewest uploads, raw:');
for (const r of bodies) {
  console.log('--- ' + r.received_at + '  ' + r.table_name);
  for (const line of String(r.body ?? '').split(/\r?\n/).filter(Boolean).slice(0, 4)) {
    console.log('    ' + JSON.stringify(line.slice(0, 150)));
  }
}
await sql.end();
