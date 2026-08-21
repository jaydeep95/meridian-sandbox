"""L6 -- check what the answer CLAIMS against what the graph CONTAINS.

WHY THE OLD GUARD STOPS WORKING HERE, and why this is not a downgrade.

Graph mode verifies that every id and number in the prose appears in the payload.
That works because the payload is small and specific -- a dozen artifacts the
handler chose. In direct mode the payload is the whole estate, so *every* id is
in it and the check passes trivially. It would still be running, and it would
have stopped meaning anything.

The replacement checks a different and better thing: not whether a TOKEN was
present, but whether a RELATIONSHIP is real. The answer states its claims as
edges, and each is looked up in the 2,120 the graph actually holds:

    {"claim": "TC-026 verifies PBI-014-AC1",
     "edge":  "PBI-014-AC1 --verified_by--> TC-026"}

An invented connection is the failure that matters in a QA tool -- "this test
covers that criterion" is the whole product -- and the token check never caught
it, because both ids were genuinely present somewhere.

WHAT THIS STILL DOES NOT CATCH, stated plainly rather than left implied:
a true-but-irrelevant claim, a wrong number derived from real data, or a real
edge described with the wrong significance. It is a check on relationships, not
a check on meaning, and calling it a fact-checker would be a lie.

FAILURE POLICY DIFFERS FROM GRAPH MODE, deliberately. There, a rejected narration
falls back to the deterministic summary, because one exists. Here there is no
deterministic alternative -- the report IS the answer -- so a rejected citation
annotates the response rather than suppressing it. Showing a report with three
claims flagged unverifiable is more useful, and more honest, than showing
nothing.
"""

from __future__ import annotations

import json
import re

# "A --rel--> B" with ids that may contain slashes, dots and hashes (code nodes).
EDGE_RE = re.compile(r"^\s*(\S+)\s*--\s*([A-Za-z_]+)\s*-->\s*(\S+)\s*$")
CITATIONS_HEAD = re.compile(r"PART\s*1[^\[]*|^CITATIONS:?\s*", re.IGNORECASE)


def edge_set(data) -> set[str]:
    """Every relationship the graph holds, in the citation's own notation.

    Both directions are admitted. A model writing "TC-026 --verified_by--> AC1"
    when the stored edge runs the other way has the relationship right and the
    arrow backwards, which is a wording slip, not an invention -- rejecting it
    would train the reader to ignore rejections.
    """
    edges = set()
    for edge in data.edges:
        edges.add(f"{edge['from']} --{edge['rel']}--> {edge['to']}")
        edges.add(f"{edge['to']} --{edge['rel']}--> {edge['from']}")
    for edge in data.code_edges:
        edges.add(f"{edge['from']} --{edge['edge_type']}--> {edge['to']}")
        edges.add(f"{edge['to']} --{edge['edge_type']}--> {edge['from']}")
    return edges


def split(answer: str) -> tuple[list[dict], str]:
    """Separate the citation array from the report.

    The array comes FIRST by contract, because an earlier build asked for it last
    and a long report exhausted the token budget before reaching it -- 0 cited,
    0 verified, the whole verification layer producing nothing.
    """
    text = answer.strip()
    start = text.find("[")
    if start == -1:
        return [], text

    depth, end = 0, -1
    for index in range(start, len(text)):
        if text[index] == "[":
            depth += 1
        elif text[index] == "]":
            depth -= 1
            if depth == 0:
                end = index + 1
                break
    if end == -1:
        return [], text

    try:
        parsed = json.loads(text[start:end])
    except json.JSONDecodeError:
        return [], text
    if not isinstance(parsed, list):
        return [], text

    citations = [c for c in parsed if isinstance(c, dict)]
    report = CITATIONS_HEAD.sub("", text[:start]).strip()
    tail = text[end:].strip()
    tail = re.sub(r"^PART\s*2[^\n]*\n?", "", tail, flags=re.IGNORECASE).strip()
    return citations, (tail or report)


def verify(citations: list[dict], data, known: set[str] | None = None) -> dict:
    """Check each cited edge. Never raises; a malformed citation is a rejection."""
    known = known if known is not None else edge_set(data)
    node_ids = set(data.records) | {n["id"] for n in data.code_nodes}

    verified, rejected = [], []
    for citation in citations:
        edge = str(citation.get("edge", "")).strip()
        claim = str(citation.get("claim", ""))[:160]
        match = EDGE_RE.match(edge)
        if not match:
            rejected.append({"claim": claim, "edge": edge, "reason": "unparseable"})
            continue
        source, _rel, target = match.groups()
        if edge in known:
            verified.append({"claim": claim, "edge": edge})
        else:
            # Distinguish "that relationship does not exist" from "that artifact
            # does not exist" -- they are different mistakes and the second is
            # much worse.
            missing = [n for n in (source, target) if n not in node_ids]
            rejected.append({"claim": claim, "edge": edge,
                             "reason": (f"unknown artifact: {', '.join(missing)}" if missing
                                        else "no such relationship in the graph")})

    total = len(citations)
    return {
        "cited": total,
        "verified": len(verified),
        "rejected": rejected,
        "ok": not rejected,
        "rate": round(len(verified) / total, 3) if total else None,
    }


def check_portfolio(report: str, portfolio: dict) -> list[str]:
    """Catch a rollup restated wrongly.

    The estate carries the counts precomputed, so any figure the report gives for
    fully/partial/uncovered should match. This is narrow on purpose: it is the
    one arithmetic claim common enough, and load-bearing enough, to be worth
    checking by hand.
    """
    problems = []
    counts = portfolio.get("counts", {})
    for key, label in (("fully_covered", "fully covered"), ("partial", "partial"),
                       ("uncovered", "uncovered")):
        expected = counts.get(key)
        if expected is None:
            continue
        for found in re.finditer(rf"(\d+)\s+(?:stories\s+)?(?:are\s+)?{label}", report, re.I):
            if int(found.group(1)) != expected:
                problems.append(f"report says {found.group(1)} {label}, estate says {expected}")
    return problems
