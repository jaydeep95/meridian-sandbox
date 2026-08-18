/** M2 endpoints. */
import { Router } from 'express';
import * as FacilityController from '../controllers/FacilityController';

export const router = Router();

/** GET /api/facilities */
export const listFacilities = FacilityController.list;
/** POST /api/facilities */
export const createFacility = FacilityController.create;
/** POST /api/facilities/:id/drawdown */
export const requestDrawdown = FacilityController.drawdown;

router.get('/api/facilities', listFacilities);
router.post('/api/facilities', createFacility);
router.post('/api/facilities/:id/drawdown', requestDrawdown);
