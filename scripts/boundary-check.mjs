import fs from "node:fs";
import path from "node:path";

/* Every export of a "use client" module is a client REFERENCE, not a value.
   A server component may render such a reference as JSX, but calling it, or
   reading a constant from it, throws at request time -- and TypeScript cannot
   see it, because the types are real. Find every server->client import and say
   how the imported name is used. */

const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(tsx|ts)$/.test(e.name)) files.push(p);
  }
})("src");

const isClient = new Map();
for (const f of files) {
  const head = fs.readFileSync(f, "utf8").slice(0, 400);
  isClient.set(f, /^\s*["']use client["']/m.test(head));
}

const resolve = (from, spec) => {
  let base;
  if (spec.startsWith("@/")) base = path.join("src", spec.slice(2));
  else if (spec.startsWith(".")) base = path.join(path.dirname(from), spec);
  else return null;
  for (const c of [base + ".tsx", base + ".ts", path.join(base, "index.tsx"), path.join(base, "index.ts")]) {
    if (fs.existsSync(c)) return c;
  }
  return null;
};

let found = 0;
for (const f of files) {
  if (isClient.get(f)) continue;                 // client -> client is fine
  const src = fs.readFileSync(f, "utf8");
  for (const m of src.matchAll(/import\s+([^;]+?)\s+from\s+["']([^"']+)["']/g)) {
    const target = resolve(f, m[2]);
    if (!target || !isClient.get(target)) continue;
    const clause = m[1];
    const named = clause.match(/\{([^}]*)\}/);
    if (!named) continue;                        // default import = the component
    for (let raw of named[1].split(",")) {
      raw = raw.trim();
      if (!raw || raw.startsWith("type ")) continue;   // types are erased, safe
      const name = (raw.split(/\s+as\s+/).pop() || raw).trim();
      if (!name) continue;
      const body = src.slice(m.index + m[0].length);
      const called = new RegExp(`\\b${name}\\s*\\(`).test(body);
      const asJsx = new RegExp(`<${name}[\\s/>]`).test(body);
      const read = new RegExp(`\\b${name}\\b`).test(body);
      if (called || (read && !asJsx)) {
        found++;
        console.log(`${called ? "CALLED " : "READ   "} ${name}`);
        console.log(`         server: ${f}`);
        console.log(`         client: ${target}\n`);
      }
    }
  }
}
console.log(found === 0
  ? "No server component calls or reads a value from a \"use client\" module."
  : `${found} server->client value use(s) above -- each one throws at request time.`);
