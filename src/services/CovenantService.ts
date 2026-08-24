/** Covenant definition, versioned amendment, and test result entry/revision (M5). */
import * as CovenantRepository from '../repositories/CovenantRepository';
import * as FacilityRepository from '../repositories/FacilityRepository';
import * as AuditService from '../shared/AuditService';
import { evaluate, thresholdInForceAt } from '../rules/CovenantThresholdRule';
import { raiseBreach, resolveBreachByCorrection } from './MonitoringService';
import type { Covenant } from '../entities/Covenant';
import type { CovenantTestRow } from '../repositories/CovenantRepository';
import type { User } from '../entities/User';

export class ValidationError extends Error {
  readonly status = 400;
}

/** States in which a facility may carry a new covenant (PBI-057 precondition). */
export const DEFINABLE_STATES = ['Approved', 'Active'];

export function defineCovenant(actor: User, covenant: Covenant): Covenant {
  // PBI-057-AC2: a covenant requires type, threshold, operator AND frequency.
  // Anything less is not testable, so it is refused rather than stored half-formed.
  const missing: string[] = [];
  if (!covenant.covenant_type) missing.push('covenant type');
  if (!covenant.operator) missing.push('operator');
  if (covenant.threshold === undefined || covenant.threshold === null
      || Number.isNaN(covenant.threshold)) missing.push('threshold');
  if (!covenant.frequency) missing.push('test frequency');
  if (missing.length > 0) {
    throw new ValidationError(
      `A covenant requires ${missing.join(', ')} to be testable`);
  }

  // Authored negative scenario: defining a covenant on a Cancelled facility is
  // blocked. Read the state rather than trusting the caller's screen.
  const facility = FacilityRepository.findById(covenant.facility_id);
  if (!facility) {
    throw new ValidationError(`Facility ${covenant.facility_id} not found`);
  }
  if (!DEFINABLE_STATES.includes(facility.state)) {
    throw new ValidationError(
      `A covenant cannot be defined on a facility in state ${facility.state}`);
  }
  CovenantRepository.save(covenant);
  AuditService.writeAuditEntry({
    entity: 'Covenant',
    entity_id: covenant.id,
    action: 'defined',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: null,
    after_value: JSON.stringify({ type: covenant.covenant_type, threshold: covenant.threshold }),
  });
  return covenant;
}

/**
 * Record a test result. A failing result raises a breach classified by severity,
 * which is the entry point of WF-COVENANT-BREACH.
 */
export function recordTestResult(
  actor: User,
  covenantId: string,
  period: string,
  resultValue: number,
  testDate = new Date().toISOString().slice(0, 10),
): { test: CovenantTestRow; breachId: string | null } {
  const covenant = CovenantRepository.findById(covenantId);
  if (!covenant) throw new ValidationError(`Covenant ${covenantId} not found`);
  if (testDate > new Date().toISOString().slice(0, 10)) {
    throw new ValidationError('A test result cannot be entered for a future period');
  }

  // Historical tests evaluate against the threshold in force at their test date (M5-09).
  const inForce = thresholdInForceAt([covenant], testDate) ?? covenant;
  const { outcome, shortfall } = evaluate(inForce, resultValue);

  const test: CovenantTestRow = {
    id: `CT-${covenantId}-${period}`,
    covenant_id: covenantId,
    period,
    result_value: resultValue,
    outcome,
    tested_at: testDate,
    entered_by: actor.username,
    superseded: 0,
  };
  CovenantRepository.saveTest(test);
  AuditService.writeAuditEntry({
    entity: 'CovenantTest',
    entity_id: test.id,
    action: 'test_recorded',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: null,
    after_value: JSON.stringify({ period, result: resultValue, outcome }),
  });

  let breachId: string | null = null;
  if (outcome === 'Fail') {
    // A breach must not be raised twice for the same covenant and period (M5-03).
    const existing = CovenantRepository.findExistingBreach(covenantId, period);
    breachId = existing ? existing.id : raiseBreach(actor, covenant, test, shortfall);
  }
  return { test, breachId };
}

/**
 * Corrections version the result rather than deleting it, and close any breach the
 * superseded result raised as 'Resolved by Correction' (M5-11).
 */
export function reviseResult(
  actor: User,
  testId: string,
  correctedValue: number,
): { test: CovenantTestRow; breachId: string | null } {
  const original = CovenantRepository.findTestById(testId);
  if (!original) throw new ValidationError(`Test ${testId} not found`);

  CovenantRepository.saveTest({ ...original, superseded: 1 });
  const covenant = CovenantRepository.findById(original.covenant_id);
  if (!covenant) throw new ValidationError(`Covenant ${original.covenant_id} not found`);

  const { outcome } = evaluate(covenant, correctedValue);
  if (outcome === 'Pass') resolveBreachByCorrection(actor, original.covenant_id, original.period);

  AuditService.writeAuditEntry({
    entity: 'CovenantTest',
    entity_id: testId,
    action: 'test_revised',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: JSON.stringify({ result: original.result_value, outcome: original.outcome }),
    after_value: JSON.stringify({ result: correctedValue, outcome }),
  });

  return recordTestResult(actor, original.covenant_id, original.period, correctedValue, original.tested_at);
}

/** Amendment creates a new version with an effective date (M5-09). */
export function amendCovenant(
  actor: User,
  covenantId: string,
  newThreshold: number,
  effectiveFrom: string,
): Covenant {
  const covenant = CovenantRepository.findById(covenantId);
  if (!covenant) throw new ValidationError(`Covenant ${covenantId} not found`);

  const amended: Covenant = {
    ...covenant,
    threshold: newThreshold,
    effective_from: effectiveFrom,
    version: covenant.version + 1,
  };
  CovenantRepository.save(amended);
  AuditService.writeAuditEntry({
    entity: 'Covenant',
    entity_id: covenantId,
    action: 'amended',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: JSON.stringify({ threshold: covenant.threshold, version: covenant.version }),
    after_value: JSON.stringify({ threshold: newThreshold, effective_from: effectiveFrom }),
  });
  return amended;
}
