/** M5 controller: covenant list, test entry and breach waiver. */
import type { Request, Response } from 'express';
import * as CovenantRepository from '../repositories/CovenantRepository';
import * as FacilityRepository from '../repositories/FacilityRepository';
import * as CovenantService from '../services/CovenantService';
import * as MonitoringService from '../services/MonitoringService';
import * as PermissionService from '../services/PermissionService';
import { currentUser, param } from '../api/session';

export function list(req: Request, res: Response): void {
  const user = currentUser(req);
  PermissionService.assert(user, 'covenant:list');
  const covenants = CovenantRepository.findScoped(user, param(req, 'id')).map((covenant) => {
    // Latest non-superseded result drives the grid status and headroom (M5-12).
    const history = CovenantRepository.findTestHistory(covenant.id).filter((t) => t.superseded === 0);
    const latest = history[history.length - 1];
    return {
      ...covenant,
      latest_result: latest ? latest.result_value : null,
      latest_outcome: latest ? latest.outcome : null,
    };
  });
  // The facility's own state rides along with its covenants. The screen governs
  // whether a covenant can be defined at all on that state, so it has to know it,
  // and it is already fetching this endpoint.
  const facility = FacilityRepository.findById(param(req, 'id'));
  res.json({
    count: covenants.length,
    covenants,
    facility_state: facility ? facility.state : null,
    definable: facility ? CovenantService.DEFINABLE_STATES.includes(facility.state) : false,
  });
}

/**
 * POST /api/facilities/:id/covenants -- PBI-057, define a covenant on a facility.
 *
 * The service already knew how to do this and audit it; there was simply no way
 * in from outside. Validation, the facility-state guard and the audit entry all
 * live in CovenantService, so this only shapes the request.
 */
export function create(req: Request, res: Response): void {
  const user = currentUser(req);
  PermissionService.assert(user, 'covenant:define');
  const facilityId = param(req, 'id');
  const body = req.body ?? {};
  const threshold = body.threshold === '' || body.threshold === undefined
    ? null : Number(body.threshold);
  const covenant = CovenantService.defineCovenant(user, {
    id: `COV-${Date.now().toString(36).toUpperCase()}`,
    facility_id: facilityId,
    covenant_type: String(body.covenant_type ?? '').trim(),
    operator: body.operator,
    threshold: threshold as number,
    frequency: body.frequency,
    effective_from: String(body.effective_from ?? new Date().toISOString().slice(0, 10)),
    version: 1,
  });
  res.status(201).json(covenant);
}

/** POST /api/covenants/:id/tests -- entry point of WF-COVENANT-BREACH. */
export function recordTest(req: Request, res: Response): void {
  const user = currentUser(req);
  PermissionService.assert(user, 'covenant:test');
  const result = CovenantService.recordTestResult(
    user,
    param(req, 'id'),
    String(req.body.period),
    Number(req.body.result_value),
  );
  res.status(201).json(result);
}

export function waive(req: Request, res: Response): void {
  const user = currentUser(req);
  PermissionService.assert(user, 'breach:waive');
  const breach = MonitoringService.waiveBreach(
    user,
    param(req, 'id'),
    String(req.body.rationale ?? ''),
    String(req.body.expiry ?? ''),
  );
  res.json(breach);
}
