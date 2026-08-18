/** A commercial borrower (M1). Status lifecycle: Draft -> Active -> Suspended/Closed. */
export interface Borrower {
  id: string;
  legal_name: string;
  registration_number: string;
  jurisdiction: string;
  entity_type: 'Corporation' | 'Partnership' | 'Sole Proprietorship' | 'Trust';
  status: 'Draft' | 'Active' | 'Suspended' | 'Closed' | 'Merged';
  team: string;
  group_id: string | null;
  industry_code: string | null;
  risk_segment: 'Low' | 'Medium' | 'High' | null;
  kyc_status: 'Incomplete' | 'Complete' | 'Review Due';
  modified_date: string;
}
