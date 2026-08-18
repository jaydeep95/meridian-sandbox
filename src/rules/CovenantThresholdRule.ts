/**
 * Threshold comparison and version resolution (M5-02, M5-09).
 *
 * Inclusive for minimum covenants (result at the threshold passes), exclusive for
 * maximum covenants. Historical tests evaluate against the threshold in force at
 * their test date, not the current one.
 */
import type { Covenant } from '../entities/Covenant';

export function evaluate(covenant: Pick<Covenant, 'operator' | 'threshold'>, resultValue: number): {
  outcome: 'Pass' | 'Fail';
  shortfall: number;
} {
  const pass = covenant.operator === 'min' ? resultValue >= covenant.threshold : resultValue <= covenant.threshold;
  const shortfall = pass
    ? 0
    : covenant.operator === 'min'
      ? covenant.threshold - resultValue
      : resultValue - covenant.threshold;
  return { outcome: pass ? 'Pass' : 'Fail', shortfall: Number(shortfall.toFixed(4)) };
}

export function thresholdInForceAt(versions: Covenant[], testDate: string): Covenant | undefined {
  return versions
    .filter((c) => c.effective_from <= testDate)
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from))[0];
}
