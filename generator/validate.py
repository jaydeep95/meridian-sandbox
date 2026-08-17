"""Phase 1 verification: load everything back and prove it hangs together.

This is the gate the skill requires before Phase 2 starts. It re-reads the emitted
files from disk (never the in-memory objects) and asserts:

  * schema conformance against FOUNDATION_MODEL sections 5.1-5.5
  * referential integrity on the INTENDED edges -- every mapping resolves to a real
    artifact, even where the mapping is deliberately pointed at the wrong one
  * every injected deviation is present in ground truth with its correction
  * selector integrity: every selector a spec drives is declared by a real page,
    EXCEPT the deliberately broken/obsolete ones, which must each be accounted for
    by a ground-truth deviation
  * ground truth is internally consistent with the source it describes

Run:  python -m generator.validate            (validates ./data)
      python -m generator.validate --determinism   (also proves --seed reproducibility)
"""

import argparse
import filecmp
import json
import shutil
import subprocess
import sys
import tempfile
from collections import Counter
from pathlib import Path

from .content.surfaces import MODULE_SURFACES

REPO_ROOT = Path(__file__).resolve().parents[1]

# Selectors the imperfection pass deliberately introduces; each occurrence must be
# backed by a ground-truth deviation.
INJECTED_SELECTORS = {"[data-t=legacy-exposure-summary]", "[data-t=removed-in-r13-panel]"}

PBI_FIELDS = [
    "id", "title", "type", "module", "business_problem", "description",
    "business_context", "preconditions", "acceptance_criteria", "business_rules",
    "negative_scenarios", "priority", "business_criticality", "depends_on", "owner",
    "product_owner", "dev_team", "status", "sprint", "release", "created_date",
    "modified_date", "version", "quality_flags",
]
TC_FIELDS = [
    "id", "title", "objective", "pbi_mapping", "ac_coverage", "preconditions",
    "test_data", "steps", "test_type", "functional_area", "priority", "risk",
    "automation_status", "automation_mapping", "environment", "owner",
    "created_date", "modified_date", "version", "quality_flags",
]
DEFECT_FIELDS = [
    "id", "title", "description", "steps_to_reproduce", "expected", "actual",
    "severity", "priority", "environment", "browser", "pbi_relationship",
    "test_case_relationship", "automation_relationship", "component", "root_cause",
    "dev", "team", "reporter", "status", "category", "created_date", "resolved_date",
    "resolution", "version", "quality_flags",
]
PW_FIELDS = [
    "id", "title", "spec_path", "page_objects", "tc_mapping", "surface", "health",
    "problems", "created_date", "modified_date", "version",
]


class Validator:
    def __init__(self, data_dir):
        self.dir = Path(data_dir)
        self.errors = []
        self.warnings = []
        self.checks = 0

    def load(self, *parts):
        path = self.dir.joinpath(*parts)
        if not path.exists():
            self.errors.append(f"missing emitted file: {path}")
            return None
        with path.open(encoding="utf-8") as handle:
            return json.load(handle)

    def check(self, condition, message):
        self.checks += 1
        if not condition:
            self.errors.append(message)
        return condition

    def warn(self, condition, message):
        if not condition:
            self.warnings.append(message)


