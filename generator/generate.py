"""Meridian QA sandbox generator -- Phase 1 entry point.

Emits every data artifact plus the paired ground truth from a single seed:

    /data/ado          pbis.json  test_cases.json  defects.json
    /data/git          code_nodes.json  code_edges.json
    /data/playwright   automation_inventory.json
    /data/history      history_log.json
    /data/fabric       metadata_relationships.json
    /data/ground_truth ground_truth.json     <- evaluation only, never read by the fabric
    /data/scenarios    eval_scenarios.json
    /data/meridian.db  <- optional SQLite convenience index (source of record stays JSON)

Build order matters and is not negotiable: the CORRECT graph is generated first,
then imperfections are injected as a final seeded pass that records every deviation
into ground truth (FOUNDATION_MODEL section 7).

    python -m generator.generate --seed 42
    python -m generator.generate --seed 42 --reset --sqlite
    python -m generator.generate --correct 0.78 --incomplete 0.12 --incorrect 0.10
"""

import argparse
import json
import random
import shutil
import sys
from pathlib import Path

from . import build_code_graph, build_defects, build_history, build_ground_truth
from . import build_pbis, build_playwright, build_relationships, build_scenarios
from . import build_workflows
from . import imperfections, sqlite_load

REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DATA_DIR = REPO_ROOT / "data"

SOURCE_DIRS = ["ado", "git", "playwright", "history", "fabric", "ground_truth", "scenarios"]


def write_json(path, payload):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="\n") as handle:
        json.dump(payload, handle, indent=2, ensure_ascii=False)
        handle.write("\n")


