#!/usr/bin/env python3
"""Run a list of questions through direct mode and record what came back.

    python scripts/run_queries.py --family coverage      # one family
    python scripts/run_queries.py                        # all of them
    python scripts/run_queries.py --mode graph           # the other engine
    python scripts/run_queries.py --out runs/friday.json

Reads tests/reasoning/demo_queries.json. Writes a transcript AND prints a table,
because the two answer different questions: the table says whether it worked, the
transcript says whether the answer was any good, and only a person can judge the
second one.

WHY THIS EXISTS. Every failure in this build so far survived its unit tests and
died on a real question -- an empty report scored as a success, citations lost to
a token ceiling, a relation vocabulary that was mine rather than the graph's.
None of those were visible without running the actual thing and reading the
actual output.

COST. Direct mode reads a 120k-token estate per question. The first call pays for
the cache write; the rest read it at a tenth. Roughly $0.11-0.65 each, so a full
45-question sweep is a few dollars, not a rounding error -- pass --family while
iterating.
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import direct_mode  # noqa: E402
import reasoning_server as rs  # noqa: E402

QUERIES = ROOT / "tests" / "reasoning" / "demo_queries.json"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--family", help="only this family (coverage, impact, ...)")
    parser.add_argument("--mode", default="direct", choices=["direct", "graph"])
    parser.add_argument("--limit", type=int, help="first N of each family")
    parser.add_argument("--out", default="runs/latest.json")
    parser.add_argument("--full", action="store_true",
                        help="full output contract instead of the brief demo set")
    args = parser.parse_args()

    families = json.loads(QUERIES.read_text(encoding="utf-8"))["families"]
    if args.family:
        families = {k: v for k, v in families.items() if k == args.family}
        if not families:
            print(f"no such family; have: {', '.join(json.loads(QUERIES.read_text(encoding='utf-8'))['families'])}",
                  file=sys.stderr)
            return 1

    data = rs.DataIndex()
    source = rs.SourceIndex(rs.SRC)
    engine = rs.ReasoningEngine(data, source, rs.TemplateNarrator(),
                                llm=None, plan_mode="keyword")
    answerer = None
    if args.mode == "direct":
        client = rs.ClaudeClient(timeout=600.0)
        if not client.reachable():
            print(f"direct mode needs Claude: {client.last_error}", file=sys.stderr)
            return 1
        answerer = direct_mode.DirectAnswerer(engine, client)
        print(f"estate {answerer.map.stats['chars']:,} chars, digest {answerer.map.digest}\n")

    rows, transcript = [], []
    for family, questions in families.items():
        for question in questions[:args.limit] if args.limit else questions:
            started = time.time()
            if answerer is not None:
                result = answerer.ask(question, brief=not args.full)
                verification = result.get("verification") or {}
                row = {
                    "family": family, "q": question,
                    "skill": result.get("skill", "-"),
                    "s": result.get("elapsed_s", round(time.time() - started, 1)),
                    "cited": verification.get("cited", 0),
                    "verified": verification.get("verified", 0),
                    "trunc": verification.get("truncated", False),
                    "chars": len(result.get("report", "")),
                    "error": result.get("error"),
                }
            else:
                answer = engine.ask(question)
                result = answer.to_dict()
                row = {"family": family, "q": question, "skill": answer.skill or "-",
                       "s": round(time.time() - started, 1), "cited": 0, "verified": 0,
                       "trunc": False, "chars": len(answer.answer_prose or ""),
                       "error": None}
            rows.append(row)
            transcript.append({**row, "answer": result})
            flag = ("ERR" if row["error"] else "cut" if row["trunc"]
                    else "thin" if row["chars"] < 300 else "ok")
            print(f"  {flag:4} {row['s']:>5}s {row['skill']:<16} "
                  f"{row['verified']:>2}/{row['cited']:<2} {row['chars']:>5}c  "
                  f"{question[:52]}")

    out = ROOT / args.out
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(transcript, indent=1, default=str), encoding="utf-8")

    ok = [r for r in rows if not r["error"] and not r["trunc"] and r["chars"] >= 300]
    cited = sum(r["cited"] for r in rows)
    print(f"\n  {len(ok)}/{len(rows)} answered without error, truncation or a stub")
    if cited:
        print(f"  {sum(r['verified'] for r in rows)}/{cited} cited relationships verified")
    slow = [r for r in rows if r["s"] > 60]
    if slow:
        print(f"  {len(slow)} took over 60s -- rehearse these or trim their contract")
    print(f"  transcript: {out.relative_to(ROOT)}")
    print("\n  The table says it WORKED. Read the transcript to judge whether the")
    print("  answers are any good -- that part is not automatable.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
