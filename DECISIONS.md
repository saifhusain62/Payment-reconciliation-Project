# Design Decisions & Assumptions

## Key Assumptions
1. **Order-to-Event Matching Key**: `metadata.order_id` (trimmed and uppercased) is the primary matching key, with `payment_intent === orders.payment_ref` as a deterministic fallback. We never match solely on amount or timestamp.
2. **Duplicate Webhooks**: Per the README ("at least once" delivery), duplicate `event.id` records are deduplicated on ingestion and logged as normalization observations rather than discrepancies.
3. **Payout Grouping & Timing**: Expected payouts aggregate all unique Stripe events (`charge.succeeded` minus `fee`, minus `charge.refunded.refund.amount`, minus `charge.dispute.created` `amount + fee`) by UTC calendar day and currency, settling on `UTC_date + 2 calendar days`.
4. **Exposure Metric**: Currency totals are never combined. `exposureMinor` represents the absolute financial value at stake per discrepancy; `signedDiffMinor` uses `(provider or bank) - (internal or expected)`.
5. **JPY Minor Units**: `orders.csv` formats JPY with `.00` decimals; we normalize to 0-decimal integer yen and reject non-zero fractional yen.

## What We Chose Not to Build
- **Authentication / RBAC / Multi-tenancy**: Out of scope for a single-client take-home reconciliation tool.
- **Automated Bank/Stripe Live API Sync**: The brief specifies file-based ingestion (`orders.csv`, `stripe_events.jsonl`, `bank_settlements.csv`).
- **Automated Ledger Mutation**: The system reports discrepancies and recommended actions for the finance lead rather than mutating external databases.

## Least Sure About
- Whether the `2026-04-03 EUR` payout shortfall (`-EUR 150.00` on `TRF2658282020`) is a rolling reserve hold, a manual Stripe adjustment, or related to `ORD-100226` (EUR 150.00 refund anomaly)—without Stripe's `balance_transactions` payout-level export, we flag it for manual Stripe Dashboard verification.
- Whether `TRF0566107079` (appearing twice in `bank_settlements.csv` on `30/03/2026`) is a bank CSV export duplicate or an actual double credit.

## What Breaks First at 100x Volume
1. **In-memory `JSON.parse` / `csv-parse/sync` & single-transaction Prisma upserts**: At 100x (~42k+ rows per run), synchronous file parsing and sequential row-by-row upserts in a single `$transaction` will hit memory and transaction timeout limits. Fix: streaming parsers (`csv-parse` stream + `readline`), batched `createMany({ skipDuplicates: true })`, and cursor-based pagination from PostgreSQL rather than holding the full `ReconciliationReport` in memory.
2. **Payouts spanning months**: Grouping all events in memory works for 2 weeks; at 100x volume, daily payout aggregation should be done via indexed SQL `GROUP BY` or partitioned batch jobs.

