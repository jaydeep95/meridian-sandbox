/** M5 endpoints. */
import { Router } from 'express';
import * as CovenantController from '../controllers/CovenantController';
import * as MonitoringService from '../services/MonitoringService';
import { currentUser } from './session';

export const router = Router();

/** GET /api/facilities/:id/covenants */
export const listCovenants = CovenantController.list;
/** POST /api/facilities/:id/covenants */
export const defineCovenant = CovenantController.create;
/** POST /api/covenants/:id/tests */
export const recordCovenantTest = CovenantController.recordTest;
/** POST /api/breaches/:id/waive */
export const waiveBreach = CovenantController.waive;

router.get('/api/facilities/:id/covenants', listCovenants);
router.post('/api/facilities/:id/covenants', defineCovenant);
router.post('/api/covenants/:id/tests', recordCovenantTest);
router.post('/api/breaches/:id/waive', waiveBreach);
router.get('/api/monitoring/watchlist', (req, res) => {
  res.json({ watchlist: MonitoringService.watchlist(currentUser(req)) });
});
