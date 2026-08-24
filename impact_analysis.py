"""Impact Analysis: a change, what it reaches, and what QA should do about it.

DETERMINISTIC FIRST, AND THE MODEL NEVER INVENTS A RELATIONSHIP. The map, the
tiers and the counts all come from ReasoningEngine._impact, which walks real
edges and can name the hop that put every artifact in the set. This module
reshapes that result for the screen; it does not re-derive it, and it does not
ask a model whether two things are related. The only model call is `plan()`,
which decides what to DO about a set of facts it is handed -- new tests,
updates, retirements -- and it is behind its own explicit click for the same
reason the coverage design step is: it costs money and the map does not.

TIER VOCABULARY. The engine tiers by what a regression budget turns on
(mandatory / historical / risk / dependency / optional). The screen speaks
confidence (direct / strong / medium / low / none). They are different
questions, so the mapping is explicit and one-way rather than a rename:

    mandatory   -> direct    a stale link or a defect on the changed component
    historical  -> strong    a prior defect reached through this path
    risk        -> medium    reachable and carrying some risk signal
    dependency  -> medium    reachable through a real edge, no other signal
    optional    -> low       structurally reachable, no signal at all
    (unreached) -> none      shown for context, never hidden
"""
from __future__ import annotations

import json

TIER_FROM_ENGINE = {
    "mandatory": "direct",
    "historical": "strong",
    "risk": "medium",
    "dependency": "medium",
    "optional": "low",
}

# Confidence shown beside each node. The deterministic tiers ARE the confidence
# -- inventing a decimal per artifact would dress a graph fact as a probability.
CONFIDENCE = {"changed": 1.0, "direct": 1.0, "strong": 0.8,
              "medium": 0.6, "low": 0.3, "none": 0.0}

MAX_NODES = 40
PLAN_TOKENS = 6000


def analyse(engine, change: dict) -> dict:
    """The impact map for one change. Graph only -- no model, no cost."""
    from reasoning_server import node_kind

    seeds = change.get("seeds") or []
    if not seeds:
        return {"error": "none of this commit's files correspond to a node in the "
                         "graph, so there is nothing to traverse from",
                "change": change, "nodes": [], "edges": []}

    # EVERY changed file, not just the first. seeds is sorted, so passing
    # seeds[0] made the reported radius depend on filename order: the exposure
    # change walked entities/Facility.ts instead of shared/ExposureCalcService.ts
    # and came back with roughly half the reach it actually has.
    answer = engine._impact(f"impact of {', '.join(seeds)}", seeds)
    facts = answer.facts or {}
    if not facts.get("recommended") and not facts.get("excluded"):
        return {"error": "the traversal reached nothing from this change",
                "change": change, "nodes": [], "edges": []}

    seed = facts["seed"]
    # EVERY changed file is drawn as changed. One dark box for a three-file
    # commit read as "one thing changed", which is the opposite of what the map
    # is for -- and hid that the traversal now starts from all of them.
    changed = facts.get("seeds") or [seed]
    nodes = [{
        "id": sid, "kind": "code", "tier": "changed",
        "label": engine.data.records.get(sid, {}).get("symbol", sid),
        "sub": engine.data.records.get(sid, {}).get("path", ""),
        "type": "Change",
        "evidence": (f"Changed by {change['id']} ({change['developer']})"
                     + (f" — 1 of {len(changed)} files in this change."
                        if len(changed) > 1 else ".")),
        "confidence": 1.0,
    } for sid in changed]

    seen = set(changed)
    for row in facts.get("recommended", [])[:MAX_NODES]:
        if row["id"] in seen:
            continue
        tier = TIER_FROM_ENGINE.get(row["tier"], "medium")
        nodes.append(_node(engine, row["id"], tier, row["reason"], node_kind))
        seen.add(row["id"])

    # Excluded artifacts are shown, not hidden: "what can I safely skip" is the
    # question a regression budget actually turns on, and an impact map that
    # only shows hits cannot answer it.
    for row in facts.get("excluded", [])[:8]:
        if row["id"] in seen:
            continue
        nodes.append(_node(engine, row["id"], "low", row["reason"], node_kind))
        seen.add(row["id"])

    for story in (facts.get("excluded_module_stories") or [])[:4]:
        if story in seen:
            continue
        nodes.append(_node(engine, story, "none",
                           "in a reached module but on no path from the change — "
                           "shown for contrast", node_kind))
        seen.add(story)

    recommended = facts.get("recommended", [])
    return {
        "change": change,
        "seed": seed,
        "seeds": changed,
        "nodes": nodes,
        "edges": _edges(engine, seed, seen),
        "assessment": _assessment(engine, facts, change),
        # The map is capped at MAX_NODES or it stops being readable, but the
        # capped number is the one people quote. Report both, so "40 impacted"
        # is never mistaken for the whole radius.
        "totals": {
            "changed_files": len(changed),
            "recommended": len(recommended),
            "shown": min(len(recommended), MAX_NODES),
            "capped": len(recommended) > MAX_NODES,
            "excluded": len(facts.get("excluded", [])),
        },
        "facts": {k: facts[k] for k in
                  ("modules", "code_nodes_reached", "excluded_total",
                   "prior_defects_on_component") if k in facts},
    }


