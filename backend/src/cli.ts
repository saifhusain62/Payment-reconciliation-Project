import 'dotenv/config';
import path from 'node:path';
import { resolveDataPaths } from './routes/api.js';
import { runReconciliationFromDataDir } from './services/reconcileService.js';

// Usage: npm run reconcile -- <folder containing orders.csv, stripe_events.jsonl, bank_settlements.csv>
async function main() {
  const { defaultDataDir, defaultOutputDir } = resolveDataPaths();
  const dataDir = process.argv[2] ? path.resolve(process.argv[2]) : defaultDataDir;
  const report = await runReconciliationFromDataDir(dataDir, defaultOutputDir);
  console.log(
    JSON.stringify(
      {
        status: 'ok',
        dataDir,
        inputStats: report.inputStats,
        orderSummary: report.orderSummary,
        payoutSummary: report.payoutSummary,
        discrepancies: report.discrepancies.length,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
