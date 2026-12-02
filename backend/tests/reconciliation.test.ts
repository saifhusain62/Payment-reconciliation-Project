import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { reconcileData } from '../src/reconciliation/engine.js';
import { calculateContractedFeeMinor } from '../src/reconciliation/fees.js';
import {
  parseBankSettlementsCsv,
  parseOrdersCsv,
  parseStripeEventsJsonl,
} from '../src/reconciliation/parsers.js';
import { addUtcDays, dublinLocalToUtcIso, parseDdMmYyyy } from '../src/utils/dates.js';
import { formatMinor, parseAmountToMinor } from '../src/utils/money.js';

describe('money utilities', () => {
  it('parses decimal amounts to minor units without floating-point errors', () => {
    expect(parseAmountToMinor('87.35', 'EUR')).toBe(8735);
    expect(parseAmountToMinor('3,118.65', 'EUR')).toBe(311865);
    expect(parseAmountToMinor('3000.00', 'JPY')).toBe(3000);
    expect(parseAmountToMinor('2,892', 'JPY')).toBe(2892);
    expect(parseAmountToMinor('0.01', 'USD')).toBe(1);
    expect(parseAmountToMinor('19.99', 'GBP')).toBe(1999);
  });

  it('rejects non-zero fractional digits for JPY and invalid formats', () => {
    expect(() => parseAmountToMinor('3000.50', 'JPY')).toThrow();
    expect(() => parseAmountToMinor('abc', 'EUR')).toThrow();
  });

  it('formats minor units cleanly', () => {
    expect(formatMinor(155585, 'EUR')).toBe('EUR 1,555.85');
    expect(formatMinor(2892, 'JPY')).toBe('JPY 2,892');
    expect(formatMinor(-15000, 'EUR')).toBe('-EUR 150.00');
  });
});

describe('date utilities', () => {
  it('handles Europe/Dublin DST transition on 2026-03-29', () => {
    expect(dublinLocalToUtcIso('2026-03-29 00:30:00')).toBe('2026-03-29T00:30:00.000Z');
    expect(dublinLocalToUtcIso('2026-03-29 02:30:00')).toBe('2026-03-29T01:30:00.000Z');
  });

  it('parses DD/MM/YYYY and adds UTC days', () => {
    expect(parseDdMmYyyy('25/03/2026')).toBe('2026-03-25');
    expect(addUtcDays('2026-03-30', 2)).toBe('2026-04-01');
    expect(() => parseDdMmYyyy('31/02/2026')).toThrow();
  });
});

describe('contracted fee calculation', () => {
  it('computes half-up rounded fees per currency', () => {
    expect(calculateContractedFeeMinor(9900, 'EUR')).toBe(174); // 148.5 -> 149 + 25
    expect(calculateContractedFeeMinor(8735, 'EUR')).toBe(156); // 131.025 -> 131 + 25
    expect(calculateContractedFeeMinor(8735, 'GBP')).toBe(151); // 131.025 -> 131 + 20
    expect(calculateContractedFeeMinor(10000, 'USD')).toBe(320); // 290 + 30
    expect(calculateContractedFeeMinor(3000, 'JPY')).toBe(108); // 108
  });
});

