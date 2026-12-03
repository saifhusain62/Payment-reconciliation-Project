import 'dotenv/config';
import { createApp } from './app.js';
import { resolveDataPaths } from './routes/api.js';
import { loadPersistedReport, restoreLatestFromDatabase } from './services/reconcileService.js';

const PORT = Number(process.env.PORT ?? 4000);
const { defaultOutputDir } = resolveDataPaths();

// The dashboard only ever shows data the user uploaded. On startup we restore their last upload
// (if any) from disk or PostgreSQL; we never pre-load the bundled sample files.
async function startServer() {
  const restored = loadPersistedReport(defaultOutputDir) ?? (await restoreLatestFromDatabase(defaultOutputDir));
  if (restored) {
    console.log(
      `Restored last uploaded run (${restored.sheetName ?? restored.generatedAt}): ${restored.orderSummary.totalOrdersEvaluated} orders, ${restored.discrepancies.length} discrepancies.`,
    );
  } else {
    console.log('No uploaded data yet. Upload the three export files from the dashboard to run a reconciliation.');
  }

  const app = createApp({ outputDir: defaultOutputDir });
  app.listen(PORT, () => {
    console.log(`Relyn Reconciliation API listening on http://localhost:${PORT}`);
  });
}

void startServer();
