/** M2 controller: facility listing, creation and the drawdown limit check. */
import type { Request, Response } from 'express';
import * as FacilityRepository from '../repositories/FacilityRepository';
import * as FacilityService from '../services/FacilityService';
import * as LimitService from '../services/LimitService';
import * as PermissionService from '../services/PermissionService';
import * as CustomerRepository from '../repositories/CustomerRepository';
import { calculateGroupExposure } from '../shared/ExposureCalcService';
import { currentUser, param } from '../api/session';

export function list(req: Request, res: Response): void {
  const user = currentUser(req);
  PermissionService.assert(user, 'facility:list');
  const facilities = FacilityRepository.findScoped(user, {
    state: req.query.state as string | undefined,
    facility_type: req.query.facility_type as string | undefined,
  });
  res.json({ count: facilities.length, facilities });
}

export function create(req: Request, res: Response): void {
  const user = currentUser(req);
  PermissionService.assert(user, 'facility:create');
  const facility = FacilityService.createFacility(user, req.body);
  res.status(201).json(facility);
}

/** POST /api/facilities/:id/drawdown -- the PBI-014 enforcement path. */
export function drawdown(req: Request, res: Response): void {
  const user = currentUser(req);
  PermissionService.assert(user, 'facility:list');
  const result = FacilityService.recordDrawdown(user, param(req, 'id'), Number(req.body.amount));

  const facility = FacilityRepository.findById(param(req, 'id'));
  const borrower = facility ? CustomerRepository.findById(user, facility.borrower_id) : undefined;
  const exposure = borrower?.group_id ? calculateGroupExposure(borrower.group_id) : null;

  res.json({
    facility: result.facility,
    projected_utilisation: result.projected_utilisation,
    effective_limit: borrower?.group_id ? LimitService.effectiveLimit(borrower.group_id) : 0,
    group_exposure: exposure,
  });
}
