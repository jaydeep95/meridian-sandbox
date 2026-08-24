/** Express bootstrap: mounts every module's routes and maps typed errors to status codes. */
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { router as customerRoutes } from './api/customerRoutes';
import { router as facilityRoutes } from './api/facilityRoutes';
import { router as documentRoutes } from './api/documentRoutes';
import { router as workflowRoutes } from './api/workflowRoutes';
import { router as covenantRoutes } from './api/covenantRoutes';
import { router as reportRoutes } from './api/reportRoutes';
import { router as adminRoutes } from './api/adminRoutes';
import { seed } from './db/seed';

export function createApp() {
  const app = express();
  app.use(express.json());

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'meridian', phase: 2,
               test_reset: process.env.MERIDIAN_TEST_RESET === '1' });
  });

  /*
   * POST /api/test/reset -- restore the seeded baseline.
   *
   * OFF UNLESS ASKED FOR. This drops every row in the database, so it is
   * registered only when MERIDIAN_TEST_RESET=1. A reset route that exists
   * unconditionally is a data-loss endpoint one misrouted request away from
   * firing, and no amount of "it's only a sandbox" makes that acceptable to
   * leave mounted by default.
   *
   * It exists because specs mutate a persistent sqlite file: without it the
   * estate drifts run over run and any spec asserting a count is true once.
   * The server holds the only handle, so it has to do the reseeding itself.
   */
  if (process.env.MERIDIAN_TEST_RESET === '1') {
    app.post('/api/test/reset', (_req, res) => {
      seed();
      res.json({ status: 'reseeded' });
    });
  }

  app.use(adminRoutes);
  app.use(customerRoutes);
  app.use(facilityRoutes);
  app.use(documentRoutes);
  app.use(workflowRoutes);
  app.use(covenantRoutes);
  app.use(reportRoutes);

  // Services throw typed errors carrying a status; anything else is a genuine 500.
  app.use((error: Error & { status?: number; detail?: unknown; outstanding?: unknown },
           _req: Request, res: Response, _next: NextFunction) => {
    const status = error.status ?? 500;
    const payload: Record<string, unknown> = { error: error.message };
    if (error.detail !== undefined) payload.detail = error.detail;
    if (error.outstanding !== undefined) payload.outstanding = error.outstanding;
    if (status === 500) payload.stack = error.stack;
    res.status(status).json(payload);
  });

  return app;
}

const isMain = process.argv[1]?.endsWith('server.ts') || process.argv[1]?.endsWith('server.js');
if (isMain) {
  const port = Number(process.env.PORT ?? 3001);
  createApp().listen(port, () => {
    console.log(`[meridian] backend listening on http://localhost:${port}`);
  });
}
