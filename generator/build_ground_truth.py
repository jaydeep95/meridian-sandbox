"""Build ground_truth/ground_truth.json -- evaluation only, never read by the fabric.

Generated from the same seed as the source artifacts, so the two are guaranteed
consistent. This file holds the CORRECTED, COMPLETE picture: the true link graph
before imperfections, every injected deviation with its correction, the true
automation-health labels, and the derived coverage facts an evaluator scores
against (uncovered PBIs, partial AC coverage, unautomated high-priority tests).

FOUNDATION_MODEL section 9 and brief section 13: the fabric must never read this.
"""

from collections import defaultdict


def _reverse_adjacency(code_edges):
    reverse = defaultdict(list)
    for edge in code_edges:
        reverse[edge["to"]].append(edge["from"])
    return reverse


def code_impact_closure(code_nodes, code_edges, root_id):
    """Every code node that transitively depends on root_id, plus its module set."""
    reverse = _reverse_adjacency(code_edges)
    by_id = {n["id"]: n for n in code_nodes}

    seen = set()
    frontier = [root_id]
    while frontier:
        current = frontier.pop()
        for dependent in reverse.get(current, []):
            if dependent not in seen:
                seen.add(dependent)
                frontier.append(dependent)

    modules = sorted({by_id[n]["module"] for n in seen if n in by_id} - {"shared"})
    return sorted(seen), modules


