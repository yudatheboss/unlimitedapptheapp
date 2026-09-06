/* Read-only health check on the fingerprint reader. No writes. */
import fs from 'fs';
import postgres from 'postgres';
const url = fs.readFileSync('.env.local','utf8').match(/^DATABASE_URL=(.*)$/m)[1].trim().replace(/^["']|["']$/g,'');
const sql = postgres(url, { prepare:false, max:1 });

const [now] = await sql`SELECT NOW() AS t`;
console.log('now:', now.t.toISOString());

const [poll] = await sql`SELECT MAX(received_at) last, COUNT(*)::int n FROM device_pushes WHERE method='GET' AND path LIKE '%getrequest%'`;
console.log('last poll from the device :', poll.last, '(' + poll.n + ' polls recorded)');

const [att] = await sql`SELECT MAX(received_at) last FROM device_pushes WHERE table_name='ATTLOG'`;
console.log('last punch upload         :', att.last);

const since = await sql`SELECT COUNT(*)::int n FROM device_pushes WHERE method='POST' AND received_at > '2026-09-04T18:00:00Z'`;
console.log('POSTs of any kind since 4 Sep 18:00Z:', since[0].n);

const cmds = await sql`SELECT id, sn, cmd, created_at, delivered_at, result, done_at FROM device_commands ORDER BY id DESC LIMIT 8`;
console.log('\ncommand queue (' + cmds.length + '):');
for (const c of cmds) console.log('   #' + c.id, JSON.stringify(c.cmd), 'created=' + c.created_at, 'delivered=' + c.delivered_at, 'result=' + JSON.stringify(c.result));

const users = await sql`SELECT pin, name, last_seen FROM device_users ORDER BY (pin)::int`;
console.log('\npeople enrolled on the reader (' + users.length + '):');
for (const u of users) console.log('   pin=' + u.pin, u.name, 'last seen ' + u.last_seen);
await sql.end();
