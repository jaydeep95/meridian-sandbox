#!/usr/bin/env python3
"""Step S2 gate: does a question reach the right skill?

    python scripts/verify_routing.py                 # both routers, report only
    python scripts/verify_routing.py --router claude # the production path
    python scripts/verify_routing.py --min 90        # exit 1 below the target

WHY. Waves 1-4 were each verified against three golden questions. All three
passed after every wave, and a fourth phrasing fell through to `describe`. A
three-question benchmark cannot catch that, and no amount of care substitutes
for a wider one -- the failure was structural, not inattentive.

This is deliberately cheap to extend. Any phrasing that ever surprised anyone
goes in tests/reasoning/routing_fixtures.json, whether or not it passes today; a
failing case is a finding to look at, not a suite to appease.

A NOTE ON WHOSE QUESTIONS THESE ARE. These were written by the same author as
the router, which makes them weaker evidence than they look -- self-selected
questions flatter the implementation that answers them. The set is worth much
more once a QA lead has added theirs.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import reasoning_server as rs  # noqa: E402

FIXTURES = ROOT / "tests" / "reasoning" / "routing_fixtures.json"


def route(engine: rs.ReasoningEngine, question: str, use_llm: bool) -> str:
    ids = engine.resolve(question)
    if not use_llm:
        return engine.classify(question, ids)
    entities = [(i, rs.node_kind(i), engine.data.title(i)) for i in ids]
    return engine.planner.plan(question, entities).get("primitive", "?")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--router", default="both", choices=["both", "keyword", "claude"])
    parser.add_argument("--min", type=int, default=0,
                        help="fail below this percent (default 0 = report only)")
    parser.add_argument("--verbose", action="store_true", help="show passing cases too")
    args = parser.parse_args()

    cases = json.loads(FIXTURES.read_text(encoding="utf-8"))["cases"]
    data = rs.DataIndex()
    source = rs.SourceIndex(rs.SRC)

    routers: list[tuple[str, rs.ReasoningEngine, bool]] = []
    if args.router in ("both", "keyword"):
        routers.append(("keyword", rs.ReasoningEngine(
            data, source, rs.TemplateNarrator(), llm=None, plan_mode="keyword"), False))
    if args.router in ("both", "claude"):
        client = rs.ClaudeClient()
        if client.reachable():
            routers.append(("claude", rs.ReasoningEngine(
                data, source, rs.TemplateNarrator(), llm=client, plan_mode="llm"), True))
        else:
            print(f"[skip] claude unavailable: {client.last_error}", file=sys.stderr)

    worst = 100
    for label, engine, use_llm in routers:
        print(f"\n{label.upper()} ROUTER  ({len(cases)} cases)")
        print("-" * 74)
        misses = []
        for case in cases:
            got = route(engine, case["q"], use_llm)
            ok = got in case["accept"]
            if not ok:
                misses.append((case["q"], got, case["accept"]))
            if args.verbose or not ok:
                mark = "ok  " if ok else "MISS"
                print(f"  {mark} {case['q'][:56]:58} -> {got}")
                if not ok:
                    print(f"       expected one of {case['accept']}")
        rate = round(100 * (len(cases) - len(misses)) / len(cases))
        worst = min(worst, rate)
        print(f"\n  {len(cases) - len(misses)}/{len(cases)} = {rate}%"
              + (f"   {len(misses)} miss(es)" if misses else "   all routed"))
        # Every miss that lands on `describe` is the exact failure mode the user
        # reported: a generic answer that looks like the system ignored them.
        generic = [m for m in misses if m[1] in ("describe", "unknown")]
        if generic:
            print(f"  {len(generic)} fell through to describe/unknown -- these read to a "
                  f"user as 'it ignored my question'")

    if args.min and worst < args.min:
        print(f"\nFAIL: {worst}% is below the --min {args.min}% target", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
