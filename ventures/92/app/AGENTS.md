# This is NOT the Next.js you know

Next.js 16. APIs, conventions and file structure differ from older versions.
Read the relevant guide in `node_modules/next/dist/docs/` before writing code.
Request APIs (`cookies`, `headers`, `params`, `searchParams`) are async.

# Read first

- `docs/PLAN.md`: what 92 is, the legal constraints, the roadmap.
- `README.md`: how the app works and the rules the code keeps.

# Rules

- **Money is integer cents.** Arithmetic lives in `src/lib/deal-math.ts` and is tested. Run `npm test`.
- **The split is a fixed percentage from the first sale.** Owner's decision, 24 Sep 2026. No capital-first waterfall.
- **Every server action checks permission itself.**
- **History is added, never overwritten.** New rows for new facts; `events` for every action.
- **Do not nest `Promise.all` across the connection pool.**
- **No em-dash asides in UI copy.** One plain sentence.
- **Load the page before calling it done**, at desktop and at 375px, on SQLite and Postgres.
- **Nothing public promises returns.** Deals are private offerings (Reg D 506(b)).
