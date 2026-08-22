"""The Fix flow behind the Coverage screen: why a story is uncovered, then a
design for the tests that would cover it.

TWO STAGES, DELIBERATELY SPLIT ON COST.

  evidence()  is pure graph. Which acceptance criteria have a verifying test,
              which are held up by a stale edge, what defects have been raised,
              which quality flags the requirement carries. It is deterministic,
              instant and free, so clicking Fix is never a bill and never a wait.

  design()    is one LLM call for the WHOLE story, not one per criterion. Five
              criteria used to mean five calls, five caches, five chances to
              contradict each other on the same facts, and five times the money.

The split matters for a demo as much as for a budget: the first click always
works, even with no Claude client, and the expensive step happens only when
someone explicitly asks for test cases.

WHY THE VERDICT IS NOT ASKED OF THE MODEL. Coverage is computed by
coverage_model and passed IN. Letting the model decide what "covered" means is
how three implementations of it came to disagree in the first place; here it
reports the design, and the graph reports the facts.
"""
from __future__ import annotations

import json

from pathlib import Path

import coverage_model

# One call carries the whole story, so the ceiling has to hold every criterion's
# cases at once. Three typed cases across six criteria is eighteen rows plus
# their data and approach -- 6000 truncated it mid-table.
ROOT = Path(__file__).resolve().parent
MAX_TOKENS = 12000
MAX_ACS = 8


def evidence(engine, story_id: str) -> dict:
    """Stage 1 -- why this story reads as it does. Graph only, no model, no cost."""
    data = engine.data
    record = data.records.get(story_id) or {}
    acs = record.get("acceptance_criteria") or []
    story = coverage_model.story_verdict(data, story_id)

    rows = []
    for ac in acs[:MAX_ACS]:
        verdict = coverage_model.ac_verdict(data, ac["id"])
        # The distinction that matters to a QA lead is not covered/uncovered but
        # WHY: no test at all is a gap to fill, a stale link is a test that
        # exists and can no longer be trusted, and they need different work.
        if verdict["verdict"] == coverage_model.COVERED:
            note = "Verified by " + ", ".join(verdict["by"]) + "."
            warn = False
        elif verdict["verdict"] == coverage_model.STALE_ONLY:
            note = ("Linked to " + ", ".join(verdict["stale_by"])
                    + ", but that link is stale or below confidence -- the test may "
                      "still assert the criterion's previous wording.")
            warn = True
        else:
            note = "No verifying test is linked to this criterion."
            warn = False
        rows.append({"id": ac["id"], "text": ac.get("text", ""), "kind": ac.get("kind", ""),
                     "verdict": verdict["verdict"], "by": verdict["by"],
                     "stale_by": verdict["stale_by"], "note": note, "warn": warn})

    defects = [other for other, edge, _d in data.neighbours(story_id, direction="in")
               if edge["rel"] == "raised_against"]
    flags = record.get("quality_flags") or []

    covered = sum(1 for r in rows if r["verdict"] == coverage_model.COVERED)
    if not acs:
        reason = (f"{story_id} has NO acceptance criteria, so coverage cannot be "
                  "established at all. Nothing can be verified until the criteria exist.")
    elif covered == len(rows):
        reason = f"All {len(rows)} acceptance criteria are verified by an active test."
    else:
        stale = sum(1 for r in rows if r["verdict"] == coverage_model.STALE_ONLY)
        parts = [f"{covered} of {len(rows)} acceptance criteria are verified by an active test"]
        if stale:
            parts.append(f"{stale} {'relies' if stale == 1 else 'rely'} only on a stale link")
        reason = "; ".join(parts) + "."
    if flags:
        reason += f" The requirement itself is flagged: {', '.join(flags)}."
    if defects:
        reason += f" {len(defects)} defect(s) have been raised against it: {', '.join(defects)}."

    return {"story": story_id, "title": data.title(story_id),
            "verdict": story["rollup"], "reason": reason,
            "acs": rows, "defects": defects, "quality_flags": flags,
            "business_rules": record.get("business_rules") or [],
            "negative_scenarios": record.get("negative_scenarios") or [],
            "preconditions": record.get("preconditions") or [],
            "priority": record.get("priority"), "module": record.get("module"),
            "criticality": record.get("business_criticality")}



# A small, cheap call: four short verdicts, not a report. It runs at Fix time
# because that is the moment the answer is worth something.
FEASIBILITY_TOKENS = 2000

