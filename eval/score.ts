/**
 * The evaluator. This is the ONLY module permitted to read data/ground_truth.
 *
 * It never passes ground truth to the fabric -- it asks the fabric a question,
 * takes the ids back, and scores them. Keeping the boundary here is what makes the
 * score meaningful; a fabric that could see ground truth would score 1.0 and
 * measure nothing.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Answer } from './fabric/answers';

export interface KeyScore {
  key: string;
  expected: number;
  returned: number;
  truePositives: number;
  precision: number;
  recall: number;
  f1: number;
  missed: string[];
  spurious: string[];
}

export interface ScenarioScore {
  id: string;
  question: string;
  keys: KeyScore[];
  precision: number;
  recall: number;
  f1: number;
}

export function loadGroundTruth(): any {
  return JSON.parse(
    readFileSync(resolve(process.cwd(), 'data', 'ground_truth', 'ground_truth.json'), 'utf8'),
  );
}

function scoreKey(key: string, expected: string[], returned: string[]): KeyScore {
  const expectedSet = new Set(expected);
  const returnedSet = new Set(returned);
  const truePositives = [...returnedSet].filter((id) => expectedSet.has(id)).length;

  const precision = returnedSet.size === 0 ? (expectedSet.size === 0 ? 1 : 0) : truePositives / returnedSet.size;
  const recall = expectedSet.size === 0 ? 1 : truePositives / expectedSet.size;
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);

  return {
    key,
    expected: expectedSet.size,
    returned: returnedSet.size,
    truePositives,
    precision,
    recall,
    f1,
    missed: [...expectedSet].filter((id) => !returnedSet.has(id)).sort(),
    spurious: [...returnedSet].filter((id) => !expectedSet.has(id)).sort(),
  };
}

export function scoreScenario(
  scenario: { id: string; question: string; expected_answer_ids: Record<string, string[]> },
  answer: Answer,
): ScenarioScore {
  const keys: KeyScore[] = [];

  for (const [key, expected] of Object.entries(scenario.expected_answer_ids)) {
    keys.push(scoreKey(key, expected, answer[key] ?? []));
  }

  // Macro-average across the answer keys so a scenario with one big key and one
  // small key does not let the big key hide a failure in the small one.
  const mean = (pick: (k: KeyScore) => number) =>
    keys.length === 0 ? 0 : keys.reduce((sum, k) => sum + pick(k), 0) / keys.length;

  return {
    id: scenario.id,
    question: scenario.question,
    keys,
    precision: mean((k) => k.precision),
    recall: mean((k) => k.recall),
    f1: mean((k) => k.f1),
  };
}

/** The six capability areas the brief asks the fabric to be scored on. */
export const CAPABILITY: Record<string, string[]> = {
  coverage: ['SC-01', 'SC-02', 'SC-03', 'SC-08'],
  'automation health': ['SC-04', 'SC-07'],
  'impact analysis': ['SC-05', 'SC-06'],
  traceability: ['SC-09', 'SC-10'],
  'workflow discovery': ['SC-11'],
};
