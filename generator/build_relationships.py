"""Build fabric/metadata_relationships.json -- the normalized relationship layer.

This is built from the SOURCE artifacts after imperfection injection, because it is
what a connector would actually assert. A dropped mapping produces no relationship
record; a wrong mapping produces a confident-looking record pointing at the wrong
target. That is the point: the fabric consumes this layer and must still arrive at
the truth held in /ground_truth.

Confidence comes from the provenance scale in FOUNDATION_MODEL section 6.2 and is
never computed or inferred by a model.
"""

from .common import code_id, rel_id
from .content.surfaces import MODULE_SURFACES


def surface_index():
    """Resolve the strings a Playwright asset records to real code nodes.

    THE JOIN THAT WAS MISSING. An asset's surface is recorded as plain strings --
    "/facilities", "POST /api/facilities/:id/drawdown", "[data-t=drawdown-confirm]"
    -- and those strings were used directly as edge targets. They therefore became
    graph nodes with no record, no type and no onward edges, so a traversal from a
    spec reached them and stopped. That severed UI -> API -> service -> rule ->
    database at its first hop, which is why impact analysis could only fall back
    to a module-level closure.

    Nothing here is inferred. surfaces.py already declares every pairing: a page
    owns a route and a selector list, a component owns a selector list, and an api
    entry carries method, path and the symbol implementing it in `api_file`. Both
    sides of the join were authored in one place and simply never joined.
    """
    routes: dict[str, str] = {}
    apis: dict[str, str] = {}
    selectors: dict[str, str] = {}

    for surface in MODULE_SURFACES.values():
        for page in surface["pages"]:
            node = code_id(page["path"], page["symbol"])
            routes[page["route"]] = node
            for selector in page["selectors"]:
                selectors[selector] = node
        for component in surface["components"]:
            node = code_id(component["path"], component["symbol"])
            for selector in component["selectors"]:
                selectors[selector] = node
        for api in surface["apis"]:
            apis[f"{api['method']} {api['path']}"] = code_id(surface["api_file"],
                                                             api["symbol"])
    return routes, apis, selectors

# FOUNDATION_MODEL section 6.2. These are fixed constants, not judgements.
PROVENANCE_CONFIDENCE = {
    "ado_link": 1.00,
    "declared": 1.00,
    "git_structural": 1.00,
    "human": 1.00,
    "id_pattern": 0.90,
    "automation_map": 0.90,
    "playwright_parse": 0.95,
    "commit_mining": 0.85,
    "inferred": 0.70,
}


class RelationshipBuilder:
    def __init__(self):
        self.records = []

    def add(self, source_id, target_id, rel, source, provenance, status="active",
            version=1, last_modified=None):
        self.records.append({
            "id": rel_id(len(self.records) + 1),
            "from": source_id,
            "to": target_id,
            "rel": rel,
            "source": source,
            "confidence": PROVENANCE_CONFIDENCE[provenance],
            "provenance": provenance,
            "status": status,
            "version": version,
            "last_modified": last_modified,
            "timestamp": last_modified,
        })


def build_relationships(world, stale_artifacts):
    """stale_artifacts: set of TC ids whose requirement drifted (marks edges stale)."""
    builder = RelationshipBuilder()

    pbis = world["pbis"]
    tcs = world["test_cases"]
    assets = world["playwright"]
    defects = world["defects"]

    pbi_ids = {p["id"] for p in pbis}
    tc_ids = {t["id"] for t in tcs}

    # PBI -> AC, and declared PBI -> PBI dependencies.
    for pbi in pbis:
        for ac in pbi["acceptance_criteria"]:
            builder.add(pbi["id"], ac["id"], "has_ac", "ado", "ado_link",
                        last_modified=pbi["modified_date"])
        for dependency in pbi["depends_on"]:
            builder.add(pbi["id"], dependency, "depends_on", "ado", "declared",
                        last_modified=pbi["modified_date"])

    # PBI/AC -> TestCase. An ADO link is authoritative; AC-level coverage is
    # asserted by id pattern and therefore carries lower confidence.
    for tc in tcs:
        status = "stale" if tc["id"] in stale_artifacts else "active"
        for target in tc["pbi_mapping"]:
            if target not in pbi_ids:
                continue
            builder.add(target, tc["id"], "verified_by", "ado", "ado_link",
                        status=status, version=tc["version"],
                        last_modified=tc["modified_date"])
        for ac_ref in tc["ac_coverage"]:
            builder.add(ac_ref, tc["id"], "verified_by", "ado", "id_pattern",
                        status=status, version=tc["version"],
                        last_modified=tc["modified_date"])
        for pw_ref in tc["automation_mapping"]:
            builder.add(tc["id"], pw_ref, "automated_by", "playwright",
                        "automation_map", version=tc["version"],
                        last_modified=tc["modified_date"])

    # Playwright -> the surface it drives, RESOLVED to code nodes.
    #
    # An unresolvable string still gets an edge to the bare string, because that
    # is what a connector would honestly assert about a route no page declares.
    # On seed 42 every one of the 262 resolves, so the fallback is defensive
    # rather than load-bearing: it keeps a hand-edited surface from silently
    # dropping an edge instead of recording an unresolvable one.
    routes, apis, selectors = surface_index()
    for asset in assets:
        for route in asset["surface"]["routes"]:
            builder.add(asset["id"], routes.get(route, route), "covers_surface",
                        "playwright", "playwright_parse", version=asset["version"],
                        last_modified=asset["modified_date"])
        for api in asset["surface"]["apis"]:
            builder.add(asset["id"], apis.get(api, api), "covers_surface",
                        "playwright", "playwright_parse", version=asset["version"],
                        last_modified=asset["modified_date"])
        # Selector level: which component a spec actually drives. This is the hop
        # that answers "which automation breaks if this component changes", and
        # it is why a selector needs to be a node rather than a string in a list.
        for selector in asset["surface"]["selectors"]:
            builder.add(asset["id"], f"selector:{selector}", "uses_selector",
                        "playwright", "playwright_parse", version=asset["version"],
                        last_modified=asset["modified_date"])

    # The other half of the selector hop: the page or component that DECLARES it.
    # Authored in surfaces.py, so this is git_structural, not inference.
    for selector, owner in sorted(selectors.items()):
        builder.add(owner, f"selector:{selector}", "declares_selector", "git",
                    "git_structural", last_modified=None)

    # Code graph edges, structurally certain.
    for edge in world["code_edges"]:
        builder.add(edge["from"], edge["to"], edge["edge_type"], "git",
                    "git_structural", last_modified=None)

    # Defect relationships.
    for defect in defects:
        for target in defect["pbi_relationship"]:
            builder.add(defect["id"], target, "raised_against", "ado", "ado_link",
                        version=defect["version"], last_modified=defect["created_date"])
        for target in defect["test_case_relationship"]:
            if target in tc_ids:
                builder.add(defect["id"], target, "raised_against", "ado", "ado_link",
                            version=defect["version"], last_modified=defect["created_date"])
        for target in defect["automation_relationship"]:
            builder.add(defect["id"], target, "regressed", "ado", "commit_mining",
                        version=defect["version"], last_modified=defect["created_date"])
        # Defect -> the code symbol its root cause names, mined from commits.
        symbol = defect.get("_symbol")
        if symbol:
            node = world["code_index"].get(symbol)
            if node:
                builder.add(defect["id"], node, "regressed", "git", "commit_mining",
                            version=defect["version"],
                            last_modified=defect["created_date"])

    return builder.records
