/** A credit facility (M2). Only Active contributes to group exposure (R1.3). */
export interface Facility {
  id: string;
  borrower_id: string;
  facility_type: string;
  committed_amount: number;
  currency: string;
  drawn_balance: number;
  state: 'Proposed' | 'Approved' | 'Active' | 'Suspended' | 'Matured' | 'Cancelled';
  maturity_date: string | null;
  drawdown_suspended: number;
  collateral_value: number;
  collateral_haircut: number;
}
