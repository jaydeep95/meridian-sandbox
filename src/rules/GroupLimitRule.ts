/**
 * The group exposure limit check behind PBI-014.
 *
 * Aggregation is inclusive of undrawn committed facilities (AC3) and the check is
 * inclusive of the requested amount. AC1 was tightened in R1.2 from "would exceed
 * 100%" to "would REACH OR exceed 100%", then relaxed again in R1.3: reaching
 * exactly 100% is full utilisation of an approved limit, not a breach of it.
 * The comparison is therefore <= 1, and DrawdownDialog mirrors it.
 */
import { calculateGroupExposure } from '../shared/ExposureCalcService';

export interface LimitCheck {
  allowed: boolean;
  projected_utilisation: number;
  projected_exposure: number;
  effective_limit: number;
  breach_amount: number;
  reason: string | null;
}

export function projectedUtilisation(groupId: string, requestedAmount: number, effectiveLimit: number): number {
  if (effectiveLimit <= 0) return Number.POSITIVE_INFINITY;
  // PBI-014 business rule: "Limit check is inclusive of the requested amount."
  return (calculateGroupExposure(groupId).total + requestedAmount) / effectiveLimit;
}

export function checkDrawdownAgainstLimit(
  groupId: string,
  requestedAmount: number,
  effectiveLimit: number,
): LimitCheck {
  const exposure = calculateGroupExposure(groupId);
  const projectedExposure = exposure.total + requestedAmount;
  const utilisation = effectiveLimit > 0 ? projectedExposure / effectiveLimit : Number.POSITIVE_INFINITY;

  // R1.3: exactly 100% is allowed; only exceeding the approved limit is not.
  const allowed = utilisation <= 1;

  return {
    allowed,
    projected_utilisation: utilisation,
    projected_exposure: projectedExposure,
    effective_limit: effectiveLimit,
    breach_amount: allowed ? 0 : projectedExposure - effectiveLimit,
    reason: allowed
      ? null
      : `Projected group utilisation ${(utilisation * 100).toFixed(1)}% exceeds 100% of the approved limit`,
  };
}
