#!/usr/bin/env python3
"""Run the supplied questions through the pipeline and record what came back.

    python scripts/run_queries.py --dry-run              # L1-L4 only, NO API cost
    python scripts/run_queries.py --dry-run --show-prompt
    python scripts/run_queries.py --family coverage      # real calls, one family
    python scripts/run_queries.py --mode graph           # the other engine

START WITH --dry-run. Everything up to the model is deterministic, so all of it
can be inspected for free, and most of what goes wrong in this pipeline goes
wrong before the call: a symbol that did not resolve, a question routed to the
wrong document, a detail payload missing the acceptance-criterion text the answer
would have needed. Paying to discover those is a choice, not a necessity.

WHY THE REAL RUNS STILL MATTER. Every failure in this build survived its unit
tests and died on a real question -- an empty report scored as a success,
citations lost to a token ceiling, a relation vocabulary that was mine rather
than the graph's. None were visible without reading actual output.

COST. Direct mode reads a ~120k-token estate per question: roughly $0.65 on the
first call of a session and ~$0.11 after, since the estate is cached. A full
40-question sweep is a few dollars. Use --family and --limit while iterating.
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import direct_context  # noqa: E402
import direct_map  # noqa: E402
import direct_mode  # noqa: E402
import reasoning_server as rs  # noqa: E402
import skill_docs  # noqa: E402

QUERIES = ROOT / "tests" / "reasoning" / "demo_queries.json"


def layers(engine, views, question: str, full: bool) -> dict:
    """L1-L4 for one question. Deterministic, and therefore free."""
    ids = engine.resolve(question)                                        # L1
    primitive = engine.classify(question, ids)
    kinds = {rs.node_kind(i) for i in ids}
    view = skill_docs.select(views, primitive, kinds, question)           # L2
    detail = direct_context.expand(engine, ids, view.name)                # L3
    sections = view.output_sections if full else direct_mode.BRIEF.get(
        view.name, view.output_sections)
    sections = [s for s in sections if s in view.output_sections] or list(view.output_sections)
    prompt = direct_context.build_prompt(view, detail, question, sections)  # L4
    return {"ids": ids, "primitive": primitive, "view": view,
            "detail": detail, "sections": sections, "prompt": prompt}


def dry_run(engine, families: dict, args) -> int:
    """Show what every layer produced, and what WOULD be sent. No API call."""
    views = skill_docs.load()
    estate = direct_map.DirectMap(engine.data)
    print(f"L0  estate {estate.stats['chars']:,} chars, digest {estate.digest}")
    print("    built once at startup and cached at the API. NO CALLS MADE.\n")

    thin, count = [], 0
    for family, questions in families.items():
        print(f"--- {family} " + "-" * max(4, 62 - len(family)))
        for question in (questions[:args.limit] if args.limit else questions):
            count += 1
            step = layers(engine, views, question, args.full)
            detail, view = step["detail"], step["view"]
            bodies = sum(1 for n in detail["neighbourhood"] if "content" in n)

            # A CODE FOCUS HAS NO BODY ON PURPOSE. artifact_body() returns {} for
            # code nodes -- they are metadata-only and their source arrives as a
            # snippet instead. An earlier version of this check flagged all four
            # impact questions as thin when the pipeline was doing exactly what it
            # should; the assertion was wrong, not the payload.
            focus = detail["focus"][0] if detail["focus"] else {}
            is_code = focus.get("kind") == "code"
            # RESOLVING NOTHING IS USUALLY CORRECT. "What percentage of stories
            # are covered" names no artifact, and in direct mode it does not need
            # to -- the whole estate is in the prompt. Only a question that NAMES
            # something and fails to resolve it is a defect, which is the case
            # camelCase symbols used to fall into. Flagging every portfolio
            # question buried the four real ones in eleven false ones.
            named = bool(any(p.search(question) for p in rs.ID_PATTERNS)
                         or any(tok in engine.data.symbol_to_code
                                for tok in question.replace("?", " ").split()))
            note = ""
            if not step["ids"] and named:
                note = "L1 FAILED to resolve a named artifact"
            elif is_code and not detail["code"]:
                note = "L3 code focus with no source snippet"
            elif focus and not is_code and not focus.get("content"):
                note = "L3 focus carries no body"
            elif focus and not bodies and not detail["code"]:
                note = "L3 neighbourhood is all metadata"
            if note:
                thin.append((question, note))

            names = ", ".join(i.split("#")[-1] for i in step["ids"][:3]) or "-"
            print(f"  {question[:60]}")
            print(f"    L1  {len(step['ids'])} id(s): {names}")
            print(f"    L2  {step['primitive']} -> {view.name}  ({view.doc.path})")
            print(f"    L3  focus={len(detail['focus'])} neigh={len(detail['neighbourhood'])}"
                  f" bodies={bodies} code={len(detail['code'])}"
                  f" entities={len(detail.get('entities', {}))}"
                  f"  {len(json.dumps(detail, default=str)):,} chars")
            print(f"    L4  user msg {len(step['prompt']):,} chars,"
                  f" {len(step['sections'])} sections, rules {len(view.rules):,} chars")
            if note:
                print(f"    !!  {note}")
            if args.show_prompt:
                print("    " + "-" * 64)
                for line in step["prompt"].splitlines():
                    print("    | " + line[:108])
                print("    " + "-" * 64)
        print()

    print(f"NO API CALLS MADE. {count} question(s) inspected.")
    print(f"Had these been real: about ${0.11 * count:.2f} warm, "
          f"${0.65 + 0.11 * (count - 1):.2f} from a cold cache.")
    if thin:
        print(f"\n{len(thin)} question(s) where a layer looks thin. Worth fixing "
              f"BEFORE paying to ask them:")
        for question, why in thin[:10]:
            print(f"  {why:34} {question[:52]}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--family", help="only this family (coverage, impact, ...)")
    parser.add_argument("--mode", default="direct", choices=["direct", "graph"])
    parser.add_argument("--limit", type=int, help="first N of each family")
    parser.add_argument("--out", default="runs/latest.json")
    parser.add_argument("--full", action="store_true",
                        help="full output contract instead of the brief demo set")
    parser.add_argument("--dry-run", action="store_true",
                        help="L1-L4 only, showing every layer. Makes NO API call.")
    parser.add_argument("--show-prompt", action="store_true",
                        help="with --dry-run, also print the whole user message")
    args = parser.parse_args()

    catalogue = json.loads(QUERIES.read_text(encoding="utf-8"))["families"]
    families = catalogue
    if args.family:
        families = {k: v for k, v in catalogue.items() if k == args.family}
        if not families:
            print(f"no such family; have: {', '.join(catalogue)}", file=sys.stderr)
            return 1

    data = rs.DataIndex()
    source = rs.SourceIndex(rs.SRC)
    engine = rs.ReasoningEngine(data, source, rs.TemplateNarrator(),
                                llm=None, plan_mode="keyword")

    if args.dry_run:
        return dry_run(engine, families, args)

    answerer = None
    if args.mode == "direct":
        client = rs.ClaudeClient(timeout=600.0)
        if not client.reachable():
            print(f"direct mode needs Claude: {client.last_error}", file=sys.stderr)
            return 1
        answerer = direct_mode.DirectAnswerer(engine, client)
        print(f"estate {answerer.map.stats['chars']:,} chars, "
              f"digest {answerer.map.digest}\n")

    rows, transcript = [], []
    for family, questions in families.items():
        for question in (questions[:args.limit] if args.limit else questions):
            started = time.time()
            if answerer is not None:
                result = answerer.ask(question, brief=not args.full)
                check = result.get("verification") or {}
                row = {"family": family, "q": question,
                       "skill": result.get("skill", "-"),
                       "s": result.get("elapsed_s", round(time.time() - started, 1)),
                       "cited": check.get("cited", 0),
                       "verified": check.get("verified", 0),
                       "trunc": check.get("truncated", False),
                       "chars": len(result.get("report", "")),
                       "error": result.get("error")}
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
                  f"{question[:50]}")

    out = ROOT / args.out
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(transcript, indent=1, default=str), encoding="utf-8")

    good = [r for r in rows if not r["error"] and not r["trunc"] and r["chars"] >= 300]
    cited = sum(r["cited"] for r in rows)
    print(f"\n  {len(good)}/{len(rows)} answered without error, truncation or a stub")
    if cited:
        print(f"  {sum(r['verified'] for r in rows)}/{cited} cited relationships verified")
    slow = [r for r in rows if r["s"] > 60]
    if slow:
        print(f"  {len(slow)} took over 60s -- rehearse these or trim their contract")
    print(f"  transcript: {out.relative_to(ROOT)}")
    print("\n  The table says it WORKED. Read the transcript to judge whether the")
    print("  answers are any good; that part is not automatable.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
