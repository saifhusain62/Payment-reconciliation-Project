# Reconciliation Findings — Harbourline (2026-03-23 to 2026-04-05)

All figures below are generated directly from `data/candidate_pack/data/` (`orders.csv`, `stripe_events.jsonl`, `bank_settlements.csv`) via `npm run reconcile` (see [REPORT.md](../REPORT.md) and `report.json`).

## 1. Dataset Overview
- **`orders.csv`**: 420 rows (all 420 valid). Currencies: EUR (229), GBP (118), USD (55), JPY (18). Statuses: `paid` (363), `failed` (24), `pending` (12), `cancelled` (9), `refunded` (8), `partially_refunded` (4).
- **`stripe_events.jsonl`**: 428 JSONL lines -> **424 unique events** after deduplicating 4 at-least-once webhook retries (`evt_MD4DTwbnyDAAeMeehgxDpA9j`, `evt_zyt0fdV1yC6FxmFccoyoykBi`, `evt_r7karXKwksL4Sm9YNelXJ47r`, `evt_KaW9WlE4qnKeYjrR3mm7874m`). Types: `charge.succeeded`, `charge.failed`, `charge.refunded`, `charge.dispute.created`.
- **`bank_settlements.csv`**: 50 rows (all 50 valid). Payouts across EUR (14), GBP (15), USD (13), JPY (8) from `25/03/2026` to `07/04/2026`.

## 2. Data-Quality & Normalization Issues Handled
- **JPY decimal formatting (18 rows)**: `orders.csv` formats JPY with `.00` (`3000.00`), whereas Stripe and the bank use 0-decimal integer yen (`3000`, `"2,892"`). Normalized to integer yen.
- **Dirty `metadata.order_id` (5 events)**: Trailing whitespace (`"ORD-100136 "`, `"ORD-100276 "`) and lowercase (`"ord-100092"`, `"ord-100291"`, `"ord-100293"`). Normalized via `trim().toUpperCase()`.
- **Empty `payment_ref` (5 orders)**: All 5 are `cancelled` orders (`ORD-100037`, `ORD-100250`, `ORD-100282`, `ORD-100326`, `ORD-100414`) abandoned before checkout.
- **Timezone & DST**: `orders.csv` uses `Europe/Dublin` local time across the 2026-03-29 DST transition (GMT -> IST); Stripe uses UTC Unix timestamps; payouts group by UTC calendar day and settle `UTC + 2 days`.

## 3. Summary of Results & Financial Exposure
- **Orders Evaluated:** 421 (420 orders + 1 orphan Stripe charge `ORD-100512`).
- **Cleanly Matched Orders:** 406 / 421 (**96.44%**).
- **Expected Daily Payouts:** 51 total -> **48 matched cleanly**, **3 discrepant**.
- **Total Discrepancies:** 18 (12 order-vs-event, 3 fee-audit, 3 payout-vs-bank).

| Currency | Expected Payouts | Bank Settled | Discrepancy Exposure (Count) |
| --- | ---: | ---: | ---: |
| EUR | EUR 27,265.28 | EUR 27,115.28 | **EUR 921.50** (10) |
| GBP | GBP 14,253.18 | GBP 14,745.41 | **GBP 794.73** (5) |
| USD | USD 9,541.68 | USD 8,856.08 | **USD 879.60** (3) |
| JPY | JPY 182,773 | JPY 182,773 | **JPY 0** (0) |

## 4. Key Observations & Recommendations
1. **Unrecorded / Mismatched Refunds & Disputes**: `ORD-100102` (EUR 40.00 unrecorded partial refund), `ORD-100168` (EUR 69.00 second refund missing in DB), `ORD-100226` (EUR 150.00 marked refunded with no Stripe event), and `ORD-100241` (EUR 349.00 + EUR 15.00 dispute fee).
2. **Order/Payment State Divergence**: `ORD-100242` (`paid` vs `charge.failed`), `ORD-100267` (`paid` with no Stripe events), `ORD-100008` (`cancelled` vs `charge.succeeded`), `ORD-100339` (`pending` vs `charge.succeeded`), `ORD-100309` (double-charged), `ORD-100512` (orphan Stripe charge).
3. **Amount & Currency Mismatches**: `ORD-100124` (USD 249.00 vs 294.00) and `ORD-100152` (GBP 85.00 vs EUR 85.00).
4. **Processor Fee Overcharges**: `ORD-100093`, `ORD-100101`, `ORD-100117` (EUR charges billed at ~2.9% instead of contracted 1.5% + 0.25, totaling EUR 10.00 overcharge).
5. **Bank Payout Exceptions**: `2026-03-30 GBP` duplicate bank line `TRF0566107079` (+GBP 492.23), `2026-04-03 EUR` shortfall on `TRF2658282020` (-EUR 150.00), and `2026-04-04 USD` missing payout (-USD 685.60).

