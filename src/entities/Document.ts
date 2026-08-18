/** A versioned document; credit memos additionally carry memo_state and memo_body (M3). */
export interface Document {
  id: string;
  borrower_id: string;
  facility_id: string | null;
  doc_type: string;
  format: string;
  version: number;
  superseded: number;
  expiry_date: string | null;
  memo_state: 'Draft' | 'Published' | null;
  memo_body: string | null;
  uploaded_at: string;
}
