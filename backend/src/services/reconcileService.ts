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
  sheetName?: string;
  datasetLabel?: string;
  uploadedFiles?: {
    orders: string;
    stripeEvents: string;
    bankSettlements: string;
  };
  outputDir?: string;
}

export interface SavedRunSummary {
  id: string;
  sheetName: string;
  createdAt: string;
  uploadedFiles: {
    orders: string;
    stripeEvents: string;
    bankSettlements: string;
  } | null;
  ordersCount: number;
  discrepancyCount: number;
  reconciliationRatePct: number;
  totalExpectedPayouts: number;
  matchedPayouts: number;
}

function deriveSheetName(input: RunFilesInput): string {
  const trimmed = input.sheetName?.trim();
  if (trimmed) return trimmed;
  if (input.uploadedFiles?.orders) {
    const base = path.basename(input.uploadedFiles.orders, path.extname(input.uploadedFiles.orders));
    const datePart = new Date().toISOString().slice(0, 10);
    return `${base} (${datePart})`;
  }
  return `Reconcile ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`;
}

function writeReportArtifacts(report: ReconciliationReport, outputDir?: string): void {
  if (!outputDir) return;
  fs.mkdirSync(outputDir, { recursive: true });
  fs.writeFileSync(path.join(outputDir, LAST_RUN_FILENAME), JSON.stringify(report), 'utf-8');
  fs.writeFileSync(path.join(outputDir, 'report.json'), JSON.stringify(report, null, 2), 'utf-8');
  fs.writeFileSync(path.join(outputDir, 'REPORT.md'), generateMarkdownReport(report), 'utf-8');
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
  const sheetName = deriveSheetName(input);
  report.sheetName = sheetName;
  report.datasetLabel = sheetName;
  if (input.uploadedFiles) {
    report.uploadedFiles = input.uploadedFiles;
  }

  const db = getPrisma();
  if (db) {
    try {
      const runId = await persistRunIdempotently(
        db,
        inputHash,
        sheetName,
        ordersResult,
        stripeResult,
        bankResult,
        report,
      );
      if (runId) {
        report.runId = runId;
      }
    } catch (err) {
      // Log without leaking raw financial payloads
      console.warn('Database persistence skipped or failed:', (err as Error).message);
    }
  }

  latestReport = report;
  writeReportArtifacts(report, input.outputDir);

  return report;
}

async function persistRunIdempotently(
  db: PrismaClient,
  inputHash: string,
  sheetName: string,
  ordersResult: ReturnType<typeof parseOrdersCsv>,
  stripeResult: ReturnType<typeof parseStripeEventsJsonl>,
  bankResult: ReturnType<typeof parseBankSettlementsCsv>,
  report: ReconciliationReport,
): Promise<string> {
  const existingRun = await db.reconciliationRun.findUnique({ where: { inputHash } });
  if (existingRun) {
    const updatedReport = { ...report, runId: existingRun.id, sheetName };
    await db.reconciliationRun.update({
      where: { id: existingRun.id },
      data: {
        sheetName,
        uploadedFilesJson: (report.uploadedFiles ?? null) as unknown as Prisma.InputJsonValue,
        reportJson: updatedReport as unknown as Prisma.InputJsonValue,
      },
    });
    return existingRun.id;
  }

  const runId = await db.$transaction(async (tx) => {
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
        sheetName,
        uploadedFilesJson: (report.uploadedFiles ?? null) as unknown as Prisma.InputJsonValue,
        reportJson: report as unknown as Prisma.InputJsonValue,
        ordersCount: report.inputStats.ordersTotalRows,
        rawEventsCount: report.inputStats.stripeRawLines,
        uniqueEventsCount: report.inputStats.stripeUniqueEvents,
        duplicateEventsCount: report.inputStats.stripeDuplicateWebhooksDeduplicated,
        bankRowsCount: report.inputStats.bankTotalRows,
        summaryJson: {
          orderSummary: report.orderSummary,
          payoutSummary: report.payoutSummary,
          currencySummaries: report.currencySummaries,
          discrepancyCount: report.discrepancies.length,
        } as unknown as Prisma.InputJsonValue,
      },
    });

    await tx.reconciliationRun.update({
      where: { id: run.id },
      data: {
        reportJson: { ...report, runId: run.id, sheetName } as unknown as Prisma.InputJsonValue,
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
    return run.id;
  });
  return runId;
}

export async function listSavedRuns(): Promise<SavedRunSummary[]> {
  const db = getPrisma();
  if (!db) return [];
  const runs = await db.reconciliationRun.findMany({
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      sheetName: true,
      createdAt: true,
      ordersCount: true,
      uploadedFilesJson: true,
      summaryJson: true,
      _count: { select: { results: true } },
    },
  });

  return runs.map((r) => {
    const summary = (r.summaryJson ?? {}) as {
      orderSummary?: { totalOrdersEvaluated?: number; reconciliationRatePct?: number };
      payoutSummary?: { totalExpectedPayouts?: number; matchedPayouts?: number };
      discrepancyCount?: number;
    };
    const uploadedFiles = (r.uploadedFilesJson ?? null) as SavedRunSummary['uploadedFiles'];
    return {
      id: r.id,
      sheetName: r.sheetName,
      createdAt: r.createdAt.toISOString(),
      uploadedFiles,
      ordersCount: summary.orderSummary?.totalOrdersEvaluated ?? r.ordersCount,
      discrepancyCount: summary.discrepancyCount ?? r._count.results,
      reconciliationRatePct: summary.orderSummary?.reconciliationRatePct ?? 0,
      totalExpectedPayouts: summary.payoutSummary?.totalExpectedPayouts ?? 0,
      matchedPayouts: summary.payoutSummary?.matchedPayouts ?? 0,
    };
  });
}

export async function activateSavedRun(
  id: string,
  outputDir?: string,
): Promise<ReconciliationReport | null> {
  const db = getPrisma();
  if (!db) return null;
  const run = await db.reconciliationRun.findUnique({ where: { id } });
  if (!run || !run.reportJson) return null;

  const report = run.reportJson as unknown as ReconciliationReport;
  report.runId = run.id;
  report.sheetName = run.sheetName;
  report.datasetLabel = run.sheetName;
  latestReport = report;
  writeReportArtifacts(report, outputDir);
  return report;
}

export async function deleteSavedRun(id: string): Promise<boolean> {
  const db = getPrisma();
  if (!db) return false;
  try {
    await db.reconciliationRun.delete({ where: { id } });
    if (latestReport?.runId === id) {
      latestReport = null;
    }
    return true;
  } catch {
    return false;
  }
}

export async function restoreLatestFromDatabase(outputDir?: string): Promise<ReconciliationReport | null> {
  const db = getPrisma();
  if (!db) return null;
  try {
    const latest = await db.reconciliationRun.findFirst({
      where: { reportJson: { not: Prisma.DbNull } },
      orderBy: { createdAt: 'desc' },
    });
    if (!latest || !latest.reportJson) return null;
    const report = latest.reportJson as unknown as ReconciliationReport;
    report.runId = latest.id;
    report.sheetName = latest.sheetName;
    report.datasetLabel = latest.sheetName;
    latestReport = report;
    writeReportArtifacts(report, outputDir);
    return report;
  } catch {
    return null;
  }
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
