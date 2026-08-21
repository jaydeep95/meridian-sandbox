"""L3 and L4 -- per-question detail, and the prompt it goes into.

L0 gives the model the whole estate as metadata and precomputed verdicts. That is
enough to know WHICH artifacts matter and never enough to reason about one: a
test's steps, a story's business rules, a defect's root cause and a function's
source are the bulk of the raw estate (413,566 tokens against the map's 119,816)
and are wanted one artifact at a time.

So L3 fetches depth for the few artifacts a question actually named, and L4 puts
map and detail into a prompt shaped by the governing skill document.

TWO THINGS HERE ARE LOAD-BEARING AND BOTH WERE LEARNED THE HARD WAY.

CITATIONS COME FIRST. The first end-to-end run asked for the report and then the
citations. It hit stop=max_tokens at 16,000 tokens still writing the report and
never reached them -- 0 cited, 0 verified, with the verification layer producing
nothing at all. Anything the answer must not lose goes before the part that can
run long.

THE MAP GOES IN `system`, ALONE. Prompt caching is a prefix match, so everything
before the breakpoint must be byte-identical on every call. The map is; the
policy varies by skill and the detail and question vary per call. Putting the map
in the system block by itself gives one cache entry serving every question rather
than three serving one skill each. Reading the estate before the instructions is
slightly unnatural prose order and worth roughly 10x on input cost.
"""

from __future__ import annotations

import json
import os

# A question names one or two artifacts; their neighbourhood is what gives the
# answer somewhere to go. Unbounded it is the whole graph again, so it is capped
# -- and the cap is per question, not per artifact, so naming three stories does
# not triple the payload.
MAX_FOCUS = 6
MAX_NEIGHBOURS = 30
MAX_CODE_REFS = 2
MAX_NEIGHBOUR_BODIES = 12

# CITATIONS, THINKING AND THE REPORT SHARE ONE max_tokens BUDGET, and they
# compete. An impact question at effort=high produced 36 citations, spent the
# rest of 8,000 tokens thinking, and emitted a FORTY-CHARACTER report -- billed
# and timed as a complete answer. Twelve load-bearing edges serve a reader better
# than thirty-six exhaustive ones, and leave room for the answer they support.
MAX_CITATIONS = 12

# How long the cached estate survives between questions. The API default is 5m;
# "1h" costs more to WRITE and is the right trade for a demo, where the gap
# between questions is a conversation rather than a keystroke. Set QCF_CACHE_TTL
# to "5m" for a service with steady traffic, which keeps the entry warm anyway.
CACHE_TTL = os.environ.get("QCF_CACHE_TTL", "1h")


def expand(engine, ids: list[str], skill_name: str = "") -> dict:
    """L3 -- everything worth knowing about the artifacts this question named.

    Reuses the engine's own accessors rather than reimplementing them:
    `artifact_body` already encodes the asymmetry (QA artifacts carry content,
    code nodes deliberately do not), `artifact_history` already surfaces change
    entries, and `code_source_ref` already fetches a snippet on demand.
    """
    from reasoning_server import node_kind      # local: avoids a circular import

    focus, seen = [], set()
    for node_id in ids[:MAX_FOCUS]:
        entity = engine.entity_of(node_id)
        seen.add(node_id)
        focus.append({"id": node_id, "kind": entity.kind, "title": entity.title,
                      "fields": entity.key_fields, "content": entity.body,
                      "history": entity.history})

    # One hop out, with bodies for the nearest few. A neighbour's identity is
    # usually enough -- its body matters only when the answer will talk about it,
    # and the nearest ones are the ones it will talk about.
    neighbourhood, bodies_spent = [], 0
    for node_id in ids[:MAX_FOCUS]:
        for other, edge, direction in engine.data.neighbours(node_id):
            if other in seen or len(neighbourhood) >= MAX_NEIGHBOURS:
                continue
            seen.add(other)
            row = {"id": other, "kind": node_kind(other), "rel": edge["rel"],
                   "direction": direction, "status": edge.get("status"),
                   "confidence": edge.get("confidence"),
                   "title": engine.data.title(other)}
            if bodies_spent < MAX_NEIGHBOUR_BODIES:
                body = engine.artifact_body(other)
                if body:
                    row["content"] = body
                    bodies_spent += 1
            neighbourhood.append(row)

    code = []
    for node_id in ids:
        if len(code) >= MAX_CODE_REFS:
            break
        ref = engine.code_source_ref(node_id)
        if ref:
            code.append({"path": ref.path, "symbol": ref.symbol,
                         "lines": ref.lines, "source": ref.snippet})

    detail = {"focus": focus, "neighbourhood": neighbourhood, "code": code}

    # Typed entity fields are what make test data derivable rather than invented
    # -- Covenant.operator is min|max, Facility.state has six values including
    # Cancelled. Only the design-facing skills need them, and only the entities
    # the question is actually about: shipping all eleven schemas cost 12,663
    # chars where two were wanted. EntityIndex.find matches names appearing in
    # the artifact text, which is the relevance signal already available.
    if skill_name in ("coverage", "test_automation"):
        text = " ".join(str(v) for row in focus
                        for v in (row["title"], json.dumps(row["content"], default=str)))
        named = [x["name"] for x in engine.entity_index.find(text)]
        wanted = named or list(engine.entity_index.entities)   # nothing matched: send all
        detail["entities"] = {
            name: {field: {"type": spec["type"], "states": spec["states"],
                           "numeric": spec["numeric"], "nullable": spec["nullable"]}
                   for field, spec in engine.entity_index.entities[name]["fields"].items()}
            for name in wanted}

    return detail


