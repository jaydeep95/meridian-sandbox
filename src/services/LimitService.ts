/** Group limit proposal, approval and temporary excess handling (M2-04, M2-12). */
import * as FacilityRepository from '../repositories/FacilityRepository';
import * as AuditService from '../shared/AuditService';
import type { GroupLimitRow } from '../repositories/FacilityRepository';
import type { User } from '../entities/User';

export class ValidationError extends Error {
  readonly status = 400;
}

export function proposeLimit(actor: User, groupId: string, amount: number): GroupLimitRow {
  if (amount <= 0) throw new ValidationError('Proposed limit must be positive');
  const existing = FacilityRepository.findGroupLimit(groupId);
  const limit: GroupLimitRow = {
    group_id: groupId,
    approved_amount: existing?.approved_amount ?? 0,
    proposed_amount: amount,
    proposed_by: actor.username,
    approved_by: existing?.approved_by ?? null,
    temp_excess_amount: existing?.temp_excess_amount ?? 0,
    temp_excess_expiry: existing?.temp_excess_expiry ?? null,
  };
  FacilityRepository.saveGroupLimit(limit);
  AuditService.writeAuditEntry({
    entity: 'GroupLimit',
    entity_id: groupId,
    action: 'limit_proposed',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: JSON.stringify({ approved: limit.approved_amount }),
    after_value: JSON.stringify({ proposed: amount }),
  });
  return limit;
}

/**
 * Limit changes require a distinct approver from the proposer (M2-04). An
 * unapproved proposal is never used for limit checking.
 */
export function approveLimit(actor: User, groupId: string): GroupLimitRow {
  const existing = FacilityRepository.findGroupLimit(groupId);
  if (!existing || existing.proposed_amount === null) {
    throw new ValidationError(`No proposed limit awaiting approval for ${groupId}`);
  }
  if (existing.proposed_by === actor.username) {
    throw new ValidationError('The proposing user cannot also approve the limit');
  }
  const approved: GroupLimitRow = {
    ...existing,
    approved_amount: existing.proposed_amount,
    proposed_amount: null,
    approved_by: actor.username,
  };
  FacilityRepository.saveGroupLimit(approved);
  AuditService.writeAuditEntry({
    entity: 'GroupLimit',
    entity_id: groupId,
    action: 'limit_approved',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: JSON.stringify({ approved: existing.approved_amount }),
    after_value: JSON.stringify({ approved: approved.approved_amount }),
  });
  return approved;
}

/** Effective limit = approved limit + any unexpired temporary excess (M2-12). */
export function effectiveLimit(groupId: string, asOf = new Date().toISOString().slice(0, 10)): number {
  const limit = FacilityRepository.findGroupLimit(groupId);
  if (!limit) return 0;
  const excessActive = limit.temp_excess_expiry !== null && limit.temp_excess_expiry > asOf;
  return limit.approved_amount + (excessActive ? limit.temp_excess_amount : 0);
}

export function grantTemporaryExcess(
  actor: User,
  groupId: string,
  amount: number,
  expiry: string,
): GroupLimitRow {
  if (actor.active_role !== 'RiskOfficer') {
    throw new ValidationError('Only a Risk Officer may grant a temporary limit excess');
  }
  const existing = FacilityRepository.findGroupLimit(groupId);
  if (!existing) throw new ValidationError(`No limit record for ${groupId}`);
  const updated: GroupLimitRow = { ...existing, temp_excess_amount: amount, temp_excess_expiry: expiry };
  FacilityRepository.saveGroupLimit(updated);
  AuditService.writeAuditEntry({
    entity: 'GroupLimit',
    entity_id: groupId,
    action: 'temporary_excess_granted',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: null,
    after_value: JSON.stringify({ amount, expiry }),
  });
  return updated;
}
