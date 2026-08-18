/** An in-flight onboarding application moving through the M4 workflow stages. */
export interface Application {
  id: string;
  borrower_id: string;
  facility_id: string | null;
  stage: 'Onboarding' | 'Underwriting' | 'Approval' | 'Activation' | 'Servicing';
  status: 'Draft' | 'Submitted' | 'Approved' | 'Rejected' | 'Withdrawn';
  originator: string;
  submitted_at: string | null;
  team: string;
}
