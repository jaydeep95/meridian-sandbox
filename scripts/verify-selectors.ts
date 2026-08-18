/**
 * Verify every selector the sandbox promises is actually rendered by the frontend.
 *
 * Phase 4's ~105 Playwright specs reference selectors from
 * generator/content/surfaces.py (mirrored into data/playwright/automation_inventory.json
 * and data/git/code_nodes.json). If a page fails to declare one, the spec fails for
 * a reason that has nothing to do with the injected imperfections -- which would
 * corrupt the automation-health signal the whole sandbox is built to measure.
 *
 * Also asserts the two DELIBERATELY BROKEN selectors are absent: they must not
 * exist anywhere in the UI, because that is what makes the specs driving them
 * genuinely broken rather than merely labelled so.
 *
 *   pnpm verify:selectors
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

interface CodeNode {
  id: string;
  type: string;
  path: string;
  symbol: string;
  summary: string;
}

interface PwAsset {
  id: string;
  surface: { routes: string[]; apis: string[]; selectors: string[] };
}

const ROOT = process.cwd();

/** Injected by the Phase 1 imperfection pass; must NOT exist in the frontend. */
const MUST_NOT_EXIST = ['[data-t=legacy-exposure-summary]', '[data-t=removed-in-r13-panel]'];

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (full.endsWith('.tsx') || full.endsWith('.ts')) out.push(full);
  }
  return out;
}

/**
 * Selectors rendered by a file plus every local module it transitively imports.
 * Mirrors what a Playwright spec actually finds in the composed DOM.
 */
function selectorsInTree(file: string, seen = new Set<string>()): Set<string> {
  const found = new Set<string>();
  if (seen.has(file) || !existsSync(file)) return found;
  seen.add(file);

  const text = readFileSync(file, 'utf8');
  for (const match of text.matchAll(/data-t="([^"]+)"/g)) {
    found.add(`[data-t=${match[1]}]`);
  }

  for (const match of text.matchAll(/from\s+'(\.[^']+)'/g)) {
    const specifier = match[1]!;
    const base = resolve(file, '..', specifier);
    for (const candidate of [`${base}.tsx`, `${base}.ts`, join(base, 'index.tsx')]) {
      if (existsSync(candidate)) {
        for (const selector of selectorsInTree(candidate, seen)) found.add(selector);
        break;
      }
    }
  }
  return found;
}

function main(): void {
  const nodes: CodeNode[] = JSON.parse(
    readFileSync(resolve(ROOT, 'data/git/code_nodes.json'), 'utf8'),
  );
  const assets: PwAsset[] = JSON.parse(
    readFileSync(resolve(ROOT, 'data/playwright/automation_inventory.json'), 'utf8'),
  );

  // Every data-t attribute rendered anywhere in the frontend source.
  const rendered = new Set<string>();
  const sources = walk(resolve(ROOT, 'src/pages')).concat(walk(resolve(ROOT, 'src/components')));
  for (const file of sources) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(/data-t="([^"]+)"/g)) {
      rendered.add(`[data-t=${match[1]}]`);
    }
  }

  const errors: string[] = [];
  let pagesChecked = 0;

  // 1. Frontend graph nodes must exist on disk with their declared selectors.
  for (const node of nodes) {
    if (node.type !== 'page' && node.type !== 'ui_component') continue;
    const full = resolve(ROOT, node.path);
    if (!existsSync(full)) {
      errors.push(`MISSING FILE     ${node.path} (declared by ${node.id})`);
      continue;
    }
    pagesChecked += 1;

    const declared = [...node.summary.matchAll(/\[data-t=[^\]]+\]/g)].map((m) => m[0]);
    // A spec sees the COMPOSED DOM, so follow local imports: a selector rendered by
    // a child component the page mounts is genuinely present on that page's route.
    const own = selectorsInTree(full);
    for (const selector of declared) {
      if (!own.has(selector)) {
        errors.push(`MISSING SELECTOR ${node.path} does not render ${selector} (nor do its children)`);
      }
    }
  }

  // 2. Every selector any Playwright asset drives must exist somewhere -- except
  //    the deliberately broken ones, which must NOT.
  const referenced = new Set<string>();
  for (const asset of assets) for (const selector of asset.surface.selectors) referenced.add(selector);

  for (const selector of referenced) {
    if (MUST_NOT_EXIST.includes(selector)) continue;
    if (!rendered.has(selector)) {
      errors.push(`UNRENDERED       ${selector} is driven by a spec but no component renders it`);
    }
  }

  for (const selector of MUST_NOT_EXIST) {
    if (rendered.has(selector)) {
      errors.push(
        `SHOULD NOT EXIST ${selector} is rendered, but the imperfection pass depends on it being absent`,
      );
    }
  }

  const brokenSpecs = assets.filter((a) =>
    a.surface.selectors.some((s) => MUST_NOT_EXIST.includes(s)),
  ).length;

  console.log('='.repeat(70));
  console.log('MERIDIAN -- SELECTOR VERIFICATION (Phase 3 frontend)');
  console.log('='.repeat(70));
  console.log(`frontend graph nodes checked   ${pagesChecked}`);
  console.log(`distinct data-t rendered       ${rendered.size}`);
  console.log(`selectors referenced by specs  ${referenced.size}`);
  console.log(`specs driving broken selectors ${brokenSpecs} (must stay broken)`);

  if (errors.length > 0) {
    console.log(`\nFAILED -- ${errors.length} problem(s):`);
    for (const error of errors.slice(0, 40)) console.log(`  - ${error}`);
    if (errors.length > 40) console.log(`  ... and ${errors.length - 40} more`);
    process.exit(1);
  }

  console.log('\nPASS -- every declared selector renders, every spec-referenced selector');
  console.log('        exists, and the deliberately broken selectors are absent.');
}

main();
