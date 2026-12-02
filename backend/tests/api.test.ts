import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import {
  clearLatestReport,
  getLatestReport,
  loadPersistedReport,
} from '../src/services/reconcileService.js';

// The supplied assignment files are used here only as upload fixtures: the API itself never
// reads them. Every report comes from files posted to /reconciliation/run.
const dataDir = path.resolve(process.cwd(), '../data/candidate_pack/data');
const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'recon-api-'));
const app = createApp({ outputDir });

const fixture = (name: string) => fs.readFileSync(path.join(dataDir, name));

describe('Reconciliation API: before any upload', () => {
  beforeAll(() => clearLatestReport(outputDir));

  it('GET /api/health returns ok', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });

  it('reports no data instead of falling back to sample data', async () => {
    const status = await request(app).get('/api/reconciliation/status');
    expect(status.body.hasData).toBe(false);

    const summary = await request(app).get('/api/reconciliation/summary');
    expect(summary.status).toBe(404);
    expect(summary.body.code).toBe('NO_DATA');

    const discrepancies = await request(app).get('/api/discrepancies');
    expect(discrepancies.status).toBe(404);
  });

  it('POST /api/reconciliation/run without files is rejected', async () => {
    const res = await request(app).post('/api/reconciliation/run');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/No files uploaded/);
    expect(getLatestReport()).toBeNull();
  });
});

