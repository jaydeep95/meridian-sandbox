/** Reporting queries, including as-of historical reconstruction (M6). */
import { all, one, run } from '../db/index';
import { scopedTeams } from '../rules/TeamScopeRule';
import type { User } from '../entities/User';

export interface ExposureRow {
  team: string;
  group_id: string | null;
  borrower_id: string;
  facility_id: string;
  committed_amount: number;
  drawn_balance: number;
  state: string;
}

/** Reports read approved state only; Proposed facilities are excluded (M6-01). */
export function queryScoped(user: User, team?: string): ExposureRow[] {
  const permitted = scopedTeams(user);
  if (permitted.length === 0) return [];
  const placeholders = permitted.map((_, i) => `$t${i}`).join(',');
  const params: Record<string, unknown> = { team: team ?? null };
  permitted.forEach((value, i) => {
    params[`t${i}`] = value;
  });
  return all<ExposureRow>(
    `SELECT b.team, b.group_id, b.id AS borrower_id, f.id AS facility_id,
            f.committed_amount, f.drawn_balance, f.state
     FROM facilities f
     JOIN borrowers b ON b.id = f.borrower_id
     WHERE b.team IN (${placeholders})
       AND ($team IS NULL OR b.team = $team)
       AND f.state IN ('Approved', 'Active', 'Suspended', 'Matured')
     ORDER BY b.team, f.id`,
    params,
  );
}

/**
 * As-of reporting reconstructs the drawn balance from the transaction history
 * rather than filtering current state (M6-02).
 */
export function queryAsOf(user: User, asOf: string): ExposureRow[] {
  const permitted = scopedTeams(user);
  if (permitted.length === 0) return [];
  const placeholders = permitted.map((_, i) => `$t${i}`).join(',');
  const params: Record<string, unknown> = { asof: asOf };
  permitted.forEach((value, i) => {
    params[`t${i}`] = value;
  });
  return all<ExposureRow>(
    `SELECT b.team, b.group_id, b.id AS borrower_id, f.id AS facility_id,
            f.committed_amount, f.state,
            COALESCE((
              SELECT SUM(CASE WHEN tx.kind = 'drawdown' THEN tx.amount ELSE -tx.amount END)
              FROM facility_transactions tx
              WHERE tx.facility_id = f.id AND tx.occurred_at <= $asof
            ), 0) AS drawn_balance
     FROM facilities f
     JOIN borrowers b ON b.id = f.borrower_id
     WHERE b.team IN (${placeholders})
       AND f.state IN ('Approved', 'Active', 'Suspended', 'Matured')
     ORDER BY b.team, f.id`,
    params,
  );
}

export function findDefinition(key: string): { key: string; title: string; params: string } | undefined {
  return one<{ key: string; title: string; params: string }>(
    'SELECT * FROM report_definitions WHERE key = $k',
    { k: key },
  );
}

export function saveSchedule(schedule: {
  id: string;
  report_key: string;
  cadence: string;
  recipients: string;
  owner: string;
}): void {
  run(
    `INSERT INTO report_schedules (id, report_key, cadence, recipients, owner)
     VALUES ($id, $report_key, $cadence, $recipients, $owner)
     ON CONFLICT(id) DO UPDATE SET cadence = excluded.cadence, recipients = excluded.recipients`,
    schedule as unknown as Record<string, unknown>,
  );
}

export function pipelineRows(user: User): { stage: string; status: string; count: number }[] {
  const permitted = scopedTeams(user);
  if (permitted.length === 0) return [];
  const placeholders = permitted.map((_, i) => `$t${i}`).join(',');
  const params: Record<string, unknown> = {};
  permitted.forEach((value, i) => {
    params[`t${i}`] = value;
  });
  return all<{ stage: string; status: string; count: number }>(
    `SELECT stage, status, COUNT(*) AS count FROM applications
     WHERE team IN (${placeholders}) GROUP BY stage, status ORDER BY stage`,
    params,
  );
}