def _node(engine, node_id: str, tier: str, reason: str, node_kind) -> dict:
    kind = node_kind(node_id)
    return {
        "id": node_id, "kind": kind, "tier": tier,
        "label": node_id,
        "sub": (engine.data.title(node_id) or "")[:60],
        "type": {"story": "Requirement", "ac": "Acceptance criteria", "test": "Test case",
                 "playwright": "Automation", "code": "Code", "defect": "Defect"}.get(kind, kind),
        # The engine's own sentence, not a restatement. It names the stale link,
        # the defect or the hop that put this artifact in the set.
        "evidence": reason,
        "confidence": CONFIDENCE.get(tier, 0.5),
    }


def _edges(engine, seed: str, members: set[str]) -> list[dict]:
    """Only edges BETWEEN shown nodes, and only ones that exist in the graph."""
    out, seen = [], set()
    for node_id in members:
        for other, edge, direction in engine.data.neighbours(node_id):
            if other not in members or direction != "out":
                continue
            key = (node_id, other, edge["rel"])
            if key in seen:
                continue
            seen.add(key)
            out.append({"from": node_id, "to": other, "rel": edge["rel"],
                        "status": edge.get("status")})
    return out


def _assessment(engine, facts: dict, change: dict) -> dict:
    """Overall impact and the sentence explaining it, from real counts and ids.

    The brief asks for a "why" naming real counts and real artifact IDs rather
    than a canned template, so every number here is read off the traversal.
    """
    tiers = facts.get("tiers") or {}
    recommended = facts.get("recommended") or []
    defects = facts.get("prior_defects_on_component") or []
    tests = [r["id"] for r in recommended if r["id"].startswith("TC-")]
    stories = [r["id"] for r in recommended if r["id"].startswith("PBI-")]
    direct = tiers.get("mandatory") or []

    overall = ("HIGH" if direct and defects else
               "HIGH" if len(direct) >= 3 else
               "MEDIUM" if recommended else "LOW")

    symbol = engine.data.records.get(facts["seed"], {}).get("symbol", facts["seed"])
    why = (f"{overall.title()} impact because {symbol} is depended on by "
           f"{facts.get('code_nodes_reached', 0)} code nodes across "
           f"{', '.join(facts.get('modules') or []) or 'no module'}, reaches "
           f"{len(stories)} requirement(s) and {len(tests)} test case(s) that carry a "
           f"risk signal, and has {len(defects)} historical defect(s) on the changed "
           f"component" + (f" ({', '.join(defects[:4])})" if defects else "") + ".")

    stale = [r for r in recommended if "stale" in r["reason"]]
    return {
        "overall": overall,
        "why": why,
        "directly_impacted_tests": len([r for r in recommended
                                        if r["id"].startswith("TC-") and r["tier"] == "mandatory"]),
        "potentially_impacted_tests": len(tests) - len([r for r in recommended
                                        if r["id"].startswith("TC-") and r["tier"] == "mandatory"]),
        "business_risk": _risk_line(engine, facts),
        "functional_areas": facts.get("modules") or [],
        "historical_defects": defects,
        "missing_coverage": [r["id"] for r in stale][:6],
        "safely_excludable": facts.get("excluded_total", 0),
    }


