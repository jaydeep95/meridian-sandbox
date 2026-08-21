"""Skill registry for the Meridian reasoning engine.

A SKILL is one self-describing capability. It owns everything the engine needs to
know about itself: what it is called, what it accepts, how the planner should
recognise it, the examples that teach a model to pick it, and which handler runs
it. Adding a capability is one entry here -- nothing else in the service changes.

Before this file, registering a capability meant six coordinated edits (the
primitive table, the intent->primitive map, the keyword list, the prompt's
primitive list, the prompt's examples, and the dispatch chain). Every one of
those is now DERIVED from this registry.

THE CONSTRAINT THAT MAKES SKILLS SAFE
A skill is a query, not an escape hatch. It names a handler on ReasoningEngine;
it cannot open files, reach data/ground_truth, or write into the answer prose. It
returns an Answer whose facts came from the graph, and the narration guard checks
that answer exactly as it checks every other. A skill widens the vocabulary; it
never widens what the engine is allowed to assert.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

# Enum vocabularies shared across skills. The planner validates against these, so
# a value outside the list is dropped rather than passed through.
ENUMS = {
    "gap": ["no_ac", "no_test", "partial_ac", "orphan_test", "no_automation"],
    "direction": ["down", "up", "both"],
    "problem": ["obsolete", "duplicate", "broken", "flaky", "any"],
    "kind": ["story", "ac", "test", "playwright", "code", "defect"],
    "category": ["application", "automation", "environment", "data", "any"],
}

# Filters every skill accepts, applied to whatever id set it produces.
SHARED_FILTERS = {"module": "str", "priority": "str", "criticality": "str",
                  "test_type": "str", "status": "str", "health": "str", "limit": "int"}


@dataclass(frozen=True)
class Skill:
    """One capability. See module docstring for the constraint on `handler`."""

    name: str
    domain: str                     # groups skills by the screen/question family
    description: str                # one line; shown in /health, used for selection
    handler: str                    # ReasoningEngine method name
    prompt_params: str = ""         # how the params read in the planner prompt
    params: dict = field(default_factory=dict)
    entity_kinds: tuple = ()        # kinds this skill can point at; () = any/none
    keywords: tuple = ()            # no-LLM routing; earlier skills win ties
    defaults: dict = field(default_factory=dict)   # params the keyword path assumes
    examples: tuple = ()            # ((question, plan_dict), ...) few-shot
    takes: str = "params"           # "params" (new-style) | "ids" (legacy handler)
    feeds_screen: str = ""          # QA console screen this answers for


# ===========================================================================
# COVERAGE -- what is tested, what is not, and what should be written
# ===========================================================================

COVERAGE = [
    Skill(
        name="coverage_gaps", domain="coverage",
        description="Stories or tests with a coverage hole, by gap type.",
        handler="_p_coverage_gaps",
        prompt_params="gap=no_ac|no_test|partial_ac|orphan_test|no_automation",
        params={"gap": "enum:gap"},
        keywords=("coverage", "covered", "uncovered", "untested", "gap", "tested by",
                  "which tests", "no automation"),
        defaults={"gap": "no_test"},
        examples=(
            ("which requirements have no test at all?",
             {"primitive": "coverage_gaps", "params": {"gap": "no_test"}, "then": None,
              "why": "portfolio uncovered stories"}),
            ("critical stories in M2 that nobody tests",
             {"primitive": "coverage_gaps", "params": {"gap": "no_test"},
              "then": {"primitive": "filter_entities", "params": {"module": "M2", "criticality": "critical"}},
              "why": "uncovered then narrowed"}),
        ),
        feeds_screen="qa-coverage.html",
    ),
    Skill(
        name="propose_tests", domain="coverage",
        description="Acceptance criteria with no test, plus a draft Given/When/Then for each.",
        handler="_p_propose_tests",
        prompt_params="entity_ref            (acceptance criteria that have no test)",
        params={"entity_ref": "ref"},
        entity_kinds=("story", "ac"),
        # must outrank coverage_gaps, which already claims "which tests"
        keywords=("suggest test", "suggest new test", "suggest a test", "propose test",
                  "new test case", "new testcase", "which tests should", "what tests should",
                  "write test case", "draft test", "recommend test"),
        examples=(
            ("suggest new test cases for PBI-050",
             {"primitive": "propose_tests", "params": {"entity_ref": 0}, "then": None,
              "why": "uncovered ACs need tests"}),
        ),
        feeds_screen="qa-automation.html",
    ),
    Skill(
        name="automation_design", domain="automation",
        description="How to automate an existing test case: reusable page objects, "
                    "selectors, routes, data and the prior defects to assert against.",
        handler="_p_automation_design",
        prompt_params="entity_ref            (a test case to be automated)",
        params={"entity_ref": "ref"},
        entity_kinds=("test", "story", "ac"),
        # "automated" must not fall to automation_health (retire/flaky/broken) or
        # to describe, which is where it landed before this skill existed.
        keywords=("be automated", "to automate", "automate this", "automate it",
                  "automating", "automation design", "how should we automate",
                  "how do we automate", "script this test", "automate tc-"),
        examples=(
            ("how should TC-027 be automated?",
             {"primitive": "automation_design", "params": {"entity_ref": 0}, "then": None,
              "why": "design automation for one test"}),
        ),
        feeds_screen="qa-automation.html",
    ),
    Skill(
        name="coverage_report", domain="coverage",
        description="AC-level coverage for one story: which criteria are verified, by what.",
        handler="_coverage", takes="ids",
        prompt_params="entity_ref            (coverage of ONE story, not the portfolio)",
        params={"entity_ref": "ref"},
        entity_kinds=("story", "ac"),
        keywords=("coverage report", "coverage for", "coverage of", "how well covered",
                  "is it covered", "covered is"),
        examples=(
            ("need coverage report for PBI-057",
             {"primitive": "coverage_report", "params": {"entity_ref": 0}, "then": None,
              "why": "AC coverage for one story"}),
        ),
        feeds_screen="qa-coverage.html",
    ),
    Skill(
        name="requirement_quality", domain="requirements",
        description="Is a requirement testable? ambiguous / incomplete / one-liner / "
                    "missing ACs / contradictory / outdated / not testable, with evidence.",
        handler="_p_requirement_quality",
        prompt_params="entity_ref            (omit for a portfolio sweep)",
        params={"entity_ref": "ref"},
        # without this, a named story is dropped and every question becomes a
        # portfolio sweep -- the same defect that broke "coverage report for X"
        entity_kinds=("story", "ac"),
        keywords=("testable", "requirement quality", "ambiguous", "well written",
                  "quality of the requirement", "is this clear", "vague", "one-liner",
                  "missing acceptance"),
        examples=(
            ("is PBI-030 testable as written?",
             {"primitive": "requirement_quality", "params": {"entity_ref": 0}, "then": None,
              "why": "assess story testability"}),
        ),
        feeds_screen="qa-coverage.html",
    ),
    Skill(
        name="technique_advice", domain="coverage",
        description="Which test-design techniques apply to this story, and why each does or does not.",
        handler="_p_technique_advice",
        prompt_params="entity_ref",
        params={"entity_ref": "ref"},
        entity_kinds=("story", "ac"),
        keywords=("technique", "how should i test", "how to test", "test design",
                  "boundary", "equivalence", "state transition", "decision table"),
        examples=(
            ("what test techniques apply to PBI-015?",
             {"primitive": "technique_advice", "params": {"entity_ref": 0}, "then": None,
              "why": "technique applicability"}),
        ),
        feeds_screen="qa-automation.html",
    ),
    Skill(
        name="risk_rank", domain="coverage",
        description="Stories ranked by business impact x change history x defect signal.",
        handler="_p_risk_rank",
        prompt_params="limit=1..50",
        keywords=("riskiest", "highest risk", "what should we test first", "prioritise",
                  "prioritize", "risk rank", "where to focus"),
        examples=(
            ("what should we test first?",
             {"primitive": "risk_rank", "params": {"limit": 10}, "then": None,
              "why": "risk-based prioritisation"}),
        ),
        feeds_screen="qa-coverage.html",
    ),
    Skill(
        name="filter_entities", domain="coverage",
        description="Every artifact of one kind, narrowed by attribute.",
        handler="_p_filter_entities",
        prompt_params="kind=story|ac|test|playwright|code|defect",
        params={"kind": "enum:kind"},
    ),
]

# ===========================================================================
# IMPACT -- what a change reaches
# ===========================================================================

IMPACT = [
    Skill(
        name="impact", domain="impact",
        description="Blast radius of a code change: everything that points at it.",
        handler="_impact", takes="ids",
        prompt_params="entity_ref, max_depth=1..6",
        params={"entity_ref": "ref", "max_depth": "depth"},
        entity_kinds=("code",),
        keywords=("impact", "blast radius", "if i change", "if we change", "if the",
                  "affected", "ripple", "downstream", "regression",
                  # A change described rather than hypothesised is still a change.
                  # "R1.3 tightens the exposure calculation. What do we test?" --
                  # the golden demo question -- matched none of the above and fell
                  # through to code_lookup, answering with a file description.
                  "what do we test", "what should we test", "what to test",
                  "what do we need to test", "tightens", "tighten", "modifies",
                  "changes the", "change to", "after this change"),
        examples=(
            ("what breaks if I change ExposureCalcService",
             {"primitive": "impact", "params": {"entity_ref": 0, "max_depth": 4}, "then": None,
              "why": "reverse blast radius"}),
        ),
        feeds_screen="qa-impact.html",
    ),
    Skill(
        name="code_lookup", domain="impact",
        description="The real file behind a code node: exports, imports, drift, snippet.",
        handler="_code_lookup", takes="ids",
        prompt_params="entity_ref",
        params={"entity_ref": "ref"},
        entity_kinds=("code",),
        keywords=("where is", "which file", "source", "implementation", "code for",
                  "exports", "imports", "defined"),
    ),
    Skill(
        name="defects", domain="impact",
        description="Defects, by artifact or by root-cause category.",
        handler="_defects", takes="ids",
        prompt_params="entity_ref, category=application|automation|environment|data|any",
        params={"entity_ref": "ref", "category": "enum:category"},
        entity_kinds=("defect", "story", "test"),
        keywords=("defect", "bug", "root cause"),
    ),
]

# ===========================================================================
# AUTOMATION -- the health of the automation estate
# ===========================================================================

AUTOMATION = [
    Skill(
        name="automation_health", domain="automation",
        description="Automation assets that are broken, obsolete, duplicated or flaky.",
        handler="_automation_health", takes="ids",
        prompt_params="problem=obsolete|duplicate|broken|flaky|any",
        params={"problem": "enum:problem"},
        keywords=("flaky", "broken", "obsolete", "duplicate", "unhealthy", "retire",
                  "automation health", "spec health"),
        defaults={"problem": "any"},
        examples=(
            ("which specs should we retire",
             {"primitive": "automation_health", "params": {"problem": "any"}, "then": None,
              "why": "unhealthy automation"}),
        ),
        feeds_screen="qa-automation.html",
    ),
    Skill(
        name="defect_patterns", domain="automation",
        description="Where defects concentrate: hot components, categories, recurring root causes.",
        handler="_p_defect_patterns",
        prompt_params="(no params)",
        keywords=("defect pattern", "recurring", "failure pattern", "hot component",
                  "regression prone", "where do defects"),
        examples=(
            ("where do defects keep coming from?",
             {"primitive": "defect_patterns", "params": {}, "then": None,
              "why": "recurring failure concentration"}),
        ),
        feeds_screen="qa-impact.html",
    ),
    Skill(
        name="stale_links", domain="automation",
        description="Tests still asserting a requirement's previous wording.",
        handler="_stale", takes="ids",
        prompt_params="kind=test|story",
        params={"kind": "enum:kind"},
        keywords=("stale", "out of date", "outdated", "no longer match", "drifted",
                  "still assert"),
    ),
]

# ===========================================================================
# TRACEABILITY / WORKFLOW / fallbacks
# ===========================================================================

TRACEABILITY = [
    Skill(
        name="trace", domain="traceability",
        description="Full lineage of a story: AC, tests, automation, surface, defects, code.",
        handler="_traceability", takes="ids",
        prompt_params="entity_ref, direction=down|up|both, max_depth=1..6",
        params={"entity_ref": "ref", "direction": "enum:direction", "max_depth": "depth"},
        entity_kinds=("story", "ac"),
        keywords=("trace", "traceability", "end to end", "end-to-end", "from requirement",
                  "full chain", "lineage"),
        defaults={"direction": "both"},
        examples=(
            ("show me PBI-014 end to end",
             {"primitive": "trace", "params": {"entity_ref": 0, "direction": "both"},
              "then": None, "why": "full lineage"}),
        ),
        feeds_screen="qcf-console.html",
    ),
    Skill(
        name="workflow_coverage", domain="workflow",
        description="How well an end-to-end business process is covered, and its weakest step.",
        handler="_workflow", takes="ids",
        prompt_params="entity_ref",
        params={"entity_ref": "ref"},
        entity_kinds=("workflow",),
        keywords=("workflow", "process", "wf-"),
    ),
    Skill(
        name="describe", domain="traceability",
        description="An artifact's record and its immediate links. The catch-all.",
        handler="_describe", takes="ids",
        prompt_params="entity_ref",
        params={"entity_ref": "ref"},
        entity_kinds=("story", "ac", "test", "playwright", "defect", "code", "workflow"),
    ),
    Skill(
        name="unknown", domain="none",
        description="The question is not about the graph.",
        handler="_unknown", takes="ids",
        prompt_params="(the question fits none of the above)",
        examples=(
            ("what is the weather today",
             {"primitive": "unknown", "params": {}, "then": None, "why": "not about the graph"}),
        ),
    ),
]

# REGISTRY ORDER IS SPECIFICITY ORDER. The keyword router takes the first skill
# whose keyword appears in the question, so narrow skills must precede broad ones.
# Two load-bearing cases: propose_tests before coverage_gaps (which claims "which
# tests"), and trace before defects (so "trace defects for PBI-014" is a trace).
# Changing this list changes routing -- it is a contract, not a filing order.
_ORDER = [
    "coverage_report",    # "coverage FOR X" is one story, not the portfolio sweep
    "requirement_quality",
    "technique_advice",
    "risk_rank",
    "automation_design",  # "how should X be automated" is not "is X unhealthy"
    "propose_tests",      # "suggest a test" is not "show me coverage"
    "defect_patterns",
    "stale_links",
    "impact",
    "automation_health",
    "trace",
    "workflow_coverage",
    "code_lookup",
    "defects",
    "coverage_gaps",      # broadest keyword set; must come last of the routed ones
    # no keywords of their own -- reachable only by the planner or as fallbacks
    "filter_entities",
    "describe",
    "unknown",
]
_ALL = {s.name: s for s in (*COVERAGE, *IMPACT, *AUTOMATION, *TRACEABILITY)}
assert set(_ORDER) == set(_ALL), f"registry/order mismatch: {set(_ORDER) ^ set(_ALL)}"
SKILLS: list[Skill] = [_ALL[name] for name in _ORDER]

BY_NAME: dict[str, Skill] = {s.name: s for s in SKILLS}
DOMAINS: dict[str, list[str]] = {}
for _s in SKILLS:
    DOMAINS.setdefault(_s.domain, []).append(_s.name)


# ===========================================================================
# derived tables -- everything the engine used to hard-code
# ===========================================================================

def primitives() -> dict[str, dict]:
    """The validator's view: allowed params and acceptable entity kinds."""
    out: dict[str, dict] = {}
    for s in SKILLS:
        spec: dict[str, Any] = {"params": dict(s.params)}
        if s.entity_kinds:
            spec["entity_kinds"] = s.entity_kinds
        out[s.name] = spec
    return out


