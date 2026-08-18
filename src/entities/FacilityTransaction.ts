/** A drawdown or repayment recorded against a facility (M2). */
export interface FacilityTransaction {
  id: string;
  facility_id: string;
  kind: 'drawdown' | 'repayment';
  amount: number;
  occurred_at: string;
  actor: string;
}
