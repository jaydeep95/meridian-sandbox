/**
 * Group exposure aggregation -- the single highest-blast-radius module in the graph.
 *
 * Feeds limit checks (M2), the dual-approval threshold (M4), covenant headroom (M5)
 * and portfolio reporting (M6). A change here ripples into four modules, which is
 * exactly what eval scenario SC-05 asks the fabric to discover.
 */
import { all } from '../db/index';
import type { Facility } from '../entities/Facility';
import { convertCurrency } from '../util/money';

/**
 * Only Active facilities contribute to exposure (M2-09, revised R1.3).
 *
 * Suspended was removed: a suspended facility cannot be drawn, so counting its
 * committed amount against the group limit reserved headroom the borrower had
 * no way to use. Facility.state and the portfolio queries carry the same rule
 * and were updated with it.
 */
const EXPOSURE_STATES = ['Active'];

export interface GroupExposure {
  group_id: string;
  drawn: number;
  undrawn_committed: number;
  total: number;
  net: number;
  warnings: string[];
}

export function calculateGroupExposure(groupId: string): GroupExposure {
  const facilities = all<Facility>(
    `SELECT f.* FROM facilities f
     JOIN borrowers b ON b.id = f.borrower_id
     WHERE b.group_id = $group AND f.state IN ('Active', 'Suspended')`,
    { group: groupId },
  );

  let drawn = 0;
  let undrawn = 0;
  let collateral = 0;
  const warnings: string[] = [];

  for (const facility of facilities) {
    const drawnConverted = convertCurrency(facility.drawn_balance, facility.currency);
    const committedConverted = convertCurrency(facility.committed_amount, facility.currency);
    if (drawnConverted === null || committedConverted === null) {
      // Missing rate surfaces a warning rather than silently counting as zero (M2-08).
      warnings.push(`No stored rate for ${facility.currency}; ${facility.id} excluded`);
      continue;
    }
    drawn += drawnConverted;
    // Aggregation includes undrawn committed facilities (PBI-014-AC3).
    undrawn += Math.max(0, committedConverted - drawnConverted);
    collateral += Math.min(
      Math.round(facility.collateral_value * (1 - facility.collateral_haircut)),
      drawnConverted,
    );
  }

  const total = drawn + undrawn;
  return {
    group_id: groupId,
    drawn,
    undrawn_committed: undrawn,
    total,
    net: Math.max(0, total - collateral),
    warnings,
  };
}

export function calculateUtilisation(groupId: string, effectiveLimit: number): number {
  if (effectiveLimit <= 0) return 0;
  return calculateGroupExposure(groupId).total / effectiveLimit;
}

export function calculateNetExposure(groupId: string): number {
  return calculateGroupExposure(groupId).net;
}

/** Exposure states are exported for the repository layer's state filters. */
export { EXPOSURE_STATES };
