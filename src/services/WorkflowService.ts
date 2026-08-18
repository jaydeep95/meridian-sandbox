/**
 * Workflow stage transitions with module gate validation (M4).
 *
 * The gate set is assembled from the modules that own each rule: KYC from M1,
 * documents from M3. That is the WF-ONBOARD backbone -- a failure in any upstream
 * module blocks the M4 transition, and the outstanding items name their owner.
 */
import * as ApprovalRepository from '../repositories/ApprovalRepository';
import * as DocumentRepository from '../repositories/DocumentRepository';
import * as CustomerRepository from '../repositories/CustomerRepository';
import * as AuditService from '../shared/AuditService';
import * as NotificationService from '../shared/NotificationService';
import { evaluateGates, isForwardTransition, outstandingGateItems } from '../rules/StageGateRule';
import { checklistCompleteness } from '../rules/StageDocumentRule';
import { isKycComplete } from '../rules/KycCompletenessRule';
import type { GateResult } from '../rules/StageGateRule';
import type { Application } from '../entities/Application';
import type { User } from '../entities/User';

export class ValidationError extends Error {
  readonly status = 400;
}

export class GateError extends Error {
  readonly status = 422;
  constructor(message: string, readonly outstanding: string[]) {
    super(message);
  }
}

/** Assemble every module-owned gate guarding the target stage. */
export function gatesFor(application: Application, targetStage: string): GateResult[] {
  const parties = CustomerRepository.findRelatedParties(application.borrower_id);
  const documents = DocumentRepository.findVersions(application.borrower_id, 'KYC Identification')
    .concat(DocumentRepository.findVersions(application.borrower_id, 'Board Resolution'))
    .concat(DocumentRepository.findVersions(application.borrower_id, 'Financial Statement'))
    .concat(DocumentRepository.findVersions(application.borrower_id, 'Tax Return'))
    .concat(DocumentRepository.findVersions(application.borrower_id, 'Credit Memo'))
    .concat(DocumentRepository.findVersions(application.borrower_id, 'Loan Agreement'));

  const kycComplete = isKycComplete(parties);
  const checklist = checklistCompleteness(application.stage, documents);

  return [
    {
      gate: 'KYC completeness',
      module: 'M1',
      satisfied: kycComplete,
      detail: kycComplete
        ? 'Every controlling party is complete'
        : 'One or more controlling parties have outstanding KYC items',
    },
    {
      gate: 'Mandatory documents',
      module: 'M3',
      satisfied: checklist.complete,
      detail: checklist.complete
        ? 'Checklist complete'
        : `Outstanding: ${checklist.outstanding.join(', ')}`,
    },
  ];
}

export function advanceStage(actor: User, applicationId: string, targetStage: Application['stage']): Application {
  const application = ApprovalRepository.findById(applicationId);
  if (!application) throw new ValidationError(`Application ${applicationId} not found`);
  if (!isForwardTransition(application.stage, targetStage)) {
    throw new ValidationError(
      `Transition ${application.stage} to ${targetStage} is not a valid forward move`,
    );
  }

  const { passed, outstanding } = evaluateGates(gatesFor(application, targetStage));
  if (!passed) {
    throw new GateError(
      `Stage transition blocked by ${outstanding.length} unsatisfied gate(s)`,
      outstandingGateItems(gatesFor(application, targetStage)),
    );
  }

  const updated: Application = { ...application, stage: targetStage };
  ApprovalRepository.save(updated);
  AuditService.writeAuditEntry({
    entity: 'Application',
    entity_id: applicationId,
    action: 'stage_changed',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: JSON.stringify({ stage: application.stage }),
    after_value: JSON.stringify({ stage: targetStage }),
  });
  return updated;
}

/**
 * Pre-submission validation is authoritative server-side even when the wizard's
 * client-side checks passed (M4-07).
 */
export function submitForApproval(actor: User, applicationId: string): Application {
  const application = ApprovalRepository.findById(applicationId);
  if (!application) throw new ValidationError(`Application ${applicationId} not found`);
  if (application.status === 'Submitted') {
    throw new ValidationError('Application is already submitted; a second submission is rejected');
  }

  const gates = gatesFor(application, 'Approval');
  const { passed } = evaluateGates(gates);
  if (!passed) {
    throw new GateError('Submission blocked by outstanding items', outstandingGateItems(gates));
  }

  const submitted: Application = {
    ...application,
    stage: 'Approval',
    status: 'Submitted',
    submitted_at: new Date().toISOString(),
  };
  ApprovalRepository.save(submitted);
  AuditService.writeAuditEntry({
    entity: 'Application',
    entity_id: applicationId,
    action: 'submitted_for_approval',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: JSON.stringify({ status: application.status }),
    after_value: JSON.stringify({ status: 'Submitted' }),
  });

  // Delivery is best-effort and must never roll back the transition (M4-13).
  for (const recipient of NotificationService.resolveRecipients(['u.underwriter'], application.team)) {
    NotificationService.raiseNotification({
      recipient,
      category: 'approval_pending',
      body: `Application ${applicationId} awaits your approval decision`,
      link: '/approvals',
    });
  }
  return submitted;
}

/** Withdrawal is permitted only before a final decision (M4-14). */
export function withdraw(actor: User, applicationId: string, reason: string): Application {
  const application = ApprovalRepository.findById(applicationId);
  if (!application) throw new ValidationError(`Application ${applicationId} not found`);
  if (application.status === 'Approved') {
    throw new ValidationError('Cannot withdraw after final approval; cancel the facility instead');
  }

  const withdrawn: Application = { ...application, status: 'Withdrawn' };
  ApprovalRepository.save(withdrawn);
  AuditService.writeAuditEntry({
    entity: 'Application',
    entity_id: applicationId,
    action: 'withdrawn',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: JSON.stringify({ status: application.status }),
    after_value: JSON.stringify({ status: 'Withdrawn', reason }),
  });
  return withdrawn;
}
