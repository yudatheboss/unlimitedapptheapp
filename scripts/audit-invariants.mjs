import fs from 'fs';
import postgres from 'postgres';
const url = fs.readFileSync('.env.local','utf8').match(/^DATABASE_URL=(.*)$/m)[1].trim().replace(/^["']|["']$/g,'');
const sql = postgres(url, { prepare:false, max:1 });
let bad = 0;
const check = (name, ok, detail) => { if (!ok) bad++; console.log('  ' + (ok ? 'PASS  ' : 'FAIL  ') + name.padEnd(50) + (detail ?? '')); };

console.log('SERIAL / STOCK INVARIANTS — against production\n');
const [dup] = await sql`SELECT COUNT(*)::int n FROM (SELECT serial FROM units GROUP BY serial HAVING COUNT(*) > 1) x`;
check('one serial = one machine, no duplicates', dup.n === 0, dup.n ? dup.n + ' duplicated' : '');

const [two] = await sql`SELECT COUNT(*)::int n FROM (SELECT serial FROM auction_listings WHERE status IN ('live','sold') GROUP BY serial HAVING COUNT(*) > 1) x`;
check('no machine reserved twice', two.n === 0, two.n ? two.n + ' doubled' : '');

const [orphan] = await sql`SELECT COUNT(*)::int n FROM auction_listings a LEFT JOIN units u ON u.serial = a.serial WHERE a.status IN ('live','sold') AND u.serial IS NULL`;
check('every reservation points at a real machine', orphan.n === 0, orphan.n ? orphan.n + ' orphaned' : '');

const [gone] = await sql`SELECT COUNT(*)::int n FROM auction_listings a JOIN units u ON u.serial = a.serial WHERE a.status = 'live' AND u.state NOT IN ('UNPROCESSED','REPAIRED','CLEANED','NEW')`;
check('live auctions hold machines still in stock', gone.n === 0, gone.n ? gone.n + ' already gone' : '');

const rows = await sql`SELECT u.model_number, u.warehouse_id, COUNT(*)::int AS on_hand,
  (SELECT COUNT(*)::int FROM auction_listings a JOIN units u2 ON u2.serial=a.serial WHERE a.status IN ('live','sold') AND u2.model_number=u.model_number AND u2.warehouse_id=u.warehouse_id) AS reserved
  FROM units u WHERE u.track='main' AND u.state IN ('UNPROCESSED','REPAIRED','CLEANED','NEW') GROUP BY u.model_number, u.warehouse_id`;
const neg = rows.filter(r => r.on_hand - r.reserved < 0);
check('free stock is never negative', neg.length === 0, neg.length ? neg.map(r=>r.model_number).join(', ') : rows.length + ' models checked');

const [both] = await sql`SELECT COUNT(*)::int n FROM units u JOIN auction_listings a ON a.serial = u.serial AND a.status IN ('live','sold') WHERE u.state = 'BUYER'`;
check('nothing promised to a client AND a bidder', both.n === 0, both.n ? both.n + ' double-promised' : '');

/* The check that would have caught a cleaner on the technicians board within the
   hour, instead of it being spotted on a dashboard days later. */
console.log('\nWORK vs BOOKKEEPING\n');

/* A disposition change is real work that does not move the state: TRASH ->
   TRASH is a machine going from "thrown out" to "kept for parts", and it carries
   a trash reason to say so. Only a row that moved nothing AND decided nothing is
   suspect. */
const [still] = await sql`SELECT COUNT(*)::int n FROM scans
  WHERE accepted = 1 AND bookkeeping = 0 AND from_state IS NOT NULL
    AND from_state = to_state AND trash_reason_id IS NULL`;
check('an accepted scan actually moved the machine', still.n === 0,
  still.n ? still.n + ' went nowhere and are still counted as work' : '');

/* `stations` is the list a worker actually covers; `station` is only their
   default. Magaly is a cleaner who also packs and jancinto a tester who also
   packs, both entirely legitimately — reading the singular column called 466 of
   their scans a violation. The plural is the permission. */
const [wrongStation] = await sql`SELECT COUNT(*)::int n
  FROM scans s JOIN employees e ON e.id = s.employee_id AND e.role = 'worker'
 WHERE s.accepted = 1 AND s.bookkeeping = 0
   AND ((s.to_state = 'REPAIRED'  AND COALESCE(e.stations, e.station) NOT LIKE '%tester%')
     OR (s.to_state = 'CLEANED'   AND COALESCE(e.stations, e.station) NOT LIKE '%cleaner%'
                                  AND COALESCE(e.stations, e.station) NOT LIKE '%returns%')
     OR (s.to_state = 'FULFILLED' AND COALESCE(e.stations, e.station) NOT LIKE '%fulfiller%'
                                  AND COALESCE(e.stations, e.station) NOT LIKE '%returns%'))`;
check('nobody is credited at a station they do not hold', wrongStation.n === 0,
  wrongStation.n ? wrongStation.n + ' credited to the wrong station' : '');

const [unfinished] = await sql`SELECT COUNT(*)::int n
  FROM auction_listings a JOIN units u ON u.serial = a.serial
 WHERE a.status IN ('live','sold') AND u.state NOT IN ('CLEANED','NEW')`;
check('every auction holds a finished machine', unfinished.n === 0,
  unfinished.n ? unfinished.n + ' on machines nobody has cleaned yet' : '');

console.log('\nWAREHOUSE SEPARATION\n');
// `buyers` is deliberately absent: a client is not a building's client. The same
// company buys from both docks, and stamping a building on them is what made a
// Florida client invisible in New York. What belongs to a building is the SALE,
// which carries its own warehouse_id and is checked below.
for (const t of ['units','sources','shipments','employees','kiosks','expenses','bulk_moves']) {
  const [x] = await sql.unsafe(`SELECT COUNT(*)::int n FROM ${t} WHERE warehouse_id IS NULL`);
  check(t + ' — every row has a building', x.n === 0, x.n ? x.n + ' unassigned' : '');
}
/* This used to assert that a sale sat in its CLIENT's building, which only held
   while clients were pinned to one. They are not any more — the question a sale
   answers is which dock the pallet left, and that is its own column. What still
   has to be true is that the machines on a sale come from the building the sale
   says it was made in. */
const [crossStock] = await sql`
  SELECT COUNT(*)::int n FROM units u
   WHERE u.state = 'BUYER' AND u.buyer_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM bulk_moves m
                      WHERE m.buyer_id = u.buyer_id
                        AND m.model_number = u.model_number
                        AND m.warehouse_id = u.warehouse_id)`;
check('every sold machine has a sale in its own building', crossStock.n === 0,
  crossStock.n ? crossStock.n + ' with no matching sale here' : '');
const [batch] = await sql`SELECT COUNT(*)::int n FROM units u JOIN sources s ON s.id = u.source_id WHERE u.warehouse_id <> s.warehouse_id`;
check('every machine sits in its batch building', batch.n === 0, batch.n ? batch.n + ' crossed' : '');

console.log('\n=== ' + (bad === 0 ? 'ALL INVARIANTS HOLD' : bad + ' FAILURES') + ' ===');
await sql.end();
process.exit(0);
