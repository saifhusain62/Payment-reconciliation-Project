# Take-Home: Payment Reconciliation

**Role:** Senior Full Stack Developer (Backend-Focused), Relyn
**Time budget:** 6 hours of focused work. Stop there and tell us what is unfinished.
**Deadline:** {{DEADLINE}}
**Submit to:** {{SUBMISSION_EMAIL}} (link to a private Git repo)

## The situation

Harbourline is a fictional Relyn client: a booking platform based in Dublin that sells in EUR, GBP, USD and JPY. Their finance lead cannot make the books agree with the bank for a two-week period and has sent us three exports. She wants to know what is wrong, how much money is involved, and what to do about each case.

You are the engineer on the account.

## What you get

| File | What it is |
| --- | --- |
| `data/orders.csv` | Orders, exported straight from the application database |
| `data/stripe_events.jsonl` | Payment processor webhook events for the period, one JSON object per line, in the order our endpoint received them (simplified Stripe format) |
| `data/bank_settlements.csv` | Statement export from Harbourline's Irish bank, payout lines only |

The data is synthetic. It is also deliberately imperfect, the way production data is. This brief does not tell you everything you need to know. Look at the data.

## Business rules

**Order statuses:** `pending`, `paid`, `failed`, `cancelled`, `partially_refunded`, `refunded`.

**Processing fees** (contracted, charged per successful charge, rounded half-up to the minor unit):

| Currency | Fee |
| --- | --- |
| EUR | 1.5% + 0.25 |
| GBP | 1.5% + 0.20 |
| USD | 2.9% + 0.30 |
| JPY | 3.6% |

Fees are not returned when a charge is refunded. A dispute withdraws the disputed amount plus a dispute fee.

**Payouts:** the processor pays out once per day per currency. A payout covers all activity (charges, refunds, disputes) that the processor timestamped within one UTC calendar day, net of fees. It reaches the bank two calendar days later. A day with no activity in a currency has no payout.

**Infrastructure notes:** Harbourline's application server and database run in `Europe/Dublin`. Webhooks are delivered at least once and are not guaranteed to arrive in order.

## The task

Build a service that ingests the three files and reconciles them.

1. **Reconcile orders against processor events.** Every order should be explained by the events, and every event by an order.
2. **Reconcile processor events against the bank.** Every expected payout should match a bank line, and every bank line an expected payout.
3. **Report every discrepancy** with: a type, the IDs involved, the currency and amount at stake, the evidence, and the action you recommend.
4. **Summarise** total financial exposure per currency.

### Requirements

- Node.js (TypeScript) or Python. PostgreSQL if you persist anything.
- One command to run it end to end (`docker compose up`, `make run`, or similar) producing `report.json` and a human-readable `REPORT.md`.
- Ingestion must be idempotent: running it twice, or feeding it the same events file twice, must not change the result.
- Tests for the logic you consider most likely to be wrong.
- Optional, only if you have time: a small REST API over the results (`GET /discrepancies`, `GET /payouts`).

### Deliverables

1. The repository, with commit history intact.
2. `REPORT.md`: your findings, written for the finance lead. She is not an engineer.
3. `DECISIONS.md`, one page maximum: the assumptions you made, what you chose not to build, what you are least sure about, and what breaks first at 100x the volume.
4. `AI_USAGE.md`: which AI tools you used and for what. Using them is allowed and is not penalised. Not disclosing is.

## How we evaluate

- **Correctness of findings.** We know what is in the data. Missed discrepancies cost points. So do false alarms: reporting clean data as broken wastes a finance team's day.
- **Judgement.** What you assumed, what you questioned, what you left out.
- **Engineering.** Money handling, idempotency, tests, readability.
- **Communication.** Whether the finance lead could act on `REPORT.md` without calling you.

Shortlisted candidates get a 45-minute call. You will walk us through your code, and we will change one requirement and ask you to implement it live in your own repository.

## Questions

Email {{SUBMISSION_EMAIL}}. We answer within one working day. If you cannot wait, write the assumption down and move on.
