/**
 * Facility lifecycle, drawdown/repayment recording, and drawdown suspension (M2).
 *
 * recordDrawdown is the enforcement point for PBI-014: it consults GroupLimitRule,
 * which consults ExposureCalcService, and writes an audit entry carrying the
 * projected breach amount when it blocks (PBI-014-AC4).
 */
import * as FacilityRepository from '../repositories/FacilityRepository';
import * as CustomerRepository from '../repositories/CustomerRepository';
import * as AuditService from '../shared/AuditService';
import * as NotificationService from '../shared/NotificationService';
import { checkDrawdownAgainstLimit } from '../rules/GroupLimitRule';
import { effectiveLimit } from './LimitService';
import type { Facility } from '../entities/Facility';
import type { FacilityTransaction } from '../entities/FacilityTransaction';
import type { User } from '../entities/User';

export class ValidationError extends Error {
  readonly status = 400;
}

export class LimitBreachError extends Error {
  readonly status = 409;
  constructor(message: string, readonly detail: Record<string, unknown>) {
    super(message);
  }
}

const VALID_TRANSITIONS: Record<string, string[]> = {
  Proposed: ['Approved', 'Cancelled'],
  Approved: ['Active', 'Cancelled'],
  Active: ['Suspended', 'Matured', 'Cancelled'],
  Suspended: ['Active', 'Matured'],
  Matured: [],
  Cancelled: [],
};

export function createFacility(
  actor: User,
  input: Omit<Facility, 'state' | 'drawn_balance' | 'drawdown_suspended'>,
): Facility {
  if (input.committed_amount <= 0) throw new ValidationError('Committed amount must be positive');
  const borrower = CustomerRepository.findById(actor, input.borrower_id);
  if (!borrower) throw new ValidationError(`Borrower ${input.borrower_id} not found in scope`);
  if (borrower.status === 'Draft') {
    throw new ValidationError('Cannot create a facility against a borrower in Draft state');
  }

  const facility: Facility = { ...input, state: 'Proposed', drawn_balance: 0, drawdown_suspended: 0 };
  FacilityRepository.save(facility);
  AuditService.writeAuditEntry({
    entity: 'Facility',
    entity_id: facility.id,
    action: 'created',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: null,
    after_value: JSON.stringify({ committed: facility.committed_amount, state: facility.state }),
  });
  return facility;
}

export function recordDrawdown(actor: User, facilityId: string, amount: number): {
  facility: Facility;
  projected_utilisation: number;
} {
  const facility = FacilityRepository.findById(facilityId);
  if (!facility) throw new ValidationError(`Facility ${facilityId} not found`);
  if (facility.state !== 'Active') {
    throw new ValidationError(`Facility is ${facility.state}; drawdowns require an Active facility`);
  }
  if (facility.drawdown_suspended === 1) {
    throw new ValidationError('Drawdown is suspended on this facility following a covenant breach');
  }
  if (amount <= 0) throw new ValidationError('Drawdown amount must be positive');

  const borrower = CustomerRepository.findById(actor, facility.borrower_id);
  if (!borrower?.group_id) throw new ValidationError('Facility borrower is not assigned to a group');

  const limit = effectiveLimit(borrower.group_id);
  const check = checkDrawdownAgainstLimit(borrower.group_id, amount, limit);

  if (!check.allowed) {
    // A blocked drawdown writes an audit entry with the projected breach amount.
    AuditService.writeAuditEntry({
      entity: 'Facility',
      entity_id: facilityId,
      action: 'drawdown_blocked',
      actor: actor.username,
      actor_role: actor.active_role,
      before_value: JSON.stringify({ requested: amount }),
      after_value: JSON.stringify({
        projected_utilisation: check.projected_utilisation,
        breach_amount: check.breach_amount,
      }),
    });
    throw new LimitBreachError(check.reason ?? 'Drawdown blocked by group limit', {
      projected_utilisation: check.projected_utilisation,
      breach_amount: check.breach_amount,
      effective_limit: check.effective_limit,
    });
  }

  const updated: Facility = { ...facility, drawn_balance: facility.drawn_balance + amount };
  FacilityRepository.save(updated);
  FacilityRepository.saveTransaction(newTransaction(facilityId, 'drawdown', amount, actor.username));
  AuditService.writeAuditEntry({
    entity: 'Facility',
    entity_id: facilityId,
    action: 'drawdown_recorded',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: JSON.stringify({ drawn: facility.drawn_balance }),
    after_value: JSON.stringify({ drawn: updated.drawn_balance }),
  });

  // Headroom alerts fire on upward threshold crossings only (M2-11).
  maybeAlertHeadroom(borrower.group_id, check.projected_utilisation, actor);
  return { facility: updated, projected_utilisation: check.projected_utilisation };
}

