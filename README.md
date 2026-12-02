# Relyn Payment Reconciliation System

A full-stack payment reconciliation service built for the Harbourline take-home assignment. It ingests `orders.csv`, `stripe_events.jsonl`, and `bank_settlements.csv`, normalizes dirty production-style data, reconciles orders against processor events and daily UTC payouts against bank settlements, persists runs idempotently to PostgreSQL, and outputs `report.json`, `REPORT.md`, and an interactive fintech dashboard.

## Tech Stack
- **Backend**: Node.js 22, TypeScript (strict), Express, Zod, Prisma ORM, PostgreSQL 16
- **Frontend**: React 18, TypeScript, Vite, Tailwind CSS, React Router, Axios, Lucide Icons
- **Testing**: Vitest, Supertest
- **Infrastructure**: Docker & Docker Compose

## Architecture
- `backend/src/reconciliation/` — Pure, framework-independent reconciliation engine (`parsers.ts`, `fees.ts`, `engine.ts`). All monetary math uses integer minor units (no IEEE-754 floats).
- `backend/src/utils/` — Exact decimal-to-minor-unit parser (`money.ts`) and `Europe/Dublin` DST-aware date utilities (`dates.ts`).
- `backend/src/services/` — Idempotent ingestion, SHA-256 run deduplication, Prisma persistence, and `REPORT.md` / `report.json` generation.
- `backend/src/routes/` — REST API (`/api/health`, `/api/reconciliation/*`, `/api/discrepancies`, `/api/payouts`, `/api/transactions`, `/api/export/*`).
- `frontend/` — Dashboard UI with Overview, Discrepancies, Transactions (with raw/normalized detail drawer), and Bank Payouts views.

## Quick Start (Docker Compose)

```bash
cp .env.example .env
docker compose up --build
```

- **Frontend Dashboard**: http://localhost:5173
- **Backend API**: http://localhost:4000/api/health
- **Generated Reports**: `./output/REPORT.md` and `./output/report.json` (in Docker) or root `REPORT.md` / `report.json` (via CLI).

## Using the dashboard (uploaded data only)

The dashboard never pre-loads or falls back to bundled data. On first start it shows an upload screen:

1. Drop the three exports onto the upload area (all at once is fine). Each file is identified by its contents, so it does not matter which slot or order you use: orders CSV, processor events JSONL, bank settlements CSV.
2. Click **Run reconciliation**. Every figure on Overview, Discrepancies, Transactions and Bank payouts comes from those files.
3. Use **New upload** to replace the run, or **Clear data** in the sidebar to remove it.

The last uploaded run is saved to `OUTPUT_DIR/last-run.json` and restored when the API restarts. If a file cannot be used (missing required column, wrong format, empty), the upload is rejected with a message naming the problem and the previous run stays in place. Rows that fail validation are listed on the Overview page and excluded from matching, never dropped silently.

Accepted variations in uploaded files: header names in any case/spacing with common aliases (for example `Order ID`, `payment_intent`, `Value Date`), comma, semicolon or tab delimiters, `DD/MM/YYYY` or `YYYY-MM-DD` bank dates, ISO timestamps with a zone, thousands separators and currency symbols in amounts, and a JSON array instead of JSON Lines for events. Amounts with a decimal comma (`1.234,00`) are rejected rather than guessed.

## Local Development & CLI

```bash
# Backend
cd backend
npm install
npx prisma generate
npm run reconcile -- /path/to/folder   # Reconciles orders.csv, stripe_events.jsonl, bank_settlements.csv in that folder (default: DATA_DIR) and writes REPORT.md + report.json
npm test            # Runs Vitest unit, integration, and Supertest API tests
npm run lint        # TypeScript strict check
npm run dev         # Starts API on http://localhost:4000

# Frontend
cd frontend
npm install
npm run dev         # Starts Vite dev server on http://localhost:5173
```

## Database Migration
When running with PostgreSQL, Prisma pushes the schema automatically on container startup (`npx prisma db push --skip-generate`). Locally, run:

```bash
cd backend && npx prisma db push
```

## How Reconciliation Works
1. **Ingestion & Normalization**: Parses CSVs and JSONL, trims/uppercases dirty `metadata.order_id` values, converts `Europe/Dublin` timestamps (handling the March 29 DST shift) to UTC, normalizes JPY `.00` strings to integer yen, and deduplicates `stripe_events.jsonl` by `event.id`.
2. **Order vs. Stripe Events**: Matches orders to events via normalized `order_id` (with `payment_intent` fallback). Detects missing charges, orphan charges, status mismatches, amount/currency mismatches, duplicate charges, unrecorded/mismatched refunds, and disputes.
3. **Fee Audit**: Verifies each `charge.succeeded` fee against contracted rates (EUR 1.5%+0.25, GBP 1.5%+0.20, USD 2.9%+0.30, JPY 3.6%, rounded half-up).
4. **Payouts vs. Bank**: Aggregates daily UTC net activity (`charges - fees - refunds - disputes`) per currency and reconciles against bank value dates (`UTC + 2 calendar days`).

