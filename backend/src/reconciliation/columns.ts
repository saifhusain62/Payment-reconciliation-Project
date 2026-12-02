/**
 * Header handling for uploaded CSV files.
 *
 * Real exports rarely use exactly the same header text: "Order ID", "order_id", " ORDER-ID " and
 * "orderId" all mean the same column. We normalise every header to snake_case and then map known
 * aliases onto the canonical column names the parsers expect. The original row is kept untouched
 * for auditability; only the lookup keys change.
 */

export type ColumnSpec = Record<string, { aliases: string[]; required: boolean }>;

export function normalizeHeader(header: string): string {
  return header
    .replace(/^﻿/, '')
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export const ORDER_COLUMNS: ColumnSpec = {
  order_id: { aliases: ['order_id', 'orderid', 'order', 'order_no', 'order_number', 'order_ref'], required: true },
  customer_id: { aliases: ['customer_id', 'customer', 'customerid', 'client_id', 'cust_id'], required: false },
  created_at: { aliases: ['created_at', 'created', 'created_date', 'order_date', 'date', 'timestamp'], required: true },
  updated_at: { aliases: ['updated_at', 'updated', 'modified_at', 'last_updated'], required: false },
  currency: { aliases: ['currency', 'ccy', 'curr', 'currency_code'], required: true },
  amount: { aliases: ['amount', 'total', 'order_amount', 'amount_total', 'gross_amount', 'gross'], required: true },
  status: { aliases: ['status', 'order_status', 'state', 'payment_status'], required: true },
  refunded_amount: { aliases: ['refunded_amount', 'refunded', 'refund_amount', 'amount_refunded'], required: false },
  payment_ref: {
    aliases: ['payment_ref', 'payment_reference', 'payment_intent', 'payment_intent_id', 'payment_id', 'stripe_ref'],
    required: false,
  },
};

export const BANK_COLUMNS: ColumnSpec = {
  value_date: { aliases: ['value_date', 'valuedate', 'date', 'settlement_date', 'posting_date', 'booking_date'], required: true },
  reference: { aliases: ['reference', 'ref', 'bank_reference', 'transaction_reference', 'transaction_id'], required: true },
  description: { aliases: ['description', 'desc', 'narrative', 'details', 'memo'], required: false },
  currency: { aliases: ['currency', 'ccy', 'curr', 'currency_code'], required: true },
  amount: { aliases: ['amount', 'credit', 'value', 'net_amount'], required: true },
};

export interface ColumnMapping {
  /** canonical column -> original header text in the file */
  mapping: Record<string, string>;
  missingRequired: string[];
}

export function resolveColumns(headers: string[], spec: ColumnSpec): ColumnMapping {
  const byNormalized = new Map<string, string>();
  for (const h of headers) {
    const n = normalizeHeader(h);
    if (n && !byNormalized.has(n)) byNormalized.set(n, h);
  }
  const mapping: Record<string, string> = {};
  const missingRequired: string[] = [];
  for (const [canonical, { aliases, required }] of Object.entries(spec)) {
    const hit = aliases.find((a) => byNormalized.has(a));
    if (hit) mapping[canonical] = byNormalized.get(hit)!;
    else if (required) missingRequired.push(canonical);
  }
  return { mapping, missingRequired };
}

/** Builds a row keyed by canonical column names; absent optional columns are omitted. */
export function canonicalRow(raw: Record<string, string>, mapping: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [canonical, original] of Object.entries(mapping)) {
    const value = raw[original];
    if (value !== undefined) out[canonical] = value;
  }
  return out;
}

export type DetectedFileKind = 'orders' | 'stripe_events' | 'bank_settlements' | 'unknown';

/**
 * Works out which of the three inputs a file is from its contents, so a user who drops the files
 * into the wrong slots (or all at once) still gets a correct run.
 */
export function detectFileKind(content: string): DetectedFileKind {
  const text = content.replace(/^﻿/, '').trimStart();
  if (text.startsWith('{') || text.startsWith('[')) return 'stripe_events';
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const headers = firstLine.split(/[,;\t]/).map((h) => h.replace(/^"|"$/g, ''));
  const orders = resolveColumns(headers, ORDER_COLUMNS);
  const bank = resolveColumns(headers, BANK_COLUMNS);
  const ordersHasId = Boolean(orders.mapping.order_id);
  if (ordersHasId && orders.missingRequired.length <= bank.missingRequired.length) return 'orders';
  if (bank.missingRequired.length === 0) return 'bank_settlements';
  if (ordersHasId) return 'orders';
  return 'unknown';
}

export class FileFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FileFormatError';
  }
}
