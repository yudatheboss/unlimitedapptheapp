import fs from 'fs';
import postgres from 'postgres';
const url = fs.readFileSync('.env.local','utf8').match(/^DATABASE_URL=(.*)$/m)[1].trim().replace(/^["']|["']$/g,'');
const sql = postgres(url, { prepare:false, max:1 });

const n = await sql`SELECT placement_id, COUNT(*)::int lines, SUM(qty)::int qty FROM consignment_placement_lines GROUP BY placement_id ORDER BY placement_id`;
console.log('PLACEMENT LINES (the manifest of what was placed):');
for (const r of n) console.log('   placement=' + r.placement_id, 'lines=' + r.lines, 'qty=' + r.qty);
const none = await sql`SELECT id, order_number FROM consignment_placements p
                       WHERE NOT EXISTS (SELECT 1 FROM consignment_placement_lines l WHERE l.placement_id = p.id) ORDER BY id`;
console.log('\nplacements with NO manifest lines at all:');
for (const r of none) console.log('   id=' + r.id, JSON.stringify(r.order_number));

const sku = await sql`SELECT side, COUNT(*)::int n, COUNT(confirmed_at)::int confirmed FROM consignment_line_sku GROUP BY side`;
console.log('\nconsignment_line_sku by side:');
for (const r of sku) console.log('   side=' + r.side, 'n=' + r.n, 'confirmed=' + r.confirmed);
await sql.end();
