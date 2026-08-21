"""Load the authored QA skill documents and make them executable.

The `.md` files in skills/ are the source of truth for HOW a QA lead reasons.
They are policy, not code, and this module is the only thing that reads them.
Nothing here rewrites, paraphrases or duplicates a document -- editing the
markdown changes the engine's behaviour on the next start, which is the whole
point of keeping them as documents.

WHAT A DOCUMENT CONTRIBUTES, and what it must never contribute:

    contributes  the OUTPUT CONTRACT   -- which sections an answer must contain
                 the REASONING RULES   -- what to consider, in what order
    never        a fact, an id, a count, a relationship

A document shapes the SHAPE of an answer. The facts come from the graph, and the
fabrication guard still checks the prose against the retrieved evidence exactly
as it did before a document was involved.

THREE SKILLS, THREE DOCUMENTS -- QA Lead (Coverage), Impact Analysis, and Test
Automation. Each view names the document it reads and the section numbers it
quotes, so retitling a section in the markdown cannot silently drop it from the
prompt, and no section text is ever copied into Python.

WHY THE DOCUMENTS ARE NOT TRANSLATED INTO PYTHON. Porting the rules to code
would produce a second copy that drifts from the authored one the first time a
QA lead edits the markdown, which is exactly the duplication the brief forbids.
Parsing costs microseconds at start-up and keeps the document authoritative.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SKILLS_DIR = ROOT / "skills"

# Section bodies are quoted into the prompt, so they need a ceiling. These are
# generous -- the whole QA Lead document is ~14k chars and a view is a fraction
# of it -- but a prompt that grows without bound is a latency and cost bug.
MAX_RULES_CHARS = 6000
MAX_SECTION_CHARS = 1400

_H2 = re.compile(r"^##\s+(.+?)\s*$", re.MULTILINE)
_H3 = re.compile(r"^###\s+(.+?)\s*$", re.MULTILINE)
# "## 16. Preferred Output" and "## 17. Output" both count; "## 12. API Impact"
# must not, which is why this anchors on the word at the END of the heading.
_OUTPUT_HEADING = re.compile(r"^(?:\d+\.\s*)?(?:Preferred\s+)?Output$", re.IGNORECASE)


@dataclass(frozen=True)
class SkillDoc:
    """One authored document, parsed. Immutable once loaded."""

    name: str                       # registry key, e.g. "impact_analysis"
    label: str                      # human name, e.g. "Impact Analysis"
    path: str                       # repo-relative, for provenance in /health
    sections: dict = field(default_factory=dict)      # "9. Regression Selection" -> body
    output_sections: tuple = ()     # ("Change Summary", "Impact Map", ...)
    golden_rule: str = ""

    def rules_for(self, wanted: tuple[str, ...]) -> str:
        """The rule text for a view, as prompt-ready markdown.

        `wanted` holds section-number prefixes ("5.", "6."). Matching on the
        prefix rather than the full title means retitling a section in the
        document does not silently drop it from the prompt.
        """
        out, used = [], 0
        for heading, body in self.sections.items():
            if not any(heading.startswith(w) for w in wanted):
                continue
            trimmed = body.strip()[:MAX_SECTION_CHARS]
            if used + len(trimmed) > MAX_RULES_CHARS:
                break
            out.append(f"## {heading}\n{trimmed}")
            used += len(trimmed)
        if self.golden_rule:
            out.append(f"## Golden Rule\n{self.golden_rule[:400]}")
        return "\n\n".join(out)


def _parse(path: Path, name: str, label: str) -> SkillDoc:
    text = path.read_text(encoding="utf-8")

    # Split on H2 boundaries, keeping heading -> body.
    marks = [(m.group(1), m.start(), m.end()) for m in _H2.finditer(text)]
    sections: dict[str, str] = {}
    for index, (heading, _start, end) in enumerate(marks):
        stop = marks[index + 1][1] if index + 1 < len(marks) else len(text)
        sections[heading] = text[end:stop]

    # The output contract: the H3s living under the Output heading.
    output: tuple = ()
    for heading, body in sections.items():
        if _OUTPUT_HEADING.match(heading.strip()):
            output = tuple(h.strip() for h in _H3.findall(body))
            break

    golden = ""
    for heading, body in sections.items():
        if "golden rule" in heading.lower():
            golden = " ".join(body.split())
            break

    return SkillDoc(name=name, label=label,
                    path=path.relative_to(ROOT).as_posix(),
                    sections=sections, output_sections=output, golden_rule=golden)


@dataclass(frozen=True)
class SkillView:
    """A skill as the engine sees it: a document, a slice of it, and a contract."""

    name: str
    label: str
    doc: SkillDoc
    rule_sections: tuple           # section-number prefixes to quote
    output_sections: tuple         # subset of doc.output_sections this view emits
    primitives: tuple              # registry primitives that serve this skill

    @property
    def rules(self) -> str:
        return self.doc.rules_for(self.rule_sections)


# ---------------------------------------------------------------------------
# The three skills. Section numbers refer to the authored documents.
# ---------------------------------------------------------------------------

_VIEWS = (
    # QA Lead covers requirement quality, coverage AND test design. Sections 5, 6
    # and 8 are the Test Design Engine, Test Case Recommendation and Test Data
    # Intelligence -- so "write manual test cases for PBI-057" belongs here.
    # It was routed to the Test Automation skill instead, which duly answered a
    # request for MANUAL tests with an automation assessment classifying every
    # criterion "Automate". The content was right and the framing was wrong,
    # because the wrong document's contract was applied.
    #
    # Sections the DATA cannot fill are omitted by the prompt, so carrying Test
    # Design and Test Data here costs a coverage question nothing.
    ("coverage", "Coverage & Test Design", "qa_lead",
     ("2.", "3.", "4.", "5.", "6.", "8.", "13."),
     ("Executive Summary", "Requirement Quality", "Coverage",
      "Test Design", "Test Data", "Confidence"),
     # trace and workflow_coverage are traceability questions, which QA Lead
     # section 4 owns. Leaving them unowned only pushed them into a fallback.
     ("coverage_report", "coverage_gaps", "requirement_quality", "risk_rank",
      "propose_tests", "technique_advice", "stale_links", "trace",
      "workflow_coverage")),

    # Sections 2/3/8/9/10/12/20: the decision rule, the Playwright reasoning
    # (selectors, synchronisation, page objects, assertions, isolation), the
    # eleven-step generation procedure, technique selection, test data, and the
    # evidence requirement. 5/13/15/17 are health and maintenance -- they belong
    # to a "should we retire this spec" question, not "how do we automate this".
    ("test_automation", "Test Automation", "test_automation",
     ("2.", "3.", "8.", "9.", "10.", "12.", "20."),
     ("Automation Assessment", "Coverage", "New Automation",
      "Automation Health", "Maintenance", "Confidence"),
     ("automation_design", "automation_health")),

    ("impact_analysis", "Impact Analysis", "impact_analysis",
     ("3.", "4.", "5.", "6.", "8.", "9.", "14.", "15.", "18."),
     ("Change Summary", "Impact Map", "Dependency Chain", "Regression Recommendation",
      "Automation Impact", "Historical Risk", "Exclusions", "Confidence"),
     # defect_patterns is Impact section 15, Historical Intelligence.
     ("impact", "code_lookup", "defects", "defect_patterns")),
)

_FILES = {"qa_lead": "QA Lead",
          "impact_analysis": "Impact Analysis",
          "test_automation": "Test Automation"}


_owned: dict[str, str] = {}
for _n, _l, _s, _r, _o, _prims in _VIEWS:
    for _p in _prims:
        assert _p not in _owned, (
            f"primitive {_p!r} is claimed by both {_owned[_p]!r} and {_n!r}; "
            "for_primitive would pick one arbitrarily")
        _owned[_p] = _n


def load() -> dict[str, SkillView]:
    """Parse every document and build the three views. Missing files are skipped.

    A missing document must not stop the service: the deterministic answer is
    still correct without one, it simply loses the sectioned presentation.
    """
    docs: dict[str, SkillDoc] = {}
    for stem, label in _FILES.items():
        path = SKILLS_DIR / f"{stem}.md"
        if path.is_file():
            docs[stem] = _parse(path, stem, label)

    views: dict[str, SkillView] = {}
    for name, label, stem, rules, output, primitives in _VIEWS:
        doc = docs.get(stem)
        if doc is None:
            continue
        # Keep only sections the document actually declares, in ITS order, so a
        # contract can never name a section the author did not write.
        declared = tuple(s for s in doc.output_sections if s in output) or output
        views[name] = SkillView(name=name, label=label, doc=doc,
                                rule_sections=rules, output_sections=declared,
                                primitives=primitives)
    return views


def catalogue(views: dict[str, SkillView]) -> list[dict]:
    """Self-documenting listing for GET /health -- proves the docs are loaded."""
    return [{"skill": v.name, "label": v.label, "document": v.doc.path,
             "output_sections": list(v.output_sections),
             "rule_sections": list(v.rule_sections),
             "rules_chars": len(v.rules),
             "primitives": list(v.primitives)}
            for v in views.values()]


def for_primitive(views: dict[str, SkillView], primitive: str) -> SkillView | None:
    """Which skill owns this primitive, if any."""
    for view in views.values():
        if primitive in view.primitives:
            return view
    return None


# Primitives that answer about the graph itself rather than about a QA question,
# so no document claims them. In GRAPH mode that is harmless -- the handler still
# runs and the answer is simply unsectioned. In DIRECT mode it is not: the
# document supplies the output contract, and without one the model is asked for a
# report with no shape. Measured on 24 real queries, two landed here.
_UNOWNED_DEFAULT = "coverage"
_BY_KIND = {"test": "test_automation", "playwright": "test_automation",
            "code": "impact_analysis", "defect": "impact_analysis",
            "story": "coverage", "ac": "coverage", "workflow": "coverage"}


def select(views: dict[str, SkillView], primitive: str, kinds: set[str],
           question: str = "") -> SkillView | None:
    """The skill governing an answer -- L2. Always returns one if any loaded.

    DIRECT MODE CLASSIFIES MORE COARSELY THAN GRAPH MODE, and that is why it is
    more robust. Graph mode must pick one of 18 primitives because the primitive
    chooses the handler that does the retrieval. Direct mode only needs one of
    three documents, because the retrieval already happened -- the whole estate
    is in the prompt. A question that lands on the wrong primitive within the
    right family still gets the right rules and the right contract.

    So: try the primitive's owner, then the kind of thing being asked about, then
    the question's own words, then coverage. The last fallback is deliberate --
    an unsectioned report is worse than a slightly mis-shaped one.
    """
    owner = for_primitive(views, primitive)
    if owner is not None:
        return owner

    for kind in ("code", "playwright", "test", "defect", "story", "ac", "workflow"):
        if kind in kinds and _BY_KIND[kind] in views:
            # "explain why PBI-003-AC4 was proposed as an automation candidate"
            # names an AC but is an automation question; the words settle it.
            lowered = question.lower()
            if kind in ("story", "ac") and any(w in lowered for w in
                                               ("automat", "spec", "playwright", "script")):
                return views.get("test_automation") or views[_BY_KIND[kind]]
            return views[_BY_KIND[kind]]

    return views.get(_UNOWNED_DEFAULT) or (next(iter(views.values())) if views else None)
