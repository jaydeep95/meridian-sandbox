"""Direct mode -- answer from the whole estate, then check what was claimed.

    engine  = ReasoningEngine(...)          # graph mode, unchanged
    direct  = DirectAnswerer(engine, claude)
    result  = direct.ask("what breaks if I refactor waiveBreach?")

Graph mode traverses to a small answer and narrates it. Direct mode hands the
model the whole estate and verifies the relationships it asserts. Both stay:
graph mode is the answer to "does this work on our repository", direct mode is
the answer to "can it answer this question", and they run off the same resolve,
the same documents and the same data.

WHERE THE TRUST COMES FROM, since it is not the same place as in graph mode:

    graph    the FINDING is deterministic; the model only rewords it, and a
             rejected rewording falls back to the deterministic sentence
    direct   the finding is the model's; what is deterministic is the ESTATE it
             reasoned over, the precomputed coverage verdicts it was told not to
             recompute, and the check that every relationship it asserted exists

Neither is "the model is trustworthy". One constrains what may be said, the
other constrains what may be claimed.
"""

from __future__ import annotations

import time

import direct_context
import direct_map
import direct_verify
import skill_docs

# Effort per skill. Impact and authoring are reasoning; a coverage rollup is
# mostly lookup over precomputed verdicts and does not need the same depth.
# Effort is not free -- thinking tokens are output tokens, and output is what
# costs latency.
# MEASURED, not chosen. effort=high on an impact question spent 8,000 tokens on
# thinking and citations and emitted a 40-character report; effort=medium
# produced a complete 3,636-character answer in 43 s. Thinking is output, output
# is latency, and on this estate the extra depth bought nothing an answer could
# carry. Raise it per call when a question genuinely needs it.
EFFORT = {"impact_analysis": "medium", "test_automation": "high", "coverage": "medium"}

# Measured: generation runs at 55-97 tok/s and IS the latency. An earlier run
# wrote 16,000 tokens in 197 s because the ceiling allowed it. Nobody wants a
# 12,000-word answer, so the ceiling is the demo's main speed control.
# 4,000 truncated a brief impact answer; 6,000 completed it with room to spare
# (3,406 used). Headroom costs nothing when unused -- generation stops at
# end_turn, not at the ceiling.
MAX_TOKENS = 8000

# THE SECOND LEVER, and the one that does not truncate. Raising the ceiling buys
# a complete answer at a linear cost in seconds; asking for fewer sections buys
# a complete answer at no cost at all. The impact contract has eight sections and
# wanted more than 8,000 tokens to fill them -- 82 s, still cut off. These are
# the sections a demo actually turns on, and the rest are available by asking for
# the full contract.
BRIEF = {
    "impact_analysis": ("Change Summary", "Impact Map", "Regression Recommendation",
                        "Exclusions", "Confidence"),
    "coverage": ("Executive Summary", "Coverage", "Test Design", "Test Data",
                 "Confidence"),
    "test_automation": ("Automation Assessment", "New Automation", "Confidence"),
}


class DirectAnswerer:
    """L1-L7. Owns the map; everything else it borrows from the engine."""

    def __init__(self, engine, llm, views: dict | None = None) -> None:
        self.engine = engine
        self.llm = llm
        self.views = views if views is not None else skill_docs.load()
        self.map = direct_map.DirectMap(engine.data)
        self.system = direct_context.system_blocks(self.map.text)
        # Built once: the citation check is a set membership test, so the set is
        # worth keeping rather than rebuilding per question.
        self.edges = direct_verify.edge_set(engine.data)

    def ask(self, question: str, *, effort: str | None = None,
            max_tokens: int = MAX_TOKENS, brief: bool = False) -> dict:
        from reasoning_server import node_kind

        started = time.time()

        ids = self.engine.resolve(question)                                   # L1
        primitive = self.engine.classify(question, ids)
        kinds = {node_kind(i) for i in ids}
        view = skill_docs.select(self.views, primitive, kinds, question)      # L2
        if view is None:
            return {"mode": "direct", "question": question, "error": "no skill documents loaded"}

        detail = direct_context.expand(self.engine, ids, view.name)           # L3
        # A trimmed contract is the only lever that shortens an answer WITHOUT
        # truncating it. Raising max_tokens buys completeness at a linear cost in
        # seconds; asking for fewer sections costs nothing.
        sections = BRIEF.get(view.name, view.output_sections) if brief else view.output_sections
        sections = [s for s in sections if s in view.output_sections] or view.output_sections
        prompt = direct_context.build_prompt(view, detail, question, sections)  # L4

        call = self.llm.complete(self.system, prompt,                         # L5
                                 max_tokens=max_tokens,
                                 effort=effort or EFFORT.get(view.name, "high"))
        if call is None:
            return {"mode": "direct", "question": question,
                    "error": getattr(self.llm, "last_error", "no completion"),
                    "skill": view.name, "resolved": ids,
                    "elapsed_s": round(time.time() - started, 1)}

        citations, report = direct_verify.split(call["text"])                 # L6
        checked = direct_verify.verify(citations, self.engine.data, self.edges)
        arithmetic = direct_verify.check_portfolio(report, self.map.payload["portfolio"])

        return {                                                              # L7
            "mode": "direct",
            "question": question,
            "resolved": ids,
            "primitive": primitive,
            "skill": view.name,
            "skill_doc": view.doc.path,
            "output_sections": list(sections),
            "report": report,
            "citations": citations,
            "verification": {**checked, "arithmetic": arithmetic,
                             # A truncated report is a real finding: it means the
                             # ceiling cut the answer off, not that the answer
                             # ended.
                             "truncated": call["stop_reason"] == "max_tokens"},
            "usage": {k: call[k] for k in
                      ("input_tokens", "output_tokens", "cache_read", "cache_write")},
            "elapsed_s": round(time.time() - started, 1),
            "estate_digest": self.map.digest,
            # --- keys the existing chat UI already reads -------------------
            # Direct mode returns a different object from Answer.to_dict(), and
            # the console reads answer_prose / summary / plan / basis. Emitting
            # those here means the chat renders a direct answer with no UI change
            # at all, which is the difference between testing this today and
            # testing it after a frontend edit.
            "answer_prose": report,
            "summary": _headline(report, checked),
            "plan": {"primitive": primitive, "source": "direct"},
            "entities": [{"id": i, "kind": node_kind(i),
                          "title": self.engine.data.title(i)} for i in ids],
            "basis": "confirmed" if checked["ok"] and citations else "inferred",
            "confidence": ("high" if checked["ok"] and citations
                           else "medium" if checked["rate"] and checked["rate"] >= 0.8
                           else "low"),
            "narration_source": "model",
            "narration_rejected": not checked["ok"],
        }


def _headline(report: str, checked: dict) -> str:
    """One line for the chat bubble, with the verification result attached.

    The console shows `summary` above the prose. Putting the citation score there
    means a reader sees how much of the answer was checkable without opening
    anything -- which is the whole argument for direct mode being trustworthy,
    and it should not be buried in a payload nobody reads.
    """
    first = next((line.strip() for line in report.splitlines()
                  if line.strip() and len(line.strip()) > 30), report[:160].strip())
    if not checked["cited"]:
        return f"{first[:220]}  [no relationships cited]"
    return (f"{first[:220]}  [{checked['verified']}/{checked['cited']} "
            f"cited relationships verified against the graph]")
