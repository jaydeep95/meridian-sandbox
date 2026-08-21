"""L0 -- the estate as one prompt-sized, byte-stable map.

Direct mode answers from the whole estate rather than from a traversal, so this
builds what the model sees. Three properties matter and each was measured, not
assumed:

BYTE-STABLE. Identical bytes on every call, so the map sits behind a prompt-cache
breakpoint and repeat questions read it at a tenth of the price. Every collection
is sorted and every dict is emitted through `json.dumps(..., sort_keys=True)`;
anything time-varying in here would silently cost 10x.

DERIVED, NOT RAW. The 2,120-edge relationship list was 94,636 tokens -- 54% of a
174,385-token map -- and existed only so the model could work out coverage from
it. The engine already works that out, correctly and stale-aware, so the map
carries the VERDICT instead: 91,892 tokens, 47% smaller, and coverage stops being
something a language model recomputes on each run. `coverage_model` is the single
definition, shared with the handlers, because this codebase has already shipped
two implementations of coverage that disagreed.

`code_edges` stays RAW. Traversal is the one thing the model must do itself, and
it does it well -- measured at 32/32 on the reverse closure of ExposureCalcService,
precision and recall 100%.

WHAT IS NOT HERE. Test steps, story descriptions, defect narratives and source
code are pulled per question at L3. They are the bulk of the raw estate (413,566
tokens) and are needed for one artifact at a time, not for all 612.

Ground truth is never read; `reasoning_server.read_json` refuses it at the point
of reading and `verify-isolation` proves no fabric code mentions it.
"""

from __future__ import annotations

import hashlib
import json

import coverage_model


def build(data) -> dict:
    """The map. Pure function of `data` -- same index in, same bytes out."""
    stories = []
    for record in sorted(data.pbis, key=lambda p: p["id"]):
        verdict = coverage_model.story_verdict(data, record["id"], record)
        stories.append({
            "id": record["id"],
            "title": record["title"],
            "module": record["module"],
            "criticality": record["business_criticality"],
            "priority": record["priority"],
            "status": record["status"],
            "release": record.get("release"),
            "sprint": record.get("sprint"),
            "owner": record.get("dev_team"),
            "flags": record.get("quality_flags") or [],
            "coverage": verdict["rollup"],
            # Per-AC verdict travels WITH the criterion text, so the model never
            # has to join two lists to answer "which ACs make this uncovered".
            "acs": [{"id": ac["id"], "kind": ac.get("kind"), "text": ac["text"],
                     **verdict["acs"][ac["id"]]}
                    for ac in record.get("acceptance_criteria", [])],
        })

    tests = []
    for record in sorted(data.test_cases, key=lambda t: t["id"]):
        automated_by = sorted(o for o, _e, _d in
                              data.neighbours(record["id"], rel="automated_by", direction="out"))
        tests.append({
            "id": record["id"], "title": record["title"],
            "type": record["test_type"], "priority": record["priority"],
            "risk": record["risk"], "automation_status": record["automation_status"],
            "verifies": record.get("ac_coverage") or [],
            "stories": record.get("pbi_mapping") or [],
            "automated_by": automated_by,
            "steps": len(record.get("steps") or []),   # count only; bodies at L3
            "flags": record.get("quality_flags") or [],
        })

    automation = [{
        "id": a["id"], "title": a["title"], "spec": a["spec_path"],
        "health": a["health"], "problems": a.get("problems") or [],
        "covers_tests": a.get("tc_mapping") or [],
        "page_objects": a.get("page_objects") or [],
        "selectors": (a.get("surface") or {}).get("selectors") or [],
        "routes": (a.get("surface") or {}).get("routes") or [],
        "apis": (a.get("surface") or {}).get("apis") or [],
    } for a in sorted(data.playwright, key=lambda a: a["id"])]

    defects = [{
        "id": x["id"], "title": x["title"], "severity": x["severity"],
        "status": x["status"], "category": x["category"],
        "component": x["component"], "root_cause": x.get("root_cause"),
        "stories": x.get("pbi_relationship") or [],
        "tests": x.get("test_case_relationship") or [],
        "automation": x.get("automation_relationship") or [],
    } for x in sorted(data.defects, key=lambda x: x["id"])]

    code = [{
        "id": c["id"], "symbol": c["symbol"], "type": c["type"],
        "module": c["module"], "path": c["path"], "exports": c.get("exports") or [],
    } for c in sorted(data.code_nodes, key=lambda c: c["id"])]

    # THE RELATION VOCABULARY, derived from the data so it cannot drift.
    #
    # The map names its fields for readability -- defects[].stories, tests[]
    # .verifies -- and a model reasonably reads those as relation names. It duly
    # cited "DEF-016 --stories--> PBI-065", which L6 rejected as no such
    # relationship. The rejection was correct and the underlying claim was true;
    # the vocabulary mismatch was mine. Naming the real relations here teaches
    # the right words at source, which is better than teaching the verifier to
    # forgive the wrong ones.
    examples: dict[str, str] = {}
    for edge in data.edges:
        examples.setdefault(edge["rel"], f"{edge['from']} --{edge['rel']}--> {edge['to']}")
    for edge in data.code_edges:
        examples.setdefault(edge["edge_type"],
                            f"{edge['from']} --{edge['edge_type']}--> {edge['to']}")

    return {
        "_note": ("Coverage verdicts are precomputed deterministically. An AC is "
                  "covered only if a verified_by edge leaving it is active; if its "
                  "only such edges are stale it is stale_only and NOT covered."),
        "_relations": {
            "note": ("These are the ONLY relation names that exist. Field names in "
                     "this map are for reading; cite relations by these names."),
            "types": dict(sorted(examples.items())),
        },
        "portfolio": coverage_model.portfolio(data),
        "stories": stories,
        "tests": tests,
        "automation": automation,
        "defects": defects,
        "code": code,
        "code_edges": sorted(({"from": e["from"], "to": e["to"], "rel": e["edge_type"]}
                              for e in data.code_edges),
                             key=lambda e: (e["from"], e["to"], e["rel"])),
    }


def serialise(payload: dict) -> str:
    """Byte-stable JSON. sort_keys is load-bearing, not tidiness -- an unstable
    key order changes the bytes and silently voids the prompt cache."""
    return json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


class DirectMap:
    """Built once at startup and reused. Carries its own fingerprint so a cache
    miss is diagnosable rather than merely expensive."""

    def __init__(self, data) -> None:
        self.payload = build(data)
        self.text = serialise(self.payload)
        self.digest = hashlib.sha256(self.text.encode("utf-8")).hexdigest()[:12]

    @property
    def stats(self) -> dict:
        p = self.payload
        return {
            "digest": self.digest,
            "chars": len(self.text),
            # chars/4 UNDERCOUNTS dense JSON by roughly 2x -- a 79k estimate
            # measured 158,983 on the wire. Treat this as a lower bound and use
            # messages.count_tokens when the number matters.
            "approx_tokens_lower_bound": len(self.text) // 4,
            "stories": len(p["stories"]), "tests": len(p["tests"]),
            "automation": len(p["automation"]), "defects": len(p["defects"]),
            "code": len(p["code"]), "code_edges": len(p["code_edges"]),
            "portfolio": p["portfolio"]["counts"],
        }
