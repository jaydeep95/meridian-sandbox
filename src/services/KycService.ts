/** KYC completeness, sanctions screening results and periodic re-verification (M1). */
import * as CustomerRepository from '../repositories/CustomerRepository';
import * as AuditService from '../shared/AuditService';
import { isKycComplete, outstandingItems, isControlling } from '../rules/KycCompletenessRule';
import { screenSanctions } from '../external/CreditBureauClient';
import type { RelatedParty } from '../entities/RelatedParty';
import type { User } from '../entities/User';

export class ValidationError extends Error {
  readonly status = 400;
}

/** Controlling ownership percentages must sum to at most 100% (M1-02). */
export function validateOwnershipTotal(parties: RelatedParty[]): void {
  const total = parties
    .filter((p) => p.relationship_type === 'Controlling Shareholder')
    .reduce((sum, p) => sum + (p.ownership_pct ?? 0), 0);
  if (total > 100) {
    throw new ValidationError(`Controlling ownership totals ${total}%, which exceeds 100%`);
  }
}

export function evaluateCompleteness(borrowerId: string): {
  complete: boolean;
  parties: { party: string; outstanding: number; pct: number }[];
} {
  const parties = CustomerRepository.findRelatedParties(borrowerId);
  return { complete: isKycComplete(parties), parties: outstandingItems(parties) };
}

/** Screening runs through the bureau client; an unresolved hit blocks KYC (M1-04). */
export function recordScreeningResult(actor: User, borrowerId: string): RelatedParty[] {
  const parties = CustomerRepository.findRelatedParties(borrowerId);
  return parties.map((party) => {
    const outcome = screenSanctions(party.name);
    const updated: RelatedParty = {
      ...party,
      screening_result: outcome,
      // A clear screen completes the sanctions checklist item; a hit does not.
      kyc_complete_items:
        outcome === 'Clear'
          ? Math.min(party.kyc_total_items, party.kyc_complete_items + 1)
          : party.kyc_complete_items,
    };
    CustomerRepository.saveRelatedParty(updated);
    AuditService.writeAuditEntry({
      entity: 'RelatedParty',
      entity_id: party.id,
      action: 'sanctions_screened',
      actor: actor.username,
      actor_role: actor.active_role,
      before_value: JSON.stringify({ result: party.screening_result }),
      after_value: JSON.stringify({ result: outcome }),
    });
    return updated;
  });
}

/** Review interval by risk segment: High=12mo, Medium=24, Low=36 (M1-13). */
const REVIEW_MONTHS: Record<string, number> = { High: 12, Medium: 24, Low: 36 };

export function flagReviewDue(riskSegment: string | null, lastVerified: string, now = new Date()): boolean {
  const months = REVIEW_MONTHS[riskSegment ?? 'Medium'] ?? 24;
  const due = new Date(lastVerified);
  due.setMonth(due.getMonth() + months);
  return now > due;
}

export { isControlling };