def intent_keywords() -> list[tuple[str, list[str]]]:
    """Keyword router, in registry (specificity) order."""
    return [(s.name, list(s.keywords)) for s in SKILLS if s.keywords]


def intent_defaults() -> dict[str, dict]:
    """Params the keyword path assumes when the model did not supply them."""
    return {s.name: dict(s.defaults) for s in SKILLS}


def _fmt(plan: dict) -> str:
    import json
    return json.dumps(plan, separators=(",", ":")).replace("null", "null")


def prompt_prefix() -> str:
    """The constant head of the planner prompt, assembled from the registry.

    ORDERING IS LOad-BEARING: everything returned here is byte-identical on every
    call, so the provider can cache that prefix and evaluate only the variable
    tail (entities + question) that the caller appends. Prompt evaluation, not
    generation, dominates on CPU. Never append anything variable in here.
    """
    width = max(len(s.name) for s in SKILLS) + 2
    lines = "\n".join(f"  {s.name:<{width}}{s.prompt_params}" for s in SKILLS)
    shared = ", ".join(SHARED_FILTERS)
    examples = "\n\n".join(f"Q: {q}\n{_fmt(p)}"
                           for s in SKILLS for q, p in s.examples)
    return f"""You convert a question about a software QA graph into ONE json query plan.
You do NOT answer the question. You do NOT know any facts. You only choose a
primitive and its parameters.

PRIMITIVES (name -> allowed params):
{lines}

SHARED OPTIONAL PARAMS (any primitive): {shared}

RULES
- Reply with ONE json object and nothing else.
- entity_ref MUST be an integer index into the list below. Never write an id.
- NEVER write an identifier, a count, a percentage or any other fact.
- Use only the parameter names and enum values listed above.
- To narrow a result, add "then" with filter_entities. At most one.

SCHEMA
{{"primitive": <name>, "params": {{...}}, "then": {{...}} or null, "why": "<8 words>"}}

EXAMPLES
{examples}

"""


def plan_schema() -> dict:
    return {
        "type": "object",
        "properties": {
            "primitive": {"type": "string", "enum": sorted(BY_NAME)},
            "params": {"type": "object"},
            "then": {"type": ["object", "null"]},
            "why": {"type": "string"},
        },
        "required": ["primitive"],
    }


def catalogue() -> list[dict]:
    """Self-documenting listing for GET /health."""
    return [{"name": s.name, "domain": s.domain, "description": s.description,
             "params": sorted(s.params) or None, "entity_kinds": list(s.entity_kinds) or None,
             "feeds_screen": s.feeds_screen or None}
            for s in SKILLS]
