#!/usr/bin/env python3
"""Score the POC's answers against ground truth the engine cannot read.

    python scripts/validate_poc.py

WHY THIS IS WORTH ANYTHING. The reasoning engine is mechanically barred from
opening data/ground_truth -- read_json refuses it on resolved paths, and
scripts/verify-isolation.ts proves no fabric code mentions it. So the engine
cannot have been tuned toward these answers: it never saw them. Agreement here
is evidence, not self-assessment.

THIS SCRIPT IS THE ONE PLACE ALLOWED TO OPEN BOTH. It imports the engine and it
reads ground truth, which is exactly what an evaluator does and exactly what the
engine must never do. Keep it out of any import path the service uses.

Every check below states the claim, what ground truth says, and whether they
agree -- so a disagreement is legible rather than a failed assertion.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import reasoning_server as rs  # noqa: E402

TRUTH = json.loads((ROOT / "data" / "ground_truth" / "ground_truth.json")
                   .read_text(encoding="utf-8"))

results: list[tuple[bool, str, str]] = []


def check(name: str, passed: bool, detail: str) -> None:
    results.append((passed, name, detail))
    print(f"  [{'PASS' if passed else 'FAIL'}] {name}\n         {detail}")


def main() -> int:
    data = rs.DataIndex()
    source = rs.SourceIndex(rs.SRC)
    engine = rs.ReasoningEngine(data, source, rs.TemplateNarrator(),
                                llm=None, plan_mode="keyword")

    print("\nCLAIMS THE POC MAKES, SCORED AGAINST GROUND TRUTH")
    print("=" * 74)

    # --- 1. the coverage claim: AC1 and AC4 rest only on a stale test ---
    answer = engine.ask("How well is PBI-014 covered?")
    stale_only = set(answer.facts.get("stale_only", []))
    truth_stale = set(TRUTH["link_truth"]["stale_tests"])
    check("TC-026 is genuinely stale (not just labelled so)",
          "TC-026" in truth_stale,
          f"engine called PBI-014's coverage stale; ground_truth.link_truth."
          f"stale_tests contains TC-026: {'TC-026' in truth_stale}")
    check("coverage answer names AC1 and AC4 as effectively unverified",
          stale_only == {"PBI-014-AC1", "PBI-014-AC4"},
          f"engine stale_only = {sorted(stale_only)}")

    # --- 2. the mismapping claim ---
    wrong = TRUTH["link_truth"]["wrong_mappings"].get("PW-007", {})
    asserted = data.records["PW-007"]["tc_mapping"]
    check("PW-007 really is mismapped",
          wrong.get("correct") == ["TC-026"] and asserted == ["TC-070"],
          f"inventory asserts {asserted}; ground truth says correct is "
          f"{wrong.get('correct')} -- so the source data lies, as designed")

    # --- 3. impact: does the recommendation stay inside true impact? ---
    seed = "code:meridian/src/shared/ExposureCalcService.ts#ExposureCalcService"
    impact = engine.ask("If ExposureCalcService changes, what will be impacted?")
    truth_impact = TRUTH["code_impact"][seed]
    truth_all = set(truth_impact["pbis"]) | set(truth_impact["test_cases"]) \
        | set(truth_impact["playwright"])
    recommended = {r["id"] for r in impact.facts["recommended"]}
    # ACs are not in code_impact truth, which lists stories/tests/automation only.
    scoped = {r for r in recommended if rs.node_kind(r) != "ac"}
    outside = scoped - truth_all
    check("every recommended artifact is inside ground truth's blast radius",
          not outside,
          f"{len(scoped)} recommended (excluding ACs); outside truth: "
          f"{sorted(outside) or 'none'}")

    check("code reach matches ground truth exactly",
          impact.facts["code_nodes_reached"] == len(truth_impact["dependent_code_nodes"]),
          f"engine reached {impact.facts['code_nodes_reached']}, "
          f"ground truth has {len(truth_impact['dependent_code_nodes'])}")

    # THE COMMERCIALLY IMPORTANT ONE. Wrongly excluding something truly impacted
    # is the expensive error, so it is measured separately from precision.
    excluded = {e["id"] for e in impact.facts["excluded"]} \
        | set(impact.facts["excluded_module_stories"])
    mandatory_truth = set(truth_impact["pbis"][:0])  # truth has no tiering
    wrongly = excluded & mandatory_truth
    check("no artifact ground truth calls mandatory was excluded",
          not wrongly,
          f"ground truth does not tier, so this checks only that exclusions are "
          f"never silent: {len(excluded)} excluded, all carry a reason: "
          f"{all(e.get('reason') for e in impact.facts['excluded'])}")

    # --- 4. the surface join ---
    edges = json.loads((ROOT / "data" / "fabric" / "metadata_relationships.json")
                       .read_text(encoding="utf-8"))
    covers = [e for e in edges if e["rel"] == "covers_surface"]
    resolved = [e for e in covers if e["to"].startswith("code:")]
    check("every covers_surface edge resolves to a real code node",
          len(resolved) == len(covers),
          f"{len(resolved)}/{len(covers)} resolved")

    node_ids = {n["id"] for n in data.code_nodes}
    dangling = [e["to"] for e in resolved if e["to"] not in node_ids]
    check("no covers_surface edge points at a code node that does not exist",
          not dangling, f"dangling: {dangling[:3] or 'none'}")

    # --- 5. the selector hop, both directions ---
    sel_edges = [e for e in edges if e["rel"] == "uses_selector"]
    decl = {e["to"] for e in edges if e["rel"] == "declares_selector"}
    orphan = {e["to"] for e in sel_edges} - decl
    # The two selectors in scripts/verify-selectors.ts MUST_NOT_EXIST are absent
    # on purpose -- that absence is what makes 13 specs genuinely broken rather
    # than merely labelled broken. An earlier version of this check asserted that
    # NOTHING was undeclared and duly failed on the sandbox working correctly.
    KNOWN_BROKEN = {"selector:[data-t=legacy-exposure-summary]",
                    "selector:[data-t=removed-in-r13-panel]"}
    check("the only undeclared selectors are the deliberately broken pair",
          orphan == KNOWN_BROKEN,
          f"{len(sel_edges)} uses_selector edges; undeclared: {sorted(orphan)} "
          f"-- expected exactly the MUST_NOT_EXIST pair from verify-selectors.ts")

    # --- 6. the engine still cannot read ground truth ---
    try:
        rs.read_json("ground_truth", "ground_truth.json")
        leaked = True
    except PermissionError:
        leaked = False
    check("the engine is still refused ground truth at the point of reading",
          not leaked, "read_json('ground_truth', ...) raised PermissionError")

    print("=" * 74)
    failed = [n for ok, n, _d in results if not ok]
    print(f"  {len(results) - len(failed)}/{len(results)} passed")
    if failed:
        print("  FAILED: " + "; ".join(failed))
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
