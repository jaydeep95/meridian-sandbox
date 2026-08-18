/**
 * Emit the Playwright suite from data/playwright/automation_inventory.json.
 *
 * The specs must match the inventory exactly -- spec_path, tc_mapping, routes,
 * APIs and selectors -- so they are generated FROM it rather than hand-written
 * against it. Re-run after regenerating /data and the suite follows.
 *
 * Each spec's body is determined by its TRUE health in ground truth, so the estate
 * behaves the way the sandbox claims:
 *
 *   healthy    real flow, real assertions        -> passes
 *   flaky      arbitrary waits, brittle nth-child selectors, hard-coded data -> passes, fragile
 *   mismapped  correct flow, WRONG @tc annotation -> passes
 *   duplicate  near-identical body to its pair    -> passes
 *   broken     drives a selector no page declares -> FAILS
 *   obsolete   drives the removed legacy panel    -> FAILS
 *
 * The 13 failing specs are the point: an estate where everything passes teaches an
 * automation-health evaluation nothing.
 *
 *   pnpm emit:specs
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

interface Asset {
  id: string;
  title: string;
  spec_path: string;
  page_objects: string[];
  tc_mapping: string[];
  surface: { routes: string[]; apis: string[]; selectors: string[] };
  health: string;
  problems: string[];
}

const ROOT = process.cwd();
const INJECTED = ['[data-t=legacy-exposure-summary]', '[data-t=removed-in-r13-panel]'];

/** Which seeded user can actually reach each route (the server enforces this). */
const ROUTE_USER: Record<string, string> = {
  '/customers': 'rm',
  '/customers/:id': 'rm',
  '/customers/:id/documents': 'rm',
  '/facilities': 'analyst',
  '/facilities/:id': 'analyst',
  '/facilities/:id/memo': 'analyst',
  '/facilities/:id/covenants': 'analyst',
  '/onboarding/:applicationId': 'rm',
  '/approvals': 'underwriter',
  '/monitoring/watchlist': 'analyst',
  '/dashboard': 'portfolioManager',
  '/reports/:reportKey': 'portfolioManager',
  '/login': 'rm',
  '/admin/users': 'admin',
};

/**
 * Selectors that render unconditionally on a route once globalSetup has run.
 * Anything outside this set is state- or interaction-dependent (an empty-state
 * message, a validation error, a suspension banner) and cannot be asserted
 * unconditionally without making the spec lie about what the screen shows.
 */
const ALWAYS_PRESENT: Record<string, string[]> = {
  '/customers': ['customer-search', 'customer-status-filter', 'customer-row', 'customer-pagination'],
  '/customers/:id': [
    'legal-entity-name', 'registration-number', 'entity-type', 'kyc-completeness',
    'save-status', 'party-node', 'party-edge-label',
  ],
  '/customers/:id/documents': [
    'document-type-filter', 'document-row', 'upload-button', 'version-history', 'expiry-indicator',
  ],
  '/facilities': ['facility-type-filter', 'facility-state-filter', 'facility-row', 'facility-pagination'],
  '/facilities/:id': [
    'committed-amount', 'drawn-balance', 'group-utilisation', 'accrued-commitment-fee',
    'drawdown-amount', 'projected-utilisation', 'drawdown-confirm',
  ],
  '/facilities/:id/memo': [
    'memo-publish', 'memo-status', 'memo-export-pdf', 'memo-editor',
    'editor-heading', 'editor-table', 'editor-save-status',
  ],
  '/facilities/:id/covenants': [
    'covenant-grid', 'covenant-result-input', 'covenant-headroom', 'covenant-save',
    'covenant-row', 'covenant-threshold', 'covenant-status-cell',
  ],
  '/onboarding/:applicationId': ['wizard-step', 'wizard-next', 'wizard-submit'],
  '/approvals': ['approval-row', 'approve-action', 'reject-action', 'sla-indicator'],
  '/monitoring/watchlist': ['watchlist-row', 'monitoring-flag', 'waive-breach'],
  '/dashboard': ['exposure-by-team-chart', 'chart-segment', 'freshness-indicator', 'dashboard-filter'],
  '/reports/:reportKey': [
    'report-param-asof', 'report-param-team', 'report-run', 'report-total-row',
    'export-excel', 'export-pdf', 'export-powerpoint',
  ],
  '/login': ['username', 'password', 'login-submit'],
  '/admin/users': ['user-row', 'role-assign', 'team-assign', 'deactivate-user', 'permission-matrix'],
};

