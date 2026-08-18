/** Borrower and related-party persistence. Team scoping is applied HERE (M7-08). */
import { all, one, run } from '../db/index';
import type { Borrower } from '../entities/Borrower';
import type { RelatedParty } from '../entities/RelatedParty';
import { scopedTeams } from '../rules/TeamScopeRule';
import type { User } from '../entities/User';

export function findScoped(user: User, filter: { status?: string; limit?: number; offset?: number } = {}): Borrower[] {
  const teams = scopedTeams(user);
  if (teams.length === 0) return [];
  const placeholders = teams.map((_, i) => `$t${i}`).join(',');
  const params: Record<string, unknown> = { status: filter.status ?? null, limit: filter.limit ?? 50, offset: filter.offset ?? 0 };
  teams.forEach((team, i) => { params[`t${i}`] = team; });
  return all<Borrower>(
    `SELECT * FROM borrowers
     WHERE team IN (${placeholders}) AND ($status IS NULL OR status = $status)
     ORDER BY modified_date DESC, legal_name ASC
     LIMIT $limit OFFSET $offset`,
    params,
  );
}

export function findById(user: User, id: string): Borrower | undefined {
  const borrower = one<Borrower>('SELECT * FROM borrowers WHERE id = $id', { id });
  if (!borrower) return undefined;
  // Outside the user's teams reads as not-found, not as a permission error (M7-08).
  return scopedTeams(user).includes(borrower.team) ? borrower : undefined;
}

export function save(borrower: Borrower): void {
  run(
    `INSERT INTO borrowers (id, legal_name, registration_number, jurisdiction, entity_type, status,
                            team, group_id, industry_code, risk_segment, kyc_status, modified_date)
     VALUES ($id, $legal_name, $registration_number, $jurisdiction, $entity_type, $status,
             $team, $group_id, $industry_code, $risk_segment, $kyc_status, $modified_date)
     ON CONFLICT(id) DO UPDATE SET
       legal_name = excluded.legal_name, status = excluded.status, group_id = excluded.group_id,
       industry_code = excluded.industry_code, risk_segment = excluded.risk_segment,
       kyc_status = excluded.kyc_status, modified_date = excluded.modified_date`,
    borrower as unknown as Record<string, unknown>,
  );
}

export function findRelatedParties(borrowerId: string): RelatedParty[] {
  return all<RelatedParty>('SELECT * FROM related_parties WHERE borrower_id = $id ORDER BY id', { id: borrowerId });
}

export function saveRelatedParty(party: RelatedParty): void {
  run(
    `INSERT INTO related_parties (id, borrower_id, name, relationship_type, ownership_pct,
                                  kyc_complete_items, kyc_total_items, screening_result)
     VALUES ($id, $borrower_id, $name, $relationship_type, $ownership_pct,
             $kyc_complete_items, $kyc_total_items, $screening_result)
     ON CONFLICT(id) DO UPDATE SET
       kyc_complete_items = excluded.kyc_complete_items, screening_result = excluded.screening_result`,
    party as unknown as Record<string, unknown>,
  );
}

export function findDuplicatesByRegistration(registration: string, jurisdiction: string): Borrower[] {
  return all<Borrower>(
    `SELECT * FROM borrowers WHERE registration_number = $r AND jurisdiction = $j AND status != 'Merged'`,
    { r: registration, j: jurisdiction },
  );
}
