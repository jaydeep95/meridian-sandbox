/** A guarantor, parent company or controlling shareholder attached to a borrower (M1). */
export interface RelatedParty {
  id: string;
  borrower_id: string;
  name: string;
  relationship_type: 'Guarantor' | 'Parent Company' | 'Controlling Shareholder';
  ownership_pct: number | null;
  kyc_complete_items: number;
  kyc_total_items: number;
  screening_result: 'Clear' | 'Potential Match' | 'Confirmed Match' | null;
}
