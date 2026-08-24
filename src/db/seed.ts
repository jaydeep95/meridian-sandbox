/**
 * Seed a small, deliberate dataset that exercises both multi-screen workflows.
 *
 * The exposure numbers are chosen to reproduce PBI-014-AC1 exactly: group G-100
 * sits at 92% utilisation of a 10,000,000 limit, so a 1,000,000 drawdown projects
 * to 102% and must be blocked, while a 500,000 partial drawdown is permitted.
 */
import { db, resetDb, run } from './index';
import { unlinkSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const DB_PATH = process.env.MERIDIAN_DB ?? resolve(process.cwd(), 'app', 'meridian-app.db');

const USERS = [
  ['U-1', 'u.rm', 'A. Kapoor', 'RelationshipManager', 'RelationshipManager', 'Team-Falcon', 0],
  // Multi-role user: exercises active-role switching and segregation of duties (M7-13).
  ['U-2', 'u.analyst', 'R. Chen', 'CreditAnalyst,PortfolioManager', 'CreditAnalyst', 'Team-Falcon', 0],
  ['U-3', 'u.underwriter', 'M. Alvarez', 'Underwriter', 'Underwriter', 'Team-Falcon', 10_000_000],
  ['U-4', 'u.underwriter2', 'S. Njoroge', 'Underwriter', 'Underwriter', 'Team-Falcon', 10_000_000],
  ['U-5', 'u.riskofficer', 'J. Whitfield', 'RiskOfficer', 'RiskOfficer', 'Team-Falcon', 50_000_000],
  ['U-6', 'u.ops', 'P. Yamamoto', 'OperationsOfficer', 'OperationsOfficer', 'Team-Falcon', 0],
  ['U-7', 'u.admin', 'L. Bergstrom', 'Administrator', 'Administrator', 'Team-Falcon,Team-Osprey', 0],
  ['U-8', 'u.pm', 'D. Okafor', 'PortfolioManager', 'PortfolioManager', 'Team-Falcon', 0],
  // Deliberately outside Team-Falcon: proves team scoping actually excludes data.
  ['U-9', 'u.osprey', 'N. Petrov', 'RelationshipManager', 'RelationshipManager', 'Team-Osprey', 0],
];

export function seed(): void {
  resetDb();
  if (existsSync(DB_PATH)) unlinkSync(DB_PATH);
  db();

  for (const [id, username, display, roles, activeRole, teams, authority] of USERS) {
    run(
      `INSERT INTO users (id, username, display_name, roles, active_role, teams, authority_limit, active)
       VALUES ($id, $username, $display, $roles, $activeRole, $teams, $authority, 1)`,
      { id, username, display, roles, activeRole, teams, authority },
    );
  }

  run(
    `INSERT INTO borrowers (id, legal_name, registration_number, jurisdiction, entity_type, status,
                            team, group_id, industry_code, risk_segment, kyc_status, modified_date)
     VALUES ('B-001', 'Northgate Manufacturing LLC', 'REG-88421', 'Delaware', 'Corporation', 'Active',
             'Team-Falcon', 'G-100', 'MFG-311', 'Medium', 'Complete', '2026-01-15T09:00:00Z')`,
  );
  run(
    `INSERT INTO borrowers (id, legal_name, registration_number, jurisdiction, entity_type, status,
                            team, group_id, industry_code, risk_segment, kyc_status, modified_date)
     VALUES ('B-002', 'Northgate Holdings Trust', 'REG-88400', 'Delaware', 'Trust', 'Active',
             'Team-Falcon', 'G-100', 'HLD-551', 'Low', 'Complete', '2026-01-15T09:00:00Z')`,
  );
  // Team-Osprey borrower: must never appear for a Team-Falcon user.
  run(
    `INSERT INTO borrowers (id, legal_name, registration_number, jurisdiction, entity_type, status,
                            team, group_id, industry_code, risk_segment, kyc_status, modified_date)
     VALUES ('B-003', 'Cobalt Ridge Logistics', 'REG-77310', 'Nevada', 'Corporation', 'Active',
             'Team-Osprey', 'G-200', 'LOG-484', 'High', 'Complete', '2026-01-20T09:00:00Z')`,
  );

  run(
    `INSERT INTO related_parties (id, borrower_id, name, relationship_type, ownership_pct,
                                  kyc_complete_items, kyc_total_items, screening_result)
     VALUES ('RP-1', 'B-001', 'Northgate Holdings Trust', 'Parent Company', 100, 6, 6, 'Clear')`,
  );

  // G-100 exposure: F-1 contributes 8,000,000 (6M drawn + 2M undrawn committed),
  // F-2 contributes 1,200,000 undrawn -> 9,200,000 total against a 10,000,000 limit.
  run(
    `INSERT INTO facilities (id, borrower_id, facility_type, committed_amount, currency, drawn_balance,
                             state, maturity_date, drawdown_suspended, collateral_value, collateral_haircut)
     VALUES ('F-1', 'B-001', 'revolving credit facility', 8000000, 'USD', 6000000,
             'Active', '2027-06-30', 0, 0, 0)`,
  );
  run(
    `INSERT INTO facilities (id, borrower_id, facility_type, committed_amount, currency, drawn_balance,
                             state, maturity_date, drawdown_suspended, collateral_value, collateral_haircut)
     VALUES ('F-2', 'B-002', 'term loan facility', 1200000, 'USD', 0,
             'Active', '2028-12-31', 0, 0, 0)`,
  );
  // F-5 is Approved: the EARLIEST state in which PBI-057 permits a covenant.
  // With F-3 Proposed (refused), F-5 Approved and F-1/F-2 Active (both
  // permitted) and F-4 Cancelled (refused), the state ladder either side of the
  // boundary is complete, so a boundary case has something to stand on.
  run(
    `INSERT INTO facilities (id, borrower_id, facility_type, committed_amount, currency, drawn_balance,
                             state, maturity_date, drawdown_suspended, collateral_value, collateral_haircut)
     VALUES ('F-5', 'B-001', 'term loan facility', 750000, 'USD', 0,
             'Approved', '2028-03-31', 0, 0, 0)`,
  );
  // F-4 is Cancelled on purpose. PBI-057 carries the authored negative scenario
  // "defining a covenant on a Cancelled facility is blocked", and with every
  // seeded facility Active there was no way to exercise it -- a generated test
  // for that criterion had nowhere to point and failed for want of a fixture
  // rather than for want of the rule.
  run(
    `INSERT INTO facilities (id, borrower_id, facility_type, committed_amount, currency, drawn_balance,
                             state, maturity_date, drawdown_suspended, collateral_value, collateral_haircut)
     VALUES ('F-4', 'B-002', 'term loan facility', 500000, 'USD', 0,
             'Cancelled', '2027-01-31', 0, 0, 0)`,
  );
  // A facility above the 5,000,000 dual-approval threshold, awaiting activation.
  run(
    `INSERT INTO facilities (id, borrower_id, facility_type, committed_amount, currency, drawn_balance,
                             state, maturity_date, drawdown_suspended, collateral_value, collateral_haircut)
     VALUES ('F-3', 'B-001', 'equipment finance facility', 6000000, 'USD', 0,
             'Proposed', '2029-03-31', 0, 0, 0)`,
  );

  run(
    `INSERT INTO group_limits (group_id, approved_amount, proposed_amount, proposed_by, approved_by,
                               temp_excess_amount, temp_excess_expiry)
     VALUES ('G-100', 10000000, NULL, 'u.pm', 'u.riskofficer', 0, NULL)`,
  );
  run(
    `INSERT INTO group_limits (group_id, approved_amount, proposed_amount, proposed_by, approved_by,
                               temp_excess_amount, temp_excess_expiry)
     VALUES ('G-200', 5000000, NULL, 'u.pm', 'u.riskofficer', 0, NULL)`,
  );
  // Straddles the R1.3 dual-approval threshold: 3.2M needed one approver under
  // the old 5M rule and needs two under the new 2.5M one. Without a facility in
  // that band nothing in the seeded estate exercises the change.
  run(
    `INSERT INTO group_limits (group_id, approved_amount, proposed_amount, proposed_by, approved_by,
                               temp_excess_amount, temp_excess_expiry)
     VALUES ('G-300', 3200000, NULL, 'u.pm', 'u.riskofficer', 0, NULL)`,
  );

  for (const [id, type] of [
    ['DOC-1', 'KYC Identification'],
    ['DOC-2', 'Board Resolution'],
    ['DOC-3', 'Financial Statement'],
    ['DOC-4', 'Tax Return'],
    ['DOC-5', 'Loan Agreement'],
  ]) {
    run(
      `INSERT INTO documents (id, borrower_id, facility_id, doc_type, format, version, superseded,
                              expiry_date, memo_state, memo_body, uploaded_at)
       VALUES ($id, 'B-001', NULL, $type, 'PDF', 1, 0, NULL, NULL, NULL, '2026-02-01T10:00:00Z')`,
      { id, type },
    );
  }

  run(
    `INSERT INTO applications (id, borrower_id, facility_id, stage, status, originator, submitted_at, team)
     VALUES ('APP-1', 'B-001', 'F-3', 'Underwriting', 'Draft', 'u.rm', NULL, 'Team-Falcon')`,
  );

  // DSCR covenant with a 1.25 minimum: a 1.10 result is a 0.15 shortfall = 12% of
  // the threshold, above the 5% tolerance band, so it classifies as Severe.
  run(
    `INSERT INTO covenants (id, facility_id, covenant_type, operator, threshold, frequency,
                            effective_from, version)
     VALUES ('COV-1', 'F-1', 'Debt Service Coverage Ratio', 'min', 1.25, 'Quarterly', '2026-01-01', 1)`,
  );

  // A second covenant on F-2 (borrower B-002) so the e2e suite can raise a breach
  // for the watchlist WITHOUT suspending drawdown on B-001's F-1, which the
  // PBI-014 specs depend on staying drawable.
  run(
    `INSERT INTO covenants (id, facility_id, covenant_type, operator, threshold, frequency,
                            effective_from, version)
     VALUES ('COV-2', 'F-2', 'Leverage Ratio', 'max', 3.50, 'Quarterly', '2026-01-01', 1)`,
  );

  // A document with an expiry date so the expiry indicator has something to render.
  run(
    `INSERT INTO documents (id, borrower_id, facility_id, doc_type, format, version, superseded,
                            expiry_date, memo_state, memo_body, uploaded_at)
     VALUES ('DOC-6', 'B-001', NULL, 'Insurance Certificate', 'PDF', 1, 0,
             '2026-09-30', NULL, NULL, '2026-02-01T10:00:00Z')`,
  );

  run(
    `INSERT INTO report_definitions (key, title, params)
     VALUES ('portfolio-exposure', 'Portfolio Exposure Report', 'as_of,teams')`,
  );
  run(
    `INSERT INTO report_definitions (key, title, params)
     VALUES ('group-concentration', 'Group Concentration Report', 'teams')`,
  );

  console.log(`[meridian] seeded ${DB_PATH}`);
}

const isMain = process.argv[1]?.includes('seed');
if (isMain) seed();
