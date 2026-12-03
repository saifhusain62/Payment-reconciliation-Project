import cors from 'cors';
import express, { NextFunction, Request, Response } from 'express';
import { createApiRouter, resolveDataPaths } from './routes/api.js';

export function createApp(options?: { outputDir?: string }) {
  const app = express();
  app.use(cors());
  app.use(express.json());

  const defaults = resolveDataPaths();
  const outputDir = options?.outputDir ?? defaults.defaultOutputDir;

  app.get('/', (_req: Request, res: Response) => {
    res.json({
      service: 'relyn-reconciliation-api',
      status: 'ok',
      health: '/api/health',
      runs: '/api/reconciliation/runs',
      dashboard: 'http://localhost:5173',
    });
  });

  app.use('/api', createApiRouter(outputDir));

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Unhandled API error:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}

