/** DDL for every db_entity in the code graph. Applied idempotently on connect. */
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, display_name TEXT NOT NULL,
  roles TEXT NOT NULL, active_role TEXT NOT NULL, teams TEXT NOT NULL,
  authority_limit INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS borrowers (
  id TEXT PRIMARY KEY, legal_name TEXT NOT NULL, registration_number TEXT NOT NULL,
  jurisdiction TEXT NOT NULL, entity_type TEXT NOT NULL, status TEXT NOT NULL,
  team TEXT NOT NULL, group_id TEXT, industry_code TEXT, risk_segment TEXT,
  kyc_status TEXT NOT NULL DEFAULT 'Incomplete', modified_date TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS related_parties (
  id TEXT PRIMARY KEY, borrower_id TEXT NOT NULL, name TEXT NOT NULL,
  relationship_type TEXT NOT NULL, ownership_pct REAL, kyc_complete_items INTEGER NOT NULL DEFAULT 0,
  kyc_total_items INTEGER NOT NULL DEFAULT 6, screening_result TEXT,
  FOREIGN KEY (borrower_id) REFERENCES borrowers(id)
);
CREATE TABLE IF NOT EXISTS facilities (
  id TEXT PRIMARY KEY, borrower_id TEXT NOT NULL, facility_type TEXT NOT NULL,
  committed_amount INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'USD',
  drawn_balance INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL,
  maturity_date TEXT, drawdown_suspended INTEGER NOT NULL DEFAULT 0,
  collateral_value INTEGER NOT NULL DEFAULT 0, collateral_haircut REAL NOT NULL DEFAULT 0,
  FOREIGN KEY (borrower_id) REFERENCES borrowers(id)
);
CREATE TABLE IF NOT EXISTS facility_transactions (
  id TEXT PRIMARY KEY, facility_id TEXT NOT NULL, kind TEXT NOT NULL,
  amount INTEGER NOT NULL, occurred_at TEXT NOT NULL, actor TEXT NOT NULL,
  FOREIGN KEY (facility_id) REFERENCES facilities(id)
);
CREATE TABLE IF NOT EXISTS group_limits (
  group_id TEXT PRIMARY KEY, approved_amount INTEGER NOT NULL,
  proposed_amount INTEGER, proposed_by TEXT, approved_by TEXT,
  temp_excess_amount INTEGER NOT NULL DEFAULT 0, temp_excess_expiry TEXT
);
CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY, borrower_id TEXT NOT NULL, facility_id TEXT,
  doc_type TEXT NOT NULL, format TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
  superseded INTEGER NOT NULL DEFAULT 0, expiry_date TEXT,
  memo_state TEXT, memo_body TEXT, uploaded_at TEXT NOT NULL,
  FOREIGN KEY (borrower_id) REFERENCES borrowers(id)
);
CREATE TABLE IF NOT EXISTS applications (
  id TEXT PRIMARY KEY, borrower_id TEXT NOT NULL, facility_id TEXT,
  stage TEXT NOT NULL, status TEXT NOT NULL, originator TEXT NOT NULL,
  submitted_at TEXT, team TEXT NOT NULL,
  FOREIGN KEY (borrower_id) REFERENCES borrowers(id)
);
CREATE TABLE IF NOT EXISTS approval_decisions (
  id TEXT PRIMARY KEY, application_id TEXT NOT NULL, approver TEXT NOT NULL,
  decision TEXT NOT NULL, reason_code TEXT, comment TEXT, decided_at TEXT NOT NULL,
  FOREIGN KEY (application_id) REFERENCES applications(id)
);
CREATE TABLE IF NOT EXISTS covenants (
  id TEXT PRIMARY KEY, facility_id TEXT NOT NULL, covenant_type TEXT NOT NULL,
  operator TEXT NOT NULL, threshold REAL NOT NULL, frequency TEXT NOT NULL,
  effective_from TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
  FOREIGN KEY (facility_id) REFERENCES facilities(id)
);
CREATE TABLE IF NOT EXISTS covenant_tests (
  id TEXT PRIMARY KEY, covenant_id TEXT NOT NULL, period TEXT NOT NULL,
  result_value REAL NOT NULL, outcome TEXT NOT NULL, tested_at TEXT NOT NULL,
  entered_by TEXT NOT NULL, superseded INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (covenant_id) REFERENCES covenants(id)
);
CREATE TABLE IF NOT EXISTS breaches (
  id TEXT PRIMARY KEY, covenant_id TEXT NOT NULL, test_id TEXT NOT NULL,
  severity TEXT NOT NULL, status TEXT NOT NULL, shortfall REAL NOT NULL,
  raised_at TEXT NOT NULL, waived_by TEXT, waiver_rationale TEXT, waiver_expiry TEXT,
  FOREIGN KEY (covenant_id) REFERENCES covenants(id)
);
CREATE TABLE IF NOT EXISTS report_definitions (
  key TEXT PRIMARY KEY, title TEXT NOT NULL, params TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS report_schedules (
  id TEXT PRIMARY KEY, report_key TEXT NOT NULL, cadence TEXT NOT NULL,
  recipients TEXT NOT NULL, owner TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT, entity TEXT NOT NULL, entity_id TEXT NOT NULL,
  action TEXT NOT NULL, actor TEXT NOT NULL, actor_role TEXT,
  before_value TEXT, after_value TEXT, occurred_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY, recipient TEXT NOT NULL, category TEXT NOT NULL,
  body TEXT NOT NULL, link TEXT, read INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fac_borrower ON facilities(borrower_id);
CREATE INDEX IF NOT EXISTS idx_borrower_group ON borrowers(group_id);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_entries(entity, entity_id);
CREATE INDEX IF NOT EXISTS idx_cov_facility ON covenants(facility_id);
`;
