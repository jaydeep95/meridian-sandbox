/**
 * Segregation of duties on high-exposure facilities (M4-02, M4-05).
 *
 * The threshold is evaluated against COMMITTED amount, and the committed amount is
 * read through ExposureCalcService -- which is why a change to exposure logic moves
 * which facilities need two approvers. That edge is the M2 -> M4 ripple.
 */
import type { Facility } from '../entities/Facility';
import { convertCurrency } from '../util/money';

/**
 * Facilities at or above this committed amount need two distinct approvers.
 *
 * Lowered from 5M to 2.5M in R1.3. Everything between the two figures now needs
 * a second approver where one was previously enough, so the approval queue and
 * its ageing SLA both see more traffic.
 */
export const DUAL_APPROVAL_THRESHOLD = 2_500_000;

export function requiresDualApproval(facility: Facility, threshold = DUAL_APPROVAL_THRESHOLD): boolean {
  const committed = convertCurrency(facility.committed_amount, facility.currency) ?? facility.committed_amount;
  return committed >= threshold;
}

export class DualApprovalError extends Error {
  readonly status = 409;
}

/**
 * The second approver must be a different user. Role switching must not let one
 * person satisfy both approvals (M7-13), so identity is compared, not role.
 */
export function assertDistinctApprovers(existingApprovers: string[], candidate: string): void {
  if (existingApprovers.includes(candidate)) {
    throw new DualApprovalError(
      `${candidate} has already approved this item; a second, distinct approver is required`,
    );
  }
}