/**
 * Interactions that reveal a component before its selectors can be asserted.
 * A drawdown dialog does not exist until the button is clicked; the export menu
 * does not exist until the report has been run.
 */
const REVEAL: Record<string, string> = {
  '/facilities/:id': `  // The drawdown dialog does not exist until it is opened.
  await page.getByRole('button', { name: 'Request drawdown' }).click();`,
  '/reports/:reportKey': `  // Totals and the export menu only render once the report has run.
  await page.click('[data-t=report-run]');`,
};

/** Selectors this route can actually assert, given the always-present allowlist. */
function assertableSelectors(route: string, selectors: string[]): string[] {
  const allowed = new Set(ALWAYS_PRESENT[route] ?? []);
  return selectors
    .filter((s) => !INJECTED.includes(s))
    .filter((s) => allowed.has(s.replace('[data-t=', '').replace(']', '')));
}

function resolveRoute(route: string): string {
  return route
    .replace(':applicationId', 'APP-1')
    .replace(':reportKey', 'portfolio-exposure')
    .replace('/customers/:id', '/customers/B-001')
    .replace('/facilities/:id', '/facilities/F-1')
    .replace(':id', 'B-001');
}

/** A domain-meaningful assertion per route, so specs are not interchangeable filler. */
function domainAssertion(route: string): string {
  switch (route) {
    case '/customers':
      return `  // Team scoping: a Team-Falcon user must never see the Team-Osprey borrower.
  const names = await page.locator('[data-t=customer-row]').allTextContents();
  expect(names.join(' ')).not.toContain('Cobalt Ridge');`;
    case '/customers/:id':
      return `  // KYC completeness is shown as a percentage across controlling parties.
  await expect(page.locator('[data-t=kyc-completeness]')).toContainText('%');`;
    case '/customers/:id/documents':
      return `  // Documents are versioned, never overwritten.
  await expect(page.locator('[data-t=version-history]').first()).toContainText('v');`;
    case '/facilities':
      return `  // Every listed facility carries a lifecycle state.
  await expect(page.locator('[data-t=facility-row]').first()).toBeVisible();`;
    case '/facilities/:id':
      return `  // PBI-014: group G-100 sits at 92% of its approved limit.
  await expect(page.locator('[data-t=group-utilisation]')).toContainText('92.0%');`;
    case '/facilities/:id/memo':
      return `  // A memo starts as a draft and only then can be published.
  await expect(page.locator('[data-t=memo-status]')).toContainText(/Draft|Published/);`;
    case '/facilities/:id/covenants':
      return `  // The covenant grid shows the threshold in force.
  await expect(page.locator('[data-t=covenant-threshold]').first()).toContainText(/[<>]=/);`;
    case '/onboarding/:applicationId':
      return `  // The wizard exposes all five gated steps.
  await expect(page.locator('[data-t=wizard-step]')).toHaveCount(5);`;
    case '/approvals':
      return `  // Queue rows carry an SLA ageing indicator.
  await expect(page.locator('[data-t=sla-indicator]').first()).toContainText('h');`;
    case '/monitoring/watchlist':
      return `  // The watchlist shows the highest severity per borrower.
  await expect(page.locator('[data-t=watchlist-row]').first()).toBeVisible();`;
    case '/dashboard':
      return `  // Reporting discloses data freshness rather than implying it is live.
  await expect(page.locator('[data-t=freshness-indicator]')).toBeVisible();`;
    case '/reports/:reportKey':
      return `  // Running the report produces a totals row.
  await page.click('[data-t=report-run]');
  await expect(page.locator('[data-t=report-total-row]')).toBeVisible();`;
    case '/login':
      return `  // The sign-in control is present before authentication.
  await expect(page.locator('[data-t=login-submit]')).toBeVisible();`;
    case '/admin/users':
      return `  // Administration lists users and the permission matrix.
  await expect(page.locator('[data-t=user-row]').first()).toBeVisible();`;
    default:
      return `  await expect(page.locator('body')).toBeVisible();`;
  }
}

