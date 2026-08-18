/** Covenant, test-result and breach persistence (M5). */
import { all, one, run } from '../db/index';
import type { Covenant } from '../entities/Covenant';
import type { Breach } from '../entities/Breach';
import { scopedTeams } from '../rules/TeamScopeRule';
import type { User } from '../entities/User';

export interface CovenantTestRow {
  id: string;
  covenant_id: string;
  period: string;
  result_value: number;
  outcome: string;
  tested_at: string;
  entered_by: string;
  superseded: number;
}

export function findScoped(user: User, facilityId?: string): Covenant[] {
  const teams = scopedTeams(user);
  if (teams.length === 0) return [];
  const placeholders = teams.map((_, i) => `$t${i}`).join(',');
  const params: Record<string, unknown> = { f: facilityId ?? null };
  teams.forEach((team, i) => {
    params[`t${i}`] = team;
  });
  return all<Covenant>(
    `SELECT c.* FROM covenants c
     JOIN facilities f ON f.id = c.facility_id
     JOIN borrowers b ON b.id = f.borrower_id
     WHERE b.team IN (${placeholders}) AND ($f IS NULL OR c.facility_id = $f)
     ORDER BY c.id`,
    params,
  );
}

export function findById(id: string): Covenant | undefined {
  return one<Covenant>('SELECT * FROM covenants WHERE id = $id', { id });
}

export function save(covenant: Covenant): void {
  run(
    `INSERT INTO covenants (id, facility_id, covenant_type, operator, threshold, frequency,
                            effective_from, version)
     VALUES ($id, $facility_id, $covenant_type, $operator, $threshold, $frequency,
             $effective_from, $version)
     ON CONFLICT(id) DO UPDATE SET threshold = excluded.threshold, version = excluded.version,
       effective_from = excluded.effective_from`,
    covenant as unknown as Record<string, unknown>,
  );
}

/** Superseded results are retained, never deleted (M5-11). */
export function findTestHistory(covenantId: string): CovenantTestRow[] {
  return all<CovenantTestRow>(
    'SELECT * FROM covenant_tests WHERE covenant_id = $c ORDER BY tested_at ASC, id ASC',
    { c: covenantId },
  );
}

export function findTestById(id: string): CovenantTestRow | undefined {
  return one<CovenantTestRow>('SELECT * FROM covenant_tests WHERE id = $id', { id });
}

export function saveTest(test: CovenantTestRow): void {
  run(
    `INSERT INTO covenant_tests (id, covenant_id, period, result_value, outcome, tested_at,
                                 entered_by, superseded)
     VALUES ($id, $covenant_id, $period, $result_value, $outcome, $tested_at,
             $entered_by, $superseded)
     ON CONFLICT(id) DO UPDATE SET superseded = excluded.superseded`,
    test as unknown as Record<string, unknown>,
  );
}

export function saveBreach(breach: Breach): void {
  run(
    `INSERT INTO breaches (id, covenant_id, test_id, severity, status, shortfall, raised_at,
                           waived_by, waiver_rationale, waiver_expiry)
     VALUES ($id, $covenant_id, $test_id, $severity, $status, $shortfall, $raised_at,
             $waived_by, $waiver_rationale, $waiver_expiry)
     ON CONFLICT(id) DO UPDATE SET status = excluded.status, waived_by = excluded.waived_by,
       waiver_rationale = excluded.waiver_rationale, waiver_expiry = excluded.waiver_expiry`,
    breach as unknown as Record<string, unknown>,
  );
}

export function findBreachById(id: string): Breach | undefined {
  return one<Breach>('SELECT * FROM breaches WHERE id = $id', { id });
}

export function findOpenBreachesForBorrower(borrowerId: string): Breach[] {
  return all<Breach>(
    `SELECT br.* FROM breaches br
     JOIN covenants c ON c.id = br.covenant_id
     JOIN facilities f ON f.id = c.facility_id
     WHERE f.borrower_id = $b AND br.status = 'Open'`,
    { b: borrowerId },
  );
}

/** A breach must not be raised twice for the same covenant and period (M5-03). */
export function findExistingBreach(covenantId: string, period: string): Breach | undefined {
  return one<Breach>(
    `SELECT br.* FROM breaches br JOIN covenant_tests t ON t.id = br.test_id
     WHERE br.covenant_id = $c AND t.period = $p AND br.status != 'Resolved by Correction'`,
    { c: covenantId, p: period },
  );
}
