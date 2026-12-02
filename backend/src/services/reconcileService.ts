import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Prisma, PrismaClient } from '@prisma/client';
import { reconcileData } from '../reconciliation/engine.js';
import {
  parseBankSettlementsCsv,
  parseOrdersCsv,
  parseStripeEventsJsonl,
} from '../reconciliation/parsers.js';
import { ReconciliationReport } from '../types/reconciliation.js';
import { generateMarkdownReport } from './reportGenerator.js';

let prisma: PrismaClient | null = null;
function getPrisma(): PrismaClient | null {
  if (!process.env.DATABASE_URL) return null;
  if (!prisma) {
    prisma = new PrismaClient();
  }
  return prisma;
}

let latestReport: ReconciliationReport | null = null;

/** File that keeps the last uploaded run, so a server restart does not lose the user's data. */
export const LAST_RUN_FILENAME = 'last-run.json';

export function getLatestReport(): ReconciliationReport | null {
  return latestReport;
}

export function setLatestReport(report: ReconciliationReport): void {
  latestReport = report;
}

export function clearLatestReport(outputDir?: string): void {
  latestReport = null;
  if (outputDir) {
    const p = path.join(outputDir, LAST_RUN_FILENAME);
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }
}

/** Restores the last run the user uploaded. Nothing is loaded if they have not uploaded anything. */
export function loadPersistedReport(outputDir: string): ReconciliationReport | null {
  const p = path.join(outputDir, LAST_RUN_FILENAME);
  if (!fs.existsSync(p)) return null;
  try {
    latestReport = JSON.parse(fs.readFileSync(p, 'utf-8')) as ReconciliationReport;
    return latestReport;
  } catch (err) {
    console.warn('Could not restore the last reconciliation run:', (err as Error).message);
    return null;
  }
}

export interface RunFilesInput {
  ordersCsv: string;
  stripeEventsJsonl: string;
  bankSettlementsCsv: string;
  datasetLabel?: string;
  uploadedFiles?: {
    orders: string;
    stripeEvents: string;
    bankSettlements: string;
  };
  outputDir?: string;
}

export async function runReconciliationFromContents(
  input: RunFilesInput,
): Promise<ReconciliationReport> {
  const inputHash = crypto
    .createHash('sha256')
    .update(input.ordersCsv)
    .update('\n---STRIPE---\n')
    .update(input.stripeEventsJsonl)
    .update('\n---BANK---\n')
    .update(input.bankSettlementsCsv)
    .digest('hex');

  const ordersResult = parseOrdersCsv(input.ordersCsv);
  const stripeResult = parseStripeEventsJsonl(input.stripeEventsJsonl);
  const bankResult = parseBankSettlementsCsv(input.bankSettlementsCsv);

  const report = reconcileData({ ordersResult, stripeResult, bankResult });
  report.datasetLabel = input.datasetLabel ?? 'Uploaded files';
  if (input.uploadedFiles) {
    report.uploadedFiles = input.uploadedFiles;
  }
  latestReport = report;

  if (input.outputDir) {
    fs.mkdirSync(input.outputDir, { recursive: true });
    fs.writeFileSync(path.join(input.outputDir, LAST_RUN_FILENAME), JSON.stringify(report), 'utf-8');
    fs.writeFileSync(
      path.join(input.outputDir, 'report.json'),
      JSON.stringify(report, null, 2),
      'utf-8',
    );
    fs.writeFileSync(
      path.join(input.outputDir, 'REPORT.md'),
      generateMarkdownReport(report),
      'utf-8',
    );
  }

  const db = getPrisma();
  if (db) {
    try {
      await persistRunIdempotently(db, inputHash, ordersResult, stripeResult, bankResult, report);
    } catch (err) {
      // Log without leaking raw financial payloads
      console.warn('Database persistence skipped or failed:', (err as Error).message);
    }
  }

  return report;
}

