import { NextFunction, Request, Response, Router } from 'express';
import multer from 'multer';
import path from 'node:path';
import { detectFileKind } from '../reconciliation/columns.js';
import {
  activateSavedRun,
  clearLatestReport,
  deleteSavedRun,
  getLatestReport,
  listSavedRuns,
  runReconciliationFromContents,
} from '../services/reconcileService.js';
import { generateMarkdownReport } from '../services/reportGenerator.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: 3 },
});

const FILE_FIELDS = ['orders', 'stripe_events', 'bank_settlements'] as const;
type FileField = (typeof FILE_FIELDS)[number];

class NoDataError extends Error {}

/**
 * Sorts the uploaded files into orders / processor events / bank settlements by looking at their
 * contents, so files dropped into the wrong slot (or all together) still reconcile correctly.
 * Falls back to the form field name only when the contents are not conclusive.
 */
function assignUploadedFiles(
  files: Express.Multer.File[],
): { assigned: Record<FileField, Express.Multer.File>; error?: undefined } | { error: string } {
  if (files.length !== 3) {
    return {
      error: `Upload exactly three files: orders CSV, processor events (JSONL) and bank settlements CSV. Received ${files.length}.`,
    };
  }
  const assigned: Partial<Record<FileField, Express.Multer.File>> = {};
  const unresolved: Express.Multer.File[] = [];
  for (const f of files) {
    const kind = detectFileKind(f.buffer.toString('utf-8'));
    if (kind !== 'unknown' && !assigned[kind]) assigned[kind] = f;
    else unresolved.push(f);
  }
  for (const f of unresolved) {
    const byField = FILE_FIELDS.find((k) => k === f.fieldname && !assigned[k]);
    const slot = byField ?? FILE_FIELDS.find((k) => !assigned[k]);
    if (slot) assigned[slot] = f;
  }
  const missing = FILE_FIELDS.filter((k) => !assigned[k]);
  if (missing.length > 0) {
    return { error: `Could not identify the ${missing.join(', ')} file. Check the files' headers.` };
  }
  return { assigned: assigned as Record<FileField, Express.Multer.File> };
}