def parse_args(argv=None):
    parser = argparse.ArgumentParser(
        prog="python -m generator.generate",
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("--seed", type=int, default=42,
                        help="master seed; same seed reproduces byte-identical output")
    parser.add_argument("--out", default=str(DEFAULT_DATA_DIR),
                        help="output directory (default: ./data)")
    parser.add_argument("--reset", action="store_true",
                        help="delete the output directory before generating")
    parser.add_argument("--sqlite", action="store_true",
                        help="also build the SQLite convenience index (ground truth excluded)")
    parser.add_argument("--correct", type=float, default=0.78,
                        help="share of relationships left correct (default 0.78)")
    parser.add_argument("--incomplete", type=float, default=0.12,
                        help="share made incomplete/missing (default 0.12)")
    parser.add_argument("--incorrect", type=float, default=0.10,
                        help="share made incorrect or stale (default 0.10)")
    parser.add_argument("--defects", type=int, default=40,
                        help="number of defects to generate (default 40)")
    parser.add_argument("--quiet", action="store_true", help="suppress the realism report")
    return parser.parse_args(argv)


def generate(args):
    ratios = {
        "correct": args.correct,
        "incomplete": args.incomplete,
        "incorrect": args.incorrect,
    }
    total = round(sum(ratios.values()), 6)
    if abs(total - 1.0) > 0.001:
        raise SystemExit(
            f"error: --correct + --incomplete + --incorrect must sum to 1.0, got {total}"
        )

    out_dir = Path(args.out)
    if args.reset and out_dir.exists():
        shutil.rmtree(out_dir)
    for name in SOURCE_DIRS:
        (out_dir / name).mkdir(parents=True, exist_ok=True)

    rng = random.Random(args.seed)

    # --- Pass 1: the CORRECT graph -------------------------------------------
    code_nodes, code_edges, code_index = build_code_graph.build_code_graph()
    pbis, key_to_id = build_pbis.build_pbis(rng)
    pbis_by_id = {p["id"]: p for p in pbis}
    test_cases = build_test_cases_entry(rng, pbis)
    assets = build_playwright.build_playwright(rng, test_cases, pbis_by_id)
    defects = build_defects.build_defects(rng, pbis, test_cases, assets, args.defects)

    world = {
        "pbis": pbis,
        "test_cases": test_cases,
        "playwright": assets,
        "defects": defects,
        "code_nodes": code_nodes,
        "code_edges": code_edges,
        "code_index": code_index,
    }

    # --- Pass 2: inject imperfections and record every deviation --------------
    deviations = imperfections.inject(
        rng, world, args.correct, args.incomplete, args.incorrect
    )

    # --- Pass 3: history, relationships, ground truth, scenarios --------------
    build_history.bump_versions_for_history(rng, world)
    history = build_history.build_history(rng, world)

    stale_artifacts = {
        r["artifact"] for r in deviations.records if r["class"] == "stale"
    }
    relationships = build_relationships.build_relationships(world, stale_artifacts)

    truth = build_ground_truth.build_ground_truth(world, deviations, args.seed, ratios)
    scenarios = build_scenarios.build_scenarios(world, truth, key_to_id)
    workflows = build_workflows.build_workflows(world, key_to_id)

    # --- Emit -----------------------------------------------------------------
    clean_pbis = build_pbis.strip_internal(world["pbis"])
    clean_tcs = build_test_cases_strip(world["test_cases"])
    clean_assets = build_playwright.strip_internal(world["playwright"])
    clean_defects = build_defects.strip_internal(world["defects"])

    write_json(out_dir / "ado" / "pbis.json", clean_pbis)
    write_json(out_dir / "ado" / "test_cases.json", clean_tcs)
    write_json(out_dir / "ado" / "defects.json", clean_defects)
    write_json(out_dir / "git" / "code_nodes.json", code_nodes)
    write_json(out_dir / "git" / "code_edges.json", code_edges)
    write_json(out_dir / "playwright" / "automation_inventory.json", clean_assets)
    write_json(out_dir / "history" / "history_log.json", history)
    write_json(out_dir / "fabric" / "metadata_relationships.json", relationships)
    write_json(out_dir / "ground_truth" / "ground_truth.json", truth)
    write_json(out_dir / "scenarios" / "eval_scenarios.json", scenarios)
    write_json(out_dir / "scenarios" / "workflows.json", workflows)

    if args.sqlite:
        sqlite_load.load_sqlite(
            str(out_dir / "meridian.db"), clean_pbis, clean_tcs, clean_defects,
            code_nodes, code_edges, clean_assets, relationships, history,
        )

    return {
        "out_dir": out_dir,
        "pbis": clean_pbis,
        "test_cases": clean_tcs,
        "defects": clean_defects,
        "code_nodes": code_nodes,
        "code_edges": code_edges,
        "playwright": clean_assets,
        "history": history,
        "relationships": relationships,
        "truth": truth,
        "scenarios": scenarios,
        "workflows": workflows,
        "deviations": deviations.records,
    }


def build_test_cases_entry(rng, pbis):
    from . import build_test_cases
    return build_test_cases.build_test_cases(rng, pbis)


def build_test_cases_strip(test_cases):
    from . import build_test_cases
    return build_test_cases.strip_internal(test_cases)


def realism_report(result):
    """The Phase 1 verification report (FOUNDATION_MODEL section 7 tallies)."""
    from collections import Counter

    pbis = result["pbis"]
    tcs = result["test_cases"]
    assets = result["playwright"]
    truth = result["truth"]
    deviations = result["deviations"]

    ac_counts = Counter(len(p["acceptance_criteria"]) for p in pbis)
    ac_kinds = Counter(ac["kind"] for p in pbis for ac in p["acceptance_criteria"])
    dev_classes = Counter(d["class"] for d in deviations)
    health = truth["automation_truth"]["health_counts"]
    source_health = Counter(a["health"] for a in assets)
    test_types = Counter(t["test_type"] for t in tcs)
    node_types = Counter(n["type"] for n in result["code_nodes"])

    total_links = len(tcs) + len(assets)
    imperfect = sum(v for k, v in dev_classes.items()
                    if k in ("missing", "incorrect", "stale", "duplicate", "obsolete"))

    lines = []
    add = lines.append
    add("=" * 72)
    add("MERIDIAN SANDBOX -- PHASE 1 REALISM REPORT")
    add("=" * 72)
    add(f"output              {result['out_dir']}")
    add(f"seed                {truth['generated_from_seed']}")
    add("")
    add("-- volumes --")
    add(f"PBIs                {len(pbis)}")
    add(f"acceptance criteria {sum(len(p['acceptance_criteria']) for p in pbis)}")
    add(f"test cases          {len(tcs)}")
    add(f"defects             {len(result['defects'])}")
    add(f"playwright assets   {len(assets)}")
    add(f"code nodes          {len(result['code_nodes'])}  edges {len(result['code_edges'])}")
    add(f"history entries     {len(result['history'])}")
    add(f"relationships       {len(result['relationships'])}")
    add(f"eval scenarios      {len(result['scenarios'])}")
    add(f"workflows           {len(result['workflows'])}")
    add("")
    add("-- AC distribution (per PBI) --")
    for size in sorted(ac_counts):
        add(f"  {size} ACs            {ac_counts[size]} PBIs")
    add(f"  kinds             {dict(sorted(ac_kinds.items()))}")
    add("")
    add("-- code graph --")
    add(f"  node types        {dict(sorted(node_types.items()))}")
    add("")
    add("-- test types --")
    add(f"  {dict(sorted(test_types.items()))}")
    add("")
    add("-- imperfections injected --")
    for name in sorted(dev_classes):
        add(f"  {name:<22} {dev_classes[name]}")
    add(f"  {'TOTAL deviations':<22} {len(deviations)}")
    add(f"  link-bearing artifacts {total_links}  -> imperfect share "
        f"{imperfect / max(1, total_links):.1%}")
    add("")
    add("-- coverage truth --")
    add(f"  uncovered PBIs            {len(truth['coverage_truth']['uncovered_pbis'])}")
    add(f"  PBIs w/ partial AC cover  {len(truth['coverage_truth']['partial_ac_coverage'])}")
    add(f"  unautomated high-priority {len(truth['coverage_truth']['unautomated_high_priority_tests'])}")
    add("")
    add("-- automation health --")
    add(f"  TRUE   {dict(sorted(health.items()))}")
    add(f"  SOURCE {dict(sorted(source_health.items()))}")
    add(f"  (source disagrees with truth on "
        f"{sum(1 for a in assets if a['health'] != truth['automation_truth']['true_health'][a['id']])} "
        f"assets -- deliberate: an always-honest label scores nothing)")
    add("=" * 72)
    return "\n".join(lines)


def main(argv=None):
    args = parse_args(argv)
    result = generate(args)
    if not args.quiet:
        print(realism_report(result))
    return 0


if __name__ == "__main__":
    sys.exit(main())
