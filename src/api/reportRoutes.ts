/** M6 endpoints. */
import { Router } from 'express';
import * as ReportController from '../controllers/ReportController';

export const router = Router();

/** GET /api/dashboard */
export const getDashboard = ReportController.dashboard;
/** POST /api/reports/:reportKey/run */
export const runReport = ReportController.run;
/** POST /api/reports/:reportKey/export */
export const exportReport = ReportController.exportReport;

router.get('/api/dashboard', getDashboard);
router.post('/api/reports/:reportKey/run', runReport);
router.post('/api/reports/:reportKey/export', exportReport);
