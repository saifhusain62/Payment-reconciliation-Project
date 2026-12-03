export type Currency = 'EUR' | 'GBP' | 'USD' | 'JPY';

export type OrderStatus =
  | 'pending'
  | 'paid'
  | 'failed'
  | 'cancelled'
  | 'partially_refunded'
  | 'refunded';

export interface NormalizedOrder {
  sourceRowNumber: number;
  orderId: string;
  customerId: string;
  createdAtRaw: string;
  updatedAtRaw: string;
  createdAtUtc: string;
  updatedAtUtc: string;
  currency: Currency;
  amountMinor: number;
  refundedAmountMinor: number;
  status: OrderStatus;
  paymentRef: string | null;
  raw: Record<string, string>;
}

export type StripeEventType =
  | 'charge.succeeded'
  | 'charge.failed'
  | 'charge.refunded'
  | 'charge.dispute.created';

export interface NormalizedStripeEvent {
  sourceLineNumber: number;
  eventId: string;
  type: StripeEventType;
  createdUnix: number;
  createdUtc: string;
  utcDate: string; // YYYY-MM-DD
  livemode: boolean;
  orderId: string | null;
  orderIdRaw: string | null;
  paymentIntent: string | null;
  chargeId: string | null;
  currency: Currency;
  amountMinor: number;
  feeMinor: number;
  amountRefundedMinor: number;
  refundId: string | null;
  refundAmountMinor: number | null;
  status: string | null;
  failureCode: string | null;
  disputeReason: string | null;
  raw: Record<string, unknown>;
}

export interface NormalizedBankSettlement {
  sourceRowNumber: number;
  valueDateRaw: string; // DD/MM/YYYY
  valueDate: string; // YYYY-MM-DD
  reference: string;
  description: string;
  currency: Currency;
  amountMinor: number;
  raw: Record<string, string>;
}

export interface ValidationIssue {
  source: 'orders' | 'stripe_events' | 'bank_settlements';
  rowNumber: number;
  identifier: string | null;
  reason: string;
  raw: unknown;
}

export type DiscrepancySeverity = 'high' | 'medium' | 'low';

export type DiscrepancyType =
  | 'missing_in_stripe'
  | 'orphan_stripe_charge'
  | 'status_mismatch'
  | 'amount_mismatch'
  | 'currency_mismatch'
  | 'duplicate_charge'
  | 'unrecorded_refund'
  | 'refund_amount_mismatch'
  | 'missing_refund_event'
  | 'dispute_received'
  | 'fee_overcharge'
  | 'duplicate_bank_payout'
  | 'payout_shortfall'
  | 'missing_bank_payout'
  | 'unexpected_bank_payout'
  | 'invalid_record';

export interface DiscrepancyItem {
  id: string;
  category: 'order_event' | 'fee_audit' | 'payout_bank';
  type: DiscrepancyType;
  severity: DiscrepancySeverity;
  currency: Currency;
  exposureMinor: number; // Positive = absolute financial exposure; signed diff is in signedDiffMinor
  signedDiffMinor: number; // Provider/Bank minus Internal/Expected
  ids: {
    orderId?: string;
    paymentRefs?: string[];
    eventIds?: string[];
    bankReferences?: string[];
    payoutUtcDate?: string;
    bankValueDate?: string;
  };
  evidence: Record<string, unknown>;
  explanation: string;
  recommendedAction: string;
}

export interface OrderReconciliationItem {
  orderId: string;
  status:
    | 'matched'
    | 'matched_with_discrepancy'
    | 'missing_in_stripe'
    | 'missing_in_orders'
    | 'duplicate_charge';
  order: NormalizedOrder | null;
  events: NormalizedStripeEvent[];
  discrepancies: DiscrepancyItem[];
  matchReason: string;
}

export interface PayoutReconciliationItem {
  utcActivityDate: string; // YYYY-MM-DD
  expectedValueDate: string; // YYYY-MM-DD (UTC date + 2 days)
  currency: Currency;
  grossChargesMinor: number;
  totalFeesMinor: number;
  totalRefundsMinor: number;
  totalDisputesAndFeesMinor: number;
  expectedPayoutMinor: number;
  bankLines: NormalizedBankSettlement[];
  actualBankTotalMinor: number;
  differenceMinor: number; // actualBankTotalMinor - expectedPayoutMinor
  status:
    | 'matched'
    | 'duplicate_bank_payout'
    | 'payout_shortfall'
    | 'missing_bank_payout'
    | 'unexpected_bank_payout';
  discrepancy: DiscrepancyItem | null;
}

export interface CurrencySummary {
  currency: Currency;
  ordersTotalCount: number;
  ordersPaidGrossMinor: number;
  stripeChargesGrossMinor: number;
  stripeFeesActualMinor: number;
  stripeFeesContractedMinor: number;
  stripeRefundsMinor: number;
  stripeDisputesAndFeesMinor: number;
  expectedPayoutTotalMinor: number;
  actualBankTotalMinor: number;
  netExposureMinor: number; // Sum of absolute exposure or net variance
  discrepancyCount: number;
}

export interface NormalizationObservation {
  type: string;
  count: number;
  examples: string[];
  note: string;
}

export interface ReconciliationReport {
  runId?: string;
  sheetName?: string;
  generatedAt: string;
  datasetLabel?: string;
  uploadedFiles?: {
    orders: string;
    stripeEvents: string;
    bankSettlements: string;
  };
  inputStats: {
    ordersTotalRows: number;
    ordersValidCount: number;
    ordersInvalidCount: number;
    stripeRawLines: number;
    stripeUniqueEvents: number;
    stripeDuplicateWebhooksDeduplicated: number;
    stripeInvalidCount: number;
    bankTotalRows: number;
    bankValidCount: number;
    bankInvalidCount: number;
  };
  orderSummary: {
    totalOrdersEvaluated: number;
    matchedClean: number;
    matchedWithDiscrepancy: number;
    missingInStripe: number;
    orphanInStripe: number;
    duplicateCharges: number;
    reconciliationRatePct: number;
  };
  payoutSummary: {
    totalExpectedPayouts: number;
    matchedPayouts: number;
    discrepantPayouts: number;
  };
  currencySummaries: CurrencySummary[];
  normalizationObservations: NormalizationObservation[];
  validationIssues: ValidationIssue[];
  discrepancies: DiscrepancyItem[];
  orderResults: OrderReconciliationItem[];
  payoutResults: PayoutReconciliationItem[];
}

