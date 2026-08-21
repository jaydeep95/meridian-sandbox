#!/usr/bin/env python3
"""Ask the running reasoning service one question, from the terminal.

    python scripts/ask.py "write test cases for PBI-057"
    python scripts/ask.py "..." --dry-run          # layers only, NO API call
    python scripts/ask.py "..." --mode graph       # the deterministic engine
    python scripts/ask.py "..." --full             # full contract, not the demo brief
    python scripts/ask.py "..." --json             # raw response

WHY THIS EXISTS. Debugging through the chat panel means every answer arrives
filtered through a browser cache, a mode toggle, a route table and a renderer --
four things that have each, separately, made a working engine look broken. This
speaks to the same HTTP endpoint the chat uses, so the answer is identical, but
nothing sits between the service and what you read.

It talks to the RUNNING server on purpose rather than building its own engine:
that shares the warm prompt cache with the chat, so a question asked here costs
the same ~$0.11 as the next one asked in the browser rather than paying a fresh
~$0.65 cold write.

COST. --dry-run is free and inspects L1-L4 locally. Anything else is a real
call in whichever mode the server resolves.
"""
from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

DEFAULT_URL = "http://localhost:8077"


def dry_run(question: str, full: bool) -> int:
    """Everything up to the model, computed locally. Makes no request at all."""
    import direct_context
    import direct_mode
    import reasoning_server as rs
    import skill_docs

    engine = rs.ReasoningEngine(rs.DataIndex(), rs.SourceIndex(rs.SRC),
                                rs.TemplateNarrator(), llm=None, plan_mode="keyword")
    views = skill_docs.load()
    ids = engine.resolve(question)
    primitive = engine.classify(question, ids)
    view = skill_docs.select(views, primitive, {rs.node_kind(i) for i in ids}, question)
    detail = direct_context.expand(engine, ids, view.name)
    sections = view.output_sections if full else direct_mode.BRIEF.get(
        view.name, view.output_sections)
    sections = [s for s in sections if s in view.output_sections] or list(view.output_sections)
    prompt = direct_context.build_prompt(view, detail, question, sections)

    bodies = sum(1 for n in detail["neighbourhood"] if "content" in n)
    print(f"L1  resolved {len(ids)}: {', '.join(ids) or '-'}")
    print(f"L2  {primitive} -> {view.name}  ({view.doc.path})")
    print(f"L3  focus={len(detail['focus'])} neighbours={len(detail['neighbourhood'])} "
          f"bodies={bodies} code={len(detail['code'])} "
          f"entities={len(detail.get('entities', {}))}")
    print(f"L4  {len(prompt):,} chars, sections: {', '.join(sections)}")
    print("\nNO API CALL MADE. Add --show-prompt to read what would be sent.")
    return prompt


def render(res: dict, elapsed: float) -> None:
    if res.get("error"):
        print(f"ERROR: {res['error']}", file=sys.stderr)
        return

    report = res.get("report") or res.get("answer_prose") or res.get("summary") or ""
    print(report.strip() or "(empty answer)")

    print("\n" + "-" * 70)
    plan = res.get("plan") or {}
    bits = [f"mode={res.get('mode', plan.get('source', '?'))}",
            f"skill={res.get('skill', plan.get('primitive', '?'))}",
            f"{elapsed:.1f}s", f"{len(report):,} chars"]
    check = res.get("verification") or {}
    if check:
        bits.append(f"citations {check.get('verified', 0)}/{check.get('cited', 0)}")
        if check.get("truncated"):
            bits.append("TRUNCATED -- raise --max-tokens")
    print("  " + "  ".join(bits))

    for rejected in (check.get("rejected") or [])[:6]:
        print(f"  unverified: {rejected.get('edge')} -- {rejected.get('reason')}")
    for problem in (check.get("arithmetic") or []):
        print(f"  arithmetic: {problem}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("question")
    parser.add_argument("--url", default=DEFAULT_URL)
    parser.add_argument("--mode", choices=["graph", "direct"],
                        help="omit to use whatever the server defaults to")
    parser.add_argument("--full", action="store_true",
                        help="full output contract instead of the demo brief")
    parser.add_argument("--effort", choices=["low", "medium", "high"])
    parser.add_argument("--max-tokens", type=int)
    parser.add_argument("--json", action="store_true", help="print the raw response")
    parser.add_argument("--dry-run", action="store_true",
                        help="L1-L4 locally, no request, no cost")
    parser.add_argument("--show-prompt", action="store_true",
                        help="with --dry-run, print the whole user message")
    args = parser.parse_args()

    if args.dry_run:
        prompt = dry_run(args.question, args.full)
        if args.show_prompt:
            print("\n" + "=" * 70 + "\n" + prompt)
        return 0

    body = {"question": args.question, "brief": not args.full}
    for key, value in (("mode", args.mode), ("effort", args.effort),
                       ("max_tokens", args.max_tokens)):
        if value:
            body[key] = value

    request = urllib.request.Request(
        f"{args.url}/ask", data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json"}, method="POST")

    started = time.time()
    try:
        # Generous: a full-contract direct answer generates for minutes, and a
        # timeout here would bill the call and show you nothing.
        with urllib.request.urlopen(request, timeout=600) as response:
            res = json.loads(response.read())
    except urllib.error.URLError as exc:
        print(f"cannot reach {args.url} -- {exc}", file=sys.stderr)
        print("Is the service running?  python reasoning_server.py --default-mode direct",
              file=sys.stderr)
        return 1

    if args.json:
        print(json.dumps(res, indent=2))
        return 0
    render(res, time.time() - started)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
