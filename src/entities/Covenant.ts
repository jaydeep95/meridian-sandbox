/** A financial covenant on a facility, versioned by effective date (M5). */
export interface Covenant {
  id: string;
  facility_id: string;
  covenant_type: string;
  operator: 'min' | 'max';
  threshold: number;
  frequency: 'Quarterly' | 'Semi-Annual' | 'Annual';
  effective_from: string;
  version: number;
}
