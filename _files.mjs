/* Files a Drive original against its record, byte for byte. Never regenerated —
   the Drive rule sheet forbids rebuilding a document and the original is the proof. */
import fs from "node:fs"; import postgres from "postgres";
const env=Object.fromEntries(fs.readFileSync(".env.local","utf8").split("\n").filter(l=>l.includes("=")&&!l.trim().startsWith("#"))
 .map(l=>[l.slice(0,l.indexOf("=")).trim(),l.slice(l.indexOf("=")+1).trim().replace(/^["']|["']$/g,"")]));
const sql=postgres(env.DATABASE_URL,{prepare:false,ssl:"require"});
const MAP=JSON.parse(fs.readFileSync(process.argv[2],"utf8"));
const admin=(await sql`SELECT id FROM employees WHERE role='admin' ORDER BY id LIMIT 1`)[0];
const URL=env.SUPABASE_URL.replace(/\/$/,""), KEY=env.SUPABASE_SECRET_KEY;
let ok=0,skip=0,fail=0;
for(const m of MAP){
  /* One record, one document — keyed on the record, never on the filename.
     The same PDF reaches us spelled two ways (a real em-dash, and the mojibake
     a UTF-8 title read as latin-1 produces). A filename key treats those as two
     documents, and on 27 Aug that filed 26 rows against 16 documents. */
  const col=m.kind==="placement"?"placement_id":m.kind==="report"?"report_id":"wire_id";
  if((await sql.unsafe(`SELECT 1 x FROM consignment_files WHERE kind=$1 AND ${col}=$2`,[m.kind,m.recordId])).length){ skip++; continue; }
  const buf=Buffer.from(fs.readFileSync(m.file,"utf8").trim(),"base64");
  if(m.bytes && buf.length!==m.bytes){ fail++; console.log(`  SIZE MISMATCH ${m.filename}: ${buf.length} vs ${m.bytes}`); continue; }
  const safe=m.filename.replace(/[^A-Za-z0-9._-]/g,"_").slice(-80);
  const path=`consignment/${m.date}-${Math.random().toString(36).slice(2,10)}-${safe}`;
  const put=await fetch(`${URL}/storage/v1/object/invoices/${path}`,{method:"POST",
    headers:{apikey:KEY,Authorization:`Bearer ${KEY}`,"Content-Type":m.mime,"x-upsert":"false"},body:buf});
  if(!put.ok){ fail++; console.log("  upload failed:",m.filename,put.status); continue; }
  await sql.unsafe(`INSERT INTO consignment_files (kind,doc_type,${col},storage_path,filename,content_type,size_bytes,uploaded_by,uploaded_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [m.kind,m.docType,m.recordId,path,m.filename,m.mime,buf.length,admin.id,new Date().toISOString()]);
  ok++;
}
console.log(`attached ${ok} · already there ${skip} · failed ${fail}`);
for(const r of await sql`SELECT kind,COUNT(*)::int n FROM consignment_files GROUP BY kind ORDER BY kind`)
  console.log(`   ${r.kind.padEnd(10)} ${r.n}`);
await sql.end();
