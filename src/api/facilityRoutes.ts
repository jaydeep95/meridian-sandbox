/** M2 endpoints. */
import { Router } from 'express';
import * as FacilityController from '../controllers/FacilityController';
import { findById } from '../repositories/FacilityRepository';
import { findById as findBorrower } from '../repositories/CustomerRepository';
import { calculateGroupExposure } from '../shared/ExposureCalcService';
import { effectiveLimit } from '../services/LimitService';
import { currentUser, param } from './session';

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

/**
 * Support endpoint (not a graph-declared api_endpoint node): the M2 detail screen
 * needs to read group exposure and the effective limit to render live utilisation.
 */
router.get('/api/facilities/:id/exposure', (req, res) => {
  const user = currentUser(req);
  const facility = findById(param(req, 'id'));
  if (!facility) {
    res.status(404).json({ error: 'Facility not found' });
    return;
  }
  const borrower = findBorrower(user, facility.borrower_id);
  if (!borrower?.group_id) {
    res.status(404).json({ error: 'Facility borrower is not assigned to a group' });
    return;
  }
  res.json({
    exposure: calculateGroupExposure(borrower.group_id),
    effective_limit: effectiveLimit(borrower.group_id),
  });
});
