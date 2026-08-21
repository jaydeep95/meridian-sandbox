#!/usr/bin/env python3
"""L0 gate: the map is byte-stable, and nothing disagrees about coverage.

    python scripts/verify_map.py

Two properties, and the second is the reason this file exists.

BYTE-STABLE. Direct mode puts the map behind a prompt-cache breakpoint, so
identical bytes on every build is worth roughly 10x on repeat questions. An
unstable dict order or a timestamp in there would not fail anything -- it would
just quietly cost ten times as much, which is exactly the kind of defect that
survives a demo and shows up on an invoice.

ONE DEFINITION OF COVERAGE. This codebase has shipped three, and no two agreed:
_coverage, _p_propose_tests, and coverageRows() in the JavaScript. On PBI-014 the
first two answered "2 verified, 2 effectively unverified" and "4 verified, no new
test cases needed" in the same session. Everything now calls coverage_model, and
this asserts that the map's verdicts and the handler's verdicts are identical for
all 98 stories -- so a fourth spelling cannot appear without failing here.
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import coverage_model  # noqa: E402
import direct_map  # noqa: E402
import reasoning_server as rs  # noqa: E402

results: list[tuple[bool, str]] = []


def check(name: str, ok: bool, detail: str) -> None:
    results.append((ok, name))
    print(f"  [{'PASS' if ok else 'FAIL'}] {name}\n         {detail}")


def main() -> int:
    data = rs.DataIndex()
    source = rs.SourceIndex(rs.SRC)
    engine = rs.ReasoningEngine(data, source, rs.TemplateNarrator(),
                               llm=None, plan_mode="keyword")

    print("\nL0 MAP GATE")
    print("=" * 74)

    first = direct_map.DirectMap(data)
    second = direct_map.DirectMap(rs.DataIndex())     # fresh index, fresh build
    check("byte-stable across two independent builds",
          first.digest == second.digest,
          f"sha256[:12] {first.digest} vs {second.digest}")

    stats = first.stats
    check("map covers the whole estate",
          stats["stories"] == len(data.pbis) and stats["tests"] == len(data.test_cases)
          and stats["code_edges"] == len(data.code_edges),
          f"{stats['stories']} stories · {stats['tests']} tests · "
          f"{stats['automation']} automation · {stats['defects']} defects · "
          f"{stats['code']} code · {stats['code_edges']} code edges")

    # The point of the exercise: map and handler must agree everywhere.
    disagree = []
    for record in data.pbis:
        in_map = next(s for s in first.payload["stories"] if s["id"] == record["id"])
        handler = coverage_model.story_verdict(data, record["id"], record)
        if in_map["coverage"] != handler["rollup"]:
            disagree.append((record["id"], in_map["coverage"], handler["rollup"]))
        for ac in in_map["acs"]:
            if ac["verdict"] != handler["acs"][ac["id"]]["verdict"]:
                disagree.append((ac["id"], ac["verdict"], handler["acs"][ac["id"]]["verdict"]))
    check("map verdicts == handler verdicts, every story and every AC",
          not disagree,
          f"{len(data.pbis)} stories and "
          f"{sum(len(s['acs']) for s in first.payload['stories'])} criteria compared; "
          f"disagreements: {disagree[:3] or 'none'}")

    # The engine's own prose must agree with the shared model on the golden story.
    answer = engine.ask("coverage report for PBI-014")
    verdict = coverage_model.story_verdict(data, "PBI-014")
    check("the engine's answer agrees with the model on PBI-014",
          set(answer.facts.get("stale_only", [])) == set(verdict["stale_only"]),
          f"engine stale_only={sorted(answer.facts.get('stale_only', []))} "
          f"model stale_only={verdict['stale_only']}")

    roll = first.payload["portfolio"]
    check("portfolio counts sum to the story count",
          sum(roll["counts"].values()) == roll["total"] == len(data.pbis),
          f"{roll['counts']} sums to {sum(roll['counts'].values())} of {roll['total']}")

    # Percentages are emitted, never derived: the narration guard refuses a rate
    # the payload does not contain, having once admitted "Coverage: 100%" built
    # from an unrelated "100".
    check("percentages are emitted as facts, not left to be derived",
          abs(sum(roll["pct"].values()) - 100.0) < 0.5,
          f"{roll['pct']} sums to {round(sum(roll['pct'].values()), 1)}")

    check("ground truth is not in the map",
          "ground_truth" not in first.text and "deviation" not in first.text,
          "no ground-truth key or deviation record appears in the serialised map")

    print("=" * 74)
    failed = [n for ok, n in results if not ok]
    print(f"  {len(results) - len(failed)}/{len(results)} passed"
          + (f"   FAILED: {'; '.join(failed)}" if failed else ""))
    print(f"\n  map: {stats['chars']:,} chars · digest {stats['digest']} · "
          f"portfolio {stats['portfolio']}")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
