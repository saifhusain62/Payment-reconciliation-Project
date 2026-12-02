import {
  Currency,
  CurrencySummary,
  DiscrepancyItem,
  NormalizedBankSettlement,
  NormalizedOrder,
  NormalizedStripeEvent,
  OrderReconciliationItem,
  PayoutReconciliationItem,
  ReconciliationReport,
} from '../types/reconciliation.js';
import { addUtcDays } from '../utils/dates.js';
import { formatMinor, SUPPORTED_CURRENCIES } from '../utils/money.js';
import { calculateContractedFeeMinor } from './fees.js';
import {
  ParsedBankResult,
  ParsedOrdersResult,
  ParsedStripeEventsResult,
} from './parsers.js';

export interface ReconcileInput {
  ordersResult: ParsedOrdersResult;
  stripeResult: ParsedStripeEventsResult;
  bankResult: ParsedBankResult;
}

export function reconcileData(input: ReconcileInput): ReconciliationReport {
  const { ordersResult, stripeResult, bankResult } = input;
  const orders = ordersResult.orders;
  const events = stripeResult.events;
  const bankLines = bankResult.settlements;

  const discrepancies: DiscrepancyItem[] = [];
  let discCounter = 1;
  const nextId = () => `DISC-${String(discCounter++).padStart(3, '0')}`;

  // Index orders by normalized orderId and paymentRef
  const orderById = new Map<string, NormalizedOrder>();
  const orderByPaymentRef = new Map<string, NormalizedOrder>();
  for (const o of orders) {
    orderById.set(o.orderId, o);
    if (o.paymentRef) {
      orderByPaymentRef.set(o.paymentRef, o);
    }
  }

  // Group events by orderId (with fallback to paymentIntent -> order.paymentRef)
  const eventsByOrderId = new Map<string, NormalizedStripeEvent[]>();
  const orphanEvents: NormalizedStripeEvent[] = [];

  for (const evt of events) {
    let matchedOrderId: string | null = null;
    if (evt.orderId && orderById.has(evt.orderId)) {
      matchedOrderId = evt.orderId;
    } else if (evt.paymentIntent && orderByPaymentRef.has(evt.paymentIntent)) {
      matchedOrderId = orderByPaymentRef.get(evt.paymentIntent)!.orderId;
    }

    if (matchedOrderId) {
      const list = eventsByOrderId.get(matchedOrderId) ?? [];
      list.push(evt);
      eventsByOrderId.set(matchedOrderId, list);
    } else {
      orphanEvents.push(evt);
    }
  }

  // Sort each order's events deterministically by createdUnix, then eventId
  for (const list of eventsByOrderId.values()) {
    list.sort((a, b) => a.createdUnix - b.createdUnix || a.eventId.localeCompare(b.eventId));
  }

  const orderResults: OrderReconciliationItem[] = [];

  // 1. Reconcile each Order against Stripe Events
  for (const order of orders) {
    const evts = eventsByOrderId.get(order.orderId) ?? [];
    const orderDiscs: DiscrepancyItem[] = [];

    const succeeded = evts.filter((e) => e.type === 'charge.succeeded');
    const failed = evts.filter((e) => e.type === 'charge.failed');
    const refunded = evts.filter((e) => e.type === 'charge.refunded');
    const disputes = evts.filter((e) => e.type === 'charge.dispute.created');

    if (order.status === 'pending' || order.status === 'cancelled' || order.status === 'failed') {
      if (succeeded.length > 0) {
        for (const s of succeeded) {
          orderDiscs.push({
            id: nextId(),
            category: 'order_event',
            type: 'status_mismatch',
            severity: 'high',
            currency: s.currency,
            exposureMinor: s.amountMinor,
            signedDiffMinor: s.amountMinor,
            ids: {
              orderId: order.orderId,
              paymentRefs: [s.paymentIntent, order.paymentRef].filter(Boolean) as string[],
              eventIds: [s.eventId],
            },
            evidence: {
              orderStatus: order.status,
              orderAmountMinor: order.amountMinor,
              stripeEventType: s.type,
              stripeAmountMinor: s.amountMinor,
            },
            explanation: `Order ${order.orderId} is "${order.status}" in orders.csv, but Stripe recorded charge.succeeded (${formatMinor(s.amountMinor, s.currency)}).`,
            recommendedAction:
              order.status === 'cancelled'
                ? 'Verify with customer/support and issue a refund or update order status to paid.'
                : 'Update order status to paid if fulfillment is valid, or refund customer.',
          });
        }
      }
    } else {
      // paid, partially_refunded, refunded
      if (succeeded.length === 0) {
        if (failed.length > 0) {
          const f = failed[0]!;
          orderDiscs.push({
            id: nextId(),
            category: 'order_event',
            type: 'status_mismatch',
            severity: 'high',
            currency: order.currency,
            exposureMinor: order.amountMinor,
            signedDiffMinor: -order.amountMinor,
            ids: {
              orderId: order.orderId,
              paymentRefs: [f.paymentIntent, order.paymentRef].filter(Boolean) as string[],
              eventIds: [f.eventId],
            },
            evidence: {
              orderStatus: order.status,
              orderAmountMinor: order.amountMinor,
              stripeEventType: f.type,
              failureCode: f.failureCode,
            },
            explanation: `Order ${order.orderId} is marked "${order.status}" (${formatMinor(order.amountMinor, order.currency)}), but Stripe only has charge.failed (${f.failureCode ?? 'unknown'}).`,
            recommendedAction:
              'Hold fulfillment/booking immediately, mark order as failed, and contact customer to retry payment.',
          });
        } else {
          orderDiscs.push({
            id: nextId(),
            category: 'order_event',
            type: 'missing_in_stripe',
            severity: 'high',
            currency: order.currency,
            exposureMinor: order.amountMinor,
            signedDiffMinor: -order.amountMinor,
            ids: {
              orderId: order.orderId,
              paymentRefs: order.paymentRef ? [order.paymentRef] : [],
            },
            evidence: {
              orderStatus: order.status,
              orderAmountMinor: order.amountMinor,
              paymentRef: order.paymentRef,
            },
            explanation: `Order ${order.orderId} is "${order.status}" (${formatMinor(order.amountMinor, order.currency)}), but no Stripe webhook events were found.`,
            recommendedAction:
              'Check Stripe dashboard for payment_intent ' +
              (order.paymentRef ?? 'N/A') +
              ' (possible missed webhook or uncaptured payment).',
          });
        }
      } else {
        // At least 1 charge.succeeded
        if (succeeded.length > 1) {
          const extraCharges = succeeded.slice(1);
          const extraTotal = extraCharges.reduce((sum, e) => sum + e.amountMinor, 0);
          orderDiscs.push({
            id: nextId(),
            category: 'order_event',
            type: 'duplicate_charge',
            severity: 'high',
            currency: order.currency,
            exposureMinor: extraTotal,
            signedDiffMinor: extraTotal,
            ids: {
              orderId: order.orderId,
              paymentRefs: succeeded.map((s) => s.paymentIntent).filter(Boolean) as string[],
              eventIds: succeeded.map((s) => s.eventId),
            },
            evidence: {
              chargeCount: succeeded.length,
              orderPaymentRef: order.paymentRef,
              charges: succeeded.map((s) => ({
                eventId: s.eventId,
                paymentIntent: s.paymentIntent,
                amountMinor: s.amountMinor,
              })),
            },
            explanation: `Order ${order.orderId} was charged ${succeeded.length} times in Stripe (${succeeded.map((s) => formatMinor(s.amountMinor, s.currency)).join(' + ')}).`,
            recommendedAction: 'Refund the duplicate charge(s) immediately to prevent a chargeback.',
          });
        }

        const primary = succeeded[0]!;
        if (primary.currency !== order.currency) {
          orderDiscs.push({
            id: nextId(),
            category: 'order_event',
            type: 'currency_mismatch',
            severity: 'high',
            currency: order.currency,
            exposureMinor: order.amountMinor,
            signedDiffMinor: 0,
            ids: {
              orderId: order.orderId,
              paymentRefs: [primary.paymentIntent].filter(Boolean) as string[],
              eventIds: [primary.eventId],
            },
            evidence: {
              orderCurrency: order.currency,
              orderAmountMinor: order.amountMinor,
              stripeCurrency: primary.currency,
              stripeAmountMinor: primary.amountMinor,
            },
            explanation: `Order ${order.orderId} is recorded in ${order.currency} (${formatMinor(order.amountMinor, order.currency)}), but Stripe charged in ${primary.currency} (${formatMinor(primary.amountMinor, primary.currency)}).`,
            recommendedAction:
              'Verify checkout currency configuration and correct ledger currency / FX accounting.',
          });
        } else if (primary.amountMinor !== order.amountMinor) {
          const diff = primary.amountMinor - order.amountMinor;
          orderDiscs.push({
            id: nextId(),
            category: 'order_event',
            type: 'amount_mismatch',
            severity: 'high',
            currency: order.currency,
            exposureMinor: Math.abs(diff),
            signedDiffMinor: diff,
            ids: {
              orderId: order.orderId,
              paymentRefs: [primary.paymentIntent].filter(Boolean) as string[],
              eventIds: [primary.eventId],
            },
            evidence: {
              orderAmountMinor: order.amountMinor,
              stripeAmountMinor: primary.amountMinor,
              differenceMinor: diff,
            },
            explanation: `Order ${order.orderId} amount is ${formatMinor(order.amountMinor, order.currency)}, but Stripe charged ${formatMinor(primary.amountMinor, primary.currency)} (diff: ${formatMinor(diff, order.currency)}).`,
            recommendedAction:
              diff > 0
                ? 'Customer was overcharged; refund the excess or adjust order invoice.'
                : 'Customer was undercharged; collect balance or adjust ledger.',
          });
        }
      }

      // Refund checks
      const stripeRefundedTotal = refunded.reduce(
        (sum, e) => sum + (e.refundAmountMinor ?? 0),
        0,
      );
      if (order.status === 'paid' && stripeRefundedTotal > 0) {
        orderDiscs.push({
          id: nextId(),
          category: 'order_event',
          type: 'unrecorded_refund',
          severity: 'high',
          currency: order.currency,
          exposureMinor: stripeRefundedTotal,
          signedDiffMinor: -stripeRefundedTotal,
          ids: {
            orderId: order.orderId,
            eventIds: refunded.map((r) => r.eventId),
          },
          evidence: {
            orderStatus: order.status,
            orderRefundedMinor: order.refundedAmountMinor,
            stripeRefundedMinor: stripeRefundedTotal,
            refundIds: refunded.map((r) => r.refundId),
          },
          explanation: `Order ${order.orderId} is still marked "paid" with 0 refunded in orders.csv, but Stripe processed refund(s) totaling ${formatMinor(stripeRefundedTotal, order.currency)}.`,
          recommendedAction:
            'Update order status and refunded_amount in the application database to match Stripe.',
        });
      } else if (order.status === 'partially_refunded' || order.status === 'refunded') {
        if (stripeRefundedTotal === 0 && order.refundedAmountMinor > 0) {
          orderDiscs.push({
            id: nextId(),
            category: 'order_event',
            type: 'missing_refund_event',
            severity: 'high',
            currency: order.currency,
            exposureMinor: order.refundedAmountMinor,
            signedDiffMinor: order.refundedAmountMinor,
            ids: {
              orderId: order.orderId,
              paymentRefs: order.paymentRef ? [order.paymentRef] : [],
            },
            evidence: {
              orderStatus: order.status,
              orderRefundedMinor: order.refundedAmountMinor,
              stripeRefundedMinor: 0,
            },
            explanation: `Order ${order.orderId} is marked "${order.status}" (${formatMinor(order.refundedAmountMinor, order.currency)}), but no charge.refunded event exists in Stripe.`,
            recommendedAction:
              'Verify in Stripe Dashboard whether the refund was actually submitted or failed.',
          });
        } else if (stripeRefundedTotal !== order.refundedAmountMinor) {
          const diff = stripeRefundedTotal - order.refundedAmountMinor;
          orderDiscs.push({
            id: nextId(),
            category: 'order_event',
            type: 'refund_amount_mismatch',
            severity: 'medium',
            currency: order.currency,
            exposureMinor: Math.abs(diff),
            signedDiffMinor: -diff,
            ids: {
              orderId: order.orderId,
              eventIds: refunded.map((r) => r.eventId),
            },
            evidence: {
              orderStatus: order.status,
              orderRefundedMinor: order.refundedAmountMinor,
              stripeRefundedMinor: stripeRefundedTotal,
              refundIds: refunded.map((r) => r.refundId),
            },
            explanation: `Order ${order.orderId} shows ${formatMinor(order.refundedAmountMinor, order.currency)} refunded (${order.status}), but Stripe refunded ${formatMinor(stripeRefundedTotal, order.currency)}.`,
            recommendedAction:
              'Sync all refund webhooks to the order record and update status to refunded if fully refunded.',
          });
        }
      }
    }

    // Disputes (can occur on paid orders)
    for (const d of disputes) {
      const totalWithdrawn = d.amountMinor + d.feeMinor;
      orderDiscs.push({
        id: nextId(),
        category: 'order_event',
        type: 'dispute_received',
        severity: 'high',
        currency: d.currency,
        exposureMinor: totalWithdrawn,
        signedDiffMinor: -totalWithdrawn,
        ids: {
          orderId: order.orderId,
          paymentRefs: [d.paymentIntent].filter(Boolean) as string[],
          eventIds: [d.eventId],
        },
        evidence: {
          disputeId: d.chargeId,
          reason: d.disputeReason,
          disputeStatus: d.status,
          disputedAmountMinor: d.amountMinor,
          disputeFeeMinor: d.feeMinor,
        },
        explanation: `Dispute (${d.disputeReason ?? 'unknown'}) opened for ${order.orderId}: ${formatMinor(d.amountMinor, d.currency)} + ${formatMinor(d.feeMinor, d.currency)} fee withdrawn from payouts.`,
        recommendedAction:
          'Submit compelling evidence in Stripe before the response deadline and flag customer account.',
      });
    }

    // Fee audit on charge.succeeded events
    for (const s of succeeded) {
      const contracted = calculateContractedFeeMinor(s.amountMinor, s.currency);
      if (s.feeMinor !== contracted) {
        const diff = s.feeMinor - contracted;
        orderDiscs.push({
          id: nextId(),
          category: 'fee_audit',
          type: 'fee_overcharge',
          severity: 'medium',
          currency: s.currency,
          exposureMinor: Math.abs(diff),
          signedDiffMinor: -diff,
          ids: {
            orderId: order.orderId,
            paymentRefs: [s.paymentIntent].filter(Boolean) as string[],
            eventIds: [s.eventId],
          },
          evidence: {
            chargeAmountMinor: s.amountMinor,
            actualFeeMinor: s.feeMinor,
            contractedFeeMinor: contracted,
            overchargeMinor: diff,
          },
          explanation: `Order ${order.orderId} (${formatMinor(s.amountMinor, s.currency)}) was charged ${formatMinor(s.feeMinor, s.currency)} fee instead of contracted ${formatMinor(contracted, s.currency)}.`,
          recommendedAction:
            'Request a fee credit/rebate from the payment processor for non-contracted pricing.',
        });
      }
    }

    discrepancies.push(...orderDiscs);

    const hasMissing = orderDiscs.some((d) => d.type === 'missing_in_stripe');
    const hasDup = orderDiscs.some((d) => d.type === 'duplicate_charge');
    const status: OrderReconciliationItem['status'] = hasMissing
      ? 'missing_in_stripe'
      : hasDup
        ? 'duplicate_charge'
        : orderDiscs.length > 0
          ? 'matched_with_discrepancy'
          : 'matched';

    orderResults.push({
      orderId: order.orderId,
      status,
      order,
      events: evts,
      discrepancies: orderDiscs,
      matchReason:
        evts.length > 0
          ? `Matched ${evts.length} Stripe event(s) via order_id`
          : `No Stripe events expected/found for ${order.status} order`,
    });
  }

  // 2. Orphan Stripe Events (events with no matching order in orders.csv)
  const orphansByOrder = new Map<string, NormalizedStripeEvent[]>();
  for (const evt of orphanEvents) {
    const key = evt.orderId ?? evt.paymentIntent ?? evt.eventId;
    const list = orphansByOrder.get(key) ?? [];
    list.push(evt);
    orphansByOrder.set(key, list);
  }

  for (const [key, evts] of orphansByOrder.entries()) {
    const evtDiscs: DiscrepancyItem[] = [];
    for (const evt of evts) {
      if (evt.type === 'charge.succeeded') {
        evtDiscs.push({
          id: nextId(),
          category: 'order_event',
          type: 'orphan_stripe_charge',
          severity: 'high',
          currency: evt.currency,
          exposureMinor: evt.amountMinor,
          signedDiffMinor: evt.amountMinor,
          ids: {
            orderId: evt.orderId ?? undefined,
            paymentRefs: [evt.paymentIntent].filter(Boolean) as string[],
            eventIds: [evt.eventId],
          },
          evidence: {
            stripeEventType: evt.type,
            amountMinor: evt.amountMinor,
            feeMinor: evt.feeMinor,
            createdUtc: evt.createdUtc,
          },
          explanation: `Stripe charge.succeeded (${formatMinor(evt.amountMinor, evt.currency)}) for ${evt.orderId ?? key} has no corresponding order in orders.csv.`,
          recommendedAction:
            'Investigate whether the order was deleted, created in another environment, or failed to persist after payment.',
        });
      }
    }
    discrepancies.push(...evtDiscs);
    orderResults.push({
      orderId: key,
      status: 'missing_in_orders',
      order: null,
      events: evts,
      discrepancies: evtDiscs,
      matchReason: 'Stripe event has no matching order in orders.csv',
    });
  }

  // 3. Reconcile Expected Daily UTC Payouts against Bank Settlements
  interface DailyBucket {
    utcDate: string;
    currency: Currency;
    grossChargesMinor: number;
    totalFeesMinor: number;
    totalRefundsMinor: number;
    totalDisputesAndFeesMinor: number;
  }

  const dailyBuckets = new Map<string, DailyBucket>();
  const getBucket = (utcDate: string, currency: Currency): DailyBucket => {
    const k = `${utcDate}|${currency}`;
    let b = dailyBuckets.get(k);
    if (!b) {
      b = {
        utcDate,
        currency,
        grossChargesMinor: 0,
        totalFeesMinor: 0,
        totalRefundsMinor: 0,
        totalDisputesAndFeesMinor: 0,
      };
      dailyBuckets.set(k, b);
    }
    return b;
  };

  for (const evt of events) {
    const b = getBucket(evt.utcDate, evt.currency);
    if (evt.type === 'charge.succeeded') {
      b.grossChargesMinor += evt.amountMinor;
      b.totalFeesMinor += evt.feeMinor;
    } else if (evt.type === 'charge.refunded') {
      b.totalRefundsMinor += evt.refundAmountMinor ?? 0;
    } else if (evt.type === 'charge.dispute.created') {
      b.totalDisputesAndFeesMinor += evt.amountMinor + evt.feeMinor;
    }
  }

  const bankByDateCur = new Map<string, NormalizedBankSettlement[]>();
  for (const row of bankLines) {
    const k = `${row.valueDate}|${row.currency}`;
    const list = bankByDateCur.get(k) ?? [];
    list.push(row);
    bankByDateCur.set(k, list);
  }

  const payoutKeys = new Set<string>();
  for (const b of dailyBuckets.values()) {
    const expectedValueDate = addUtcDays(b.utcDate, 2);
    payoutKeys.add(`${expectedValueDate}|${b.currency}`);
  }
  for (const k of bankByDateCur.keys()) {
    payoutKeys.add(k);
  }

  const payoutResults: PayoutReconciliationItem[] = [];
  for (const key of Array.from(payoutKeys).sort()) {
    const [expectedValueDate, currencyStr] = key.split('|') as [string, Currency];
    const utcActivityDate = addUtcDays(expectedValueDate, -2);
    const bucket = dailyBuckets.get(`${utcActivityDate}|${currencyStr}`);
    const bLines = bankByDateCur.get(key) ?? [];

    const grossChargesMinor = bucket?.grossChargesMinor ?? 0;
    const totalFeesMinor = bucket?.totalFeesMinor ?? 0;
    const totalRefundsMinor = bucket?.totalRefundsMinor ?? 0;
    const totalDisputesAndFeesMinor = bucket?.totalDisputesAndFeesMinor ?? 0;
    const expectedPayoutMinor =
      grossChargesMinor - totalFeesMinor - totalRefundsMinor - totalDisputesAndFeesMinor;

    // A day with no activity in a currency has no payout
    if (!bucket && bLines.length === 0) continue;

    const actualBankTotalMinor = bLines.reduce((sum, r) => sum + r.amountMinor, 0);
    const differenceMinor = actualBankTotalMinor - expectedPayoutMinor;

    let status: PayoutReconciliationItem['status'] = 'matched';
    let discrepancy: DiscrepancyItem | null = null;

    if (!bucket && bLines.length > 0) {
      status = 'unexpected_bank_payout';
      discrepancy = {
        id: nextId(),
        category: 'payout_bank',
        type: 'unexpected_bank_payout',
        severity: 'medium',
        currency: currencyStr,
        exposureMinor: actualBankTotalMinor,
        signedDiffMinor: actualBankTotalMinor,
        ids: {
          payoutUtcDate: utcActivityDate,
          bankValueDate: expectedValueDate,
          bankReferences: bLines.map((l) => l.reference),
        },
        evidence: { bankLines: bLines },
        explanation: `Bank received ${formatMinor(actualBankTotalMinor, currencyStr)} on ${expectedValueDate} with no matching Stripe activity on ${utcActivityDate}.`,
        recommendedAction: 'Check Stripe payout details for bank reference(s).',
      };
    } else if (bLines.length === 0 && expectedPayoutMinor !== 0) {
      status = 'missing_bank_payout';
      discrepancy = {
        id: nextId(),
        category: 'payout_bank',
        type: 'missing_bank_payout',
        severity: 'high',
        currency: currencyStr,
        exposureMinor: Math.abs(expectedPayoutMinor),
        signedDiffMinor: -expectedPayoutMinor,
        ids: {
          payoutUtcDate: utcActivityDate,
          bankValueDate: expectedValueDate,
        },
        evidence: {
          expectedPayoutMinor,
          grossChargesMinor,
          totalFeesMinor,
          totalRefundsMinor,
          totalDisputesAndFeesMinor,
        },
        explanation: `Expected ${currencyStr} payout of ${formatMinor(expectedPayoutMinor, currencyStr)} for UTC ${utcActivityDate} (due ${expectedValueDate}) is missing from bank_settlements.csv.`,
        recommendedAction:
          'Check if payout is delayed, failed, or held by Stripe, or missing from bank statement export.',
      };
    } else if (bLines.length > 1) {
      status = 'duplicate_bank_payout';
      discrepancy = {
        id: nextId(),
        category: 'payout_bank',
        type: 'duplicate_bank_payout',
        severity: 'high',
        currency: currencyStr,
        exposureMinor: Math.abs(differenceMinor),
        signedDiffMinor: differenceMinor,
        ids: {
          payoutUtcDate: utcActivityDate,
          bankValueDate: expectedValueDate,
          bankReferences: bLines.map((l) => l.reference),
        },
        evidence: {
          expectedPayoutMinor,
          actualBankTotalMinor,
          bankLines: bLines.map((l) => ({
            rowNumber: l.sourceRowNumber,
            reference: l.reference,
            amountMinor: l.amountMinor,
          })),
        },
        explanation: `Bank statement has ${bLines.length} lines on ${expectedValueDate} for ${currencyStr} totaling ${formatMinor(actualBankTotalMinor, currencyStr)} vs expected ${formatMinor(expectedPayoutMinor, currencyStr)} (duplicate reference ${bLines[0]?.reference}).`,
        recommendedAction:
          'Confirm with the bank whether the duplicate line is a statement export artifact or an actual duplicate credit.',
      };
    } else if (differenceMinor !== 0) {
      status = 'payout_shortfall';
      discrepancy = {
        id: nextId(),
        category: 'payout_bank',
        type: 'payout_shortfall',
        severity: 'high',
        currency: currencyStr,
        exposureMinor: Math.abs(differenceMinor),
        signedDiffMinor: differenceMinor,
        ids: {
          payoutUtcDate: utcActivityDate,
          bankValueDate: expectedValueDate,
          bankReferences: bLines.map((l) => l.reference),
        },
        evidence: {
          expectedPayoutMinor,
          actualBankTotalMinor,
          differenceMinor,
          bankReference: bLines[0]?.reference,
        },
        explanation: `Payout on ${expectedValueDate} (${bLines[0]?.reference}) settled ${formatMinor(actualBankTotalMinor, currencyStr)} vs expected ${formatMinor(expectedPayoutMinor, currencyStr)} (difference: ${formatMinor(differenceMinor, currencyStr)}).`,
        recommendedAction:
          'Inspect Stripe payout breakdown for held reserves, manual adjustments, or unrecorded fees.',
      };
    }

    if (discrepancy) {
      discrepancies.push(discrepancy);
    }

    payoutResults.push({
      utcActivityDate,
      expectedValueDate,
      currency: currencyStr,
      grossChargesMinor,
      totalFeesMinor,
      totalRefundsMinor,
      totalDisputesAndFeesMinor,
      expectedPayoutMinor,
      bankLines: bLines,
      actualBankTotalMinor,
      differenceMinor,
      status,
      discrepancy,
    });
  }

  // 4. Currency Summaries
  const currencySummaries: CurrencySummary[] = SUPPORTED_CURRENCIES.map((cur) => {
    const curOrders = orders.filter((o) => o.currency === cur);
    const curEvents = events.filter((e) => e.currency === cur);
    const curPayouts = payoutResults.filter((p) => p.currency === cur);
    const curDiscs = discrepancies.filter((d) => d.currency === cur);

    const ordersPaidGrossMinor = curOrders
      .filter((o) => o.status === 'paid' || o.status === 'partially_refunded' || o.status === 'refunded')
      .reduce((s, o) => s + o.amountMinor, 0);

    const succeededEvts = curEvents.filter((e) => e.type === 'charge.succeeded');
    const stripeChargesGrossMinor = succeededEvts.reduce((s, e) => s + e.amountMinor, 0);
    const stripeFeesActualMinor = succeededEvts.reduce((s, e) => s + e.feeMinor, 0);
    const stripeFeesContractedMinor = succeededEvts.reduce(
      (s, e) => s + calculateContractedFeeMinor(e.amountMinor, cur),
      0,
    );
    const stripeRefundsMinor = curEvents
      .filter((e) => e.type === 'charge.refunded')
      .reduce((s, e) => s + (e.refundAmountMinor ?? 0), 0);
    const stripeDisputesAndFeesMinor = curEvents
      .filter((e) => e.type === 'charge.dispute.created')
      .reduce((s, e) => s + e.amountMinor + e.feeMinor, 0);

    const expectedPayoutTotalMinor = curPayouts.reduce((s, p) => s + p.expectedPayoutMinor, 0);
    const actualBankTotalMinor = curPayouts.reduce((s, p) => s + p.actualBankTotalMinor, 0);
    const netExposureMinor = curDiscs.reduce((s, d) => s + d.exposureMinor, 0);

    return {
      currency: cur,
      ordersTotalCount: curOrders.length,
      ordersPaidGrossMinor,
      stripeChargesGrossMinor,
      stripeFeesActualMinor,
      stripeFeesContractedMinor,
      stripeRefundsMinor,
      stripeDisputesAndFeesMinor,
      expectedPayoutTotalMinor,
      actualBankTotalMinor,
      netExposureMinor,
      discrepancyCount: curDiscs.length,
    };
  });

  const matchedClean = orderResults.filter((r) => r.status === 'matched').length;
  const matchedWithDiscrepancy = orderResults.filter(
    (r) => r.status === 'matched_with_discrepancy',
  ).length;
  const missingInStripe = orderResults.filter((r) => r.status === 'missing_in_stripe').length;
  const orphanInStripe = orderResults.filter((r) => r.status === 'missing_in_orders').length;
  const duplicateCharges = orderResults.filter((r) => r.status === 'duplicate_charge').length;
  const totalOrdersEvaluated = orderResults.length;
  const reconciliationRatePct =
    totalOrdersEvaluated > 0
      ? Math.round((matchedClean / totalOrdersEvaluated) * 10000) / 100
      : 0;

  return {
    generatedAt: new Date().toISOString(),
    inputStats: {
      ordersTotalRows: ordersResult.totalRows,
      ordersValidCount: orders.length,
      ordersInvalidCount: ordersResult.validationIssues.length,
      stripeRawLines: stripeResult.rawLines,
      stripeUniqueEvents: events.length,
      stripeDuplicateWebhooksDeduplicated: stripeResult.duplicateEventIds.length,
      stripeInvalidCount: stripeResult.validationIssues.length,
      bankTotalRows: bankResult.totalRows,
      bankValidCount: bankLines.length,
      bankInvalidCount: bankResult.validationIssues.length,
    },
    orderSummary: {
      totalOrdersEvaluated,
      matchedClean,
      matchedWithDiscrepancy,
      missingInStripe,
      orphanInStripe,
      duplicateCharges,
      reconciliationRatePct,
    },
    payoutSummary: {
      totalExpectedPayouts: payoutResults.length,
      matchedPayouts: payoutResults.filter((p) => p.status === 'matched').length,
      discrepantPayouts: payoutResults.filter((p) => p.status !== 'matched').length,
    },
    currencySummaries: currencySummaries.filter(
      (c) =>
        c.ordersTotalCount > 0 ||
        c.stripeChargesGrossMinor !== 0 ||
        c.actualBankTotalMinor !== 0 ||
        c.expectedPayoutTotalMinor !== 0 ||
        c.discrepancyCount > 0,
    ),
    normalizationObservations: [
      ...ordersResult.observations,
      ...stripeResult.observations,
    ],
    validationIssues: [
      ...ordersResult.validationIssues,
      ...stripeResult.validationIssues,
      ...bankResult.validationIssues,
    ],
    discrepancies,
    orderResults,
    payoutResults,
  };
}

