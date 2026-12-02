import { parse } from 'csv-parse/sync';
import { z } from 'zod';
import {
  NormalizationObservation,
  NormalizedBankSettlement,
  NormalizedOrder,
  NormalizedStripeEvent,
  OrderStatus,
  StripeEventType,
  ValidationIssue,
} from '../types/reconciliation.js';
import {
  orderTimestampToUtcIso,
  parseSettlementDate,
  unixToUtcDate,
  unixToUtcIso,
} from '../utils/dates.js';
import {
  BANK_COLUMNS,
  canonicalRow,
  ColumnSpec,
  FileFormatError,
  ORDER_COLUMNS,
  resolveColumns,
} from './columns.js';
import { normalizeCurrency, parseAmountToMinor } from '../utils/money.js';

const ORDER_STATUSES: readonly OrderStatus[] = [
  'pending',
  'paid',
  'failed',
  'cancelled',
  'partially_refunded',
  'refunded',
];

const blankTo = (fallback: string) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v.trim() === '' ? fallback : v));

const OrderRowSchema = z.object({
  order_id: z.string().trim().min(1, 'order_id is empty'),
  customer_id: blankTo(''),
  created_at: z.string().trim().min(1, 'created_at is empty'),
  updated_at: z.string().optional(),
  currency: z.string().trim().min(1, 'currency is empty'),
  amount: z.string().trim().min(1, 'amount is empty'),
  status: z.string().trim().min(1, 'status is empty'),
  refunded_amount: blankTo('0'),
  payment_ref: blankTo(''),
});

const BankRowSchema = z.object({
  value_date: z.string().trim().min(1, 'value_date is empty'),
  reference: z.string().trim().min(1, 'reference is empty'),
  description: blankTo(''),
  currency: z.string().trim().min(1, 'currency is empty'),
  amount: z.string().trim().min(1, 'amount is empty'),
});

/** Picks the delimiter used in the header line: comma, semicolon or tab. */
function detectDelimiter(content: string): string {
  const firstLine = content.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] ?? '';
  const counts = [',', ';', '\t'].map((d) => ({ d, n: firstLine.split(d).length - 1 }));
  counts.sort((a, b) => b.n - a.n);
  const best = counts[0];
  return best && best.n > 0 ? best.d : ',';
}

/**
 * Parses an uploaded CSV and maps its headers onto the canonical columns. Fails the whole file
 * (rather than every row) when a required column is missing, with a message naming what was found.
 */
