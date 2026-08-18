/** Borrower KYC is complete only when EVERY controlling party is 100% complete (M1-03). */
import type { RelatedParty } from '../entities/RelatedParty';

const CONTROLLING = ['Parent Company', 'Controlling Shareholder'];

export function isControlling(party: RelatedParty): boolean {
  return CONTROLLING.includes(party.relationship_type);
}

export function isKycComplete(parties: RelatedParty[]): boolean {
  const controlling = parties.filter(isControlling);
  if (controlling.length === 0) return false;
  // A confirmed sanctions match is an absolute block regardless of checklist state (M1-04).
  if (controlling.some((p) => p.screening_result === 'Confirmed Match')) return false;
  return controlling.every((p) => p.kyc_complete_items >= p.kyc_total_items);
}

export function outstandingItems(parties: RelatedParty[]): { party: string; outstanding: number; pct: number }[] {
  return parties.filter(isControlling).map((p) => ({
    party: p.name,
    outstanding: Math.max(0, p.kyc_total_items - p.kyc_complete_items),
    pct: Math.round((p.kyc_complete_items / p.kyc_total_items) * 100),
  }));
}