# WHY THIS EXISTS. Asked for "at least 1 positive, 1 negative and 1 edge case per
# AC", the engine returned cases that were all variations of the happy path. The
# model was not ignoring the question -- the answer contract it was handed had
# nowhere to PUT the answer: qa_lead.md's Recommended Tests table is
# ID|Scenario|Technique|AC|Risk|Priority, with no column for the type. A shape
# with no slot for a distinction will not produce the distinction.
#
# Rather than rewrite the team's authored policy document, the contract is
# extended here, and only when test design is actually being asked for. Each type
# is tied to evidence already in the L3 payload -- AC `kind`, the story's
# negative_scenarios, typed entity fields -- so a typed case stays derived rather
# than invented, which is the whole premise of the estate.
TEST_DESIGN_SHAPE = """
TEST DESIGN -- CASE TYPES. Recommended Tests must be TYPED, and the type must be
visible: add a Type column holding exactly one of positive, negative, or edge.
- positive: the criterion met on its stated path.
- negative: the criterion violated and correctly refused. The story's
  negative_scenarios are the authored ones; an AC of kind business_rule implies
  the rule broken; a permission or state guard implies the disallowed actor or state.
- edge: a value at or just across a limit. An AC of kind boundary names the limit;
  the typed entity fields in DETAIL give ranges, permitted states and nullability.
Cover EVERY acceptance criterion, and give each at least one positive, one
negative and one edge case. Where the DETAIL genuinely will not support a type
for a criterion, name that criterion and say what is missing -- do not silently
drop it, and do not pad with a reworded duplicate of another case.
"""


PREAMBLE = """You are an AI {label} for a software QA team.

THE QUESTION YOU ARE ANSWERING:
{question}

Read that first and answer THAT. Everything below tells you how to think and how
to lay the answer out; none of it replaces what was actually asked. Where the
question asks for something specific -- a particular set of cases, a shape, a
count, a level of detail -- the question WINS over the default layout.

POLICY -- quoted from {doc}, your team's authored {label} skill. Follow it.
{rules}

ANSWER IN TWO PARTS, IN THIS ORDER.

PART 1 -- CITATIONS. One json array, nothing before it, AT MOST {max_citations}
entries -- the relationships your main findings actually rest on, not every edge
you looked at:
[{{"claim":"<short factual claim>","edge":"<A> --<rel>--> <B>"}}, ...]
Every edge must be one that exists in the data. If you assert no relationships,
write [].
<rel> MUST be one of the names in ESTATE._relations.types. Field names in the
estate are for reading, not relation names -- defects list their stories under
"stories", but the relation is raised_against.

PART 2 -- REPORT. These sections, in this order, each name on its own line.
Omit a section entirely when the data does not support it.
{sections}

The sections are the DEFAULT shape. If the question asked for a specific one --
"one positive, one negative and one edge case per acceptance criterion", "a
one-paragraph summary", "a table of X" -- deliver exactly that inside the
relevant section, and do not flatten it back into the default.

CONSTRAINTS
- Use ONLY the ESTATE and DETAIL given. Invent nothing.
- Never assert a relationship the data does not contain.
- Coverage verdicts are PRECOMPUTED in the estate. Read them; do not recompute.
- Where the data is insufficient for a section, write exactly: Insufficient context.
- Be concise. Tables and short lines, not paragraphs of prose.
- Plain text. No markdown headers, no bullets, no numbered lists.

DETAIL for the artifacts this question names:
{detail}

QUESTION: {question}
"""


def build_prompt(view, detail: dict, question: str,
                 sections: tuple | list | None = None,
                 max_citations: int = MAX_CITATIONS) -> str:
    """L4 -- the user message. The estate is NOT here; it is the cached system.

    `sections` overrides the document's full contract so a demo can ask for the
    five sections that matter and get a COMPLETE answer rather than a truncated
    one. `max_citations` caps the other claim on the same budget.
    """
    wanted = list(sections if sections else view.output_sections)
    laid_out = "\n".join(wanted)
    if any(s.lower() == "test design" for s in wanted):
        laid_out += "\n" + TEST_DESIGN_SHAPE
    return PREAMBLE.format(
        label=view.label, doc=view.doc.path, rules=view.rules,
        sections=laid_out,
        max_citations=max_citations,
        detail=json.dumps(detail, separators=(",", ":"), default=str),
        question=question)


def system_blocks(map_text: str, ttl: str = CACHE_TTL) -> list[dict]:
    """The estate as a cached system block.

    `cache_control` marks the prefix; the map is byte-identical on every call so
    the whole thing is a cache hit from the second question onward. Anything
    varying must stay out of this block -- a timestamp here would not fail, it
    would silently cost ten times as much.

    TTL MATTERS MORE IN A DEMO THAN IN A SERVICE. The default ephemeral window is
    five minutes, which is fine for a user asking questions back to back and
    wrong for a room: one discussion between questions and the next one pays the
    full cold write again, slower and dearer, at the least convenient moment.
    An hour covers a session. A long-running service can keep the default, since
    a steady question rate keeps the entry warm on its own.
    """
    block = {"type": "text",
             "text": "ESTATE -- the full QA context for this product.\n" + map_text,
             "cache_control": {"type": "ephemeral"}}
    if ttl and ttl != "5m":
        block["cache_control"]["ttl"] = ttl
    return [block]
