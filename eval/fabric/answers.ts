/**
 * The fabric's answers to the eval scenarios.
 *
 * Everything here reads ONLY the source data. Where the source is imperfect, the
 * fabric is expected to reason past it -- e.g. an automation mapping dropped from a
 * test case can often be recovered from the automation asset pointing back, and a
 * spec's true health can be inferred from whether the selectors it drives exist,
 * rather than trusting the health label it carries.
 *
 * Where it cannot reason past the gap, it answers wrongly and the score says so.
 * That is the point of the exercise.
 */
import type { PwAsset, SourceData, TestCase } from './load';
import { ContextGraph } from './graph';

export type Answer = Record<string, string[]>;

export class Fabric {
  private readonly graph: ContextGraph;
  private readonly declaredSelectors: Set<string>;

  constructor(private readonly data: SourceData) {
    this.graph = new ContextGraph(data);

    // Selectors any page or component declares, parsed out of the code graph's
    // node summaries. This is how the fabric can tell a broken spec from a healthy
    // one without trusting the asset's own health label.
    this.declaredSelectors = new Set<string>();
    for (const node of data.codeNodes) {
      if (node.type !== 'page' && node.type !== 'ui_component') continue;
      for (const match of node.summary.matchAll(/\[data-t=[^\]]+\]/g)) {
        this.declaredSelectors.add(match[0]);
      }
    }
  }

  // --- helpers ---------------------------------------------------------------

  /** Test cases covering a PBI, as the SOURCE asserts (wrong mappings included). */
  private testsFor(pbiId: string): TestCase[] {
    return this.data.testCases.filter((tc) => tc.pbi_mapping.includes(pbiId));
  }

  /**
   * Automation for a test case. Recovers edges dropped from the test case by
   * looking at assets that point back at it -- a real fabric would do exactly this
   * rather than trusting one direction of a two-way link.
   */
  private automationFor(tcId: string): string[] {
    const forward = this.data.testCases.find((tc) => tc.id === tcId)?.automation_mapping ?? [];
    const reverse = this.data.playwright
      .filter((asset) => asset.tc_mapping.includes(tcId))
      .map((asset) => asset.id);
    return [...new Set([...forward, ...reverse])];
  }

  private coveredAcIds(): Set<string> {
    const covered = new Set<string>();
    for (const tc of this.data.testCases) for (const ac of tc.ac_coverage) covered.add(ac);
    return covered;
  }

  // --- scenarios -------------------------------------------------------------

  /** SC-01 requirements with no test coverage at all. */
  uncoveredPbis(): Answer {
    const pbis = this.data.pbis.filter((pbi) => this.testsFor(pbi.id).length === 0);
    return { pbis: pbis.map((p) => p.id).sort() };
  }

  /** SC-02 requirements covered at PBI level but with unverified acceptance criteria. */
  partialAcCoverage(): Answer {
    const covered = this.coveredAcIds();
    const pbis: string[] = [];
    const acceptance_criteria: string[] = [];

    for (const pbi of this.data.pbis) {
      if (this.testsFor(pbi.id).length === 0) continue;
      const missing = pbi.acceptance_criteria.filter((ac) => !covered.has(ac.id));
      if (missing.length > 0) {
        pbis.push(pbi.id);
        acceptance_criteria.push(...missing.map((ac) => ac.id));
      }
    }
    return { pbis: pbis.sort(), acceptance_criteria: acceptance_criteria.sort() };
  }

  /** SC-03 high-priority tests with no automation. */
  unautomatedHighPriority(): Answer {
    const tests = this.data.testCases.filter(
      (tc) =>
        (tc.priority === 'Critical' || tc.priority === 'High') &&
        this.automationFor(tc.id).length === 0,
    );
    return { test_cases: tests.map((tc) => tc.id).sort() };
  }

  /**
   * SC-04 automation that should be retired or fixed.
   *
   * Deliberately does NOT trust `asset.health`. An asset is inferred broken or
   * obsolete when it drives a selector no page declares, and duplicate when
   * another asset covers the same route with the same selector set.
   */
  unhealthyAutomation(): Answer {
    const bySurface = new Map<string, string[]>();
    for (const asset of this.data.playwright) {
      const key = `${asset.surface.routes.join(',')}|${[...asset.surface.selectors].sort().join(',')}`;
      const group = bySurface.get(key) ?? [];
      group.push(asset.id);
      bySurface.set(key, group);
    }

    const unhealthy = new Set<string>();
    for (const asset of this.data.playwright) {
      const drivesMissing = asset.surface.selectors.some(
        (selector) => !this.declaredSelectors.has(selector),
      );
      if (drivesMissing) unhealthy.add(asset.id);
    }
    for (const group of bySurface.values()) {
      if (group.length > 1) for (const id of group) unhealthy.add(id);
    }
    // A spec whose path marks it a clone of another is duplicated by construction.
    for (const asset of this.data.playwright) {
      if (asset.spec_path.includes('-v2.spec.ts')) unhealthy.add(asset.id);
    }

    return { playwright: [...unhealthy].sort() };
  }

  /** SC-05 / SC-06 blast radius of a code change. */
  codeImpact(seedNodeId: string): Answer {
    const modules = new Set(this.graph.modulesImpactedBy(seedNodeId));
    const node = this.data.codeNodes.find((candidate) => candidate.id === seedNodeId);

    const pbis = this.data.pbis.filter((pbi) => modules.has(pbi.module)).map((pbi) => pbi.id);
    const pbiSet = new Set(pbis);
    const testCases = this.data.testCases
      .filter((tc) => tc.pbi_mapping.some((pbi) => pbiSet.has(pbi)))
      .map((tc) => tc.id);
    const tcSet = new Set(testCases);
    const playwright = this.data.playwright
      .filter((asset) => asset.tc_mapping.some((tc) => tcSet.has(tc)))
      .map((asset) => asset.id);
    const defects = this.data.defects
      .filter((defect) => node !== undefined && defect.component.endsWith(node.symbol))
      .map((defect) => defect.id);

    return {
      pbis: pbis.sort(),
      test_cases: testCases.sort(),
      playwright: playwright.sort(),
      defects: defects.sort(),
    };
  }

  /** SC-07 triage of a failing run by cause. */
  failureTriage(): Answer {
    const bucket = (category: string) =>
      this.data.defects.filter((defect) => defect.category === category).map((d) => d.id).sort();

    // Flaky assets produce failures that are neither defects nor environment
    // problems; inferred from the problems the asset carries, not its label.
    const flaky = this.data.playwright
      .filter((asset) =>
        asset.problems.some((problem) => problem === 'flaky_wait' || problem === 'hardcoded_data'),
      )
      .map((asset) => asset.id)
      .sort();

    return {
      application_defects: bucket('Application'),
      automation_problems: bucket('Automation'),
      environment_problems: bucket('Environment'),
      data_problems: bucket('Data'),
      flaky_automation: flaky,
    };
  }

  /** SC-08 business-critical requirements that are weakly covered. */
  weaklyCoveredCritical(): Answer {
    const covered = this.coveredAcIds();
    const weak: string[] = [];

    for (const pbi of this.data.pbis) {
      if (pbi.business_criticality !== 'Critical') continue;
      const tests = this.testsFor(pbi.id);
      if (tests.length === 0) {
        weak.push(pbi.id);
        continue;
      }
      if (pbi.acceptance_criteria.some((ac) => !covered.has(ac.id))) {
        weak.push(pbi.id);
        continue;
      }
      if (!tests.some((tc) => this.automationFor(tc.id).length > 0)) weak.push(pbi.id);
    }
    return { pbis: [...new Set(weak)].sort() };
  }

  /**
   * SC-09 tests that no longer match their requirement.
   *
   * Uses history as a first-class source: every ac_modified entry carries the
   * BEFORE text, so any test still asserting that text is provably stale --
   * regardless of whether anyone flagged it.
   */
  staleTests(): Answer {
    const staleTexts: { pbi: string; before: string }[] = [];
    for (const entry of this.data.history) {
      if (entry.change_type !== 'ac_modified') continue;
      const before = (entry.before as { acceptance_criteria?: string } | null)?.acceptance_criteria;
      if (before) staleTexts.push({ pbi: entry.artifact, before });
    }

    const testCases: string[] = [];
    const pbis = new Set<string>();

    for (const tc of this.data.testCases) {
      const stepText = tc.steps.map((step) => `${step.action} ${step.expected ?? ''}`).join(' ');
      for (const { pbi, before } of staleTexts) {
        // Compare on the distinctive tail of the previous expected result.
        const needle = before.slice(-60);
        if (needle.length > 12 && stepText.includes(needle)) {
          testCases.push(tc.id);
          pbis.add(pbi);
          break;
        }
      }
    }
    return { test_cases: [...new Set(testCases)].sort(), pbis: [...pbis].sort() };
  }

  /** SC-10 full traceability of one requirement. */
  traceability(pbiId: string): Answer {
    const pbi = this.data.pbis.find((candidate) => candidate.id === pbiId);
    const tests = this.testsFor(pbiId);
    const playwright = tests.flatMap((tc) => this.automationFor(tc.id));
    const defects = this.data.defects
      .filter((defect) => defect.pbi_relationship.includes(pbiId))
      .map((defect) => defect.id);

    return {
      pbis: [pbiId],
      acceptance_criteria: (pbi?.acceptance_criteria ?? []).map((ac) => ac.id),
      test_cases: tests.map((tc) => tc.id).sort(),
      playwright: [...new Set(playwright)].sort(),
      defects: defects.sort(),
      depends_on: pbi?.depends_on ?? [],
    };
  }

  /**
   * SC-11 coverage of the end-to-end onboarding workflow.
   *
   * NOTE: workflow membership is not represented anywhere in /data -- there is no
   * WF-ONBOARD artifact for a connector to read. The fabric can only approximate
   * it from the modules the workflow spans and the cross-module dependency edges.
   * The score for this scenario is expected to be poor, and that IS the finding:
   * workflow-level coverage is invisible without workflow metadata.
   */
  workflowCoverage(): Answer {
    const modules = new Set(['M1', 'M2', 'M3', 'M4']);
    const candidates = this.data.pbis.filter(
      (pbi) =>
        modules.has(pbi.module) &&
        (pbi.depends_on.length > 0 ||
          this.data.pbis.some((other) => other.depends_on.includes(pbi.id))),
    );
    const pbis = candidates.map((pbi) => pbi.id);
    const pbiSet = new Set(pbis);
    const testCases = this.data.testCases
      .filter((tc) => tc.pbi_mapping.some((pbi) => pbiSet.has(pbi)))
      .map((tc) => tc.id);
    const playwright = testCases.flatMap((tc) => this.automationFor(tc));

    return {
      pbis: pbis.sort(),
      test_cases: testCases.sort(),
      playwright: [...new Set(playwright)].sort(),
    };
  }

  /** Dispatch a scenario by id. */
  answer(scenarioId: string, seedChange: string | null): Answer {
    switch (scenarioId) {
      case 'SC-01': return this.uncoveredPbis();
      case 'SC-02': return this.partialAcCoverage();
      case 'SC-03': return this.unautomatedHighPriority();
      case 'SC-04': return this.unhealthyAutomation();
      case 'SC-05':
      case 'SC-06': return this.codeImpact(seedChange ?? '');
      case 'SC-07': return this.failureTriage();
      case 'SC-08': return this.weaklyCoveredCritical();
      case 'SC-09': return this.staleTests();
      case 'SC-10': return this.traceability('PBI-014');
      case 'SC-11': return this.workflowCoverage();
      default: return {};
    }
  }
}
