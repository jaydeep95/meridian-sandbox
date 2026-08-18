/**
 * Eval harness entry point.
 *
 *   pnpm eval              run all scenarios and print the scorecard
 *   pnpm eval -- --detail  also list what each scenario missed and over-returned
 *   pnpm eval -- SC-05     run a single scenario
 *
 * The fabric answers from /data alone; this file hands the answers to the scorer,
 * which is the only thing that opens /ground_truth.
 */
import { loadSource } from './fabric/load';
import { Fabric } from './fabric/answers';
import { CAPABILITY, loadGroundTruth, scoreScenario } from './score';
import type { ScenarioScore } from './score';

function bar(value: number, width = 22): string {
  const filled = Math.round(value * width);
  return `${'#'.repeat(filled)}${'.'.repeat(width - filled)}`;
}

function pct(value: number): string {
  return `${(value * 100).toFixed(0)}%`.padStart(4);
}

function main(): void {
  const args = process.argv.slice(2);
  const detail = args.includes('--detail');
  const only = args.find((arg) => /^SC-\d+$/.test(arg));

  const data = loadSource();
  const fabric = new Fabric(data);
  loadGroundTruth(); // proves the evaluator can read it; the fabric never does

  const scenarios = only ? data.scenarios.filter((s) => s.id === only) : data.scenarios;
  const scores: ScenarioScore[] = [];

  console.log('='.repeat(78));
  console.log('MERIDIAN -- FABRIC EVALUATION');
  console.log('='.repeat(78));
  console.log('The fabric reads /data only. Ground truth is opened by the scorer alone.\n');

  for (const scenario of scenarios) {
    const answer = fabric.answer(scenario.id, scenario.seed_change);
    const score = scoreScenario(scenario, answer);
    scores.push(score);

    console.log(`${score.id}  ${bar(score.f1)}  F1 ${pct(score.f1)}   P ${pct(score.precision)}  R ${pct(score.recall)}`);
    console.log(`      ${scenario.question}`);
    for (const key of score.keys) {
      console.log(
        `        ${key.key.padEnd(22)} expected ${String(key.expected).padStart(3)}  returned ${String(key.returned).padStart(3)}  hit ${String(key.truePositives).padStart(3)}   P ${pct(key.precision)} R ${pct(key.recall)}`,
      );
      if (detail) {
        if (key.missed.length > 0) {
          console.log(`          missed    ${key.missed.slice(0, 12).join(', ')}${key.missed.length > 12 ? ` (+${key.missed.length - 12})` : ''}`);
        }
        if (key.spurious.length > 0) {
          console.log(`          spurious  ${key.spurious.slice(0, 12).join(', ')}${key.spurious.length > 12 ? ` (+${key.spurious.length - 12})` : ''}`);
        }
      }
    }
    console.log();
  }

  if (!only) {
    console.log('-'.repeat(78));
    console.log('CAPABILITY SCORES');
    console.log('-'.repeat(78));
    const byId = new Map(scores.map((score) => [score.id, score]));
    for (const [capability, ids] of Object.entries(CAPABILITY)) {
      const members = ids.map((id) => byId.get(id)).filter((s): s is ScenarioScore => s !== undefined);
      if (members.length === 0) continue;
      const f1 = members.reduce((sum, s) => sum + s.f1, 0) / members.length;
      console.log(`  ${capability.padEnd(20)} ${bar(f1)}  F1 ${pct(f1)}   (${ids.join(', ')})`);
    }

    const overall = scores.reduce((sum, s) => sum + s.f1, 0) / scores.length;
    console.log('-'.repeat(78));
    console.log(`  ${'OVERALL'.padEnd(20)} ${bar(overall)}  F1 ${pct(overall)}   across ${scores.length} scenarios`);
    console.log('='.repeat(78));
    console.log(
      '\nA perfect score would mean the sandbox contains no discoverable imperfection.\n' +
        'Gaps are the deliverable: each one names a class of reasoning the fabric has\n' +
        'yet to do. Re-run with --detail to see exactly what was missed.',
    );
  }
}

main();