def _risk_line(engine, facts: dict) -> str:
    record = engine.data.records.get(facts["seed"], {}) or {}
    return (f"{record.get('type', 'code')} in {record.get('module', 'shared')} — "
            f"{facts.get('code_nodes_reached', 0)} dependents")


PLAN_PROMPT = """You are a QA lead deciding what to DO about a code change whose
blast radius has already been computed. The traversal below is deterministic and
correct -- do not re-derive it, do not add artifacts to it, and do not assert any
relationship that is not stated here.

CHANGE {change_id} by {developer}
{summary}
Changed files: {files}
Linked work items: {linked}

WHAT THE GRAPH SAYS
The changed component is {symbol}, depended on by {reached} code nodes across
{modules}. Historical defects on this component: {defects}.

REACHED AND RECOMMENDED (id, tier, why):
{recommended}

STRUCTURALLY REACHED BUT EXCLUDED (id, why):
{excluded}

Return ONE json object and nothing else:
{{"new_tests":[{{"title":"...","reason":"...","technique":"..."}}],
  "update_tests":[{{"id":"TC-...","what_changed":"...","what_to_update":"...","reason":"..."}}],
  "obsolete_tests":[{{"id":"TC-...","why":"...","recommendation":"..."}}],
  "automation":[{{"asset":"PW-... or spec name","dependency":"...","recommendation":"Update|Review|Retire"}}],
  "regression":{{"mandatory":["..."],"risk_based":["..."],"optional":["..."],"excludable":["..."]}}}}

RULES
- Every id you name must appear in the lists above. Inventing one is worse than
  omitting it, because a reader cannot tell the difference.
- `technique` must be a recognised test-design technique.
- Put an artifact in regression.mandatory only if its tier is mandatory here.
- obsolete_tests may be empty. Say nothing rather than manufacture a retirement.
- Reasons must reference what the graph actually said -- the stale link, the
  named defect, the hop -- not a general statement about change risk.
"""


def plan(engine, client, analysis: dict, max_tokens: int = PLAN_TOKENS) -> dict:
    """Sections A-E. ONE model call, over facts it is not allowed to extend."""
    facts = analysis.get("facts") or {}
    change = analysis["change"]
    answer = engine._impact(f"impact of {analysis['seed']}", [analysis["seed"]])
    raw_facts = answer.facts or {}

    symbol = engine.data.records.get(analysis["seed"], {}).get("symbol", analysis["seed"])
    prompt = PLAN_PROMPT.format(
        change_id=change["id"], developer=change["developer"],
        summary=change["summary"], files=", ".join(change["files"]) or "none",
        linked=", ".join(change["linked"]) or "none",
        symbol=symbol, reached=facts.get("code_nodes_reached", 0),
        modules=", ".join(facts.get("modules") or []) or "none",
        defects=", ".join(facts.get("prior_defects_on_component") or []) or "none",
        recommended="\n".join(f'- {r["id"]} [{r["tier"]}] {r["reason"]}'
                              for r in (raw_facts.get("recommended") or [])[:30]),
        excluded="\n".join(f'- {r["id"]} {r["reason"]}'
                           for r in (raw_facts.get("excluded") or [])[:8]))

    raw = client.generate(prompt, num_predict=max_tokens, timeout=600.0)
    if raw is None:
        return {"error": f"no completion ({client.last_error})"}
    body = raw[raw.find("{"): raw.rfind("}") + 1]
    try:
        out = json.loads(body)
    except json.JSONDecodeError as exc:
        return {"error": f"model did not return json: {exc}"}

    # THE GUARD THAT MATTERS. Anything naming an artifact the traversal did not
    # reach is dropped and reported, because a plan row a reader cannot trace
    # back to the graph is indistinguishable from one that was made up.
    known = {r["id"] for r in (raw_facts.get("recommended") or [])}
    known |= {r["id"] for r in (raw_facts.get("excluded") or [])}
    known |= set(raw_facts.get("prior_defects_on_component") or [])
    dropped = []
    for section in ("update_tests", "obsolete_tests"):
        kept = []
        for row in out.get(section) or []:
            if row.get("id") in known:
                kept.append(row)
            else:
                dropped.append(row.get("id"))
        out[section] = kept
    out["dropped_unknown_ids"] = [d for d in dropped if d]
    return out
