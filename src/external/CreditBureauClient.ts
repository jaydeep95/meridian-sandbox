/** Simulated credit bureau integration: entity lookups and sanctions screening. */

export interface BureauResult {
  score: number;
  reference: string;
  retrieved_at: string;
}

export type ScreeningOutcome = 'Clear' | 'Potential Match' | 'Confirmed Match';

/** Deterministic pseudo-score so repeated lookups for one entity agree. */
function hash(value: string): number {
  let h = 0;
  for (const ch of value) h = (h * 31 + ch.charCodeAt(0)) % 100_000;
  return h;
}

export function lookupEntity(registrationNumber: string): BureauResult {
  return {
    score: 300 + (hash(registrationNumber) % 551),
    reference: `BUR-${hash(registrationNumber).toString(36).toUpperCase()}`,
    retrieved_at: new Date().toISOString(),
  };
}

/** Names containing a watchlist token screen as a potential match (M1-04). */
export function screenSanctions(legalName: string): ScreeningOutcome {
  const normalized = legalName.toLowerCase();
  if (normalized.includes('blackstone')) return 'Confirmed Match';
  if (normalized.includes('delta') || normalized.includes('union')) return 'Potential Match';
  return 'Clear';
}
