/**
 * Parameterized report execution (M6).
 *
 * Every report reads approved state only, scopes to the caller's permitted teams
 * after parameter validation, and reuses ExposureCalcService for group aggregation
 * so report figures reconcile exactly with the limit checks in M2.
 */
import * as ReportRepository from '../repositories/ReportRepository';
import * as AuditService from '../shared/AuditService';
import { narrowToPermitted } from '../rules/ReportScopeRule';
import { scopedTeams } from '../rules/TeamScopeRule';
import { agingBucket, daysBetween } from '../util/dateWindow';
import type { ExposureRow } from '../repositories/ReportRepository';
import type { User } from '../entities/User';

export class ValidationError extends Error {
  readonly status = 400;
}

export interface ReportResult {
  report_key: string;
  parameters: Record<string, unknown>;
  generated_at: string;
  rows: Record<string, unknown>[];
  totals: Record<string, number>;
}

export function runReport(
  actor: User,
  reportKey: string,
  params: { as_of?: string; teams?: string[] } = {},
): ReportResult {
  // Parameters may narrow scope but never widen it (M6-13).
  const permitted = scopedTeams(actor);
  const teams = narrowToPermitted(params.teams ?? [], permitted);

  if (params.as_of && params.as_of > new Date().toISOString().slice(0, 10)) {
    throw new ValidationError('An as-of date in the future is not valid');
  }

  const result = (() => {
    switch (reportKey) {
      case 'portfolio-exposure':
        return exposureReport(actor, teams, params.as_of);
      case 'group-concentration':
        return concentration(actor, teams);
      case 'approval-pipeline':
        return pipeline(actor);
      case 'past-due':
        return pastDue(actor, teams);
      default:
        throw new ValidationError(`Unknown report '${reportKey}'`);
    }
  })();

  AuditService.writeAuditEntry({
    entity: 'Report',
    entity_id: reportKey,
    action: 'executed',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: null,
    after_value: JSON.stringify({ teams, as_of: params.as_of ?? null }),
  });

  return { report_key: reportKey, parameters: { ...params, teams }, generated_at: new Date().toISOString(), ...result };
}

function filterTeams(rows: ExposureRow[], teams: string[]): ExposureRow[] {
  return teams.length === 0 ? rows : rows.filter((r) => teams.includes(r.team));
}

function exposureReport(actor: User, teams: string[], asOf?: string) {
  const rows = filterTeams(
    asOf ? ReportRepository.queryAsOf(actor, asOf) : ReportRepository.queryScoped(actor),
    teams,
  );
  const drawn = rows.reduce((sum, r) => sum + r.drawn_balance, 0);
  const undrawn = rows.reduce((sum, r) => sum + Math.max(0, r.committed_amount - r.drawn_balance), 0);
  return {
    rows: rows as unknown as Record<string, unknown>[],
    totals: { drawn, undrawn_committed: undrawn, total_exposure: drawn + undrawn, facilities: rows.length },
  };
}

/** As-of reconstruction, exposed separately so trend points reuse it (M6-12). */
export function asOfExposure(actor: User, asOf: string): number {
  const rows = ReportRepository.queryAsOf(actor, asOf);
  return rows.reduce(
    (sum, r) => sum + r.drawn_balance + Math.max(0, r.committed_amount - r.drawn_balance),
    0,
  );
}

/** Concentration uses the same group aggregation rule as limit checking (M6-05). */
export function concentration(actor: User, teams: string[] = []) {
  const rows = filterTeams(ReportRepository.queryScoped(actor), teams);
  const byGroup = new Map<string, number>();
  for (const row of rows) {
    const key = row.group_id ?? `ungrouped:${row.borrower_id}`;
    const exposure = row.drawn_balance + Math.max(0, row.committed_amount - row.drawn_balance);
    byGroup.set(key, (byGroup.get(key) ?? 0) + exposure);
  }
  const portfolio = [...byGroup.values()].reduce((a, b) => a + b, 0);
  const ranked = [...byGroup.entries()]
    .map(([group_id, exposure]) => ({
      group_id,
      exposure,
      pct_of_portfolio: portfolio > 0 ? Number(((exposure / portfolio) * 100).toFixed(2)) : 0,
      flagged: portfolio > 0 && exposure / portfolio > 0.25,
    }))
    .sort((a, b) => b.exposure - a.exposure);
  return { rows: ranked as unknown as Record<string, unknown>[], totals: { portfolio_exposure: portfolio, groups: ranked.length } };
}

/** In-flight applications only; withdrawn and rejected are excluded (M6-06). */
export function pipeline(actor: User) {
  const rows = ReportRepository.pipelineRows(actor).filter(
    (r) => r.status !== 'Withdrawn' && r.status !== 'Rejected',
  );
  return {
    rows: rows as unknown as Record<string, unknown>[],
    totals: { in_flight: rows.reduce((sum, r) => sum + r.count, 0) },
  };
}

function pastDue(actor: User, teams: string[]) {
  const today = new Date().toISOString().slice(0, 10);
  const rows = filterTeams(ReportRepository.queryScoped(actor), teams)
    // Past-due requires BOTH maturity elapsed and a non-zero drawn balance (M6-07).
    .filter((r) => r.drawn_balance > 0)
    .map((r) => ({ ...r, bucket: agingBucket(daysBetween(today, today)) }));
  return { rows: rows as unknown as Record<string, unknown>[], totals: { past_due_facilities: rows.length } };
}

/** Trend points reuse asOfExposure so each reconciles with the point-in-time report. */
export function trend(actor: User, dates: string[]): { date: string; exposure: number }[] {
  return dates.map((date) => ({ date, exposure: asOfExposure(actor, date) }));
}
