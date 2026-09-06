/* Read-only. Who is an employee, who is a consignment party, and do they match. */
import fs from 'fs';
import postgres from 'postgres';
const url = fs.readFileSync('.env.local','utf8').match(/^DATABASE_URL=(.*)$/m)[1].trim().replace(/^["']|["']$/g,'');
const sql = postgres(url, { prepare:false, max:1 });

const emp = await sql`SELECT id, name, role, active, warehouse_id FROM employees ORDER BY role, name`;
console.log('EMPLOYEES:');
for (const e of emp) console.log('   id=' + e.id, (e.role||'').padEnd(8), e.name, 'active=' + e.active, 'wh=' + e.warehouse_id);

const prov = await sql`SELECT id, name, is_us, is_seller FROM consignment_providers ORDER BY id`;
console.log('\nCONSIGNMENT PARTIES:');
for (const p of prov) console.log('   id=' + p.id, p.name, 'is_us=' + p.is_us, 'is_seller=' + p.is_seller);

const empNames = new Set(emp.map(e => e.name.trim().toLowerCase()));
console.log('\nname overlap (employee <-> party):');
let any = false;
for (const p of prov) if (empNames.has(p.name.trim().toLowerCase())) { console.log('   MATCH:', p.name); any = true; }
if (!any) console.log('   none — the two lists share no names');
await sql.end();