export function recordRepayment(actor: User, facilityId: string, amount: number): Facility {
  const facility = FacilityRepository.findById(facilityId);
  if (!facility) throw new ValidationError(`Facility ${facilityId} not found`);
  if (amount <= 0) throw new ValidationError('Repayment amount must be positive');
  if (amount > facility.drawn_balance) {
    throw new ValidationError('Repayment exceeds the outstanding drawn balance');
  }

  const updated: Facility = { ...facility, drawn_balance: facility.drawn_balance - amount };
  FacilityRepository.save(updated);
  FacilityRepository.saveTransaction(newTransaction(facilityId, 'repayment', amount, actor.username));
  AuditService.writeAuditEntry({
    entity: 'Facility',
    entity_id: facilityId,
    action: 'repayment_recorded',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: JSON.stringify({ drawn: facility.drawn_balance }),
    after_value: JSON.stringify({ drawn: updated.drawn_balance }),
  });
  return updated;
}

export function transitionState(actor: User, facilityId: string, target: Facility['state']): Facility {
  const facility = FacilityRepository.findById(facilityId);
  if (!facility) throw new ValidationError(`Facility ${facilityId} not found`);
  const allowed = VALID_TRANSITIONS[facility.state] ?? [];
  if (!allowed.includes(target)) {
    throw new ValidationError(`Invalid facility transition ${facility.state} to ${target}`);
  }
  if (target === 'Cancelled' && facility.drawn_balance > 0) {
    throw new ValidationError('Cannot cancel a facility with a non-zero drawn balance');
  }

  const updated: Facility = { ...facility, state: target };
  FacilityRepository.save(updated);
  AuditService.writeAuditEntry({
    entity: 'Facility',
    entity_id: facilityId,
    action: 'state_changed',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: JSON.stringify({ state: facility.state }),
    after_value: JSON.stringify({ state: target }),
  });
  return updated;
}

/** Severe breach suspends drawdown across every facility of the borrower (M2-07). */
export function setDrawdownSuspension(
  actor: User,
  borrowerId: string,
  suspended: boolean,
  reason: string,
): number {
  const facilities = FacilityRepository.findByBorrower(borrowerId);
  let changed = 0;
  for (const facility of facilities) {
    if (facility.state !== 'Active' && facility.state !== 'Suspended') continue;
    FacilityRepository.save({ ...facility, drawdown_suspended: suspended ? 1 : 0 });
    AuditService.writeAuditEntry({
      entity: 'Facility',
      entity_id: facility.id,
      action: suspended ? 'drawdown_suspended' : 'drawdown_resumed',
      actor: actor.username,
      actor_role: actor.active_role,
      before_value: JSON.stringify({ suspended: facility.drawdown_suspended === 1 }),
      after_value: JSON.stringify({ suspended, reason }),
    });
    changed += 1;
  }
  return changed;
}

function newTransaction(
  facilityId: string,
  kind: FacilityTransaction['kind'],
  amount: number,
  actor: string,
): FacilityTransaction {
  return {
    id: `TXN-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
    facility_id: facilityId,
    kind,
    amount,
    occurred_at: new Date().toISOString(),
    actor,
  };
}

const HEADROOM_THRESHOLDS = [0.8, 0.9, 0.95];

function maybeAlertHeadroom(groupId: string, utilisation: number, actor: User): void {
  const crossed = HEADROOM_THRESHOLDS.filter((t) => utilisation >= t).pop();
  if (crossed === undefined) return;
  NotificationService.raiseNotification({
    recipient: actor.username,
    category: 'exposure_headroom',
    body: `Group ${groupId} utilisation has crossed ${Math.round(crossed * 100)}%`,
    link: `/facilities?group=${groupId}`,
  });
}
