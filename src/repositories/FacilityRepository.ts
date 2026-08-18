/** Facility, transaction and group-limit persistence (M2). */
import { all, one, run } from '../db/index';
import type { Facility } from '../entities/Facility';
import type { FacilityTransaction } from '../entities/FacilityTransaction';
import { scopedTeams } from '../rules/TeamScopeRule';
import type { User } from '../entities/User';

export interface GroupLimitRow {
  group_id: string;
  approved_amount: number;
  proposed_amount: number | null;
  proposed_by: string | null;
  approved_by: string | null;
  temp_excess_amount: number;
  temp_excess_expiry: string | null;
}

export function findScoped(user: User, filter: { state?: string; facility_type?: string } = {}): Facility[] {
  const teams = scopedTeams(user);
  if (teams.length === 0) return [];
  const placeholders = teams.map((_, i) => `$t${i}`).join(',');
  const params: Record<string, unknown> = { state: filter.state ?? null, ftype: filter.facility_type ?? null };
  teams.forEach((team, i) => { params[`t${i}`] = team; });
  return all<Facility>(
    `SELECT f.* FROM facilities f
     JOIN borrowers b ON b.id = f.borrower_id
     WHERE b.team IN (${placeholders})
       AND ($state IS NULL OR f.state = $state)
       AND ($ftype IS NULL OR f.facility_type = $ftype)
     ORDER BY f.id`,
    params,
  );
}

export function findById(id: string): Facility | undefined {
  return one<Facility>('SELECT * FROM facilities WHERE id = $id', { id });
}

export function findByGroup(groupId: string): Facility[] {
  return all<Facility>(
    `SELECT f.* FROM facilities f JOIN borrowers b ON b.id = f.borrower_id WHERE b.group_id = $g ORDER BY f.id`,
    { g: groupId },
  );
}

export function findByBorrower(borrowerId: string): Facility[] {
  return all<Facility>('SELECT * FROM facilities WHERE borrower_id = $b ORDER BY id', { b: borrowerId });
}

export function save(facility: Facility): void {
  run(
    `INSERT INTO facilities (id, borrower_id, facility_type, committed_amount, currency, drawn_balance,
                             state, maturity_date, drawdown_suspended, collateral_value, collateral_haircut)
     VALUES ($id, $borrower_id, $facility_type, $committed_amount, $currency, $drawn_balance,
             $state, $maturity_date, $drawdown_suspended, $collateral_value, $collateral_haircut)
     ON CONFLICT(id) DO UPDATE SET
       committed_amount = excluded.committed_amount, drawn_balance = excluded.drawn_balance,
       state = excluded.state, drawdown_suspended = excluded.drawdown_suspended,
       collateral_value = excluded.collateral_value, collateral_haircut = excluded.collateral_haircut`,
    facility as unknown as Record<string, unknown>,
  );
}

export function saveTransaction(transaction: FacilityTransaction): void {
  run(
    `INSERT INTO facility_transactions (id, facility_id, kind, amount, occurred_at, actor)
     VALUES ($id, $facility_id, $kind, $amount, $occurred_at, $actor)`,
    transaction as unknown as Record<string, unknown>,
  );
}

export function findGroupLimit(groupId: string): GroupLimitRow | undefined {
  return one<GroupLimitRow>('SELECT * FROM group_limits WHERE group_id = $g', { g: groupId });
}

export function saveGroupLimit(limit: GroupLimitRow): void {
  run(
    `INSERT INTO group_limits (group_id, approved_amount, proposed_amount, proposed_by, approved_by,
                               temp_excess_amount, temp_excess_expiry)
     VALUES ($group_id, $approved_amount, $proposed_amount, $proposed_by, $approved_by,
             $temp_excess_amount, $temp_excess_expiry)
     ON CONFLICT(group_id) DO UPDATE SET
       approved_amount = excluded.approved_amount, proposed_amount = excluded.proposed_amount,
       proposed_by = excluded.proposed_by, approved_by = excluded.approved_by,
       temp_excess_amount = excluded.temp_excess_amount, temp_excess_expiry = excluded.temp_excess_expiry`,
    limit as unknown as Record<string, unknown>,
  );
}
