/**
 * Enforce the single most important architectural rule in the sandbox:
 * the fabric must never read ground truth.
 *
 * FOUNDATION_MODEL section 9 and brief section 13. If eval/fabric/ could open
 * data/ground_truth, every score would be 1.0 and the evaluation would measure
 * nothing. This check is cheap and catches the mistake the moment it is made.
 *
 *   pnpm verify:isolation
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = process.cwd();

/** Paths that are forbidden from mentioning ground truth at all. */
const FABRIC_DIRS = ['eval/fabric', 'src'];

/** Only these files may read ground truth. */
const ALLOWED = ['eval/score.ts', 'scripts/verify-isolation.ts'];

const FORBIDDEN = [/ground_truth/, /groundTruth/];

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx|js|mjs)$/.test(full)) out.push(full);
  }
  return out;
}

function main(): void {
  const violations: string[] = [];
  let scanned = 0;

  for (const dir of FABRIC_DIRS) {
    for (const file of walk(resolve(ROOT, dir))) {
      const relative = file.slice(ROOT.length + 1).replace(/\\/g, '/');
      if (ALLOWED.includes(relative)) continue;
      scanned += 1;

      const text = readFileSync(file, 'utf8');
      for (const pattern of FORBIDDEN) {
        if (pattern.test(text)) {
          const line = text.split('\n').findIndex((l) => pattern.test(l)) + 1;
          // A comment saying it must NOT read ground truth is fine; an actual
          // reference is not. Distinguish by looking for a path or import.
          const offending = text
            .split('\n')
            .filter((l) => pattern.test(l))
            .filter((l) => /require|import|readFile|resolve|join|'|"/.test(l))
            .filter((l) => !l.trimStart().startsWith('*') && !l.trimStart().startsWith('//'));
          if (offending.length > 0) {
            violations.push(`${relative}:${line} reads ground truth -- ${offending[0]!.trim().slice(0, 80)}`);
          }
        }
      }
    }
  }

  // The evaluator must genuinely read it, or it is not scoring anything.
  const scorer = readFileSync(resolve(ROOT, 'eval/score.ts'), 'utf8');
  if (!/ground_truth/.test(scorer)) {
    violations.push('eval/score.ts does not read ground truth -- nothing is being scored');
  }

  console.log('='.repeat(70));
  console.log('MERIDIAN -- GROUND-TRUTH ISOLATION CHECK');
  console.log('='.repeat(70));
  console.log(`files scanned            ${scanned}`);
  console.log(`fabric roots             ${FABRIC_DIRS.join(', ')}`);
  console.log(`permitted readers        ${ALLOWED.join(', ')}`);

  if (violations.length > 0) {
    console.log(`\nFAILED -- ${violations.length} violation(s):`);
    for (const violation of violations) console.log(`  - ${violation}`);
    process.exit(1);
  }

  console.log('\nPASS -- the fabric reads /data only; ground truth is opened by the');
  console.log('        evaluator alone, so the scores measure something real.');
}

main();