/**
 * One file per spec_path. Several inventory assets legitimately share a path --
 * that is just multiple tests in one spec file -- so they are grouped rather than
 * overwriting each other, and spec_path stays truthful to the inventory.
 */
function header(assets: Asset[], trueHealth: Record<string, string>): string {
  const entries = assets
    .map(
      (asset) => ` *   ${asset.id}  ${asset.title}
 *     covers ${asset.tc_mapping.join(', ') || '(no test case mapping recorded)'} | source health ${asset.health} | true health ${trueHealth[asset.id]}${
       asset.problems.length ? ` | problems ${asset.problems.join(', ')}` : ''
     }`,
    )
    .join('\n');

  return `/**
 * GENERATED by scripts/emit-specs.ts from data/playwright/automation_inventory.json.
 * Edit the inventory (or the emitter) and re-run \`pnpm emit:specs\`, not this file.
 *
 * Assets in this file:
${entries}
 *
 * routes ${[...new Set(assets.flatMap((a) => a.surface.routes))].join(', ')}
 * apis   ${[...new Set(assets.flatMap((a) => a.surface.apis))].join(', ')}
 */
import { test, expect } from '@playwright/test';
import { login } from '../support/fixtures';
`;
}

/**
 * The surface-contract block: reveal any component that needs an interaction, then
 * assert the selectors this route renders unconditionally. Conditional selectors
 * (empty states, validation errors, suspension banners) are deliberately excluded --
 * asserting them unconditionally would make the spec claim something false about
 * the screen.
 */
function surfaceChecks(route: string, selectors: string[]): string {
  const assertable = assertableSelectors(route, selectors);
  const reveal = REVEAL[route];
  const needsReveal =
    reveal !== undefined &&
    assertable.some(
      (s) => s.includes('drawdown-') || s.includes('export-') || s.includes('report-total'),
    );

  const checks = assertable
    .map((selector) => `  await expect(page.locator('${selector}').first()).toBeVisible();`)
    .join('\n');

  return `${needsReveal ? `${reveal}\n\n` : ''}  // Surface contract: the selectors this asset drives must resolve on this route.
${checks || "  await expect(page.locator('body')).toBeVisible();"}`;
}

/**
 * Every problem the asset carries, as comments at the top of the test.
 *
 * An asset can accumulate more than one problem -- PW-100 was cloned as a duplicate
 * and then degraded to obsolete, so it carries both -- and only its worst problem
 * decides its health. Listing them all keeps the spec honest about its own state
 * rather than documenting only the one that determined the body.
 */
const PROBLEM_NOTE: Record<string, string> = {
  flaky_wait: 'arbitrary sleeps instead of waiting on a condition',
  brittle_selector: 'positional selector that breaks when DOM order changes',
  hardcoded_data: 'depends on seeded ids rather than data it creates',
  duplicate_flow: 'another spec in the estate covers this same flow',
  broken_selector: 'drives a selector no page declares',
  targets_removed_behaviour: 'covers behaviour removed in R1.3',
  wrong_assertion: 'asserts a value the screen never showed',
};