describe('Reconciliation API: uploaded files', () => {
  beforeAll(async () => {
    const res = await request(app)
      .post('/api/reconciliation/run')
      .attach('orders', fixture('orders.csv'), 'orders.csv')
      .attach('stripe_events', fixture('stripe_events.jsonl'), 'stripe_events.jsonl')
      .attach('bank_settlements', fixture('bank_settlements.csv'), 'bank_settlements.csv');
    expect(res.status).toBe(200);
    expect(res.body.inputStats.ordersTotalRows).toBe(420);
  });

  it('GET /api/reconciliation/summary reflects the upload', async () => {
    const res = await request(app).get('/api/reconciliation/summary');
    expect(res.status).toBe(200);
    expect(res.body.datasetLabel).toBe('Uploaded files');
    expect(res.body.uploadedFiles.orders).toBe('orders.csv');
    expect(res.body.currencySummaries).toHaveLength(4);
    expect(res.body.orderSummary.totalOrdersEvaluated).toBeGreaterThanOrEqual(420);
  });

  it('GET /api/reconciliation/results supports filtering and pagination', async () => {
    const res = await request(app).get('/api/reconciliation/results?currency=USD&limit=10&page=1');
    expect(res.status).toBe(200);
    expect(res.body.items.length).toBeLessThanOrEqual(10);
    expect(res.body.total).toBeGreaterThan(0);
  });

  it('GET /api/reconciliation/results/:orderId returns detail and 404 for unknown', async () => {
    const okRes = await request(app).get('/api/reconciliation/results/ORD-100124');
    expect(okRes.status).toBe(200);
    expect(okRes.body.orderId).toBe('ORD-100124');
    expect(okRes.body.discrepancies[0].type).toBe('amount_mismatch');

    const notFound = await request(app).get('/api/reconciliation/results/ORD-999999');
    expect(notFound.status).toBe(404);
  });

  it('GET /api/discrepancies and GET /api/payouts return expected records', async () => {
    const discRes = await request(app).get('/api/discrepancies?type=fee_overcharge');
    expect(discRes.status).toBe(200);
    expect(discRes.body.total).toBe(3);

    const payoutRes = await request(app).get('/api/payouts?currency=USD');
    expect(payoutRes.status).toBe(200);
    expect(payoutRes.body.total).toBeGreaterThan(0);
  });

  it('persists the last upload so a restart restores it', () => {
    expect(fs.existsSync(path.join(outputDir, 'last-run.json'))).toBe(true);
    const restored = loadPersistedReport(outputDir);
    expect(restored?.inputStats.ordersTotalRows).toBe(420);
  });

  it('identifies files by content even when dropped into the wrong slots', async () => {
    const res = await request(app)
      .post('/api/reconciliation/run')
      .attach('orders', fixture('bank_settlements.csv'), 'bank.csv')
      .attach('stripe_events', fixture('orders.csv'), 'orders.csv')
      .attach('bank_settlements', fixture('stripe_events.jsonl'), 'events.jsonl');
    expect(res.status).toBe(200);
    expect(res.body.uploadedFiles).toEqual({
      orders: 'orders.csv',
      stripeEvents: 'events.jsonl',
      bankSettlements: 'bank.csv',
    });
    expect(res.body.inputStats.ordersTotalRows).toBe(420);
  });

  it('accepts all three files under a single "files" field', async () => {
    const res = await request(app)
      .post('/api/reconciliation/run')
      .attach('files', fixture('stripe_events.jsonl'), 'a.jsonl')
      .attach('files', fixture('orders.csv'), 'b.csv')
      .attach('files', fixture('bank_settlements.csv'), 'c.csv');
    expect(res.status).toBe(200);
    expect(res.body.uploadedFiles.orders).toBe('b.csv');
  });

  it('rejects a file with missing required columns and keeps the previous run', async () => {
    const before = getLatestReport()?.generatedAt;
    const res = await request(app)
      .post('/api/reconciliation/run')
      .attach('orders', Buffer.from('order_id,customer,amount\nORD-1,C,1.00\n'), 'orders.csv')
      .attach('stripe_events', fixture('stripe_events.jsonl'), 'events.jsonl')
      .attach('bank_settlements', fixture('bank_settlements.csv'), 'bank.csv');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/missing required column\(s\): created_at, currency, status/);
    expect(getLatestReport()?.generatedAt).toBe(before);
  });

  it('rejects an incomplete upload with a clear message', async () => {
    const res = await request(app)
      .post('/api/reconciliation/run')
      .attach('orders', fixture('orders.csv'), 'orders.csv');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/exactly three files/);
  });

  it('reconciles a small custom upload end to end', async () => {
    const ordersCsv = [
      'order_id,customer_id,created_at,updated_at,currency,amount,status,refunded_amount,payment_ref',
      'ORD-CUST-1,CUS-1,2026-03-23 10:00:00,2026-03-23 10:01:00,EUR,50.00,paid,0.00,pi_cust_1',
    ].join('\n');
    const stripeJsonl = JSON.stringify({
      id: 'evt_cust_1',
      type: 'charge.succeeded',
      created: 1774260000,
      livemode: true,
      data: {
        object: {
          id: 'ch_cust_1',
          object: 'charge',
          payment_intent: 'pi_cust_1',
          amount: 5000,
          currency: 'eur',
          status: 'succeeded',
          fee: 100,
          amount_refunded: 0,
          metadata: { order_id: 'ORD-CUST-1' },
        },
      },
    });
    const bankCsv = [
      'value_date,reference,description,currency,amount',
      '25/03/2026,TRF_CUST_1,STRIPE PAYOUT EUR,EUR,49.00',
    ].join('\n');

    const res = await request(app)
      .post('/api/reconciliation/run')
      .attach('orders', Buffer.from(ordersCsv), 'my_orders.csv')
      .attach('stripe_events', Buffer.from(stripeJsonl), 'my_events.jsonl')
      .attach('bank_settlements', Buffer.from(bankCsv), 'my_bank.csv');

    expect(res.status).toBe(200);
    expect(res.body.datasetLabel).toBe('Uploaded files');
    expect(res.body.uploadedFiles.orders).toBe('my_orders.csv');
    expect(res.body.orderSummary.matchedClean).toBe(1);
    expect(res.body.discrepancyCount).toBe(0);

    // Only the currency present in the upload is summarised.
    const summary = await request(app).get('/api/reconciliation/summary');
    expect(summary.body.currencySummaries.map((c: { currency: string }) => c.currency)).toEqual(['EUR']);
  });

  it('DELETE /api/reconciliation clears the data', async () => {
    const res = await request(app).delete('/api/reconciliation');
    expect(res.status).toBe(200);
    const summary = await request(app).get('/api/reconciliation/summary');
    expect(summary.status).toBe(404);
    expect(fs.existsSync(path.join(outputDir, 'last-run.json'))).toBe(false);
  });
});
