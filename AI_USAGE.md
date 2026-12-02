# AI Usage Disclosure

AI assistance (Google Antigravity) was used during this assignment for:
- **Data Exploration**: Writing quick Python inspection scripts to profile `orders.csv`, `stripe_events.jsonl`, and `bank_settlements.csv` for formats, duplicates, DST boundaries, and anomalies.
- **Architecture & Boilerplate**: Scaffolding the TypeScript backend, Prisma schema, Express routes, React + Tailwind dashboard components, and Docker Compose configuration.
- **Reconciliation Engine & Tests**: Drafting the pure TypeScript matching/payout functions, Vitest unit/integration tests, and Supertest API tests.
- **Documentation**: Drafting `README.md`, `DECISIONS.md`, and `reports/findings.md` from verified tool outputs.

All reconciliation rules, monetary integer arithmetic, normalization logic, test assertions, and reported numbers were verified directly against the supplied dataset and automated test runs.


Claude (Anthropic) was used for a follow-up change: removing the dashboard's sample-data auto-load and fallback so it works only on uploaded files, making file parsing tolerant of header/date/delimiter variations with content-based file detection, persisting the last upload across restarts, redesigning the frontend UI, and updating the API tests. Results on the supplied dataset were checked to be identical before and after the change.
