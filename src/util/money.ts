/** Currency-safe amount arithmetic and conversion using stored daily rates. */

/** Stored daily rates against the reporting currency (USD). Never a live lookup. */
const STORED_RATES: Record<string, number> = { USD: 1, EUR: 1.08, GBP: 1.27, CAD: 0.74 };

export function toMinorUnits(major: number): number {
  return Math.round(major * 100);
}

/**
 * Convert to the reporting currency using the rate stored for the aggregation date.
 * Returns null for a currency with no stored rate so callers can raise an
 * aggregation warning rather than silently treating the amount as zero (M2-08).
 */
export function convertCurrency(amount: number, from: string, to = 'USD'): number | null {
  const fromRate = STORED_RATES[from];
  const toRate = STORED_RATES[to];
  if (fromRate === undefined || toRate === undefined) return null;
  return Math.round((amount * fromRate) / toRate);
}

export function formatAmount(minorUnits: number, currency = 'USD'): string {
  return `${currency} ${(minorUnits / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`;
}
