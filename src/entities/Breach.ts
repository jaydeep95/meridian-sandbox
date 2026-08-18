/** A covenant breach raised by a failing test result (M5). */
export interface Breach {
  id: string;
  covenant_id: string;
  test_id: string;
  severity: 'Technical' | 'Severe';
  status: 'Open' | 'Waived' | 'Cured' | 'Resolved by Correction';
  shortfall: number;
  raised_at: string;
  waived_by: string | null;
  waiver_rationale: string | null;
  waiver_expiry: string | null;
}
