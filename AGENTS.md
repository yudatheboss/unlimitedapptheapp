<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# Never change scanner or data logic without explicit permission

This app runs a live warehouse. The scanner is its operational heart: if it
breaks, the business stops until it is fixed. Data corruption is usually
invisible until much later, and often unrecoverable.

**Change freely, no permission needed** — anything presentational: layout,
styling, copy, labels, chart appearance, page structure, and read-only queries
that only affect what is displayed.

**Ask first and wait for an explicit yes** before touching:

- `src/lib/scan.ts` — the scan state machine, station gating, disposition
  routing, `bulkMoveToBuyer`, `createUnits`
- `src/lib/db.ts` — schema, `SCHEMA_VERSION`, migrations, table definitions
- any `INSERT` / `UPDATE` / `DELETE`, any server action that mutates
- any edit to production data
- anything that changes what a scan *does* rather than how it *looks*

If a task mixes the two, do the visual part and ask about the logic part.

When permission is given: back up the affected rows first, make the change
inside a transaction, and verify afterwards. Never seed or test against the
production database — hide `.env.local` so the local SQLite sandbox is used, and
restore it when finished. Scope deletions to exactly the serials named, never
the whole batch. Never annotate corrected records; a fixed row must read exactly
like a normal one.