async function persistRunIdempotently(
  db: PrismaClient,
  inputHash: string,
  ordersResult: ReturnType<typeof parseOrdersCsv>,
  stripeResult: ReturnType<typeof parseStripeEventsJsonl>,
  bankResult: ReturnType<typeof parseBankSettlementsCsv>,
  report: ReconciliationReport,
): Promise<void> {
  const existingRun = await db.reconciliationRun.findUnique({ where: { inputHash } });
  if (existingRun) {
    return;
  }

  await db.$transaction(async (tx) => {
    for (const o of ordersResult.orders) {
      await tx.orderRecord.upsert({
        where: { orderId: o.orderId },
        create: {
          orderId: o.orderId,
          customerId: o.customerId,
          createdAtRaw: o.createdAtRaw,
          updatedAtRaw: o.updatedAtRaw,
          createdAtUtc: new Date(o.createdAtUtc),
          updatedAtUtc: new Date(o.updatedAtUtc),
          currency: o.currency,
          amountMinor: o.amountMinor,
          refundedAmountMinor: o.refundedAmountMinor,
          status: o.status,
          paymentRef: o.paymentRef,
          rawJson: o.raw,
        },
        update: {
          status: o.status,
          refundedAmountMinor: o.refundedAmountMinor,
          paymentRef: o.paymentRef,
          rawJson: o.raw,
        },
      });
    }

    for (const e of stripeResult.events) {
      await tx.stripeEventRecord.upsert({
        where: { eventId: e.eventId },
        create: {
          eventId: e.eventId,
          type: e.type,
          createdUnix: e.createdUnix,
          createdUtc: new Date(e.createdUtc),
          livemode: e.livemode,
          orderId: e.orderId,
          paymentIntent: e.paymentIntent,
          chargeId: e.chargeId,
          currency: e.currency,
          amountMinor: e.amountMinor,
          feeMinor: e.feeMinor,
          amountRefundedMinor: e.amountRefundedMinor,
          refundId: e.refundId,
          refundAmountMinor: e.refundAmountMinor,
          status: e.status,
          rawJson: e.raw as object,
        },
        update: {},
      });
    }

    for (const b of bankResult.settlements) {
      await tx.bankSettlementRecord.upsert({
        where: {
          rowNumber_reference_valueDate_currency_amountMinor: {
            rowNumber: b.sourceRowNumber,
            reference: b.reference,
            valueDate: b.valueDate,
            currency: b.currency,
            amountMinor: b.amountMinor,
          },
        },
        create: {
          rowNumber: b.sourceRowNumber,
          valueDate: b.valueDate,
          reference: b.reference,
          description: b.description,
          currency: b.currency,
          amountMinor: b.amountMinor,
          rawJson: b.raw,
        },
        update: {},
      });
    }

    const run = await tx.reconciliationRun.create({
      data: {
        inputHash,
        ordersCount: report.inputStats.ordersTotalRows,
        rawEventsCount: report.inputStats.stripeRawLines,
        uniqueEventsCount: report.inputStats.stripeUniqueEvents,
        duplicateEventsCount: report.inputStats.stripeDuplicateWebhooksDeduplicated,
        bankRowsCount: report.inputStats.bankTotalRows,
        summaryJson: {
          orderSummary: report.orderSummary,
          payoutSummary: report.payoutSummary,
          currencySummaries: report.currencySummaries,
        } as unknown as Prisma.InputJsonValue,
      },
    });

    if (report.discrepancies.length > 0) {
      await tx.reconciliationResult.createMany({
        data: report.discrepancies.map((d) => ({
          runId: run.id,
          category: d.category,
          classification: 'discrepancy',
          discrepancyType: d.type,
          orderId: d.ids.orderId ?? null,
          payoutDate: d.ids.bankValueDate ?? null,
          currency: d.currency,
          discrepancyAmountMinor: d.signedDiffMinor,
          explanation: d.explanation,
          recommendedAction: d.recommendedAction,
          evidenceJson: d.evidence as object,
        })),
      });
    }
  });
}

export async function runReconciliationFromDataDir(
  dataDir: string,
  outputDir?: string,
): Promise<ReconciliationReport> {
  const ordersCsv = fs.readFileSync(path.join(dataDir, 'orders.csv'), 'utf-8');
  const stripeEventsJsonl = fs.readFileSync(path.join(dataDir, 'stripe_events.jsonl'), 'utf-8');
  const bankSettlementsCsv = fs.readFileSync(path.join(dataDir, 'bank_settlements.csv'), 'utf-8');
  return runReconciliationFromContents({
    ordersCsv,
    stripeEventsJsonl,
    bankSettlementsCsv,
    datasetLabel: `Files in ${path.basename(dataDir)}`,
    uploadedFiles: {
      orders: 'orders.csv',
      stripeEvents: 'stripe_events.jsonl',
      bankSettlements: 'bank_settlements.csv',
    },
    outputDir,
  });
}
