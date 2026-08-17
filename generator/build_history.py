"""Build history/history_log.json.

Every artifact at version >= 2 gets ordered history entries. The canonical
PBI-014 R1.0 -> R1.2 evolution from FOUNDATION_MODEL section 8 is realized
concretely: v1 in R1.0, AC3 added in R1.1, AC1 tightened in R1.2 with the
covering test left un-updated and the automation re-pointed.

History is a first-class source, not a changelog: the fabric must be able to answer
"how did this evolve" as well as "what is true now".
"""

from .common import iso, pick, sprint_day
from .content.vocab import PEOPLE

CHANGE_TYPES = [
    "status_changed", "owner_changed", "mapping_changed", "ac_added",
]


def build_history(rng, world):
    entries = []
    pbis_by_id = {p["id"]: p for p in world["pbis"]}
    drift_by_pbi = {d["pbi"]: d for d in world.get("drift", [])}

    canonical = pbis_by_id.get("PBI-014")
    canonical_tcs = [tc for tc in world["test_cases"] if tc["_true_pbi"] == "PBI-014"]
    canonical_pw = [a for a in world["playwright"]
                    if a["_true_tc"] in {t["id"] for t in canonical_tcs}]

    # --- The canonical worked example, written explicitly ---
    if canonical:
        ac3 = next((a for a in canonical["acceptance_criteria"]
                    if a["id"] == "PBI-014-AC3"), None)
        ac1 = next((a for a in canonical["acceptance_criteria"]
                    if a["id"] == "PBI-014-AC1"), None)
        first_tc = canonical_tcs[0]["id"] if canonical_tcs else None
        second_tc = canonical_tcs[1]["id"] if len(canonical_tcs) > 1 else None
        first_pw = canonical_pw[0]["id"] if canonical_pw else None

        entries.append({
            "artifact": "PBI-014", "version": 1, "release": "R1.0",
            "date": iso(sprint_day("S2", 2)), "actor": pick(rng, PEOPLE),
            "change_type": "created",
            "before": None,
            "after": {"title": canonical["title"], "acceptance_criteria_count": 2},
            "note": (f"Group exposure limit enforcement specified with AC1 and AC2"
                     + (f"; verified by {first_tc}" if first_tc else "")
                     + (f", automated by {first_pw}" if first_pw else "")),
        })

        if ac3:
            entries.append({
                "artifact": "PBI-014", "version": 2, "release": "R1.1",
                "date": iso(sprint_day("S4", 6)), "actor": pick(rng, PEOPLE),
                "change_type": "ac_added",
                "before": {"acceptance_criteria_count": 2},
                "after": {"added_ac": ac3["id"], "text": ac3["text"]},
                "note": (f"Undrawn committed facilities brought into aggregation"
                         + (f"; coverage extended to {second_tc}" if second_tc else "")),
            })

        if ac1:
            drift = drift_by_pbi.get("PBI-014")
            before_text = drift["before"] if drift else ac1["text"]
            entries.append({
                "artifact": "PBI-014", "version": 3, "release": "R1.2",
                "date": iso(sprint_day("S7", 9)), "actor": pick(rng, PEOPLE),
                "change_type": "ac_modified",
                "before": {"acceptance_criteria": before_text},
                "after": {"acceptance_criteria": ac1["text"]},
                "note": ("Tightened AC1 threshold"
                         + (f"; {first_tc} not updated -> becomes stale" if first_tc else "")),
            })

    # --- Requirement drift on the other evolved PBIs ---
    for drift in world.get("drift", []):
        if drift["pbi"] == "PBI-014":
            continue
        pbi = pbis_by_id[drift["pbi"]]
        entries.append({
            "artifact": pbi["id"], "version": pbi["version"], "release": pbi["release"],
            "date": iso(sprint_day(pbi["sprint"], 11)), "actor": pick(rng, PEOPLE),
            "change_type": "ac_modified",
            "before": {"acceptance_criteria": drift["before"]},
            "after": {"acceptance_criteria": drift["after"]},
            "note": (f"{drift['ac_id']} tightened after the covering tests were written; "
                     f"tests asserting the previous expected result are now stale."),
        })

    # --- Reopened defects ---
    for defect in world["defects"]:
        if not defect.get("_reopened"):
            continue
        entries.append({
            "artifact": defect["id"], "version": 2, "release": "R1.1",
            "date": defect["created_date"], "actor": defect["dev"],
            "change_type": "status_changed",
            "before": {"status": "Open"}, "after": {"status": "Closed"},
            "note": f"Initial fix applied: {defect.get('resolution') or 'fix applied'}",
        })
        entries.append({
            "artifact": defect["id"], "version": 3, "release": "R1.2",
            "date": defect["resolved_date"] or defect["created_date"],
            "actor": defect["reporter"],
            "change_type": "reopened",
            "before": {"status": "Closed"}, "after": {"status": "Open"},
            "note": "Reproduced in a later environment; the original fix did not cover "
                    "every aggregation path.",
        })
        entries.append({
            "artifact": defect["id"], "version": 4, "release": "R1.3",
            "date": defect["resolved_date"] or defect["created_date"],
            "actor": defect["dev"],
            "change_type": "status_changed",
            "before": {"status": "Open"}, "after": {"status": "Closed"},
            "note": f"Second fix: {defect.get('resolution') or 'fix applied'}",
        })

    # --- Generic versioned-artifact history for test cases and automation ---
    for tc in world["test_cases"]:
        if tc["version"] < 2:
            continue
        entries.append({
            "artifact": tc["id"], "version": tc["version"], "release": "R1.2",
            "date": tc["modified_date"], "actor": tc["owner"],
            "change_type": "mapping_changed",
            "before": {"automation_status": "Manual"},
            "after": {"automation_status": tc["automation_status"]},
            "note": "Automation status updated during the regression pack review.",
        })

    for asset in world["playwright"]:
        if asset["version"] < 2:
            continue
        entries.append({
            "artifact": asset["id"], "version": asset["version"], "release": "R1.2",
            "date": asset["modified_date"], "actor": pick(rng, PEOPLE),
            "change_type": "mapping_changed",
            "before": {"tc_mapping": asset["tc_mapping"]},
            "after": {"tc_mapping": asset["tc_mapping"]},
            "note": "Spec re-pointed during the R1.2 suite reorganisation.",
        })

    entries.sort(key=lambda e: (e["date"], e["artifact"], e["version"]))
    return entries


def bump_versions_for_history(rng, world):
    """Advance versions on a realistic slice of tests and specs before history runs."""
    for tc in world["test_cases"]:
        if rng.random() < 0.22:
            tc["version"] = 2
    for asset in world["playwright"]:
        if rng.random() < 0.18:
            asset["version"] = 2
            # A re-pointed spec is the R1.2 story: keep modified_date later.
            asset["modified_date"] = asset["created_date"]
