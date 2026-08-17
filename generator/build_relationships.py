"""Build fabric/metadata_relationships.json -- the normalized relationship layer.

This is built from the SOURCE artifacts after imperfection injection, because it is
what a connector would actually assert. A dropped mapping produces no relationship
record; a wrong mapping produces a confident-looking record pointing at the wrong
target. That is the point: the fabric consumes this layer and must still arrive at
the truth held in /ground_truth.

Confidence comes from the provenance scale in FOUNDATION_MODEL section 6.2 and is
never computed or inferred by a model.
"""

from .common import rel_id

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

    # Playwright -> the surface it drives.
    for asset in assets:
        for route in asset["surface"]["routes"]:
            builder.add(asset["id"], route, "covers_surface", "playwright",
                        "playwright_parse", version=asset["version"],
                        last_modified=asset["modified_date"])
        for api in asset["surface"]["apis"]:
            builder.add(asset["id"], api, "covers_surface", "playwright",
                        "playwright_parse", version=asset["version"],
                        last_modified=asset["modified_date"])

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
