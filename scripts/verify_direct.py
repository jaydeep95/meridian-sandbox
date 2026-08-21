#!/usr/bin/env python3
"""L6 gate: does the citation check actually catch an invented relationship?

    python scripts/verify_direct.py

No API call. Every case here is a hand-written answer fed to the verifier, which
is the only way to test a guard -- you cannot ask a model to fabricate reliably,
and a guard that has never been shown a fabrication is untested.

The cases are the ones that matter in a QA tool: a real edge, an edge between two
real artifacts that does not exist, an edge naming an artifact that does not
exist, an arrow written backwards, and a rollup restated wrongly.
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import direct_map  # noqa: E402
import direct_verify  # noqa: E402
import reasoning_server as rs  # noqa: E402

results: list[tuple[bool, str]] = []


def check(name: str, ok: bool, detail: str) -> None:
    results.append((ok, name))
    print(f"  [{'PASS' if ok else 'FAIL'}] {name}\n         {detail}")


def main() -> int:
    data = rs.DataIndex()
    edges = direct_verify.edge_set(data)
    estate = direct_map.DirectMap(data)

    print("\nL6 CITATION GATE")
    print("=" * 74)

    check("the edge set covers both graph and code edges",
          len(edges) >= len(data.edges) and len(edges) >= len(data.code_edges),
          f"{len(edges):,} directed forms from {len(data.edges):,} relationship "
          f"edges and {len(data.code_edges)} code edges")

    # --- splitting citations from the report -------------------------------
    answer = ('[{"claim":"TC-026 verifies PBI-014-AC1",'
              '"edge":"PBI-014-AC1 --verified_by--> TC-026"}]\n\n'
              "Coverage\nPBI-014 has two criteria resting on a stale test.")
    citations, report = direct_verify.split(answer)
    check("citations split cleanly from the report",
          len(citations) == 1 and report.startswith("Coverage")
          and "[" not in report,
          f"{len(citations)} citation, report begins {report[:34]!r}")

    check("an answer with no citation array still yields its report",
          direct_verify.split("Coverage\nNothing to cite here.") == ([], "Coverage\nNothing to cite here."),
          "empty citation list, report preserved")

    check("a malformed citation array does not lose the report",
          direct_verify.split('[{"claim": broken] Coverage text')[1].endswith("Coverage text"),
          "unparseable json is treated as no citations, not as a crash")

    # --- the cases that decide whether this is worth anything --------------
    real = next(e for e in data.edges if e["rel"] == "verified_by")
    good = f"{real['from']} --verified_by--> {real['to']}"
    outcome = direct_verify.verify([{"claim": "real", "edge": good}], data, edges)
    check("a real relationship verifies",
          outcome["ok"] and outcome["verified"] == 1, good)

    outcome = direct_verify.verify(
        [{"claim": "invented", "edge": "PBI-014-AC1 --verified_by--> TC-999"}], data, edges)
    check("an edge naming an artifact that does not exist is rejected",
          not outcome["ok"] and "unknown artifact" in outcome["rejected"][0]["reason"],
          outcome["rejected"][0]["reason"])

    # BOTH artifacts real, relationship invented. This is the failure the old
    # token check could never catch: every id was genuinely in the payload.
    outcome = direct_verify.verify(
        [{"claim": "plausible but false", "edge": "PBI-014 --verified_by--> TC-001"}],
        data, edges)
    check("an invented relationship between two REAL artifacts is rejected",
          not outcome["ok"] and outcome["rejected"][0]["reason"] == "no such relationship in the graph",
          "PBI-014 and TC-001 both exist; the edge between them does not -- "
          "the token check passed this")

    backwards = f"{real['to']} --verified_by--> {real['from']}"
    outcome = direct_verify.verify([{"claim": "arrow reversed", "edge": backwards}], data, edges)
    check("a reversed arrow is accepted, not rejected",
          outcome["ok"],
          "the relationship is right and the direction is a wording slip; "
          "rejecting it would train the reader to ignore rejections")

    outcome = direct_verify.verify([{"claim": "junk", "edge": "not an edge at all"}], data, edges)
    check("an unparseable edge is a rejection, not a crash",
          not outcome["ok"] and outcome["rejected"][0]["reason"] == "unparseable",
          "malformed input fails closed")

    # --- arithmetic -------------------------------------------------------
    counts = estate.payload["portfolio"]["counts"]
    wrong = f"In total {counts['uncovered'] + 7} stories are uncovered across the estate."
    problems = direct_verify.check_portfolio(wrong, estate.payload["portfolio"])
    check("a rollup restated wrongly is caught",
          bool(problems), problems[0] if problems else "MISSED")

    right = f"In total {counts['uncovered']} stories are uncovered across the estate."
    check("a rollup restated correctly passes",
          not direct_verify.check_portfolio(right, estate.payload["portfolio"]),
          f"{counts['uncovered']} uncovered matches the estate")

    print("=" * 74)
    failed = [n for ok, n in results if not ok]
    print(f"  {len(results) - len(failed)}/{len(results)} passed"
          + (f"   FAILED: {'; '.join(failed)}" if failed else ""))
    print("\n  Not claimed: this checks RELATIONSHIPS, not meaning. A true but")
    print("  irrelevant claim, or a real edge described with the wrong")
    print("  significance, passes here and should.")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