def validate(data_dir):
    v = Validator(data_dir)

    pbis = v.load("ado", "pbis.json") or []
    tcs = v.load("ado", "test_cases.json") or []
    defects = v.load("ado", "defects.json") or []
    nodes = v.load("git", "code_nodes.json") or []
    edges = v.load("git", "code_edges.json") or []
    assets = v.load("playwright", "automation_inventory.json") or []
    history = v.load("history", "history_log.json") or []
    relationships = v.load("fabric", "metadata_relationships.json") or []
    truth = v.load("ground_truth", "ground_truth.json") or {}
    scenarios = v.load("scenarios", "eval_scenarios.json") or []

    if v.errors:
        return v

    pbi_ids = {p["id"] for p in pbis}
    tc_ids = {t["id"] for t in tcs}
    pw_ids = {a["id"] for a in assets}
    node_ids = {n["id"] for n in nodes}
    ac_ids = {ac["id"] for p in pbis for ac in p["acceptance_criteria"]}

    # --- Schema conformance -------------------------------------------------
    for record, fields, label in (
        (pbis, PBI_FIELDS, "pbi"), (tcs, TC_FIELDS, "test case"),
        (defects, DEFECT_FIELDS, "defect"), (assets, PW_FIELDS, "playwright"),
    ):
        for item in record:
            missing = [f for f in fields if f not in item]
            v.check(not missing,
                    f"{label} {item.get('id')}: missing fields {missing}")

    # --- PBI content rules (section 5.1) ------------------------------------
    for pbi in pbis:
        count = len(pbi["acceptance_criteria"])
        # 'incomplete' PBIs deliberately had an AC removed, so they may hold 2.
        floor = 2 if "incomplete" in pbi["quality_flags"] else 3
        v.check(floor <= count <= 5,
                f"{pbi['id']}: {count} ACs, expected {floor}-5")
        for ac in pbi["acceptance_criteria"]:
            v.check(ac["id"].startswith(pbi["id"]),
                    f"{pbi['id']}: AC id {ac['id']} does not belong to its PBI")
            v.check(ac["kind"] in
                    {"functional", "boundary", "negative", "business_rule", "audit"},
                    f"{ac['id']}: unknown kind {ac['kind']}")
        for dependency in pbi["depends_on"]:
            v.check(dependency in pbi_ids,
                    f"{pbi['id']}: depends_on {dependency} does not exist")

    # --- Referential integrity on the INTENDED edges ------------------------
    # A deliberately wrong mapping still has to point at something real; a mapping
    # pointing at a non-existent id would be a generator bug, not an imperfection.
    for tc in tcs:
        for target in tc["pbi_mapping"]:
            v.check(target in pbi_ids,
                    f"{tc['id']}: pbi_mapping {target} does not resolve")
        for ac_ref in tc["ac_coverage"]:
            v.check(ac_ref in ac_ids,
                    f"{tc['id']}: ac_coverage {ac_ref} does not resolve")
        for pw_ref in tc["automation_mapping"]:
            v.check(pw_ref in pw_ids,
                    f"{tc['id']}: automation_mapping {pw_ref} does not resolve")
        step_count = len(tc["steps"])
        v.check(5 <= step_count <= 16,
                f"{tc['id']}: {step_count} steps, expected 5-16")
        for i, step in enumerate(tc["steps"], start=1):
            v.check(step["n"] == i, f"{tc['id']}: step numbering breaks at {step['n']}")

    for asset in assets:
        for target in asset["tc_mapping"]:
            v.check(target in tc_ids,
                    f"{asset['id']}: tc_mapping {target} does not resolve")
        v.check(asset["health"] in
                {"healthy", "flaky", "broken", "obsolete", "duplicate", "mismapped"},
                f"{asset['id']}: unknown health {asset['health']}")

    for defect in defects:
        for target in defect["pbi_relationship"]:
            v.check(target in pbi_ids,
                    f"{defect['id']}: pbi_relationship {target} does not resolve")
        for target in defect["test_case_relationship"]:
            v.check(target in tc_ids,
                    f"{defect['id']}: test_case_relationship {target} does not resolve")
        for target in defect["automation_relationship"]:
            v.check(target in pw_ids,
                    f"{defect['id']}: automation_relationship {target} does not resolve")

    for edge in edges:
        v.check(edge["from"] in node_ids, f"code edge from unknown node {edge['from']}")
        v.check(edge["to"] in node_ids, f"code edge to unknown node {edge['to']}")

    # --- Selector integrity: the strongest consistency check ----------------
    declared = set()
    declared_routes = set()
    declared_apis = set()
    for module, surface in MODULE_SURFACES.items():
        for page in surface["pages"]:
            declared.update(page["selectors"])
            declared_routes.add(page["route"])
        for comp in surface["components"]:
            declared.update(comp["selectors"])
        for api in surface["apis"]:
            declared_apis.add(f"{api['method']} {api['path']}")

    deviation_artifacts = {d["artifact"] for d in truth.get("deviations", [])}
    for asset in assets:
        for selector in asset["surface"]["selectors"]:
            if selector in INJECTED_SELECTORS:
                v.check(
                    asset["id"] in deviation_artifacts,
                    f"{asset['id']}: drives injected selector {selector} but has no "
                    f"ground-truth deviation explaining it",
                )
                continue
            v.check(selector in declared,
                    f"{asset['id']}: selector {selector} is not declared by any page")
        for route in asset["surface"]["routes"]:
            v.check(route in declared_routes,
                    f"{asset['id']}: route {route} is not a declared page route")
        for api in asset["surface"]["apis"]:
            v.check(api in declared_apis,
                    f"{asset['id']}: api {api} is not a declared endpoint")

    # --- Ground truth consistency -------------------------------------------
    v.check(truth.get("generated_from_seed") is not None,
            "ground truth: missing generated_from_seed")

    correct = truth.get("correct_graph", {})
    for pbi_ref, mapped in correct.get("pbi_to_test_cases", {}).items():
        v.check(pbi_ref in pbi_ids, f"ground truth: unknown PBI {pbi_ref}")
        for tc_ref in mapped:
            v.check(tc_ref in tc_ids, f"ground truth: unknown test case {tc_ref}")
    for tc_ref, mapped in correct.get("test_case_to_playwright", {}).items():
        v.check(tc_ref in tc_ids, f"ground truth: unknown test case {tc_ref}")
        for pw_ref in mapped:
            v.check(pw_ref in pw_ids, f"ground truth: unknown asset {pw_ref}")

    all_ids = pbi_ids | tc_ids | pw_ids | {d["id"] for d in defects}
    for deviation in truth.get("deviations", []):
        v.check(deviation["artifact"] in all_ids,
                f"deviation {deviation['id']}: unknown artifact {deviation['artifact']}")
        v.check("correct" in deviation,
                f"deviation {deviation['id']}: no correction recorded")

    # Every unhealthy asset must be explained by a deviation.
    true_health = truth.get("automation_truth", {}).get("true_health", {})
    v.check(set(true_health) == pw_ids,
            "ground truth: true_health does not cover exactly the emitted assets")
    for asset_id, health in true_health.items():
        if health != "healthy":
            v.check(asset_id in deviation_artifacts,
                    f"{asset_id}: true health '{health}' has no deviation record")

    # Every source artifact carrying a quality_flag must be a known deviation.
    for tc in tcs:
        if tc["quality_flags"]:
            v.check(tc["id"] in deviation_artifacts,
                    f"{tc['id']}: carries quality_flags {tc['quality_flags']} but has "
                    f"no ground-truth deviation")

    # Uncovered PBIs must genuinely have no test in the CORRECT graph.
    for pbi_ref in truth.get("coverage_truth", {}).get("uncovered_pbis", []):
        v.check(pbi_ref not in correct.get("pbi_to_test_cases", {}),
                f"ground truth: {pbi_ref} listed uncovered but has correct-graph tests")

    # --- History and relationships ------------------------------------------
    for entry in history:
        v.check(entry["artifact"] in all_ids,
                f"history: unknown artifact {entry['artifact']}")
    canonical_history = [h for h in history if h["artifact"] == "PBI-014"]
    v.check(len(canonical_history) >= 3,
            "history: the canonical PBI-014 R1.0->R1.2 evolution is not realized")
    v.check({h["version"] for h in canonical_history} >= {1, 2, 3},
            "history: PBI-014 must have versions 1, 2 and 3")

    valid_confidences = {1.0, 0.95, 0.9, 0.85, 0.7}
    for rel in relationships:
        v.check(rel["confidence"] in valid_confidences,
                f"{rel['id']}: confidence {rel['confidence']} is off the section 6.2 scale")

    # --- Scenarios -----------------------------------------------------------
    v.check(len(scenarios) >= 10, f"only {len(scenarios)} eval scenarios, need >= 10")
    for scenario in scenarios:
        answers = scenario["expected_answer_ids"]
        v.check(any(answers.values()),
                f"{scenario['id']}: expected_answer_ids is entirely empty")
        for ids in answers.values():
            for value in ids:
                if value.startswith(("PBI-", "TC-", "PW-", "DEF-")) and "-AC" not in value:
                    v.check(value in all_ids,
                            f"{scenario['id']}: expected id {value} does not exist")

    return v


