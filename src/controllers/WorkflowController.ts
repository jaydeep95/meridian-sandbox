/** M4 controller: submission, approval decisions and facility activation. */
import type { Request, Response } from 'express';
import * as ApprovalRepository from '../repositories/ApprovalRepository';
import * as ApprovalService from '../services/ApprovalService';
import * as WorkflowService from '../services/WorkflowService';
import * as FacilityService from '../services/FacilityService';
import * as FacilityRepository from '../repositories/FacilityRepository';
import * as DocumentRepository from '../repositories/DocumentRepository';
import * as PermissionService from '../services/PermissionService';
import { checklistCompleteness } from '../rules/StageDocumentRule';
import { currentUser, param } from '../api/session';

export function submit(req: Request, res: Response): void {
  const user = currentUser(req);
  PermissionService.assert(user, 'application:submit');
  const application = WorkflowService.submitForApproval(user, param(req, 'id'));
  res.json(application);
}

export function decide(req: Request, res: Response): void {
  const user = currentUser(req);
  PermissionService.assert(user, 'approval:decide');
  const result = ApprovalService.recordDecision(user, param(req, 'id'), {
    decision: req.body.decision,
    reason_code: req.body.reason_code,
    comment: req.body.comment,
    conditions: req.body.conditions,
  });
  res.json({
    ...result,
    history: ApprovalRepository.findHistory(param(req, 'id')),
  });
}

/**
 * POST /api/facilities/:id/activate -- the final WF-ONBOARD step.
 * Activation revalidates documents at the moment of activation (M4-08).
 */
export function activate(req: Request, res: Response): void {
  const user = currentUser(req);
  PermissionService.assert(user, 'facility:activate');

  const facility = FacilityRepository.findById(param(req, 'id'));
  if (!facility) {
    res.status(404).json({ error: `Facility ${param(req, 'id')} not found` });
    return;
  }

  const documents = DocumentRepository.findVersions(facility.borrower_id, 'Loan Agreement');
  const checklist = checklistCompleteness('Activation', documents);
  if (!checklist.complete) {
    res.status(422).json({
      error: 'Activation blocked: mandatory documents missing or expired',
      outstanding: checklist.outstanding,
    });
    return;
  }

  const approved = FacilityService.transitionState(user, facility.id, 'Approved');
  const active = FacilityService.transitionState(user, approved.id, 'Active');
  res.json(active);
}

export function queue(req: Request, res: Response): void {
  const user = currentUser(req);
  PermissionService.assert(user, 'approval:decide');
  res.json({ items: ApprovalService.queueFor(user) });
}
