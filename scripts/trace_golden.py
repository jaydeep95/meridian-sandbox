#!/usr/bin/env python3
"""Trace the three golden questions through the full reasoning pipeline.

This is the POC's validation gate. Every implementation step is judged by
re-running it and diffing against the captured baseline:

    python scripts/trace_golden.py --save baseline     # once, before any change
    python scripts/trace_golden.py                     # after each change
    python scripts/trace_golden.py --diff baseline     # what moved

It drives ReasoningEngine directly rather than over HTTP so a trace needs no
running service, and it prints the EXACT payload the narrator would hand a model
-- the single most diagnostic line in the pipeline.

Read-only: it never writes to data/, and like every other tool here it cannot
reach data/ground_truth.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import reasoning_server as rs  # noqa: E402

# The three questions the POC is graded on -- one per skill.
GOLDEN = [
    ("coverage", "How well is PBI-014 covered?"),
    ("impact", "If ExposureCalcService changes, what will be impacted?"),
    ("automation", "How should TC-027 be automated?"),
]


def trace_one(engine: rs.ReasoningEngine, question: str) -> dict:
    """Run one question and capture every stage as plain data."""
    ids = engine.resolve(question)
    entities = [(i, rs.node_kind(i), engine.data.title(i)) for i in ids]
    plan = engine.planner.plan(question, entities)

    answer = engine.run_plan(plan, question)
    answer.plan = plan
    answer.question = question
    if not answer.summary:
        answer.summary = rs.TemplateNarrator().narrate(answer)
    answer.grade()

    return {
        "question": question,
        "resolved": ids,
        "skill": plan.get("primitive"),
        "params": plan.get("params"),
        "route": plan.get("source"),
        "entity_ids": [e.id for e in answer.entities],
        "entity_count": len(answer.entities),
        "evidence": [e.claim for e in answer.evidence],
        "source_refs": [{"path": s.path, "symbol": s.symbol,
                         "snippet_chars": len(s.snippet)} for s in answer.sourceRefs],
        "skill_doc": answer.skill_doc,
        "output_sections": answer.output_sections,
        "basis": answer.basis,
        "confidence": answer.confidence,
        "summary": answer.summary,
        "facts": answer.facts,
        # The payload a model would actually receive. If this looks thin, the
        # model was never given a chance -- that is the whole point of printing it.
        "llm_context": rs.SkillNarrator._context(answer),
    }


def render(trace: dict) -> None:
    print("=" * 78)
    print(f"Q: {trace['question']}")
    print("=" * 78)
    print(f"  resolved   : {trace['resolved'] or '(none)'}")
    print(f"  skill      : {trace['skill']}  (via {trace['route']})  params={trace['params']}")
    print(f"  entities   : {trace['entity_count']}  {trace['entity_ids'][:8]}"
          + (" ..." if trace["entity_count"] > 8 else ""))
    print(f"  evidence   : {len(trace['evidence'])}")
    for claim in trace["evidence"][:6]:
        print(f"      - {claim[:104]}")
    if trace["source_refs"]:
        for ref in trace["source_refs"]:
            print(f"  code detail: {ref['path']}#{ref['symbol']} "
                  f"({ref['snippet_chars']} chars fetched)")
    print(f"  basis      : {trace['basis']} / {trace['confidence']}")
    print(f"  ANSWER     : {trace['summary']}")
    ctx = trace["llm_context"]
    if trace.get("skill_doc"):
        print(f"  skill doc  : {trace['skill_doc']}  sections={trace['output_sections']}")
    print(f"  llm ctx    : {len(ctx)} chars (showing first 300)")
    print(f"      {ctx[:300]}")
    print()


def build_engine(plan_mode: str) -> rs.ReasoningEngine:
    data = rs.DataIndex()
    source = rs.SourceIndex(rs.SRC)
    return rs.ReasoningEngine(data, source, rs.TemplateNarrator(),
                              llm=None, plan_mode=plan_mode)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--save", metavar="NAME",
                        help="write the traces to baseline/NAME.json")
    parser.add_argument("--diff", metavar="NAME",
                        help="compare against baseline/NAME.json")
    parser.add_argument("--plan-mode", default="keyword", choices=["keyword", "llm"])
    parser.add_argument("--question", help="trace one ad-hoc question instead")
    args = parser.parse_args()

    engine = build_engine(args.plan_mode)

    if args.question:
        render(trace_one(engine, args.question))
        return 0

    traces = {key: trace_one(engine, q) for key, q in GOLDEN}
    for key, _q in GOLDEN:
        render(traces[key])

    if args.save:
        out = ROOT / "baseline"
        out.mkdir(exist_ok=True)
        path = out / f"{args.save}.json"
        path.write_text(json.dumps(traces, indent=1, default=str), encoding="utf-8")
        print(f"[saved] {path.relative_to(ROOT)}")

    if args.diff:
        path = ROOT / "baseline" / f"{args.diff}.json"
        if not path.exists():
            print(f"[diff] no such baseline: {path}", file=sys.stderr)
            return 1
        before = json.loads(path.read_text(encoding="utf-8"))
        print("=" * 78)
        print(f"DIFF against baseline/{args.diff}.json")
        print("=" * 78)
        for key, _q in GOLDEN:
            old, new = before.get(key, {}), traces[key]
            moved = [f for f in ("skill", "entity_count", "basis", "confidence", "summary")
                     if old.get(f) != new.get(f)]
            print(f"\n[{key}] {'changed: ' + ', '.join(moved) if moved else 'unchanged'}")
            for field in moved:
                print(f"    {field}:")
                print(f"      before: {str(old.get(field))[:150]}")
                print(f"      after : {str(new.get(field))[:150]}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
