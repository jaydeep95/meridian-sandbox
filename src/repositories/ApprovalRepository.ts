/** Application and approval-decision persistence (M4). */
import { all, one, run } from '../db/index';
import type { Application } from '../entities/Application';
import { scopedTeams } from '../rules/TeamScopeRule';
import type { User } from '../entities/User';

export interface ApprovalDecisionRow {
  id: string;
  application_id: string;
  approver: string;
  decision: string;
  reason_code: string | null;
  comment: string | null;
  decided_at: string;
}

/** The queue shows only items in the user's teams awaiting a decision (M4-03). */
export function findQueueFor(user: User): Application[] {
  const teams = scopedTeams(user);
  if (teams.length === 0) return [];
  const placeholders = teams.map((_, i) => `$t${i}`).join(',');
  const params: Record<string, unknown> = {};
  teams.forEach((team, i) => {
    params[`t${i}`] = team;
  });
  return all<Application>(
    `SELECT * FROM applications
     WHERE status = 'Submitted' AND stage = 'Approval' AND team IN (${placeholders})
     ORDER BY submitted_at ASC`,
    params,
  );
}

export function findById(id: string): Application | undefined {
  return one<Application>('SELECT * FROM applications WHERE id = $id', { id });
}

export function findByBorrower(borrowerId: string): Application[] {
  return all<Application>('SELECT * FROM applications WHERE borrower_id = $b ORDER BY id', {
    b: borrowerId,
  });
}

export function save(application: Application): void {
  run(
    `INSERT INTO applications (id, borrower_id, facility_id, stage, status, originator, submitted_at, team)
     VALUES ($id, $borrower_id, $facility_id, $stage, $status, $originator, $submitted_at, $team)
     ON CONFLICT(id) DO UPDATE SET
       facility_id = excluded.facility_id, stage = excluded.stage, status = excluded.status,
       submitted_at = excluded.submitted_at`,
    application as unknown as Record<string, unknown>,
  );
}

/** Approval history is append-only: entries are never edited or removed (M4-09). */
export function findHistory(applicationId: string): ApprovalDecisionRow[] {
  return all<ApprovalDecisionRow>(
    'SELECT * FROM approval_decisions WHERE application_id = $a ORDER BY decided_at ASC, id ASC',
    { a: applicationId },
  );
}

export function saveDecision(decision: ApprovalDecisionRow): void {
  run(
    `INSERT INTO approval_decisions (id, application_id, approver, decision, reason_code, comment, decided_at)
     VALUES ($id, $application_id, $approver, $decision, $reason_code, $comment, $decided_at)`,
    decision as unknown as Record<string, unknown>,
  );
}