describe('synthetic reconciliation edge cases', () => {
  const header =
    'order_id,customer_id,created_at,updated_at,currency,amount,status,refunded_amount,payment_ref';
  const bankHeader = 'value_date,reference,description,currency,amount';

  it('matches clean orders, deduplicates webhooks, and reconciles payout', () => {
    const ordersCsv = [
      header,
      'ORD-1,CUS-1,2026-03-23 10:00:00,2026-03-23 10:01:00,EUR,100.00,paid,0.00,pi_1',
    ].join('\n');

    const evt = JSON.stringify({
      id: 'evt_1',
      type: 'charge.succeeded',
      created: 1774260000, // 2026-03-23 UTC
      livemode: true,
      data: {
        object: {
          id: 'ch_1',
          object: 'charge',
          payment_intent: 'pi_1',
          amount: 10000,
          currency: 'eur',
          status: 'succeeded',
          fee: 175,
          amount_refunded: 0,
          metadata: { order_id: ' ord-1 ' }, // dirty whitespace + lowercase
        },
      },
    });
    const eventsJsonl = `${evt}\n${evt}`; // duplicate webhook

    const bankCsv = [bankHeader, '25/03/2026,TRF1,STRIPE PAYOUT EUR,EUR,98.25'].join('\n');

    const report = reconcileData({
      ordersResult: parseOrdersCsv(ordersCsv),
      stripeResult: parseStripeEventsJsonl(eventsJsonl),
      bankResult: parseBankSettlementsCsv(bankCsv),
    });

    expect(report.inputStats.stripeDuplicateWebhooksDeduplicated).toBe(1);
    expect(report.orderSummary.matchedClean).toBe(1);
    expect(report.payoutSummary.matchedPayouts).toBe(1);
    expect(report.discrepancies).toHaveLength(0);
  });

  it('detects amount mismatch, currency mismatch, duplicate charge, and missing bank payout', () => {
    const ordersCsv = [
      header,
      'ORD-1,CUS-1,2026-03-23 10:00:00,2026-03-23 10:01:00,USD,249.00,paid,0.00,pi_1',
      'ORD-2,CUS-2,2026-03-23 10:00:00,2026-03-23 10:01:00,GBP,50.00,paid,0.00,pi_2',
      'ORD-3,CUS-3,2026-03-23 10:00:00,2026-03-23 10:01:00,EUR,20.00,paid,0.00,pi_3a',
    ].join('\n');

    const eventsJsonl = [
      JSON.stringify({
        id: 'evt_1',
        type: 'charge.succeeded',
        created: 1774260000,
        livemode: true,
        data: {
          object: {
            id: 'ch_1',
            object: 'charge',
            payment_intent: 'pi_1',
            amount: 29400,
            currency: 'usd',
            status: 'succeeded',
            fee: 883,
            amount_refunded: 0,
            metadata: { order_id: 'ORD-1' },
          },
        },
      }),
      JSON.stringify({
        id: 'evt_2',
        type: 'charge.succeeded',
        created: 1774260000,
        livemode: true,
        data: {
          object: {
            id: 'ch_2',
            object: 'charge',
            payment_intent: 'pi_2',
            amount: 5000,
            currency: 'eur',
            status: 'succeeded',
            fee: 100,
            amount_refunded: 0,
            metadata: { order_id: 'ORD-2' },
          },
        },
      }),
      JSON.stringify({
        id: 'evt_3a',
        type: 'charge.succeeded',
        created: 1774260000,
        livemode: true,
        data: {
          object: {
            id: 'ch_3a',
            object: 'charge',
            payment_intent: 'pi_3a',
            amount: 2000,
            currency: 'eur',
            status: 'succeeded',
            fee: 55,
            amount_refunded: 0,
            metadata: { order_id: 'ORD-3' },
          },
        },
      }),
      JSON.stringify({
        id: 'evt_3b',
        type: 'charge.succeeded',
        created: 1774260010,
        livemode: true,
        data: {
          object: {
            id: 'ch_3b',
            object: 'charge',
            payment_intent: 'pi_3b',
            amount: 2000,
            currency: 'eur',
            status: 'succeeded',
            fee: 55,
            amount_refunded: 0,
            metadata: { order_id: 'ORD-3' },
          },
        },
      }),
    ].join('\n');

    const bankCsv = [bankHeader, '25/03/2026,TRF1,STRIPE PAYOUT EUR,EUR,87.90'].join('\n');

    const report = reconcileData({
      ordersResult: parseOrdersCsv(ordersCsv),
      stripeResult: parseStripeEventsJsonl(eventsJsonl),
      bankResult: parseBankSettlementsCsv(bankCsv),
    });

    const types = report.discrepancies.map((d) => d.type);
    expect(types).toContain('amount_mismatch');
    expect(types).toContain('currency_mismatch');
    expect(types).toContain('duplicate_charge');
    expect(types).toContain('missing_bank_payout');
  });
});

