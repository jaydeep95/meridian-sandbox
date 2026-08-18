/** Severity from shortfall magnitude against tolerance bands (M5-03). */

/** Shortfall within this fraction of the threshold is technical, not severe. */
const TOLERANCE_BAND = 0.05;

export function classify(threshold: number, shortfall: number): 'Technical' | 'Severe' {
  if (threshold === 0) return shortfall > 0 ? 'Severe' : 'Technical';
  return shortfall / Math.abs(threshold) <= TOLERANCE_BAND ? 'Technical' : 'Severe';
}

/** Only a severe breach suspends drawdown; a technical breach flags only (M2-07). */
export function suspendsDrawdown(severity: 'Technical' | 'Severe'): boolean {
  return severity === 'Severe';
}

export { TOLERANCE_BAND };
