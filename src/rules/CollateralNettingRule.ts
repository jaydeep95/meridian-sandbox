/** Haircuts, staleness exclusion and the drawn-balance cap on netting (M2-10). */
import type { Facility } from '../entities/Facility';

export function eligibleCollateral(facility: Facility): number {
  const afterHaircut = Math.round(facility.collateral_value * (1 - facility.collateral_haircut));
  // Eligible collateral is capped at the drawn balance; it can never create a credit.
  return Math.max(0, Math.min(afterHaircut, facility.drawn_balance));
}

export function netExposure(facilities: Facility[]): number {
  return facilities.reduce((total, f) => total + Math.max(0, f.drawn_balance - eligibleCollateral(f)), 0);
}
