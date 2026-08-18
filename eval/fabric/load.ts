/**
 * The fabric's data loader.
 *
 * CRITICAL: nothing under eval/fabric/ may read data/ground_truth. This module is
 * the system UNDER TEST -- it sees exactly what a real connector would see, which
 * means it sees the injected imperfections and must reason past them. Only
 * eval/score.ts reads ground truth. `pnpm verify:isolation` enforces this.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const DATA = resolve(process.cwd(), 'data');

export interface AcceptanceCriterion {
  id: string;
  text: string;
  kind: string;
}

export interface Pbi {
  id: string;
  title: string;
  module: string;
  priority: string;
  business_criticality: string;
  acceptance_criteria: AcceptanceCriterion[];
  business_rules: string[];
  depends_on: string[];
  dev_team: string;
  release: string;
  version: number;
  quality_flags: string[];
}

export interface TestStep {
  n: number;
  action: string;
  expected: string | null;
}

export interface TestCase {
  id: string;
  title: string;
  pbi_mapping: string[];
  ac_coverage: string[];
  steps: TestStep[];
  test_type: string;
  priority: string;
  risk: string;
  automation_status: string;
  automation_mapping: string[];
  version: number;
  quality_flags: string[];
}

export interface Defect {
  id: string;
  title: string;
  severity: string;
  status: string;
  category: string;
  component: string;
  root_cause: string;
  pbi_relationship: string[];
  test_case_relationship: string[];
  automation_relationship: string[];
}

export interface CodeNode {
  id: string;
  type: string;
  module: string;
  path: string;
  symbol: string;
  exports: string[];
  summary: string;
}

export interface CodeEdge {
  from: string;
  to: string;
  edge_type: string;
}

export interface PwAsset {
  id: string;
  title: string;
  spec_path: string;
  tc_mapping: string[];
  surface: { routes: string[]; apis: string[]; selectors: string[] };
  health: string;
  problems: string[];
  version: number;
}

export interface HistoryEntry {
  artifact: string;
  version: number;
  release: string;
  date: string;
  change_type: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  note: string;
}

export interface Relationship {
  id: string;
  from: string;
  to: string;
  rel: string;
  source: string;
  confidence: number;
  provenance: string;
  status: string;
}

export interface Scenario {
  id: string;
  question: string;
  seed_change: string | null;
  expected_path: string[];
  expected_answer_ids: Record<string, string[]>;
  why: string;
  scoring: string;
}

export interface SourceData {
  pbis: Pbi[];
  testCases: TestCase[];
  defects: Defect[];
  codeNodes: CodeNode[];
  codeEdges: CodeEdge[];
  playwright: PwAsset[];
  history: HistoryEntry[];
  relationships: Relationship[];
  scenarios: Scenario[];
}

function read<T>(...parts: string[]): T {
  return JSON.parse(readFileSync(resolve(DATA, ...parts), 'utf8')) as T;
}

export function loadSource(): SourceData {
  return {
    pbis: read<Pbi[]>('ado', 'pbis.json'),
    testCases: read<TestCase[]>('ado', 'test_cases.json'),
    defects: read<Defect[]>('ado', 'defects.json'),
    codeNodes: read<CodeNode[]>('git', 'code_nodes.json'),
    codeEdges: read<CodeEdge[]>('git', 'code_edges.json'),
    playwright: read<PwAsset[]>('playwright', 'automation_inventory.json'),
    history: read<HistoryEntry[]>('history', 'history_log.json'),
    relationships: read<Relationship[]>('fabric', 'metadata_relationships.json'),
    scenarios: read<Scenario[]>('scenarios', 'eval_scenarios.json'),
  };
}
