# Payment Reconciliation Report

**Generated:** 2026-12-02T11:56:41.234Z
**Source files:** `orders.csv`, `stripe_events.jsonl`, `bank_settlements.csv`
**Period Covered:** 2026-03-23 to 2026-04-05 (UTC activity), bank settlements through 2026-04-07

---

## 1. Executive Summary

We reconciled **420 orders** from `orders.csv`, **428 webhook lines** (**424 unique events** after deduplicating 4 at-least-once retries) from `stripe_events.jsonl`, and **50 bank payout lines** from `bank_settlements.csv`.

- **Cleanly Matched Orders:** 406 / 421 (96.44%)
- **Orders with Discrepancies / Missing / Duplicate / Orphan:** 15
- **Payouts Matched to Bank:** 48 / 51 (3 discrepant)
- **Total Discrepancies Found:** 18

## 2. Financial Exposure Summary by Currency

| Currency | Orders (Paid Gross) | Stripe Charges (Gross) | Stripe Fees (Actual / Contracted) | Refunds | Disputes + Fees | Expected Payouts | Actual Bank Settled | Discrepancy Exposure |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| EUR | EUR 28,514.68 | EUR 28,738.18 | EUR 492.55 / EUR 482.55 | EUR 616.35 | EUR 364.00 | EUR 27,265.28 | EUR 27,115.28 | **EUR 921.50** (10) |
| GBP | GBP 14,804.71 | GBP 14,779.21 | GBP 243.03 / GBP 243.03 | GBP 283.00 | GBP 0.00 | GBP 14,253.18 | GBP 14,745.41 | **GBP 794.73** (5) |
| USD | USD 9,946.99 | USD 9,842.99 | USD 301.31 / USD 301.31 | USD 0.00 | USD 0.00 | USD 9,541.68 | USD 8,856.08 | **USD 879.60** (3) |
| JPY | JPY 189,600 | JPY 189,600 | JPY 6,827 / JPY 6,827 | JPY 0 | JPY 0 | JPY 182,773 | JPY 182,773 | **JPY 0** (0) |

## 3. Data Quality & Normalization Observations

- **jpy_decimal_formatting** (18x): orders.csv formats JPY with .00 decimals; normalized to 0-decimal minor units (yen).
  - Examples: `ORD-100040 (3000.00)`, `ORD-100080 (15000.00)`, `ORD-100083 (5000.00)`, `ORD-100095 (15000.00)`, `ORD-100098 (15000.00)`
- **empty_payment_ref** (5x): Orders with empty payment_ref (all cancelled before checkout).
  - Examples: `ORD-100037 (cancelled)`, `ORD-100250 (cancelled)`, `ORD-100282 (cancelled)`, `ORD-100326 (cancelled)`, `ORD-100414 (cancelled)`
- **duplicate_webhook_delivery** (4x): Duplicate Stripe event IDs deduplicated per at-least-once webhook delivery semantics.
  - Examples: `evt_MD4DTwbnyDAAeMeehgxDpA9j`, `evt_zyt0fdV1yC6FxmFccoyoykBi`, `evt_r7karXKwksL4Sm9YNelXJ47r`, `evt_KaW9WlE4qnKeYjrR3mm7874m`
- **dirty_metadata_order_id** (5x): metadata.order_id had trailing whitespace or lowercase characters; normalized via trim + uppercase.
  - Examples: `"ord-100092" -> "ORD-100092" (evt_UkhisuvcqYKVECG9Wxi0abp5)`, `"ORD-100136 " -> "ORD-100136" (evt_wCWSoxEkUaKwlN3fAJL7pzqU)`, `"ORD-100276 " -> "ORD-100276" (evt_SnGPxZvek64zcHWHiCv63lY1)`, `"ord-100291" -> "ORD-100291" (evt_3gYuKdZRvy5PeyWAC8Yf2GuU)`, `"ord-100293" -> "ORD-100293" (evt_YGMCE38eb1NDh5BUZ9c7WoFe)`

## 4. Detailed Discrepancies & Recommended Actions