describe('actual candidate_pack dataset integration', () => {
  it('reconciles the three supplied files deterministically and idempotently', () => {
    const dataDir = path.resolve(process.cwd(), '../data/candidate_pack/data');
    const ordersCsv = fs.readFileSync(path.join(dataDir, 'orders.csv'), 'utf-8');
    const eventsJsonl = fs.readFileSync(path.join(dataDir, 'stripe_events.jsonl'), 'utf-8');
    const bankCsv = fs.readFileSync(path.join(dataDir, 'bank_settlements.csv'), 'utf-8');

    const run1 = reconcileData({
      ordersResult: parseOrdersCsv(ordersCsv),
      stripeResult: parseStripeEventsJsonl(eventsJsonl),
      bankResult: parseBankSettlementsCsv(bankCsv),
    });

    const run2 = reconcileData({
      ordersResult: parseOrdersCsv(ordersCsv),
      stripeResult: parseStripeEventsJsonl(eventsJsonl),
      bankResult: parseBankSettlementsCsv(bankCsv),
    });

    expect(run1.inputStats.ordersTotalRows).toBe(420);
    expect(run1.inputStats.stripeRawLines).toBe(428);
    expect(run1.inputStats.stripeUniqueEvents).toBe(424);
    expect(run1.inputStats.stripeDuplicateWebhooksDeduplicated).toBe(4);
    expect(run1.inputStats.bankTotalRows).toBe(50);
    expect(run1.discrepancies.length).toBeGreaterThan(0);
    expect(run1.discrepancies).toEqual(run2.discrepancies);
    expect(run1.currencySummaries).toEqual(run2.currencySummaries);
  });
});


describe('tolerant parsing of uploaded files (synthetic)', () => {
  it('maps differently named headers, semicolons and ISO dates onto the canonical columns', () => {
    const orders = [
      'Order ID;Customer;Created At;Currency;Amount;Status;Payment Intent',
      'ord-9;C-1;2026-03-23T10:00:00Z;eur;€1.234,00;Paid;pi_9',
    ].join('\n');
    // "€1.234,00" uses a decimal comma, which we do not guess at: it must be reported, not misread.
    const result = parseOrdersCsv(orders);
    expect(result.orders).toHaveLength(0);
    expect(result.validationIssues[0]?.reason).toMatch(/Too many decimal places|Invalid amount format/);

    const ok = parseOrdersCsv(orders.replace('€1.234,00', '€1,234.00'));
    expect(ok.orders[0]).toMatchObject({
      orderId: 'ORD-9',
      currency: 'EUR',
      amountMinor: 123400,
      status: 'paid',
      paymentRef: 'pi_9',
      refundedAmountMinor: 0,
      createdAtUtc: '2026-03-23T10:00:00.000Z',
    });
  });

  it('fails the whole file when a required column is missing', () => {
    expect(() => parseBankSettlementsCsv('date,amount\n2026-03-25,1.00\n')).toThrow(
      /missing required column\(s\): reference, currency/,
    );
  });

  it('accepts ISO value dates and missing descriptions in bank exports', () => {
    const bank = parseBankSettlementsCsv('Value Date,Reference,Currency,Amount\n2026-03-25,TRF1,GBP,10.00\n');
    expect(bank.settlements[0]).toMatchObject({ valueDate: '2026-03-25', amountMinor: 1000, description: '' });
  });

  it('accepts a JSON array of events as well as JSON Lines', () => {
    const evt = {
      id: 'evt_1',
      type: 'charge.succeeded',
      created: '1774260000',
      data: { object: { id: 'ch_1', object: 'charge', amount: 100, currency: 'usd', fee: 33 } },
    };
    const parsed = parseStripeEventsJsonl(JSON.stringify([evt, evt]));
    expect(parsed.events).toHaveLength(1);
    expect(parsed.duplicateEventIds).toEqual(['evt_1']);
  });

  it('rejects an events file that contains no JSON', () => {
    expect(() => parseStripeEventsJsonl('order_id,amount\nORD-1,1\n')).toThrow(/JSON Lines/);
  });
});