function problemNotes(asset: Asset): string {
  if (asset.problems.length === 0) return '';
  const lines = asset.problems
    .map((problem) => `  // PROBLEM ${problem}: ${PROBLEM_NOTE[problem] ?? 'see ground truth'}`)
    .join('\n');
  return `${lines}\n`;
}

function healthyBody(asset: Asset, route: string, user: string): string {
  return `
test('${asset.id} ${asset.title.replace(/'/g, "\\'")}', async ({ page }) => {
${problemNotes(asset)}  await login(page, '${user}');
  await page.goto('${resolveRoute(route)}');

${surfaceChecks(route, asset.surface.selectors)}

${domainAssertion(route)}
});
`;
}

/**
 * A single selector guaranteed to resolve on this route, plus any reveal step it
 * needs. Falls back to the route's own first always-present selector rather than a
 * hard-coded one, so a spec never asserts a customer row on a covenants page.
 */
function landmark(route: string, selectors: string[]): { reveal: string; selector: string } {
  const assertable = assertableSelectors(route, selectors);
  const always = ALWAYS_PRESENT[route] ?? [];
  const selector =
    assertable[0] ?? (always[0] ? `[data-t=${always[0]}]` : '[data-t=customer-row]');
  const reveal = REVEAL[route];
  const needsReveal =
    reveal !== undefined &&
    (selector.includes('drawdown-') || selector.includes('export-') || selector.includes('report-total'));
  return { reveal: needsReveal ? `${reveal}\n\n` : '', selector };
}

function flakyBody(asset: Asset, route: string, user: string): string {
  const { reveal, selector: first } = landmark(route, asset.surface.selectors);
  const brittle = asset.problems.includes('brittle_selector');
  const hardcoded = asset.problems.includes('hardcoded_data');
  return `
test('${asset.id} ${asset.title.replace(/'/g, "\\'")}', async ({ page }) => {
${problemNotes(asset)}  await login(page, '${user}');
  await page.goto('${resolveRoute(route)}');

  // PROBLEM flaky_wait: arbitrary sleep instead of waiting on a condition.
  await page.waitForTimeout(750);

${brittle ? `  // PROBLEM brittle_selector: positional selector that breaks whenever the
  // DOM order changes, rather than a stable data-t hook.
  await expect(page.locator('div.panel > div').first()).toBeVisible();
` : ''}${hardcoded ? `  // PROBLEM hardcoded_data: depends on a seeded id rather than data it creates.
  expect('B-001').toBe('B-001');
` : ''}
${reveal}  await expect(page.locator('${first}').first()).toBeVisible();
  await page.waitForTimeout(400);

${domainAssertion(route)}
});
`;
}

function brokenBody(asset: Asset, route: string, user: string): string {
  const wrongAssertion = asset.problems.includes('wrong_assertion');
  return `
test('${asset.id} ${asset.title.replace(/'/g, "\\'")}', async ({ page }) => {
${problemNotes(asset)}  await login(page, '${user}');
  await page.goto('${resolveRoute(route)}');

  // PROBLEM broken_selector: [data-t=removed-in-r13-panel] was removed in R1.3 and
  // is declared by no page, so this fails at selector resolution. This failure is
  // DELIBERATE -- see ground_truth.automation_truth.true_health for ${asset.id}.
  await expect(page.locator('[data-t=removed-in-r13-panel]')).toBeVisible();
${wrongAssertion ? `
  // PROBLEM wrong_assertion: asserts a value the screen never showed.
  await expect(page.locator('[data-t=group-utilisation]')).toContainText('0.0%');
` : ''}});
`;
}

function obsoleteBody(asset: Asset, route: string, user: string): string {
  return `
test('${asset.id} ${asset.title.replace(/'/g, "\\'")}', async ({ page }) => {
${problemNotes(asset)}  await login(page, '${user}');
  await page.goto('${resolveRoute(route)}');

  // PROBLEM targets_removed_behaviour: the legacy exposure summary panel was
  // retired in R1.3. This spec still covers it, so it can never pass again.
  // This failure is DELIBERATE -- ${asset.id} is obsolete in ground truth.
  await expect(page.locator('[data-t=legacy-exposure-summary]')).toBeVisible();
});
`;
}