export function createApiRouter(defaultOutputDir: string): Router {
  const router = Router();

  const ensureReport = async () => {
    const report = getLatestReport();
    if (!report) throw new NoDataError();
    return report;
  };

  router.get('/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', service: 'relyn-reconciliation-api', timestamp: new Date().toISOString() });
  });

  router.get('/reconciliation/status', (_req: Request, res: Response) => {
    const report = getLatestReport();
    res.json({
      hasData: Boolean(report),
      runId: report?.runId ?? null,
      sheetName: report?.sheetName ?? report?.datasetLabel ?? null,
      generatedAt: report?.generatedAt ?? null,
      uploadedFiles: report?.uploadedFiles ?? null,
    });
  });

  router.get('/reconciliation/runs', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const items = await listSavedRuns();
      res.json({ total: items.length, items });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/reconciliation/runs/:id/activate',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const id = String(req.params.id ?? '');
        const report = await activateSavedRun(id, defaultOutputDir);
        if (!report) {
          res.status(404).json({ error: 'Saved reconciliation sheet not found.' });
          return;
        }
        res.json({
          status: 'activated',
          runId: report.runId ?? id,
          sheetName: report.sheetName ?? report.datasetLabel ?? 'Saved Sheet',
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete(
    '/reconciliation/runs/:id',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const id = String(req.params.id ?? '');
        const deleted = await deleteSavedRun(id);
        if (!deleted) {
          res.status(404).json({ error: 'Saved reconciliation sheet not found.' });
          return;
        }
        res.json({ status: 'deleted' });
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete('/reconciliation', (_req: Request, res: Response) => {
    clearLatestReport(defaultOutputDir);
    res.json({ status: 'cleared' });
  });

  router.post(
    '/reconciliation/run',
    upload.fields([
      { name: 'orders', maxCount: 1 },
      { name: 'stripe_events', maxCount: 1 },
      { name: 'bank_settlements', maxCount: 1 },
      { name: 'files', maxCount: 3 },
    ]),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const fileMap = (req.files as Record<string, Express.Multer.File[]> | undefined) ?? {};
        const files = Object.values(fileMap).flat();
        if (files.length === 0) {
          res.status(400).json({
            error:
              'No files uploaded. Upload your orders CSV, processor events JSONL and bank settlements CSV to run a reconciliation.',
          });
          return;
        }
        const result = assignUploadedFiles(files);
        if (result.error !== undefined) {
          res.status(400).json({ error: result.error });
          return;
        }
        const { orders, stripe_events, bank_settlements } = result.assigned;
        const sheetName =
          typeof req.body?.sheetName === 'string' && req.body.sheetName.trim()
            ? req.body.sheetName.trim()
            : undefined;
        try {
          const report = await runReconciliationFromContents({
            ordersCsv: orders.buffer.toString('utf-8'),
            stripeEventsJsonl: stripe_events.buffer.toString('utf-8'),
            bankSettlementsCsv: bank_settlements.buffer.toString('utf-8'),
            sheetName,
            datasetLabel: sheetName ?? 'Uploaded files',
            uploadedFiles: {
              orders: orders.originalname,
              stripeEvents: stripe_events.originalname,
              bankSettlements: bank_settlements.originalname,
            },
            outputDir: defaultOutputDir,
          });
          res.json({
            status: 'completed',
            runId: report.runId ?? null,
            sheetName: report.sheetName ?? report.datasetLabel,
            datasetLabel: report.datasetLabel,
            uploadedFiles: report.uploadedFiles,
            inputStats: report.inputStats,
            orderSummary: report.orderSummary,
            payoutSummary: report.payoutSummary,
            discrepancyCount: report.discrepancies.length,
            validationIssuesCount: report.validationIssues.length,
          });
        } catch (parseErr) {
          res.status(400).json({
            error: parseErr instanceof Error ? parseErr.message : String(parseErr),
          });
        }
      } catch (err) {
        next(err);
      }
    },
  );

  router.get('/reconciliation/summary', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const report = await ensureReport();
      res.json({
        runId: report.runId ?? null,
        sheetName: report.sheetName ?? report.datasetLabel ?? 'Uploaded files',
        generatedAt: report.generatedAt,
        datasetLabel: report.datasetLabel ?? 'Uploaded files',
        uploadedFiles: report.uploadedFiles ?? null,
        inputStats: report.inputStats,
        orderSummary: report.orderSummary,
        payoutSummary: report.payoutSummary,
        currencySummaries: report.currencySummaries,
        normalizationObservations: report.normalizationObservations,
        validationIssues: report.validationIssues,
        validationIssuesCount: report.validationIssues.length,
        discrepancyCount: report.discrepancies.length,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/reconciliation/results', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const report = await ensureReport();
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      const currency = typeof req.query.currency === 'string' ? req.query.currency.toUpperCase() : undefined;
      const search = typeof req.query.search === 'string' ? req.query.search.trim().toUpperCase() : undefined;
      const page = Math.max(1, Number.parseInt(String(req.query.page ?? '1'), 10) || 1);
      const limit = Math.min(200, Math.max(1, Number.parseInt(String(req.query.limit ?? '50'), 10) || 50));

      let items = report.orderResults;
      if (status && status !== 'all') {
        items = items.filter((i) => i.status === status);
      }
      if (currency && currency !== 'ALL') {
        items = items.filter(
          (i) => i.order?.currency === currency || i.events.some((e) => e.currency === currency),
        );
      }
      if (search) {
        items = items.filter(
          (i) =>
            i.orderId.includes(search) ||
            (i.order?.customerId.toUpperCase().includes(search) ?? false) ||
            (i.order?.paymentRef?.toUpperCase().includes(search) ?? false),
        );
      }

      const total = items.length;
      const start = (page - 1) * limit;
      const paged = items.slice(start, start + limit);

      res.json({ total, page, limit, items: paged });
    } catch (err) {
      next(err);
    }
  });

  router.get('/reconciliation/results/:orderId', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const report = await ensureReport();
      const targetId = String(req.params.orderId).trim().toUpperCase();
      const found = report.orderResults.find((r) => r.orderId === targetId);
      if (!found) {
        res.status(404).json({ error: `Order ${targetId} not found in reconciliation results.` });
        return;
      }
      res.json(found);
    } catch (err) {
      next(err);
    }
  });

  router.get('/transactions', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const report = await ensureReport();
      const currency = typeof req.query.currency === 'string' ? req.query.currency.toUpperCase() : undefined;
      const status = typeof req.query.status === 'string' ? req.query.status.toLowerCase() : undefined;
      const search = typeof req.query.search === 'string' ? req.query.search.trim().toUpperCase() : undefined;
      const page = Math.max(1, Number.parseInt(String(req.query.page ?? '1'), 10) || 1);
      const limit = Math.min(200, Math.max(1, Number.parseInt(String(req.query.limit ?? '50'), 10) || 50));

      let items = report.orderResults;
      if (currency && currency !== 'ALL') {
        items = items.filter((i) => i.order?.currency === currency);
      }
      if (status && status !== 'all') {
        items = items.filter((i) => i.order?.status === status);
      }
      if (search) {
        items = items.filter(
          (i) =>
            i.orderId.includes(search) ||
            (i.order?.customerId.toUpperCase().includes(search) ?? false) ||
            (i.order?.paymentRef?.toUpperCase().includes(search) ?? false),
        );
      }

      const total = items.length;
      const start = (page - 1) * limit;
      res.json({ total, page, limit, items: items.slice(start, start + limit) });
    } catch (err) {
      next(err);
    }
  });

  router.get('/transactions/:id', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const report = await ensureReport();
      const targetId = String(req.params.id).trim().toUpperCase();
      const found = report.orderResults.find((r) => r.orderId === targetId);
      if (!found) {
        res.status(404).json({ error: `Transaction ${targetId} not found.` });
        return;
      }
      res.json(found);
    } catch (err) {
      next(err);
    }
  });

  router.get('/discrepancies', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const report = await ensureReport();
      const type = typeof req.query.type === 'string' ? req.query.type : undefined;
      const category = typeof req.query.category === 'string' ? req.query.category : undefined;
      const currency = typeof req.query.currency === 'string' ? req.query.currency.toUpperCase() : undefined;

      let items = report.discrepancies;
      if (type && type !== 'all') items = items.filter((d) => d.type === type);
      if (category && category !== 'all') items = items.filter((d) => d.category === category);
      if (currency && currency !== 'ALL') items = items.filter((d) => d.currency === currency);

      res.json({ total: items.length, items });
    } catch (err) {
      next(err);
    }
  });

  router.get('/payouts', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const report = await ensureReport();
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      const currency = typeof req.query.currency === 'string' ? req.query.currency.toUpperCase() : undefined;

      let items = report.payoutResults;
      if (status && status !== 'all') items = items.filter((p) => p.status === status);
      if (currency && currency !== 'ALL') items = items.filter((p) => p.currency === currency);

      res.json({ total: items.length, items });
    } catch (err) {
      next(err);
    }
  });

  router.get('/export/report.json', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const report = await ensureReport();
      res.setHeader('Content-Disposition', 'attachment; filename="report.json"');
      res.json(report);
    } catch (err) {
      next(err);
    }
  });

  router.get('/export/report.md', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const report = await ensureReport();
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="REPORT.md"');
      res.send(generateMarkdownReport(report));
    } catch (err) {
      next(err);
    }
  });

  router.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof NoDataError) {
      res.status(404).json({
        error: 'No reconciliation has been run yet. Upload your three export files first.',
        code: 'NO_DATA',
      });
      return;
    }
    if (err instanceof multer.MulterError) {
      res.status(400).json({ error: `Upload rejected: ${err.message}` });
      return;
    }
    next(err);
  });

  return router;
}

export function resolveDataPaths() {
  const defaultDataDir = process.env.DATA_DIR
    ? path.resolve(process.env.DATA_DIR)
    : path.resolve(process.cwd(), '../data/candidate_pack/data');
  const defaultOutputDir = process.env.OUTPUT_DIR
    ? path.resolve(process.env.OUTPUT_DIR)
    : path.resolve(process.cwd(), '..');
  return { defaultDataDir, defaultOutputDir };
}