def build_ground_truth(world, deviations, seed, ratios):
    pbis = world["pbis"]
    tcs = world["test_cases"]
    assets = world["playwright"]
    defects = world["defects"]

    # --- The correct link graph, from the generator's internal truth fields ---
    pbi_to_tc = defaultdict(list)
    ac_to_tc = defaultdict(list)
    tc_to_pw = defaultdict(list)

    # Injected duplicate clones exist in the source but are not part of the
    # intended graph -- they are recorded under automation_truth.duplicate_groups
    # and in the deviations ledger instead.
    for tc in tcs:
        if tc.get("_injected"):
            continue
        pbi_to_tc[tc["_true_pbi"]].append(tc["id"])
        for ac_id in tc["_true_acs"]:
            ac_to_tc[ac_id].append(tc["id"])
    for asset in assets:
        if asset.get("_injected"):
            continue
        tc_to_pw[asset["_true_tc"]].append(asset["id"])

    pbi_dependencies = {p["id"]: list(p["depends_on"]) for p in pbis if p["depends_on"]}

    # --- Derived coverage facts an evaluator scores against ---
    covered_pbis = set(pbi_to_tc)
    uncovered_pbis = sorted(p["id"] for p in pbis if p["id"] not in covered_pbis)

    partial_ac_coverage = {}
    for pbi in pbis:
        ac_ids = [a["id"] for a in pbi["acceptance_criteria"]]
        uncovered_acs = [a for a in ac_ids if a not in ac_to_tc]
        if uncovered_acs and pbi["id"] in covered_pbis:
            partial_ac_coverage[pbi["id"]] = uncovered_acs

    unautomated_high_priority = sorted(
        tc["id"] for tc in tcs
        if tc["priority"] in ("Critical", "High") and not tc_to_pw.get(tc["id"])
    )

    true_automation_health = {a["id"]: a["_true_health"] for a in assets}
    health_counts = defaultdict(int)
    for health in true_automation_health.values():
        health_counts[health] += 1

    duplicate_groups = defaultdict(list)
    for record in deviations.records:
        if record["class"] == "duplicate":
            duplicate_groups[record["duplicate_group"]] = sorted(
                [record["artifact"], record["duplicate_of"]]
            )

    obsolete_artifacts = sorted(
        r["artifact"] for r in deviations.records if r["class"] == "obsolete"
    )
    stale_tests = sorted(
        r["artifact"] for r in deviations.records if r["class"] == "stale"
    )
    wrong_mappings = {
        r["artifact"]: {"asserted": r["asserted"], "correct": r["correct"]}
        for r in deviations.records if r["class"] == "incorrect"
    }
    missing_links = {
        r["artifact"]: {"field": r["field"], "correct": r["correct"]}
        for r in deviations.records if r["class"] == "missing"
    }
    ambiguous_pbis = {
        r["artifact"]: r["pbi_quality"]
        for r in deviations.records if r["class"] == "ambiguous_requirement"
    }

    # --- Code impact closures for the high-blast-radius nodes ---
    code_impact = {}
    for node in world["code_nodes"]:
        if node["type"] not in ("shared_service", "external_client"):
            continue
        nodes, modules = code_impact_closure(world["code_nodes"], world["code_edges"],
                                             node["id"])
        impacted_pbis = sorted(p["id"] for p in pbis if p["module"] in modules)
        impacted_tcs = sorted(
            tc["id"] for tc in tcs if tc["_true_pbi"] in set(impacted_pbis)
        )
        impacted_pw = sorted(
            a["id"] for a in assets if a["_true_tc"] in set(impacted_tcs)
        )
        impacted_defects = sorted(
            d["id"] for d in defects if d.get("_symbol") == node["symbol"]
        )
        code_impact[node["id"]] = {
            "symbol": node["symbol"],
            "dependent_code_nodes": nodes,
            "impacted_modules": modules,
            "pbis": impacted_pbis,
            "test_cases": impacted_tcs,
            "playwright": impacted_pw,
            "defects": impacted_defects,
        }

    # --- Full traceability of the canonical story ---
    canonical_tcs = pbi_to_tc.get("PBI-014", [])
    canonical_trace = {
        "pbi": "PBI-014",
        "acceptance_criteria": [
            a["id"] for p in pbis if p["id"] == "PBI-014"
            for a in p["acceptance_criteria"]
        ],
        "test_cases": canonical_tcs,
        "playwright": sorted(
            pw for tc in canonical_tcs for pw in tc_to_pw.get(tc, [])
        ),
        "defects": sorted(
            d["id"] for d in defects if "PBI-014" in d["pbi_relationship"]
        ),
        "code_nodes": sorted(
            n["id"] for n in world["code_nodes"]
            if n["module"] == "M2" or n["symbol"] == "ExposureCalcService"
        ),
        "depends_on": pbi_dependencies.get("PBI-014", []),
    }

    return {
        "generated_from_seed": seed,
        "imperfection_ratios": ratios,
        "warning": (
            "EVALUATION ONLY. The fabric under test must never read this file. It is "
            "generated from the same seed as /data and contains the corrected graph "
            "plus every injected deviation."
        ),
        "correct_graph": {
            "pbi_to_test_cases": {k: sorted(v) for k, v in sorted(pbi_to_tc.items())},
            "ac_to_test_cases": {k: sorted(v) for k, v in sorted(ac_to_tc.items())},
            "test_case_to_playwright": {k: sorted(v) for k, v in sorted(tc_to_pw.items())},
            "pbi_dependencies": dict(sorted(pbi_dependencies.items())),
        },
        "coverage_truth": {
            "uncovered_pbis": uncovered_pbis,
            "partial_ac_coverage": dict(sorted(partial_ac_coverage.items())),
            "unautomated_high_priority_tests": unautomated_high_priority,
        },
        "automation_truth": {
            "true_health": dict(sorted(true_automation_health.items())),
            "health_counts": dict(sorted(health_counts.items())),
            "obsolete_artifacts": obsolete_artifacts,
            "duplicate_groups": dict(sorted(duplicate_groups.items())),
        },
        "link_truth": {
            "stale_tests": stale_tests,
            "wrong_mappings": dict(sorted(wrong_mappings.items())),
            "missing_links": dict(sorted(missing_links.items())),
            "ambiguous_pbis": dict(sorted(ambiguous_pbis.items())),
        },
        "code_impact": code_impact,
        "canonical_traceability": canonical_trace,
        "deviations": deviations.records,
    }
