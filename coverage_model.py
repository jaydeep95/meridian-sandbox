"""The single definition of what "covered" means.

ONE IMPLEMENTATION, DELIBERATELY. Coverage has been computed three times in this
codebase and no two agreed:

  * `_coverage` in the engine, which became stale-aware in W1
  * `_p_propose_tests`, which did not, so PBI-014 read "2 verified, 2 effectively
    unverified" from one handler and "4 verified, no new tests needed" from the
    other in the same session
  * `coverageRows()` in web/lib/fabric.js, in JavaScript, for the screen

Every consumer now calls this module. A fourth spelling of the rule is a bug, not
a feature, and the way to prevent one is to leave nowhere to put it.

THE RULE, stated once:

    An acceptance criterion is COVERED only if at least one `verified_by` edge
    leaving it has status "active".

    If its only such edges are stale it is STALE_ONLY -- the test still asserts
    an earlier version of the criterion, so the requirement moved and the test
    did not follow. That is not coverage, and counting it as coverage is how a
    Critical story reports 100% while half its criteria are unverified in
    practice.

    With no edges at all it is UNCOVERED.

"Never tested" and "tested against the old wording" need different fixes, which
is why they are different verdicts rather than one bucket.
"""

from __future__ import annotations

COVERED = "covered"
STALE_ONLY = "stale_only"
UNCOVERED = "uncovered"

# Story-level rollup, derived from its criteria.
FULL = "fully_covered"
PARTIAL = "partial"
NONE = "uncovered"
NO_ACS = "no_acs"


def ac_verdict(data, ac_id: str) -> dict:
    """Verdict for one acceptance criterion, with the evidence for it.

    `data` is any object exposing `neighbours(id, rel=, direction=)` -- the
    engine's DataIndex. Returned shape is stable and is what both the map and
    the handlers serialise.
    """
    edges = data.neighbours(ac_id, rel="verified_by", direction="out")
    live = [other for other, edge, _d in edges if edge.get("status") == "active"]
    stale = [other for other, edge, _d in edges if edge.get("status") != "active"]

    if live:
        verdict = COVERED
    elif stale:
        verdict = STALE_ONLY
    else:
        verdict = UNCOVERED
    return {"verdict": verdict, "by": sorted(live), "stale_by": sorted(stale)}


def story_verdict(data, story_id: str, record: dict | None = None) -> dict:
    """Verdict for a story, plus the per-AC detail that produced it.

    A story is FULLY covered only when every criterion is; UNCOVERED when none
    is; PARTIAL otherwise. A story with no acceptance criteria is NO_ACS rather
    than uncovered -- there is nothing to have covered, and calling that
    "uncovered" hides a requirement-quality problem inside a coverage number.
    """
    record = record if record is not None else (getattr(data, "records", {}) or {}).get(story_id, {})
    criteria = [ac["id"] for ac in (record or {}).get("acceptance_criteria", [])]
    per_ac = {ac_id: ac_verdict(data, ac_id) for ac_id in criteria}

    covered = [a for a, v in per_ac.items() if v["verdict"] == COVERED]
    stale_only = [a for a, v in per_ac.items() if v["verdict"] == STALE_ONLY]
    uncovered = [a for a, v in per_ac.items() if v["verdict"] == UNCOVERED]

    if not criteria:
        rollup = NO_ACS
    elif len(covered) == len(criteria):
        rollup = FULL
    elif not covered:
        rollup = NONE
    else:
        rollup = PARTIAL

    # Tests reachable from the story's criteria, split by whether the link that
    # reaches them is still current. A test reachable only through a stale link
    # is not evidence of coverage, however healthy the test itself is.
    live_tests, stale_tests = set(), set()
    for value in per_ac.values():
        live_tests.update(value["by"])
        stale_tests.update(value["stale_by"])

    return {
        "story": story_id,
        "rollup": rollup,
        "acs": per_ac,
        "covered": sorted(covered),
        "stale_only": sorted(stale_only),
        "uncovered": sorted(uncovered),
        "at_risk": sorted(stale_only + uncovered),
        "tests": sorted(live_tests),
        "stale_tests": sorted(stale_tests - live_tests),
    }


def portfolio(data) -> dict:
    """Counts across every story. Computed here so no caller has to add up.

    Percentages are emitted as facts rather than left to be derived, because a
    derived rate is exactly what the narration guard refuses -- and refuses for
    good reason, having once admitted "Coverage: 100%" assembled from a stray
    "100" elsewhere in the payload.
    """
    stories = getattr(data, "pbis", [])
    counts = {FULL: 0, PARTIAL: 0, NONE: 0, NO_ACS: 0}
    by_story: dict[str, str] = {}
    for record in stories:
        verdict = story_verdict(data, record["id"], record)["rollup"]
        counts[verdict] += 1
        by_story[record["id"]] = verdict

    total = len(stories) or 1
    return {
        "total": len(stories),
        "counts": counts,
        "pct": {k: round(100 * v / total, 1) for k, v in counts.items()},
        "by_story": by_story,
    }
