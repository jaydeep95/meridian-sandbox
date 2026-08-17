"""Build ado/pbis.json from the authored scenario banks.

PBI ids are assigned sequentially in MODULE_ORDER so the bank ordering is the
contract: M1 holds 13 stories (PBI-001..013) and M2-01 lands on PBI-014, the
canonical group-exposure-limit story whose R1.0->R1.2 evolution the history model
realizes concretely (FOUNDATION_MODEL sections 5.1 and 8).

Only scheduling metadata (owner, team, sprint, dates, version) is seeded; all
narrative content is authored, so no PBI is filler.
"""

from .common import RELEASE_ORDER, SPRINT_RELEASE, ac_id, iso, pbi_id, pick, sprint_day
from .content import banks
from .content.vocab import PEOPLE, ROLES, TEAMS

# The canonical story from the foundation model, pinned so history and eval
# scenarios can reference stable ids.
CANONICAL_KEY = "M2-01"
CANONICAL_PBI = "PBI-014"

# Modules are owned by teams with a stable bias, the way real delivery teams own
# areas -- this makes "which team owns the blast radius" a meaningful question.
MODULE_TEAM = {
    "M1": "Team-Falcon",
    "M2": "Team-Falcon",
    "M3": "Team-Harrier",
    "M4": "Team-Osprey",
    "M5": "Team-Kestrel",
    "M6": "Team-Merlin",
    "M7": "Team-Harrier",
}

# Authored cross-module dependencies: these are the real gating relationships from
# the module interaction map, not random edges.
DEPENDENCY_HINTS = {
    "M2-01": ["M2-03"],           # limit enforcement needs group aggregation
    "M2-03": ["M1-02"],           # group aggregation needs the related-party graph
    "M2-05": ["M2-01"],
    "M2-07": ["M5-03"],           # suspension is driven by breach detection
    "M2-13": ["M1-02", "M2-03"],
    "M3-03": ["M3-01"],
    "M3-05": ["M3-04"],
    "M3-07": ["M3-05"],
    "M4-01": ["M1-03", "M3-03"],  # onboarding wizard gates on KYC and documents
    "M4-02": ["M4-05"],
    "M4-07": ["M4-01"],
    "M4-08": ["M4-02", "M4-07"],
    "M5-03": ["M5-02"],
    "M5-04": ["M5-03"],
    "M5-06": ["M2-03"],           # headroom depends on exposure aggregation
    "M5-10": ["M5-03", "M7-06"],
    "M6-01": ["M2-03"],
    "M6-02": ["M2-03"],
    "M6-03": ["M5-12"],
    "M6-05": ["M2-03"],
    "M6-13": ["M7-08"],
    "M7-02": ["M7-01"],
    "M7-08": ["M7-04"],
    "M7-13": ["M7-02"],
}

# Delivery order: earlier modules shipped earlier. Within a module the bank order
# is the build order, which spreads stories across sprints coherently.
MODULE_START_SPRINT = {
    "M1": 0, "M2": 1, "M3": 3, "M4": 4, "M5": 6, "M6": 8, "M7": 2,
}

STATUS_BY_AGE = [
    (0.55, "Done"),
    (0.75, "In Test"),
    (0.88, "In Progress"),
    (1.00, "New"),
]


def _status_for(rng, sprint_idx):
    """Older sprints are more likely Done; recent ones still in flight."""
    from .common import SPRINT_ORDER
    progress = sprint_idx / max(1, len(SPRINT_ORDER) - 1)
    roll = rng.random() * 0.55 + progress * 0.45
    for threshold, status in STATUS_BY_AGE:
        if roll <= threshold:
            return status
    return "New"


def build_pbis(rng):
    """Return (pbis, key_to_id) with the correct, pre-imperfection content."""
    from .common import SPRINT_ORDER

    pbis = []
    key_to_id = {}
    n = 0

    for module, scenarios in banks.by_module():
        for position, scenario in enumerate(scenarios):
            n += 1
            pid = pbi_id(n)
            key_to_id[scenario["key"]] = pid

            sprint_idx = min(
                len(SPRINT_ORDER) - 1,
                MODULE_START_SPRINT[module] + position // 3,
            )
            sprint = SPRINT_ORDER[sprint_idx]
            release = SPRINT_RELEASE[sprint]

            created = sprint_day(sprint, rng.randrange(0, 5))
            modified = sprint_day(sprint, rng.randrange(6, 13))

            acceptance = [
                {"id": ac_id(pid, i + 1), "text": text, "kind": kind}
                for i, (kind, text) in enumerate(scenario["ac_facts"])
            ]

            pbi = {
                "id": pid,
                "title": scenario["title"],
                "type": "User Story" if scenario["priority"] != "Low" else "PBI",
                "module": module,
                "business_problem": scenario["business_problem"],
                "description": scenario["description"],
                "business_context": scenario["business_context"],
                "preconditions": list(scenario["preconditions"]),
                "acceptance_criteria": acceptance,
                "business_rules": list(scenario["business_rules"]),
                "negative_scenarios": list(scenario["negative_scenarios"]),
                "priority": scenario["priority"],
                "business_criticality": scenario["criticality"],
                "depends_on": [],  # resolved after all ids are known
                "owner": pick(rng, PEOPLE),
                "product_owner": pick(rng, PEOPLE),
                "dev_team": MODULE_TEAM[module],
                "status": _status_for(rng, sprint_idx),
                "sprint": sprint,
                "release": release,
                "created_date": iso(created),
                "modified_date": iso(modified),
                "version": 1,
                "quality_flags": [],
                # Generator-internal, stripped before emit:
                "_key": scenario["key"],
                "_role": pick(rng, ROLES),
            }
            pbis.append(pbi)

    # Resolve authored dependencies now that every key has an id.
    by_key = {p["_key"]: p for p in pbis}
    for key, depends_keys in DEPENDENCY_HINTS.items():
        if key not in by_key:
            continue
        by_key[key]["depends_on"] = [
            key_to_id[dk] for dk in depends_keys if dk in key_to_id
        ]

    # The canonical story is pinned at version 3 in R1.2: AC3 was added in R1.1 and
    # AC1 tightened in R1.2. build_history writes the matching history entries.
    canonical = by_key[CANONICAL_KEY]
    assert canonical["id"] == CANONICAL_PBI, (
        f"Bank ordering drifted: {CANONICAL_KEY} became {canonical['id']}, expected "
        f"{CANONICAL_PBI}. Fix the bank sizes rather than the assertion -- history "
        f"and eval scenarios depend on this id."
    )
    canonical["version"] = 3
    canonical["sprint"] = "S7"
    canonical["release"] = "R1.2"
    canonical["status"] = "Done"
    canonical["dev_team"] = "Team-Falcon"
    canonical["created_date"] = iso(sprint_day("S2", 2))
    canonical["modified_date"] = iso(sprint_day("S7", 9))

    return pbis, key_to_id


def strip_internal(pbis):
    """Remove generator-internal fields just before emit."""
    cleaned = []
    for p in pbis:
        cleaned.append({k: v for k, v in p.items() if not k.startswith("_")})
    return cleaned
