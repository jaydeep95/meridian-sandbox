/**
 * Breach raising and severity, waiver lifecycle, monitoring flags and watchlist (M5).
 *
 * This is the middle of WF-COVENANT-BREACH: a severe breach suspends drawdown in M2
 * and notifies through M7, and the waiver lifts the suspension again.
 */
import * as CovenantRepository from '../repositories/CovenantRepository';
import * as FacilityRepository from '../repositories/FacilityRepository';
import * as AuditService from '../shared/AuditService';
import * as NotificationService from '../shared/NotificationService';
import { classify, suspendsDrawdown } from '../rules/BreachSeverityRule';
import { setDrawdownSuspension } from './FacilityService';
import type { Breach } from '../entities/Breach';
import type { Covenant } from '../entities/Covenant';
import type { CovenantTestRow } from '../repositories/CovenantRepository';
import type { User } from '../entities/User';

export class ValidationError extends Error {
  readonly status = 400;
}

export function classifySeverity(threshold: number, shortfall: number): 'Technical' | 'Severe' {
  return classify(threshold, shortfall);
}

export function raiseBreach(
  actor: User,
  covenant: Covenant,
  test: CovenantTestRow,
  shortfall: number,
): string {
  const severity = classifySeverity(covenant.threshold, shortfall);
  const breach: Breach = {
    id: `BR-${test.id}`,
    covenant_id: covenant.id,
    test_id: test.id,
    severity,
    status: 'Open',
    shortfall,
    raised_at: new Date().toISOString(),
    waived_by: null,
    waiver_rationale: null,
    waiver_expiry: null,
  };
  CovenantRepository.saveBreach(breach);
  AuditService.writeAuditEntry({
    entity: 'Breach',
    entity_id: breach.id,
    action: 'raised',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: null,
    after_value: JSON.stringify({ severity, shortfall, covenant: covenant.id }),
  });

  const facility = FacilityRepository.findById(covenant.facility_id);
  if (facility && suspendsDrawdown(severity)) {
    setDrawdownSuspension(actor, facility.borrower_id, true, `Severe breach ${breach.id}`);
  }

  // Recipients depend on severity: a technical breach does not reach the risk officer.
  const recipients = severity === 'Severe'
    ? ['u.rm', 'u.analyst', 'u.riskofficer']
    : ['u.rm', 'u.analyst'];
  for (const recipient of NotificationService.resolveRecipients(recipients)) {
    NotificationService.raiseNotification({
      recipient,
      category: severity === 'Severe' ? 'covenant_breach_severe' : 'covenant_breach_technical',
      body: `${severity} breach on ${covenant.covenant_type} (${covenant.id})`,
      link: '/monitoring/watchlist',
    });
  }
  return breach.id;
}

/** Waivers are time-limited and require documented rationale (M5-04). */
export function waiveBreach(
  actor: User,
  breachId: string,
  rationale: string,
  expiry: string,
): Breach {
  if (actor.active_role !== 'RiskOfficer') {
    throw new ValidationError('Only a Risk Officer may waive a covenant breach');
  }
  const breach = CovenantRepository.findBreachById(breachId);
  if (!breach) throw new ValidationError(`Breach ${breachId} not found`);
  if (!rationale.trim()) throw new ValidationError('A waiver requires a documented rationale');
  if (!expiry) throw new ValidationError('A permanent waiver is not permitted; supply an expiry date');

  const test = CovenantRepository.findTestById(breach.test_id);
  if (test && test.entered_by === actor.username) {
    throw new ValidationError('The analyst who entered the failing result may not waive the breach');
  }

  const waived: Breach = {
    ...breach,
    status: 'Waived',
    waived_by: actor.username,
    waiver_rationale: rationale,
    waiver_expiry: expiry,
  };
  CovenantRepository.saveBreach(waived);
  AuditService.writeAuditEntry({
    entity: 'Breach',
    entity_id: breachId,
    action: 'waived',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: JSON.stringify({ status: breach.status }),
    after_value: JSON.stringify({ status: 'Waived', rationale, expiry }),
  });

  const covenant = CovenantRepository.findById(breach.covenant_id);
  const facility = covenant ? FacilityRepository.findById(covenant.facility_id) : undefined;
  if (facility) {
    const stillOpen = CovenantRepository.findOpenBreachesForBorrower(facility.borrower_id);
    // Only lift the suspension when no other open severe breach remains.
    if (!stillOpen.some((b) => b.severity === 'Severe')) {
      setDrawdownSuspension(actor, facility.borrower_id, false, `Waiver of ${breachId}`);
    }
  }
  return waived;
}

/** A correction closes the breach; it never deletes the record (M5-11). */
export function resolveBreachByCorrection(actor: User, covenantId: string, period: string): void {
  const breach = CovenantRepository.findExistingBreach(covenantId, period);
  if (!breach) return;
  CovenantRepository.saveBreach({ ...breach, status: 'Resolved by Correction' });
  AuditService.writeAuditEntry({
    entity: 'Breach',
    entity_id: breach.id,
    action: 'resolved_by_correction',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: JSON.stringify({ status: breach.status }),
    after_value: JSON.stringify({ status: 'Resolved by Correction' }),
  });
}

/** Watchlist severity is the maximum across all active monitoring flags (M5-07). */
export function watchlist(user: User): {
  borrower_id: string;
  severity: string;
  reason: string;
}[] {
  const covenants = CovenantRepository.findScoped(user);
  const rows = new Map<string, { borrower_id: string; severity: string; reason: string }>();

  for (const covenant of covenants) {
    const facility = FacilityRepository.findById(covenant.facility_id);
    if (!facility) continue;
    for (const breach of CovenantRepository.findOpenBreachesForBorrower(facility.borrower_id)) {
      const current = rows.get(facility.borrower_id);
      const outranks = breach.severity === 'Severe' && current?.severity !== 'Severe';
      if (!current || outranks) {
        rows.set(facility.borrower_id, {
          borrower_id: facility.borrower_id,
          severity: breach.severity,
          reason: `Open ${breach.severity.toLowerCase()} breach ${breach.id}`,
        });
      }
    }
  }
  return [...rows.values()].sort((a, b) => a.borrower_id.localeCompare(b.borrower_id));
}
