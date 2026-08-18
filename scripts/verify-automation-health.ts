/**
 * Verify the emitted suite actually behaves the way ground truth says it does.
 *
 * This is the Phase 4 gate. `playwright test` alone cannot prove it, because the
 * suite is SUPPOSED to have failures -- an all-green estate would teach an
 * automation-health evaluation nothing. Two kinds of check are needed:
 *
 *   RUNTIME  broken and obsolete assets must FAIL; everything else must PASS.
 *   STATIC   flaky, duplicate and mismapped assets pass at runtime, so they are
 *            indistinguishable from healthy by outcome alone. Their problems must
 *            therefore be visible in the spec source (arbitrary waits, positional
 *            selectors, hard-coded ids, duplicate-flow and mismapping notes).
 *
 * Run `pnpm e2e` first -- this reads test-results/results.json.
 *
 *   pnpm verify:health
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

interface Asset {
  id: string;
  spec_path: string;
  tc_mapping: string[];
  health: string;
  problems: string[];
}

const ROOT = process.cwd();
const RESULTS = resolve(ROOT, 'test-results/results.json');

/** Source markers each problem must leave in the emitted spec. */
const PROBLEM_MARKERS: Record<string, string> = {
  flaky_wait: 'waitForTimeout',
  brittle_selector: "locator('div.panel > div')",
  hardcoded_data: 'PROBLEM hardcoded_data',
  duplicate_flow: 'PROBLEM duplicate_flow',
  broken_selector: '[data-t=removed-in-r13-panel]',
  targets_removed_behaviour: '[data-t=legacy-exposure-summary]',
  wrong_assertion: 'PROBLEM wrong_assertion',
};

function collectResults(): Map<string, string> {
  if (!existsSync(RESULTS)) {
    console.error('No test-results/results.json. Run `pnpm e2e` first.');
    process.exit(2);
  }
  const report = JSON.parse(readFileSync(RESULTS, 'utf8'));
  const outcomes = new Map<string, string>();

  const walk = (suites: any[]): void => {
    for (const suite of suites ?? []) {
      for (const spec of suite.specs ?? []) {
        for (const test of spec.tests ?? []) {
          const id = /^(PW-\d+)/.exec(spec.title)?.[1];
          if (id) outcomes.set(id, test.results[0]?.status ?? 'unknown');
        }
      }
      walk(suite.suites ?? []);
    }
  };
  walk(report.suites ?? []);
  return outcomes;
}

function main(): void {
  const assets: Asset[] = JSON.parse(
    readFileSync(resolve(ROOT, 'data/playwright/automation_inventory.json'), 'utf8'),
  );
  const truth = JSON.parse(
    readFileSync(resolve(ROOT, 'data/ground_truth/ground_truth.json'), 'utf8'),
  );
  const trueHealth: Record<string, string> = truth.automation_truth.true_health;

  const outcomes = collectResults();
  const errors: string[] = [];
  const sourceCache = new Map<string, string>();

  const readSpec = (path: string): string => {
    if (!sourceCache.has(path)) {
      const full = resolve(ROOT, path);
      sourceCache.set(path, existsSync(full) ? readFileSync(full, 'utf8') : '');
    }
    return sourceCache.get(path)!;
  };

  let runtimeChecked = 0;
  let staticChecked = 0;
  let mislabelled = 0;

  for (const asset of assets) {
    const health = trueHealth[asset.id];
    const outcome = outcomes.get(asset.id);

    if (!outcome) {
      errors.push(`${asset.id}: no test ran for this asset (expected in ${asset.spec_path})`);
      continue;
    }

    // --- RUNTIME ---
    const shouldFail = health === 'broken' || health === 'obsolete';
    const didFail = outcome !== 'passed';
    runtimeChecked += 1;
    if (shouldFail !== didFail) {
      errors.push(
        `${asset.id}: true health '${health}' expects ${shouldFail ? 'FAIL' : 'PASS'} but the run ${outcome}`,
      );
    }

    // --- STATIC ---
    const source = readSpec(asset.spec_path);
    if (!source) {
      errors.push(`${asset.id}: spec file missing at ${asset.spec_path}`);
      continue;
    }
    for (const problem of asset.problems) {
      const marker = PROBLEM_MARKERS[problem];
      staticChecked += 1;
      if (marker && !source.includes(marker)) {
        errors.push(`${asset.id}: problem '${problem}' is not visible in ${asset.spec_path}`);
      }
    }
    if (health === 'mismapped' && !source.includes('MISMAPPED')) {
      errors.push(`${asset.id}: mismapped asset does not record the mismapping in its spec`);
    }
    if (health === 'flaky' && !source.includes('waitForTimeout')) {
      errors.push(`${asset.id}: flaky asset has no arbitrary wait in its spec`);
    }

    if (asset.health !== health) mislabelled += 1;
  }

  const counts: Record<string, number> = {};
  for (const value of Object.values(trueHealth)) counts[value] = (counts[value] ?? 0) + 1;
  const passed = [...outcomes.values()].filter((s) => s === 'passed').length;
  const failed = outcomes.size - passed;

  console.log('='.repeat(70));
  console.log('MERIDIAN -- AUTOMATION HEALTH VERIFICATION (Phase 4)');
  console.log('='.repeat(70));
  console.log(`inventory assets        ${assets.length}`);
  console.log(`tests executed          ${outcomes.size}   (${passed} passed, ${failed} failed)`);
  console.log(`runtime checks          ${runtimeChecked}`);
  console.log(`problem-marker checks   ${staticChecked}`);
  console.log(`\ntrue health distribution:`);
  for (const [health, count] of Object.entries(counts).sort()) {
    const expectation = health === 'broken' || health === 'obsolete' ? 'must FAIL' : 'must PASS';
    console.log(`  ${health.padEnd(11)}${String(count).padStart(3)}   ${expectation}`);
  }
  console.log(
    `\nsource label disagrees with true health on ${mislabelled} assets -- deliberate:`,
  );
  console.log('  an estate that self-reports its own rot accurately scores nothing.');

  if (errors.length > 0) {
    console.log(`\nFAILED -- ${errors.length} mismatch(es):`);
    for (const error of errors.slice(0, 40)) console.log(`  - ${error}`);
    if (errors.length > 40) console.log(`  ... and ${errors.length - 40} more`);
    process.exit(1);
  }

  console.log('\nPASS -- every asset behaves as ground truth says: broken and obsolete');
  console.log('        specs fail, the rest pass, and every injected problem is');
  console.log('        present in the spec source.');
}

main();