def reconcile_edges(truth, tcs, assets):
    """Reconcile every INTENDED edge in ground truth against the source files.

    The Phase 1 contract: an intended edge is either (a) asserted in the source, or
    (b) absent because an imperfection was deliberately injected -- in which case a
    ground-truth deviation on that artifact and field must explain it. Anything else
    is an unexplained break and a generator bug.

    Returns (rows, unexplained) where rows are per-edge-class tallies.
    """
    tc_by_id = {t["id"]: t for t in tcs}
    asset_by_id = {a["id"]: a for a in assets}

    # Index deviations by (artifact, field-prefix) so a break can be matched to the
    # record that explains it.
    explained = {}
    for deviation in truth.get("deviations", []):
        field = deviation.get("field", "")
        explained.setdefault(deviation["artifact"], set()).add(field.split("[")[0])

    def is_explained(artifact_id, field):
        return field in explained.get(artifact_id, set())

    correct = truth["correct_graph"]
    rows = []
    unexplained = []

    # --- PBI -> TestCase (source field: test_cases[].pbi_mapping) ---
    intended = present = deviated = 0
    for pbi_id, tc_ids in correct["pbi_to_test_cases"].items():
        for tc_id_ref in tc_ids:
            intended += 1
            tc = tc_by_id.get(tc_id_ref)
            if tc is None:
                unexplained.append(f"PBI->TC {pbi_id}->{tc_id_ref}: test case not emitted")
                continue
            if pbi_id in tc["pbi_mapping"]:
                present += 1
            elif is_explained(tc_id_ref, "pbi_mapping"):
                deviated += 1
            else:
                unexplained.append(
                    f"PBI->TC {pbi_id}->{tc_id_ref}: absent from source and no deviation"
                )
    rows.append(("PBI -> TestCase", "pbi_mapping", intended, present, deviated))

    # --- AC -> TestCase (source field: test_cases[].ac_coverage) ---
    intended = present = deviated = 0
    for ac_id_ref, tc_ids in correct["ac_to_test_cases"].items():
        for tc_id_ref in tc_ids:
            intended += 1
            tc = tc_by_id.get(tc_id_ref)
            if tc is None:
                unexplained.append(f"AC->TC {ac_id_ref}->{tc_id_ref}: test case not emitted")
                continue
            if ac_id_ref in tc["ac_coverage"]:
                present += 1
            elif is_explained(tc_id_ref, "ac_coverage"):
                deviated += 1
            elif is_explained(tc_id_ref, "acceptance_criteria"):
                # The owning PBI had the AC removed as an ambiguous/incomplete
                # requirement; the coverage edge legitimately has no target.
                deviated += 1
            else:
                unexplained.append(
                    f"AC->TC {ac_id_ref}->{tc_id_ref}: absent from source and no deviation"
                )
    rows.append(("AC -> TestCase", "ac_coverage", intended, present, deviated))

    # --- TestCase -> Playwright, checked from BOTH sides ---
    intended = present = deviated = 0
    for tc_id_ref, pw_ids in correct["test_case_to_playwright"].items():
        for pw_id_ref in pw_ids:
            intended += 1
            tc = tc_by_id.get(tc_id_ref)
            if tc is None:
                unexplained.append(f"TC->PW {tc_id_ref}->{pw_id_ref}: test case not emitted")
                continue
            if pw_id_ref in tc["automation_mapping"]:
                present += 1
            elif is_explained(tc_id_ref, "automation_mapping"):
                deviated += 1
            else:
                unexplained.append(
                    f"TC->PW {tc_id_ref}->{pw_id_ref}: absent from source and no deviation"
                )
    rows.append(("TestCase -> Playwright", "automation_mapping", intended, present, deviated))

    # --- Playwright -> TestCase (the reverse assertion the asset itself makes) ---
    intended = present = deviated = 0
    for tc_id_ref, pw_ids in correct["test_case_to_playwright"].items():
        for pw_id_ref in pw_ids:
            intended += 1
            asset = asset_by_id.get(pw_id_ref)
            if asset is None:
                unexplained.append(f"PW->TC {pw_id_ref}: asset not emitted")
                continue
            if tc_id_ref in asset["tc_mapping"]:
                present += 1
            elif is_explained(pw_id_ref, "tc_mapping"):
                deviated += 1
            else:
                unexplained.append(
                    f"PW->TC {pw_id_ref}->{tc_id_ref}: absent from source and no deviation"
                )
    rows.append(("Playwright -> TestCase", "tc_mapping", intended, present, deviated))

    return rows, unexplained


