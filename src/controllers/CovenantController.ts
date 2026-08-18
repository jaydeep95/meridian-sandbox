/** M5 controller: covenant list, test entry and breach waiver. */
import type { Request, Response } from 'express';
import * as CovenantRepository from '../repositories/CovenantRepository';
import * as CovenantService from '../services/CovenantService';
import * as MonitoringService from '../services/MonitoringService';
import * as PermissionService from '../services/PermissionService';
import { currentUser, param } from '../api/session';

export function list(req: Request, res: Response): void {
  const user = currentUser(req);
  PermissionService.assert(user, 'covenant:list');
  const covenants = CovenantRepository.findScoped(user, param(req, 'id'));
  res.json({ count: covenants.length, covenants });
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
