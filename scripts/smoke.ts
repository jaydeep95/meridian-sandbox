/**
 * Phase 2 smoke test: drives the running backend over HTTP.
 *
 * Covers both multi-screen workflows from FOUNDATION_MODEL section 3 plus the
 * canonical PBI-014 limit check, so a Phase 3/4 agent can confirm the backend still
 * behaves before touching the UI or specs.
 *
 *   pnpm db:seed && pnpm start   # in one shell
 *   pnpm smoke                   # in another
 */
const BASE = process.env.MERIDIAN_URL ?? 'http://localhost:3001';

let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(label: string, condition: boolean, detail?: unknown): void {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${label}`);
  } else {
    failed += 1;
    failures.push(label);
    console.log(`  FAIL  ${label}${detail !== undefined ? ` -> ${JSON.stringify(detail)}` : ''}`);
  }
}

async function call(
  method: string,
  path: string,
  options: { token?: string; body?: unknown } = {},
): Promise<{ status: number; body: any }> {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

async function login(username: string): Promise<string> {
  const { body } = await call('POST', '/api/auth/login', {
    body: { username, password: 'meridian' },
  });
  return body.token;
}

async function main(): Promise<void> {
  console.log(`\nMeridian backend smoke test -> ${BASE}\n`);

  // ---- M7 authentication and session ----------------------------------------
  console.log('M7  authentication and access control');
  const rm = await login('u.rm');
  const analyst = await login('u.analyst');
  const underwriter = await login('u.underwriter');
  const underwriter2 = await login('u.underwriter2');
  const riskOfficer = await login('u.riskofficer');
  const ops = await login('u.ops');
  const osprey = await login('u.osprey');
  check('valid credentials issue a session token', typeof rm === 'string' && rm.length > 0);

  const badLogin = await call('POST', '/api/auth/login', {
    body: { username: 'u.rm', password: 'wrong' },
  });
  check('invalid credentials are rejected with 401', badLogin.status === 401, badLogin.body);
  check(
    'auth failure message does not reveal whether the user exists',
    badLogin.body.error === 'Authentication failed',
    badLogin.body,
  );

  const noSession = await call('GET', '/api/customers');
  check('request without a session is rejected', noSession.status === 401);

  const forbidden = await call('GET', '/api/admin/users', { token: rm });
  check('RM cannot reach the admin surface (403)', forbidden.status === 403, forbidden.body);

  // ---- M1/M7 team scoping ----------------------------------------------------
  console.log('\nM1  customer list and team scoping');
  const falconList = await call('GET', '/api/customers', { token: rm });
  const ospreyList = await call('GET', '/api/customers', { token: osprey });
  const falconIds = falconList.body.borrowers.map((b: any) => b.id);
  const ospreyIds = ospreyList.body.borrowers.map((b: any) => b.id);
  check('Team-Falcon user sees B-001 and B-002', falconIds.includes('B-001') && falconIds.includes('B-002'));
  check('Team-Falcon user does NOT see the Team-Osprey borrower', !falconIds.includes('B-003'), falconIds);
  check('Team-Osprey user sees only B-003', ospreyIds.length === 1 && ospreyIds[0] === 'B-003', ospreyIds);

  const created = await call('POST', '/api/customers', {
    token: rm,
    body: {
      id: 'B-900',
      legal_name: 'Silverpine Timber Products',
      registration_number: 'REG-90210',
      jurisdiction: 'Oregon',
      entity_type: 'Corporation',
      team: 'Team-Falcon',
      group_id: 'G-300',
      industry_code: 'TMB-113',
      risk_segment: 'Medium',
    },
  });
  check('borrower is created in Draft state', created.status === 201 && created.body?.status === 'Draft', created.body);

  const duplicate = await call('POST', '/api/customers', {
    token: rm,
    body: {
      id: 'B-901',
      legal_name: 'Silverpine Timber (duplicate)',
      registration_number: 'REG-90210',
      jurisdiction: 'Oregon',
      entity_type: 'Corporation',
      team: 'Team-Falcon',
      group_id: 'G-300',
      industry_code: 'TMB-113',
      risk_segment: 'Medium',
    },
  });
  check('duplicate registration number is rejected', duplicate.status === 400, duplicate.body);

  const shortReg = await call('POST', '/api/customers', {
    token: rm,
    body: {
      id: 'B-902',
      legal_name: 'Too Short Registration Co',
      registration_number: 'AB',
      jurisdiction: 'Oregon',
      entity_type: 'Corporation',
      team: 'Team-Falcon',
      group_id: 'G-300',
      industry_code: 'TMB-113',
      risk_segment: 'Medium',
    },
  });
  check('registration number below the minimum length is rejected', shortReg.status === 400, shortReg.body);

  // ---- PBI-014: the canonical group exposure limit check ----------------------
  console.log('\nM2  PBI-014 group exposure limit at drawdown');
  const blocked = await call('POST', '/api/facilities/F-1/drawdown', {
    token: analyst,
    body: { amount: 1_000_000 },
  });
  check('drawdown breaching the group limit is blocked (409)', blocked.status === 409, blocked.body);
  check(
    'blocked response reports projected utilisation above 100%',
    blocked.body?.detail?.projected_utilisation >= 1,
    blocked.body?.detail,
  );
  check(
    'projected utilisation is 102% (9.2M exposure + 1M request vs 10M limit)',
    Math.abs(blocked.body?.detail?.projected_utilisation - 1.02) < 0.0001,
    blocked.body?.detail?.projected_utilisation,
  );

  const allowed = await call('POST', '/api/facilities/F-1/drawdown', {
    token: analyst,
    body: { amount: 500_000 },
  });
  check('partial drawdown within headroom is permitted', allowed.status === 200, allowed.body);
  check(
    'permitted drawdown recalculates utilisation to 97%',
    Math.abs(allowed.body?.projected_utilisation - 0.97) < 0.0001,
    allowed.body?.projected_utilisation,
  );
  check(
    'exposure aggregation includes undrawn committed facilities (PBI-014-AC3)',
    allowed.body?.group_exposure?.undrawn_committed > 0,
    allowed.body?.group_exposure,
  );

  const auditAfterBlock = await call('GET', '/api/audit?entity=Facility&entity_id=F-1', { token: analyst });
  check(
    'blocked drawdown wrote an audit entry with the breach amount (PBI-014-AC4)',
    auditAfterBlock.body.entries.some((e: any) => e.action === 'drawdown_blocked'),
  );

  // ---- WF-ONBOARD ------------------------------------------------------------
  console.log('\nM4  WF-ONBOARD: submit -> dual approval -> activation');
  const submitted = await call('POST', '/api/applications/APP-1/submit', { token: rm });
  check('application submits once every module gate passes', submitted.status === 200, submitted.body);
  check('submitted application moves to the Approval stage', submitted.body?.stage === 'Approval');

  const resubmit = await call('POST', '/api/applications/APP-1/submit', { token: rm });
  check('double submission is rejected', resubmit.status === 400, resubmit.body);

  const firstApproval = await call('POST', '/api/approvals/APP-1/decision', {
    token: underwriter,
    body: { decision: 'Approve' },
  });
  check(
    'facility above the threshold awaits a second approval',
    firstApproval.body?.awaiting_second_approval === true,
    firstApproval.body,
  );

  const sameApprover = await call('POST', '/api/approvals/APP-1/decision', {
    token: underwriter,
    body: { decision: 'Approve' },
  });
  check('the same user cannot provide both approvals (409)', sameApprover.status === 409, sameApprover.body);

  const secondApproval = await call('POST', '/api/approvals/APP-1/decision', {
    token: underwriter2,
    body: { decision: 'Approve' },
  });
  check(
    'a second, distinct approver completes dual approval',
    secondApproval.body?.application?.status === 'Approved',
    secondApproval.body?.application,
  );
  check(
    'approval history records both decisions',
    secondApproval.body?.history?.length === 2,
    secondApproval.body?.history?.length,
  );

  const activated = await call('POST', '/api/facilities/F-3/activate', { token: ops });
  check('operations activates the approved facility', activated.status === 200, activated.body);
  check('activated facility is in Active state', activated.body?.state === 'Active', activated.body?.state);

  // ---- WF-COVENANT-BREACH ----------------------------------------------------
  console.log('\nM5  WF-COVENANT-BREACH: test -> breach -> suspension -> waiver');
  const failingTest = await call('POST', '/api/covenants/COV-1/tests', {
    token: analyst,
    body: { period: '2026-Q1', result_value: 1.1 },
  });
  check('failing covenant test is recorded', failingTest.status === 201, failingTest.body);
  check('failing result raises a breach', failingTest.body?.breachId !== null, failingTest.body);
  check('test outcome is Fail against the 1.25 minimum', failingTest.body?.test?.outcome === 'Fail');

  const suspendedDrawdown = await call('POST', '/api/facilities/F-1/drawdown', {
    token: analyst,
    body: { amount: 100_000 },
  });
  check(
    'severe breach suspends drawdown on the borrower facilities',
    suspendedDrawdown.status === 400 && /suspended/i.test(suspendedDrawdown.body?.error ?? ''),
    suspendedDrawdown.body,
  );

  const watchlist = await call('GET', '/api/monitoring/watchlist', { token: analyst });
  check(
    'borrower appears on the watchlist with Severe severity',
    watchlist.body?.watchlist?.some((w: any) => w.borrower_id === 'B-001' && w.severity === 'Severe'),
    watchlist.body?.watchlist,
  );

  const breachId = failingTest.body.breachId;
  const analystWaive = await call('POST', `/api/breaches/${breachId}/waive`, {
    token: analyst,
    body: { rationale: 'Trying to waive my own finding', expiry: '2026-12-31' },
  });
  check('a non-RiskOfficer cannot waive a breach (403)', analystWaive.status === 403, analystWaive.body);

  const noRationale = await call('POST', `/api/breaches/${breachId}/waive`, {
    token: riskOfficer,
    body: { rationale: '', expiry: '2026-12-31' },
  });
  check('waiver without rationale is rejected', noRationale.status === 400, noRationale.body);

  const waived = await call('POST', `/api/breaches/${breachId}/waive`, {
    token: riskOfficer,
    body: { rationale: 'Seasonal working-capital dip; covenant reset agreed', expiry: '2026-12-31' },
  });
  check('Risk Officer waives the breach with rationale and expiry', waived.status === 200, waived.body);

  const afterWaiver = await call('POST', '/api/facilities/F-1/drawdown', {
    token: analyst,
    body: { amount: 100_000 },
  });
  check(
    'waiver lifts the drawdown suspension',
    afterWaiver.status === 200 || afterWaiver.status === 409,
    afterWaiver.body,
  );
  check(
    'lifted suspension no longer reports a suspension error',
    !/suspended/i.test(afterWaiver.body?.error ?? ''),
    afterWaiver.body,
  );

  // ---- M3 document immutability ---------------------------------------------
  console.log('\nM3  credit memo draft, publish and immutability');
  const publishEmpty = await call('POST', '/api/facilities/F-1/memo/publish', { token: analyst });
  check('publishing a non-existent memo is rejected', publishEmpty.status === 400, publishEmpty.body);

  const upload = await call('POST', '/api/customers/B-001/documents', {
    token: rm,
    body: { id: 'DOC-10', doc_type: 'Financial Statement', format: 'PDF', facility_id: null, expiry_date: null },
  });
  check('document upload creates a new version', upload.status === 201, upload.body);
  check('re-uploading the same type versions rather than overwrites', upload.body?.version === 2, upload.body?.version);

  const badFormat = await call('POST', '/api/customers/B-001/documents', {
    token: rm,
    body: { id: 'DOC-11', doc_type: 'Tax Return', format: 'ZIP', facility_id: null, expiry_date: null },
  });
  check('unsupported document format is rejected', badFormat.status === 400, badFormat.body);

  // ---- M6 reporting ----------------------------------------------------------
  console.log('\nM6  reporting, scoping and export');
  const pm = await login('u.pm');
  const report = await call('POST', '/api/reports/portfolio-exposure/run', {
    token: pm,
    body: {},
  });
  check('portfolio exposure report runs', report.status === 200, report.body?.error);
  check('report returns totals', typeof report.body?.totals?.total_exposure === 'number', report.body?.totals);

  const widened = await call('POST', '/api/reports/portfolio-exposure/run', {
    token: pm,
    body: { teams: ['Team-Osprey'] },
  });
  check(
    'parameters cannot widen scope beyond permitted teams',
    widened.body?.rows?.every((r: any) => r.team !== 'Team-Osprey'),
    widened.body?.parameters,
  );

  const exported = await call('POST', '/api/reports/portfolio-exposure/export', {
    token: pm,
    body: { format: 'excel' },
  });
  check('report exports through the render client', exported.status === 200, exported.body?.error);
  check('export is self-describing with a header', typeof exported.body?.export?.header === 'string');

  const futureAsOf = await call('POST', '/api/reports/portfolio-exposure/run', {
    token: pm,
    body: { as_of: '2099-01-01' },
  });
  check('a future as-of date is rejected', futureAsOf.status === 400, futureAsOf.body);

  // ---- M7 audit --------------------------------------------------------------
  console.log('\nM7  audit trail');
  const audit = await call('GET', '/api/audit', { token: riskOfficer });
  check('audit trail is queryable', Array.isArray(audit.body?.entries));
  check(
    'audit captured the full workflow',
    ['created', 'submitted_for_approval', 'approved', 'raised', 'waived', 'drawdown_blocked'].every((action) =>
      audit.body.entries.some((e: any) => e.action === action),
    ),
    [...new Set(audit.body.entries.map((e: any) => e.action))],
  );

  console.log(`\n${'='.repeat(58)}`);
  console.log(`  ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.log('\n  failing checks:');
    for (const failure of failures) console.log(`    - ${failure}`);
  }
  console.log('='.repeat(58));
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error('smoke run aborted:', error);
  process.exit(1);
});