def check_determinism(seed=42):
    """Prove --seed reproducibility by generating twice and diffing the bytes."""
    first = Path(tempfile.mkdtemp(prefix="meridian-a-"))
    second = Path(tempfile.mkdtemp(prefix="meridian-b-"))
    try:
        for out in (first, second):
            result = subprocess.run(
                [sys.executable, "-m", "generator.generate",
                 "--seed", str(seed), "--out", str(out), "--reset", "--quiet"],
                cwd=str(REPO_ROOT), capture_output=True, text=True,
            )
            if result.returncode != 0:
                return False, f"generation failed: {result.stderr.strip()}"

        mismatches = []
        for path in sorted(first.rglob("*.json")):
            relative = path.relative_to(first)
            other = second / relative
            if not other.exists():
                mismatches.append(f"{relative} missing from second run")
            elif not filecmp.cmp(path, other, shallow=False):
                mismatches.append(str(relative))
        if mismatches:
            return False, "byte differences in: " + ", ".join(mismatches)
        return True, f"all files byte-identical across two --seed {seed} runs"
    finally:
        shutil.rmtree(first, ignore_errors=True)
        shutil.rmtree(second, ignore_errors=True)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--data", default=str(REPO_ROOT / "data"))
    parser.add_argument("--determinism", action="store_true",
                        help="also verify byte-identical reproduction from the same seed")
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args(argv)

    print("=" * 72)
    print("MERIDIAN SANDBOX -- PHASE 1 VALIDATION")
    print("=" * 72)

    v = validate(args.data)
    print(f"data dir            {v.dir}")
    print(f"assertions run      {v.checks}")

    # Edge-by-edge reconciliation of the intended graph against the source.
    if not v.errors:
        tcs = v.load("ado", "test_cases.json")
        assets = v.load("playwright", "automation_inventory.json")
        truth = v.load("ground_truth", "ground_truth.json")
        rows, unexplained = reconcile_edges(truth, tcs, assets)

        print("\n-- intended-edge reconciliation --")
        print(f"  {'edge class':<24}{'source field':<22}{'intended':>9}"
              f"{'resolves':>10}{'deviated':>10}{'unexpl.':>9}")
        for label, field, intended, present, deviated in rows:
            missing = intended - present - deviated
            print(f"  {label:<24}{field:<22}{intended:>9}{present:>10}"
                  f"{deviated:>10}{missing:>9}")
        totals = [sum(r[i] for r in rows) for i in (2, 3, 4)]
        print(f"  {'TOTAL':<24}{'':<22}{totals[0]:>9}{totals[1]:>10}"
              f"{totals[2]:>10}{totals[0] - totals[1] - totals[2]:>9}")
        if totals[0]:
            print(f"\n  {totals[1] / totals[0]:.1%} of intended edges resolve directly in the "
                  f"source; the remaining {totals[2]} are deliberate deviations, each "
                  f"carrying\n  a ground-truth record with its correction.")

        for problem in unexplained:
            v.errors.append(f"unexplained edge break -- {problem}")

    if args.determinism:
        ok, detail = check_determinism(args.seed)
        print(f"determinism         {'PASS' if ok else 'FAIL'} -- {detail}")
        if not ok:
            v.errors.append(f"determinism: {detail}")

    if v.warnings:
        print(f"\nwarnings ({len(v.warnings)}):")
        for warning in v.warnings[:20]:
            print(f"  ! {warning}")

    if v.errors:
        print(f"\nFAILED -- {len(v.errors)} error(s):")
        for error in v.errors[:40]:
            print(f"  - {error}")
        if len(v.errors) > 40:
            print(f"  ... and {len(v.errors) - 40} more")
        return 1

    print("\nPASS -- referential integrity, schema conformance, selector integrity,")
    print("        ground-truth consistency and scenario answerability all hold.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