FEASIBILITY_PROMPT = """Decide, for each acceptance criterion, whether the
behaviour it describes is IMPLEMENTED in this application's UI today.

STORY {story} -- {title}

ACCEPTANCE CRITERIA
{acs}

THE ROUTES THAT WOULD CARRY THIS BEHAVIOUR
{routes}

THE COMPONENT SOURCE that renders those routes. This is the whole truth about
what the UI does and does not contain -- judge only from it:
{components}

Return ONE json object and nothing else:
{{"acs":[{{"id":"<criterion id>","state":"built|partial|not_built",
  "missing":"<if not fully built, the controls or screens that do not exist,
  named concretely. Empty when built.>"}}]}}

RULES
- built      the components render every control this criterion needs, so a
             test could drive and assert it today.
- partial    some of it is there. Say which part is not.
- not_built  the components render nothing that could satisfy it. Say what is
             absent -- "no covenant definition form; no operator, threshold or
             frequency input exists on this route".
- Judge the UI ONLY. A rule enforced in the API but with no screen is not_built.
- Do not guess from the criterion's wording. If a control is not in the source
  above, it does not exist.
"""


def implementability(engine, client, ev: dict) -> dict:
    """Which criteria the UI can actually satisfy today. One call, four verdicts.

    WHY THIS RUNS BEFORE ANYTHING IS DESIGNED. Without it the flow spent 33
    seconds designing, 70 generating and nearly six minutes executing twelve
    tests, only to report that the feature behind all twelve does not exist. A
    QA lead needed that sentence at the first click, not after the work.

    It stays cheap on purpose: four short verdicts, no prose, no report. The
    expensive stages then run only for criteria that can actually be tested.
    """
    import automation                      # local: avoids a circular import

    record = engine.data.records.get(ev["story"]) or {}
    surface = automation.surfaces_for(ev, record, engine.data)
    components = surface.get("components") or []
    if not components:
        # Nothing resolved, so nothing can be claimed either way. Silence beats
        # a confident 'not built' about a surface we simply failed to find.
        return {"checked": False,
                "reason": "no component source resolved for this story"}

    prompt = FEASIBILITY_PROMPT.format(
        story=ev["story"], title=ev["title"],
        acs="\n".join(f'- {a["id"]} ({a["kind"] or "unspecified"}) {a["text"]}'
                      for a in ev["acs"]),
        routes=", ".join(surface["routes"]) or "none matched",
        components="\n\n".join(f"--- {c['path']} ---\n{c['source']}"
                                for c in components))

    raw = client.generate(prompt, num_predict=FEASIBILITY_TOKENS, timeout=300.0)
    if raw is None:
        return {"checked": False, "reason": f"no completion ({client.last_error})"}
    body = raw[raw.find("{"): raw.rfind("}") + 1]
    try:
        rows = json.loads(body).get("acs", [])
    except json.JSONDecodeError as exc:
        return {"checked": False, "reason": f"model did not return json: {exc}"}

    valid = {a["id"] for a in ev["acs"]}
    verdicts = {}
    for row in rows:
        if row.get("id") not in valid:
            continue
        state = str(row.get("state", "")).lower()
        verdicts[row["id"]] = {
            "state": state if state in ("built", "partial", "not_built") else "partial",
            "missing": str(row.get("missing") or "")}
    return {"checked": True, "verdicts": verdicts,
            "routes": surface["routes"],
            "components": [c["path"] for c in components]}

def techniques() -> list[str]:
    """The test-design techniques the QA Lead skill document defines.

    Read from skills/qa_lead.md rather than listed here, because the document
    is the authored policy: a team that adds Risk-Based Testing to their skill
    should see it offered without anyone editing Python. The section is a run
    of #### headings between "Test Design Techniques" and the next ###.
    """
    doc = ROOT / "skills" / "qa_lead.md"
    if not doc.is_file():
        return []
    found, inside = [], False
    for line in doc.read_text(encoding="utf-8").splitlines():
        if line.startswith("#### "):
            name = line[5:].strip()
            # The output-contract section reuses #### for table headings;
            # techniques are the ones that are not those.
            if name not in ("Techniques Considered", "Recommended Tests"):
                found.append(name)
                inside = True
        elif inside and line.startswith("### "):
            break
    return found

