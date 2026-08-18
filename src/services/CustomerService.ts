/** Borrower and related-party lifecycle, merge handling and status transitions (M1). */
import * as CustomerRepository from '../repositories/CustomerRepository';
import * as AuditService from '../shared/AuditService';
import { validateOwnershipTotal } from './KycService';
import type { Borrower } from '../entities/Borrower';
import type { RelatedParty } from '../entities/RelatedParty';
import type { User } from '../entities/User';

export class ValidationError extends Error {
  readonly status = 400;
}

/** Status lifecycle: Draft -> Active -> Suspended/Closed (M1-09). */
const VALID_TRANSITIONS: Record<string, string[]> = {
  Draft: ['Active', 'Closed'],
  Active: ['Suspended', 'Closed'],
  Suspended: ['Active', 'Closed'],
  Closed: [],
  Merged: [],
};

export function createBorrower(
  actor: User,
  input: Omit<Borrower, 'status' | 'modified_date' | 'kyc_status'>,
): Borrower {
  if (!input.entity_type) throw new ValidationError('Entity type is required');
  if (input.registration_number.trim().length < 4) {
    throw new ValidationError('Registration number is shorter than the jurisdiction minimum');
  }
  // Registration number + jurisdiction must be unique across active borrowers (M1-01).
  const duplicates = CustomerRepository.findDuplicatesByRegistration(
    input.registration_number,
    input.jurisdiction,
  );
  if (duplicates.length > 0) {
    throw new ValidationError(`Registration number already exists for ${duplicates[0]!.id}`);
  }

  const borrower: Borrower = {
    ...input,
    status: 'Draft',
    kyc_status: 'Incomplete',
    modified_date: new Date().toISOString(),
  };
  CustomerRepository.save(borrower);
  AuditService.writeAuditEntry({
    entity: 'Borrower',
    entity_id: borrower.id,
    action: 'created',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: null,
    after_value: JSON.stringify({ status: borrower.status }),
  });
  return borrower;
}

export function updateBorrower(actor: User, borrower: Borrower, changes: Partial<Borrower>): Borrower {
  if (changes.status && changes.status !== borrower.status) {
    const allowed = VALID_TRANSITIONS[borrower.status] ?? [];
    if (!allowed.includes(changes.status)) {
      throw new ValidationError(`Invalid status transition ${borrower.status} to ${changes.status}`);
    }
    // Industry classification is mandatory before activation (M1-11).
    if (changes.status === 'Active' && !(changes.industry_code ?? borrower.industry_code)) {
      throw new ValidationError('Industry classification must be set before activation');
    }
  }
  const updated: Borrower = { ...borrower, ...changes, modified_date: new Date().toISOString() };
  CustomerRepository.save(updated);
  AuditService.writeAuditEntry({
    entity: 'Borrower',
    entity_id: borrower.id,
    action: 'updated',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: JSON.stringify({ status: borrower.status }),
    after_value: JSON.stringify({ status: updated.status }),
  });
  return updated;
}

export function addRelatedParty(actor: User, party: RelatedParty): RelatedParty {
  const controlling =
    party.relationship_type === 'Parent Company' || party.relationship_type === 'Controlling Shareholder';
  if (controlling && (party.ownership_pct === null || party.ownership_pct === undefined)) {
    throw new ValidationError('Ownership percentage is required for controlling relationships');
  }
  const existing = CustomerRepository.findRelatedParties(party.borrower_id);
  validateOwnershipTotal([...existing, party]);
  CustomerRepository.saveRelatedParty(party);
  AuditService.writeAuditEntry({
    entity: 'RelatedParty',
    entity_id: party.id,
    action: 'added',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: null,
    after_value: JSON.stringify({ type: party.relationship_type }),
  });
  return party;
}

/** Merged records are never deleted, only marked Merged and retained for audit (M1-08). */
export function mergeBorrowers(actor: User, survivingId: string, mergedId: string): void {
  if (survivingId === mergedId) throw new ValidationError('A borrower cannot be merged with itself');
  const merged = CustomerRepository.findById(actor, mergedId);
  if (!merged) throw new ValidationError(`Borrower ${mergedId} not found in scope`);
  if (merged.status === 'Merged') throw new ValidationError(`${mergedId} has already been merged`);

  CustomerRepository.save({ ...merged, status: 'Merged', modified_date: new Date().toISOString() });
  AuditService.writeAuditEntry({
    entity: 'Borrower',
    entity_id: survivingId,
    action: 'merged',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: JSON.stringify({ source: mergedId }),
    after_value: JSON.stringify({ surviving: survivingId, merged: mergedId }),
  });
}