| ID | Category | Type | Currency | Exposure | IDs Involved | Explanation | Recommended Action |
| --- | --- | --- | --- | ---: | --- | --- | --- |
| DISC-001 | order_event | `status_mismatch` | GBP | GBP 59.50 | ORD-100008 | Order ORD-100008 is "cancelled" in orders.csv, but Stripe recorded charge.succeeded (GBP 59.50). | Verify with customer/support and issue a refund or update order status to paid. |
| DISC-002 | fee_audit | `fee_overcharge` | EUR | EUR 1.22 | ORD-100093 | Order ORD-100093 (EUR 87.35) was charged EUR 2.78 fee instead of contracted EUR 1.56. | Request a fee credit/rebate from the payment processor for non-contracted pricing. |
| DISC-003 | fee_audit | `fee_overcharge` | EUR | EUR 1.80 | ORD-100101 | Order ORD-100101 (EUR 129.00) was charged EUR 3.99 fee instead of contracted EUR 2.19. | Request a fee credit/rebate from the payment processor for non-contracted pricing. |
| DISC-004 | order_event | `unrecorded_refund` | EUR | EUR 40.00 | ORD-100102 | Order ORD-100102 is still marked "paid" with 0 refunded in orders.csv, but Stripe processed refund(s) totaling EUR 40.00. | Update order status and refunded_amount in the application database to match Stripe. |
| DISC-005 | fee_audit | `fee_overcharge` | EUR | EUR 6.98 | ORD-100117 | Order ORD-100117 (EUR 499.00) was charged EUR 14.72 fee instead of contracted EUR 7.74. | Request a fee credit/rebate from the payment processor for non-contracted pricing. |
| DISC-006 | order_event | `amount_mismatch` | USD | USD 45.00 | ORD-100124 | Order ORD-100124 amount is USD 249.00, but Stripe charged USD 294.00 (diff: USD 45.00). | Customer was overcharged; refund the excess or adjust order invoice. |
| DISC-007 | order_event | `currency_mismatch` | GBP | GBP 85.00 | ORD-100152 | Order ORD-100152 is recorded in GBP (GBP 85.00), but Stripe charged in EUR (EUR 85.00). | Verify checkout currency configuration and correct ledger currency / FX accounting. |
| DISC-008 | order_event | `refund_amount_mismatch` | EUR | EUR 69.00 | ORD-100168 | Order ORD-100168 shows EUR 30.00 refunded (partially_refunded), but Stripe refunded EUR 99.00. | Sync all refund webhooks to the order record and update status to refunded if fully refunded. |
| DISC-009 | order_event | `missing_refund_event` | EUR | EUR 150.00 | ORD-100226 | Order ORD-100226 is marked "refunded" (EUR 150.00), but no charge.refunded event exists in Stripe. | Verify in Stripe Dashboard whether the refund was actually submitted or failed. |
| DISC-010 | order_event | `dispute_received` | EUR | EUR 364.00 | ORD-100241 | Dispute (fraudulent) opened for ORD-100241: EUR 349.00 + EUR 15.00 fee withdrawn from payouts. | Submit compelling evidence in Stripe before the response deadline and flag customer account. |
| DISC-011 | order_event | `status_mismatch` | GBP | GBP 79.00 | ORD-100242 | Order ORD-100242 is marked "paid" (GBP 79.00), but Stripe only has charge.failed (card_declined). | Hold fulfillment/booking immediately, mark order as failed, and contact customer to retry payment. |
| DISC-012 | order_event | `missing_in_stripe` | USD | USD 149.00 | ORD-100267 | Order ORD-100267 is "paid" (USD 149.00), but no Stripe webhook events were found. | Check Stripe dashboard for payment_intent pi_MUK5RFzBCEDiPUqQ1T1LdDkW (possible missed webhook or uncaptured payment). |
| DISC-013 | order_event | `duplicate_charge` | EUR | EUR 59.50 | ORD-100309 | Order ORD-100309 was charged 2 times in Stripe (EUR 59.50 + EUR 59.50). | Refund the duplicate charge(s) immediately to prevent a chargeback. |
| DISC-014 | order_event | `status_mismatch` | EUR | EUR 79.00 | ORD-100339 | Order ORD-100339 is "pending" in orders.csv, but Stripe recorded charge.succeeded (EUR 79.00). | Update order status to paid if fulfillment is valid, or refund customer. |
| DISC-015 | order_event | `orphan_stripe_charge` | GBP | GBP 79.00 | ORD-100512 | Stripe charge.succeeded (GBP 79.00) for ORD-100512 has no corresponding order in orders.csv. | Investigate whether the order was deleted, created in another environment, or failed to persist after payment. |
| DISC-016 | payout_bank | `duplicate_bank_payout` | GBP | GBP 492.23 | TRF0566107079, TRF0566107079 / UTC 2026-03-28 | Bank statement has 2 lines on 2026-03-30 for GBP totaling GBP 984.46 vs expected GBP 492.23 (duplicate reference TRF0566107079). | Confirm with the bank whether the duplicate line is a statement export artifact or an actual duplicate credit. |
| DISC-017 | payout_bank | `payout_shortfall` | EUR | EUR 150.00 | TRF2658282020 / UTC 2026-04-01 | Payout on 2026-04-03 (TRF2658282020) settled EUR 1,405.85 vs expected EUR 1,555.85 (difference: -EUR 150.00). | Inspect Stripe payout breakdown for held reserves, manual adjustments, or unrecorded fees. |
| DISC-018 | payout_bank | `missing_bank_payout` | USD | USD 685.60 | UTC 2026-04-02 | Expected USD payout of USD 685.60 for UTC 2026-04-02 (due 2026-04-04) is missing from bank_settlements.csv. | Check if payout is delayed, failed, or held by Stripe, or missing from bank statement export. |

## 5. Payout-to-Bank Discrepancies

- **2026-03-30 (GBP, UTC activity 2026-03-28)** — `duplicate_bank_payout`: Expected GBP 492.23, Bank settled GBP 984.46 (diff GBP 492.23).
- **2026-04-03 (EUR, UTC activity 2026-04-01)** — `payout_shortfall`: Expected EUR 1,555.85, Bank settled EUR 1,405.85 (diff -EUR 150.00).
- **2026-04-04 (USD, UTC activity 2026-04-02)** — `missing_bank_payout`: Expected USD 685.60, Bank settled USD 0.00 (diff -USD 685.60).