function parseCsvWithColumns(
  content: string,
  spec: ColumnSpec,
  fileLabel: string,
): { rows: Record<string, string>[]; mapping: Record<string, string> } {
  if (content.trim().length === 0) {
    throw new FileFormatError(`${fileLabel} is empty.`);
  }
  let rows: Record<string, string>[];
  try {
    rows = parse(content, {
      columns: true,
      skip_empty_lines: true,
      bom: true,
      trim: false,
      delimiter: detectDelimiter(content),
      relax_column_count: true,
    }) as Record<string, string>[];
  } catch (err) {
    throw new FileFormatError(
      `${fileLabel} is not a readable CSV: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const headers = rows[0] ? Object.keys(rows[0]) : (content.split(/\r?\n/, 1)[0] ?? '').split(',');
  const { mapping, missingRequired } = resolveColumns(headers, spec);
  if (missingRequired.length > 0) {
    throw new FileFormatError(
      `${fileLabel} is missing required column(s): ${missingRequired.join(', ')}. Columns found: ${headers
        .map((h) => h.trim())
        .join(', ')}.`,
    );
  }
  return { rows, mapping };
}

const StripeEventSchema = z.object({
  id: z.string().min(1),
  type: z.enum([
    'charge.succeeded',
    'charge.failed',
    'charge.refunded',
    'charge.dispute.created',
  ]),
  created: z.union([z.number(), z.string().regex(/^\d+$/)]).transform(Number).pipe(z.number().int().positive()),
  livemode: z.boolean().optional().default(true),
  data: z.object({
    object: z
      .object({
        id: z.string().min(1),
        object: z.string().min(1),
        payment_intent: z.string().nullable().optional(),
        amount: z.number().int().nonnegative(),
        currency: z.string().min(1),
        status: z.string().optional(),
        fee: z.number().int().nonnegative().optional(),
        amount_refunded: z.number().int().nonnegative().optional(),
        failure_code: z.string().optional(),
        reason: z.string().optional(),
        metadata: z
          .object({
            order_id: z.string().optional(),
          })
          .optional(),
        refund: z
          .object({
            id: z.string().min(1),
            amount: z.number().int().nonnegative(),
          })
          .optional(),
      })
      .passthrough(),
  }),
});

export interface ParsedOrdersResult {
  totalRows: number;
  orders: NormalizedOrder[];
  validationIssues: ValidationIssue[];
  observations: NormalizationObservation[];
}

export function parseOrdersCsv(content: string): ParsedOrdersResult {
  const { rows, mapping } = parseCsvWithColumns(content, ORDER_COLUMNS, 'Orders file');

  const orders: NormalizedOrder[] = [];
  const validationIssues: ValidationIssue[] = [];
  const seenOrderIds = new Set<string>();
  const emptyPaymentRefOrders: string[] = [];
  const jpyDecimalOrders: string[] = [];

  rows.forEach((raw, idx) => {
    const rowNumber = idx + 2; // 1-indexed including header
    const row = canonicalRow(raw, mapping);
    const parsed = OrderRowSchema.safeParse(row);
    if (!parsed.success) {
      validationIssues.push({
        source: 'orders',
        rowNumber,
        identifier: row.order_id?.trim() || null,
        reason: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
        raw,
      });
      return;
    }

    try {
      const orderId = parsed.data.order_id.trim().toUpperCase();
      if (seenOrderIds.has(orderId)) {
        validationIssues.push({
          source: 'orders',
          rowNumber,
          identifier: orderId,
          reason: `Duplicate order_id in orders.csv: ${orderId}`,
          raw,
        });
        return;
      }
      seenOrderIds.add(orderId);

      const currency = normalizeCurrency(parsed.data.currency);
      if (currency === 'JPY' && parsed.data.amount.includes('.')) {
        jpyDecimalOrders.push(`${orderId} (${parsed.data.amount})`);
      }

      const amountMinor = parseAmountToMinor(parsed.data.amount, currency);
      const refundedAmountMinor = parseAmountToMinor(parsed.data.refunded_amount, currency);
      const statusNorm = parsed.data.status.trim().toLowerCase() as OrderStatus;
      if (!ORDER_STATUSES.includes(statusNorm)) {
        throw new Error(
          `Invalid order status "${parsed.data.status}" (expected one of: ${ORDER_STATUSES.join(', ')})`,
        );
      }

      const updatedAtRaw =
        parsed.data.updated_at && parsed.data.updated_at.trim() !== ''
          ? parsed.data.updated_at
          : parsed.data.created_at;
      const paymentRefTrimmed = parsed.data.payment_ref.trim();
      const paymentRef = paymentRefTrimmed.length > 0 ? paymentRefTrimmed : null;
      if (!paymentRef) {
        emptyPaymentRefOrders.push(`${orderId} (${statusNorm})`);
      }

      orders.push({
        sourceRowNumber: rowNumber,
        orderId,
        customerId: parsed.data.customer_id.trim(),
        createdAtRaw: parsed.data.created_at,
        updatedAtRaw: updatedAtRaw,
        createdAtUtc: orderTimestampToUtcIso(parsed.data.created_at),
        updatedAtUtc: orderTimestampToUtcIso(updatedAtRaw),
        currency,
        amountMinor,
        refundedAmountMinor,
        status: statusNorm,
        paymentRef,
        raw,
      });
    } catch (err) {
      validationIssues.push({
        source: 'orders',
        rowNumber,
        identifier: row.order_id?.trim() || null,
        reason: err instanceof Error ? err.message : String(err),
        raw,
      });
    }
  });

  const observations: NormalizationObservation[] = [];
  if (jpyDecimalOrders.length > 0) {
    observations.push({
      type: 'jpy_decimal_formatting',
      count: jpyDecimalOrders.length,
      examples: jpyDecimalOrders.slice(0, 5),
      note: 'orders.csv formats JPY with .00 decimals; normalized to 0-decimal minor units (yen).',
    });
  }
  if (emptyPaymentRefOrders.length > 0) {
    observations.push({
      type: 'empty_payment_ref',
      count: emptyPaymentRefOrders.length,
      examples: emptyPaymentRefOrders.slice(0, 5),
      note: 'Orders with empty payment_ref (all cancelled before checkout).',
    });
  }

  return {
    totalRows: rows.length,
    orders,
    validationIssues,
    observations,
  };
}

export interface ParsedStripeEventsResult {
  rawLines: number;
  events: NormalizedStripeEvent[];
  duplicateEventIds: string[];
  validationIssues: ValidationIssue[];
  observations: NormalizationObservation[];
}

export function parseStripeEventsJsonl(content: string): ParsedStripeEventsResult {
  if (content.trim().length === 0) {
    throw new FileFormatError('Processor events file is empty.');
  }
  const lines = splitEventLines(content);
  const events: NormalizedStripeEvent[] = [];
  const seenEventIds = new Set<string>();
  const duplicateEventIds: string[] = [];
  const validationIssues: ValidationIssue[] = [];
  const normalizedOrderIdExamples: string[] = [];

  lines.forEach((line, idx) => {
    const lineNumber = idx + 1;
    let jsonObj: Record<string, unknown>;
    try {
      jsonObj = JSON.parse(line) as Record<string, unknown>;
    } catch {
      validationIssues.push({
        source: 'stripe_events',
        rowNumber: lineNumber,
        identifier: null,
        reason: 'Malformed JSON line',
        raw: line,
      });
      return;
    }

    const parsed = StripeEventSchema.safeParse(jsonObj);
    if (!parsed.success) {
      validationIssues.push({
        source: 'stripe_events',
        rowNumber: lineNumber,
        identifier: typeof jsonObj.id === 'string' ? jsonObj.id : null,
        reason: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
        raw: jsonObj,
      });
      return;
    }

    const evt = parsed.data;
    if (seenEventIds.has(evt.id)) {
      duplicateEventIds.push(evt.id);
      return;
    }
    seenEventIds.add(evt.id);

    try {
      const obj = evt.data.object;
      const currency = normalizeCurrency(obj.currency);
      const orderIdRaw = obj.metadata?.order_id ?? null;
      const orderId = orderIdRaw ? orderIdRaw.trim().toUpperCase() : null;

      if (orderIdRaw && orderId && orderIdRaw !== orderId) {
        normalizedOrderIdExamples.push(`"${orderIdRaw}" -> "${orderId}" (${evt.id})`);
      }

      events.push({
        sourceLineNumber: lineNumber,
        eventId: evt.id,
        type: evt.type as StripeEventType,
        createdUnix: evt.created,
        createdUtc: unixToUtcIso(evt.created),
        utcDate: unixToUtcDate(evt.created),
        livemode: evt.livemode,
        orderId,
        orderIdRaw,
        paymentIntent: obj.payment_intent ? obj.payment_intent.trim() : null,
        chargeId: obj.id,
        currency,
        amountMinor: obj.amount,
        feeMinor: obj.fee ?? 0,
        amountRefundedMinor: obj.amount_refunded ?? 0,
        refundId: obj.refund?.id ?? null,
        refundAmountMinor: obj.refund?.amount ?? null,
        status: obj.status ?? null,
        failureCode: obj.failure_code ?? null,
        disputeReason: obj.reason ?? null,
        raw: jsonObj,
      });
    } catch (err) {
      validationIssues.push({
        source: 'stripe_events',
        rowNumber: lineNumber,
        identifier: evt.id,
        reason: err instanceof Error ? err.message : String(err),
        raw: jsonObj,
      });
    }
  });

  const observations: NormalizationObservation[] = [];
  if (duplicateEventIds.length > 0) {
    observations.push({
      type: 'duplicate_webhook_delivery',
      count: duplicateEventIds.length,
      examples: duplicateEventIds,
      note: 'Duplicate Stripe event IDs deduplicated per at-least-once webhook delivery semantics.',
    });
  }
  if (normalizedOrderIdExamples.length > 0) {
    observations.push({
      type: 'dirty_metadata_order_id',
      count: normalizedOrderIdExamples.length,
      examples: normalizedOrderIdExamples,
      note: 'metadata.order_id had trailing whitespace or lowercase characters; normalized via trim + uppercase.',
    });
  }

  return {
    rawLines: lines.length,
    events,
    duplicateEventIds,
    validationIssues,
    observations,
  };
}

export interface ParsedBankResult {
  totalRows: number;
  settlements: NormalizedBankSettlement[];
  validationIssues: ValidationIssue[];
}

export function parseBankSettlementsCsv(content: string): ParsedBankResult {
  const { rows, mapping } = parseCsvWithColumns(content, BANK_COLUMNS, 'Bank settlements file');

  const settlements: NormalizedBankSettlement[] = [];
  const validationIssues: ValidationIssue[] = [];

  rows.forEach((raw, idx) => {
    const rowNumber = idx + 2;
    const row = canonicalRow(raw, mapping);
    const parsed = BankRowSchema.safeParse(row);
    if (!parsed.success) {
      validationIssues.push({
        source: 'bank_settlements',
        rowNumber,
        identifier: row.reference?.trim() || null,
        reason: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
        raw,
      });
      return;
    }

    try {
      const currency = normalizeCurrency(parsed.data.currency);
      const valueDate = parseSettlementDate(parsed.data.value_date);
      const amountMinor = parseAmountToMinor(parsed.data.amount, currency);

      settlements.push({
        sourceRowNumber: rowNumber,
        valueDateRaw: parsed.data.value_date.trim(),
        valueDate,
        reference: parsed.data.reference.trim(),
        description: parsed.data.description.trim(),
        currency,
        amountMinor,
        raw,
      });
    } catch (err) {
      validationIssues.push({
        source: 'bank_settlements',
        rowNumber,
        identifier: row.reference?.trim() || null,
        reason: err instanceof Error ? err.message : String(err),
        raw,
      });
    }
  });

  return {
    totalRows: rows.length,
    settlements,
    validationIssues,
  };
}


/**
 * Splits the processor events file into one JSON document per entry. Accepts JSON Lines (the
 * supplied format) and, for convenience, a JSON array of events.
 */
function splitEventLines(content: string): string[] {
  const text = content.replace(/^\uFEFF/, '').trim();
  if (text.startsWith('[')) {
    try {
      const arr = JSON.parse(text) as unknown;
      if (Array.isArray(arr)) return arr.map((e) => JSON.stringify(e));
    } catch {
      throw new FileFormatError('Processor events file looks like a JSON array but could not be parsed.');
    }
  }
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length > 0 && !lines.some((l) => l.trim().startsWith('{'))) {
    throw new FileFormatError(
      'Processor events file must be JSON Lines (one Stripe event object per line). This file does not contain any JSON objects.',
    );
  }
  return lines;
}
