#!/usr/bin/env python3
"""L3/L4 gate: the right detail arrives, bounded, and the prompt is well formed.

    python scripts/verify_context.py

L3 is where a question stops being about the whole estate and starts being about
a few artifacts. Two ways it can fail and both are quiet:

  too little  the model is asked whether a test covers a criterion without being
              shown the steps or the criterion -- the failure that made every
              answer thin before artifact bodies were carried at all
  too much    every question drags the whole graph back in, the payload grows
              without bound, and the cost that direct mode was supposed to
              control comes back

So this asserts both directions, plus the two structural properties L4 depends
on: citations are asked for BEFORE the report (a run that asked for them after
hit max_tokens still writing and produced none), and the estate lives in a
separate cached system block rather than inline in the user message.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import direct_context  # noqa: E402
import direct_map  # noqa: E402
import reasoning_server as rs  # noqa: E402
import skill_docs  # noqa: E402

results: list[tuple[bool, str]] = []


def check(name: str, ok: bool, detail: str) -> None:
    results.append((ok, name))
    print(f"  [{'PASS' if ok else 'FAIL'}] {name}\n         {detail}")


def main() -> int:
    data = rs.DataIndex()
    source = rs.SourceIndex(rs.SRC)
    engine = rs.ReasoningEngine(data, source, rs.TemplateNarrator(),
                                llm=None, plan_mode="keyword")
    views = skill_docs.load()
    estate = direct_map.DirectMap(data)

    def pipeline(question: str):
        ids = engine.resolve(question)
        primitive = engine.classify(question, ids)
        kinds = {rs.node_kind(i) for i in ids}
        view = skill_docs.select(views, primitive, kinds, question)
        detail = direct_context.expand(engine, ids, view.name)
        return ids, view, detail, direct_context.build_prompt(view, detail, question)

    print("\nL3 / L4 CONTEXT GATE")
    print("=" * 74)

    # --- authoring: needs AC text and typed entity fields ---
    _ids, view, detail, prompt = pipeline(
        "Write positive and negative manual test cases for PBI-057's covenant ACs.")
    acs = [n for n in detail["neighbourhood"] if n["kind"] == "ac"]
    check("authoring detail carries every AC with its text",
          len(acs) == 4 and all(n.get("content", {}).get("text") for n in acs),
          f"{len(acs)} criteria, all with text")

    ents = detail.get("entities", {})
    check("entity schemas are targeted, not shotgunned",
          "Covenant" in ents and "Facility" in ents and len(ents) < len(engine.entity_index.entities),
          f"sent {sorted(ents)} of {len(engine.entity_index.entities)} available")

    covenant = ents.get("Covenant", {})
    check("the field detail that makes test data derivable is present",
          covenant.get("operator", {}).get("states") == ["min", "max"]
          and ents.get("Facility", {}).get("state", {}).get("states", []).count("Cancelled") == 1,
          f"Covenant.operator={covenant.get('operator', {}).get('states')} · "
          f"Facility.state includes Cancelled")

    # --- impact: needs the code snippet, not just the node ---
    _ids, view, detail, prompt = pipeline(
        "How many artifacts are impacted if I refactor waiveBreach?")
    check("impact detail fetches real source on demand",
          len(detail["code"]) == 1 and detail["code"][0]["source"],
          f"{detail['code'][0]['path']} lines {detail['code'][0]['lines']}, "
          f"{len(detail['code'][0]['source'])} chars")
    check("impact skill sends no entity schemas",
          "entities" not in detail,
          "entity types are design-facing; an impact question does not need them")

    # --- bounds hold on the worst case available ---
    worst = max((pipeline(f"trace {p['id']} end to end")[2] for p in data.pbis[:12]),
                key=lambda d: len(json.dumps(d, default=str)))
    size = len(json.dumps(worst, default=str))
    check("detail stays bounded on the widest story tried",
          len(worst["neighbourhood"]) <= direct_context.MAX_NEIGHBOURS and size < 60_000,
          f"{len(worst['neighbourhood'])} neighbours (cap {direct_context.MAX_NEIGHBOURS}), "
          f"{size:,} chars")

    # --- L4 structure ---
    check("citations are requested BEFORE the report",
          prompt.index("PART 1 -- CITATIONS") < prompt.index("PART 2 -- REPORT"),
          "a run that asked for them afterwards hit max_tokens still writing and "
          "produced none")

    blocks = direct_context.system_blocks(estate.text)
    check("the estate is a separate cached system block",
          len(blocks) == 1 and blocks[0]["cache_control"]["type"] == "ephemeral"
          and estate.text not in prompt,
          f"system block {len(blocks[0]['text']):,} chars, cache_control ephemeral; "
          "not duplicated into the user message")

    check("the governing document's rules reach the prompt",
          view.rules[:120] in prompt and view.doc.path in prompt,
          f"{len(view.rules):,} chars quoted from {view.doc.path}")

    check("the model is told not to recompute coverage",
          "PRECOMPUTED" in prompt,
          "verdicts are deterministic in the estate; recomputing them is how the "
          "number starts varying run to run")

    print("=" * 74)
    failed = [n for ok, n in results if not ok]
    print(f"  {len(results) - len(failed)}/{len(results)} passed"
          + (f"   FAILED: {'; '.join(failed)}" if failed else ""))
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