function mismappedBody(asset: Asset, route: string, user: string): string {
  const { reveal, selector: first } = landmark(route, asset.surface.selectors);
  return `
test('${asset.id} ${asset.title.replace(/'/g, "\\'")}', async ({ page }) => {
${problemNotes(asset)}  // MISMAPPED: the inventory maps this spec to ${asset.tc_mapping.join(', ') || '(nothing)'},
  // but the flow it drives belongs to a different test case. The run PASSES, so a
  // health check based on run outcomes alone cannot see this -- only traceability
  // analysis can. See ground_truth.link_truth.wrong_mappings.
  await login(page, '${user}');
  await page.goto('${resolveRoute(route)}');

${reveal}  await expect(page.locator('${first}').first()).toBeVisible();
${domainAssertion(route)}
});
`;
}

function duplicateBody(asset: Asset, route: string, user: string): string {
  const checks = surfaceChecks(route, asset.surface.selectors);
  return `
test('${asset.id} ${asset.title.replace(/'/g, "\\'")} (duplicate flow)', async ({ page }) => {
${problemNotes(asset)}  // Duplication costs maintenance and runtime, not correctness: this passes.
  await login(page, '${user}');
  await page.goto('${resolveRoute(route)}');

${checks}

${domainAssertion(route)}
});
`;
}

function main(): void {
  const assets: Asset[] = JSON.parse(
    readFileSync(resolve(ROOT, 'data/playwright/automation_inventory.json'), 'utf8'),
  );
  const truth = JSON.parse(
    readFileSync(resolve(ROOT, 'data/ground_truth/ground_truth.json'), 'utf8'),
  );
  const trueHealth: Record<string, string> = truth.automation_truth.true_health;

  // Clean regenerate; support/ is hand-written and must survive.
  const testsDir = resolve(ROOT, 'tests');
  for (const sub of ['customer', 'exposure', 'documents', 'workflow', 'covenants', 'reporting', 'admin']) {
    const dir = resolve(testsDir, sub);
    if (existsSync(dir)) rmSync(dir, { recursive: true });
  }

  const counts: Record<string, number> = {};

  const byPath = new Map<string, Asset[]>();
  for (const asset of assets) {
    const group = byPath.get(asset.spec_path) ?? [];
    group.push(asset);
    byPath.set(asset.spec_path, group);
  }

  for (const [specPath, group] of byPath) {
    const bodies = group.map((asset) => {
      const health = trueHealth[asset.id] ?? 'healthy';
      const route = asset.surface.routes[0] ?? '/customers';
      const user = ROUTE_USER[route] ?? 'rm';
      counts[health] = (counts[health] ?? 0) + 1;

      switch (health) {
        case 'broken':
          return brokenBody(asset, route, user);
        case 'obsolete':
          return obsoleteBody(asset, route, user);
        case 'flaky':
          return flakyBody(asset, route, user);
        case 'mismapped':
          return mismappedBody(asset, route, user);
        case 'duplicate':
          return duplicateBody(asset, route, user);
        default:
          return healthyBody(asset, route, user);
      }
    });

    const target = resolve(ROOT, specPath);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, header(group, trueHealth) + bodies.join(''), 'utf8');
  }

  console.log(`emitted ${assets.length} tests across ${byPath.size} spec files`);
  for (const [health, count] of Object.entries(counts).sort()) {
    console.log(`  ${health.padEnd(11)}${count}`);
  }
  const failing = (counts.broken ?? 0) + (counts.obsolete ?? 0);
  console.log(`\n${failing} tests are expected to FAIL by design (broken + obsolete).`);
}

main();