PROMPT = """You are a QA lead designing test cases for one user story.

STORY {story} -- {title}
{description}

PRECONDITIONS: {preconditions}
BUSINESS RULES: {rules}
AUTHORED NEGATIVE SCENARIOS: {negatives}

ACCEPTANCE CRITERIA, with the coverage verdict already computed from the graph.
Design cases for EVERY criterion listed, including ones already covered -- for
those, design what is MISSING rather than repeating the existing test.
{acs}

TYPED ENTITY FIELDS -- the real schema. Use these for boundary and invalid
values instead of inventing any:
{entities}

Return ONE json object and nothing else:
{{"cases":[{{"ac":"<criterion id>","type":"positive|negative|edge",
  "title":"<one line, what it proves>",
  "technique":"<one of the TECHNIQUES listed below>",
  "data":"<the concrete input values this case runs with>",
  "approach":"<how it is driven: UI, API, or both, and anything that must be mocked>",
  "steps":["Given ...","When ...","Then ..."]}}]}}

TECHNIQUES -- `technique` MUST be exactly one of these, taken from the team's
own QA Lead skill document. Pick the one that actually justifies the case:
{techniques}

RULES
- At least one positive, one negative and one edge case per criterion.
- technique must name WHY the case exists, not how it runs. A value at a
  limit is Boundary Value Analysis; one representative per valid/invalid
  class is Equivalence Partitioning; a combination of independent inputs is
  Pairwise / Combinatorial Testing or Permutation & Combination; a rule
  matrix is Decision Table Testing; a lifecycle move is State Transition
  Testing.
- positive: the criterion met on its stated path.
- negative: the criterion violated and correctly refused. Prefer the authored
  negative scenarios where they apply; a criterion of kind business_rule implies
  the rule broken; a state or permission guard implies the disallowed one.
- edge: a value AT or just across a limit. A criterion of kind boundary names
  the limit; the entity fields give ranges, permitted states and nullability.
- `data` must contain actual values, not a description of values.
- Invent no field, state or rule that is not given above.
- steps: exactly three entries, Given / When / Then.
"""


def design(engine, client, ev: dict, max_tokens: int = MAX_TOKENS) -> dict:
    """Stage 2 -- every case for every criterion, in ONE call."""
    record = engine.data.records.get(ev["story"]) or {}

    acs_text = "\n".join(
        f'- {a["id"]} (kind: {a["kind"] or "unspecified"}; coverage: {a["verdict"]}) {a["text"]}'
        for a in ev["acs"])

    text = " ".join([ev["title"], record.get("description", ""),
                     " ".join(a["text"] for a in ev["acs"])])
    named = [x["name"] for x in engine.entity_index.find(text)]
    entities = {name: {f: {"type": s["type"], "states": s["states"],
                           "numeric": s["numeric"], "nullable": s["nullable"]}
                       for f, s in engine.entity_index.entities[name]["fields"].items()}
                for name in (named or [])}

    prompt = PROMPT.format(
        story=ev["story"], title=ev["title"],
        description=record.get("description", ""),
        preconditions="; ".join(ev["preconditions"]) or "none recorded",
        rules="; ".join(ev["business_rules"]) or "none recorded",
        negatives="; ".join(ev["negative_scenarios"]) or "none recorded",
        acs=acs_text,
        techniques="\n".join(f"  - {x}" for x in techniques()),
        entities=json.dumps(entities, separators=(",", ":")) if entities
                 else "none matched this story")

    raw = client.generate(prompt, num_predict=max_tokens, timeout=600.0)
    if raw is None:
        return {"error": f"no completion ({client.last_error})", "cases": []}

    body = raw[raw.find("{"): raw.rfind("}") + 1]
    try:
        cases = json.loads(body).get("cases", [])
    except json.JSONDecodeError as exc:
        return {"error": f"model did not return json: {exc}", "cases": [], "raw": raw[:400]}

    # A case pinned to a criterion that does not exist is worse than a missing
    # one: it would render under a heading it has nothing to do with.
    valid = {a["id"] for a in ev["acs"]}
    kept, dropped = [], []
    for index, case in enumerate(cases, 1):
        if case.get("ac") not in valid:
            dropped.append(case.get("ac"))
            continue
        kind = str(case.get("type", "")).lower()
        case["type"] = kind if kind in ("positive", "negative", "edge") else "positive"
        case["id"] = f"{ev['story'].replace('PBI', 'TC')}-{index:02d}"
        case["steps"] = [str(s) for s in (case.get("steps") or [])][:3]
        allowed = techniques()
        if case.get("technique") not in allowed:
            # A technique outside the document is not a technique; the column
            # exists to say which authored method justified the case.
            case["technique"] = ""
        kept.append(case)

    missing = sorted(valid - {c["ac"] for c in kept})
    return {"cases": kept, "dropped": dropped, "uncovered_by_design": missing,
            "prompt_chars": len(prompt)}
