export type Currency = string;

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
  netExposureMinor: number;
  discrepancyCount: number;
}

export interface NormalizationObservation {
  type: string;
  count: number;
  examples: string[];
  note: string;
}

export interface ValidationIssue {
  source: 'orders' | 'stripe_events' | 'bank_settlements';
  rowNumber: number;
  identifier: string | null;
  reason: string;
  raw: unknown;
}

export interface UploadedFiles {
  orders: string;
  stripeEvents: string;
  bankSettlements: string;
}

export interface ReconciliationStatus {
  hasData: boolean;
  runId?: string | null;
  sheetName?: string | null;
  generatedAt: string | null;
  uploadedFiles: UploadedFiles | null;
}

export interface SavedRunSummary {
  id: string;
  sheetName: string;
  createdAt: string;
  uploadedFiles: UploadedFiles | null;
  ordersCount: number;
  discrepancyCount: number;
  reconciliationRatePct: number;
  totalExpectedPayouts: number;
  matchedPayouts: number;
}

export interface ReconciliationSummaryResponse {
  runId?: string | null;
  sheetName?: string | null;
  generatedAt: string;
  datasetLabel?: string;
  uploadedFiles?: UploadedFiles | null;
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
  validationIssues?: ValidationIssue[];
  validationIssuesCount: number;
  discrepancyCount: number;
}

export interface DiscrepancyItem {
  id: string;
  category: 'order_event' | 'fee_audit' | 'payout_bank';
  type: string;
  severity: 'high' | 'medium' | 'low';
  currency: Currency;
  exposureMinor: number;
  signedDiffMinor: number;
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
  status: string;
  paymentRef: string | null;
  raw: Record<string, string>;
}

export interface NormalizedStripeEvent {
  sourceLineNumber: number;
  eventId: string;
  type: string;
  createdUnix: number;
  createdUtc: string;
  utcDate: string;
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
  utcActivityDate: string;
  expectedValueDate: string;
  currency: Currency;
  grossChargesMinor: number;
  totalFeesMinor: number;
  totalRefundsMinor: number;
  totalDisputesAndFeesMinor: number;
  expectedPayoutMinor: number;
  bankLines: Array<{
    sourceRowNumber: number;
    valueDate: string;
    reference: string;
    description: string;
    currency: Currency;
    amountMinor: number;
  }>;
  actualBankTotalMinor: number;
  differenceMinor: number;
  status: string;
  discrepancy: DiscrepancyItem | null;
}

