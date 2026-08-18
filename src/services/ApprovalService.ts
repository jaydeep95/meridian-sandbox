/**
 * Approval decisions, authority routing, dual approval and delegation (M4).
 *
 * requiresDualApproval reads the committed amount through ExposureCalcService's
 * currency conversion, so a change to exposure logic moves which facilities need
 * two approvers -- the M2 to M4 ripple the impact scenarios look for.
 */
import * as ApprovalRepository from '../repositories/ApprovalRepository';
import * as FacilityRepository from '../repositories/FacilityRepository';
import * as AuditService from '../shared/AuditService';
import * as NotificationService from '../shared/NotificationService';
import { assertDistinctApprovers, requiresDualApproval } from '../rules/DualApprovalRule';
import type { Application } from '../entities/Application';
import type { User } from '../entities/User';

export class ValidationError extends Error {
  readonly status = 400;
}

export class AuthorityError extends Error {
  readonly status = 403;
}

export interface DecisionInput {
  decision: 'Approve' | 'Reject';
  reason_code?: string;
  comment?: string;
  conditions?: { text: string; owner: string; due: string }[];
}

export function recordDecision(actor: User, applicationId: string, input: DecisionInput): {
  application: Application;
  awaiting_second_approval: boolean;
} {
  const application = ApprovalRepository.findById(applicationId);
  if (!application) throw new ValidationError(`Application ${applicationId} not found`);
  if (application.status !== 'Submitted') {
    throw new ValidationError(`Application is ${application.status}; no decision is pending`);
  }

  // Rejection requires a structured reason code; a comment alone is insufficient (M4-04).
  if (input.decision === 'Reject' && !input.reason_code) {
    throw new ValidationError('Rejection requires a structured reason code');
  }

  const history = ApprovalRepository.findHistory(applicationId);
  const priorApprovers = history.filter((h) => h.decision === 'Approve').map((h) => h.approver);
  assertDistinctApprovers(priorApprovers, actor.username);

  const facility = application.facility_id ? FacilityRepository.findById(application.facility_id) : undefined;
  if (facility && input.decision === 'Approve') {
    routeByAuthority(actor, facility.committed_amount);
  }

  ApprovalRepository.saveDecision({
    id: `AD-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e5).toString(36)}`,
    application_id: applicationId,
    approver: actor.username,
    decision: input.decision,
    reason_code: input.reason_code ?? null,
    comment: input.comment ?? null,
    decided_at: new Date().toISOString(),
  });

  AuditService.writeAuditEntry({
    entity: 'Application',
    entity_id: applicationId,
    action: input.decision === 'Approve' ? 'approved' : 'rejected',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: JSON.stringify({ status: application.status }),
    after_value: JSON.stringify({ decision: input.decision, reason: input.reason_code ?? null }),
  });

  if (input.decision === 'Reject') {
    const rejected: Application = { ...application, status: 'Rejected' };
    ApprovalRepository.save(rejected);
    return { application: rejected, awaiting_second_approval: false };
  }

  const approvalCount = priorApprovers.length + 1;
  const needsTwo = facility ? requiresDualApproval(facility) : false;
  if (needsTwo && approvalCount < 2) {
    // Stays Submitted: awaiting a second, distinct approver (M4-02).
    for (const recipient of NotificationService.resolveRecipients(['u.riskofficer'], application.team)) {
      NotificationService.raiseNotification({
        recipient,
        category: 'approval_pending',
        body: `Application ${applicationId} awaits a second approval`,
        link: '/approvals',
      });
    }
    return { application, awaiting_second_approval: true };
  }

  const approved: Application = { ...application, status: 'Approved' };
  ApprovalRepository.save(approved);
  if (input.conditions?.length) applyConditions(actor, applicationId, input.conditions);
  return { application: approved, awaiting_second_approval: false };
}

/** Authority is evaluated against committed amount and enforced server-side (M4-05). */
export function routeByAuthority(actor: User, committedAmount: number): void {
  if (actor.authority_limit < committedAmount) {
    throw new AuthorityError(
      `${actor.username} holds authority of ${actor.authority_limit}, below the committed amount ` +
        `${committedAmount}; the item must escalate to a higher authority`,
    );
  }
}

/** Conditional approval permits activation but tracks conditions to completion (M4-12). */
export function applyConditions(
  actor: User,
  applicationId: string,
  conditions: { text: string; owner: string; due: string }[],
): void {
  for (const condition of conditions) {
    AuditService.writeAuditEntry({
      entity: 'Application',
      entity_id: applicationId,
      action: 'condition_created',
      actor: actor.username,
      actor_role: actor.active_role,
      before_value: null,
      after_value: JSON.stringify(condition),
    });
  }
}

/** Delegation transfers workload, never authority (M4-10). */
export function delegate(actor: User, delegateUser: User, applicationId: string): void {
  const application = ApprovalRepository.findById(applicationId);
  if (!application) throw new ValidationError(`Application ${applicationId} not found`);

  const facility = application.facility_id ? FacilityRepository.findById(application.facility_id) : undefined;
  if (facility && delegateUser.authority_limit < facility.committed_amount) {
    throw new AuthorityError('Delegate does not independently hold sufficient authority');
  }

  AuditService.writeAuditEntry({
    entity: 'Application',
    entity_id: applicationId,
    action: 'delegated',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: JSON.stringify({ original: actor.username }),
    after_value: JSON.stringify({ delegate: delegateUser.username }),
  });
}

export function queueFor(user: User): Application[] {
  return ApprovalRepository.findQueueFor(user);
}
