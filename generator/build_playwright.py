"""Build playwright/automation_inventory.json.

Each asset automates a real test case and its `surface` block lists the routes,
APIs and selectors that content/surfaces.py declares for that test's module -- so
a spec's selectors exist on the page it claims to drive, and its APIs exist in the
code graph. Phase 4 writes the actual .spec.ts files against exactly these paths.

All assets are created healthy here. Health degradation (flaky/broken/obsolete/
duplicate/mismapped) is injected in the section 7 pass so every unhealthy asset has
a matching ground-truth record.
"""

from .common import iso, pick, pick_n, pw_id, sprint_day
from .content.surfaces import MODULE_SURFACES

# Roughly how much of the manual estate is automated, biased to higher priority.
AUTOMATION_RATE = {
    "Critical": 0.50,
    "High": 0.40,
    "Medium": 0.26,
    "Low": 0.12,
}

SPEC_DIR = {
    "M1": "tests/customer",
    "M2": "tests/exposure",
    "M3": "tests/documents",
    "M4": "tests/workflow",
    "M5": "tests/covenants",
    "M6": "tests/reporting",
    "M7": "tests/admin",
}


def _slug(text, limit=6):
    cleaned = []
    for ch in text.lower():
        if ch.isalnum():
            cleaned.append(ch)
        elif ch in " -_/":
            cleaned.append(" ")
    words = [w for w in "".join(cleaned).split() if w not in
             ("the", "a", "an", "and", "of", "to", "on", "for", "per", "with", "is")]
    return "-".join(words[:limit]) or "spec"


def _surface_for(rng, module, test_case):
    """Routes, APIs and selectors this spec actually drives."""
    surface = MODULE_SURFACES[module]
    pages = surface["pages"]
    page = pages[rng.randrange(len(pages))]

    selectors = list(page["selectors"])
    for comp in surface["components"]:
        if rng.random() < 0.55:
            selectors.extend(comp["selectors"])
    selectors = pick_n(rng, selectors, min(len(selectors), rng.randrange(2, 5)))

    apis = surface["apis"]
    chosen_apis = pick_n(rng, apis, min(len(apis), rng.randrange(1, 3)))

    return {
        "routes": [page["route"]],
        "apis": [f"{a['method']} {a['path']}" for a in chosen_apis],
        "selectors": sorted(selectors),
    }, page


def _page_objects(rng, module, page):
    surface = MODULE_SURFACES[module]
    objects = [page["symbol"].replace("Page", "Page")]
    for comp in surface["components"]:
        if rng.random() < 0.6:
            objects.append(comp["symbol"])
    if module in ("M1", "M2", "M4", "M5") and rng.random() < 0.4:
        objects.append("AuditPage")
    return objects


def build_playwright(rng, test_cases, pbis_by_id):
    """Create automation assets for a subset of test cases; mutates test_cases."""
    assets = []
    n = 0

    for tc in test_cases:
        risk = tc["risk"]
        if rng.random() >= AUTOMATION_RATE.get(risk, 0.3):
            # Left manual. High-priority manual tests are the "missing automation"
            # signal the eval scenarios look for; recorded in ground truth later.
            if tc["priority"] in ("Critical", "High") and rng.random() < 0.45:
                tc["automation_status"] = "Planned"
            continue

        n += 1
        pid = pw_id(n)
        module = tc["_module"]
        surface_block, page = _surface_for(rng, module, tc)

        sprint = pbis_by_id[tc["_true_pbi"]]["sprint"]
        created = sprint_day(sprint, rng.randrange(8, 13))

        assets.append({
            "id": pid,
            "title": _title_for(tc),
            "spec_path": f"{SPEC_DIR[module]}/{_slug(tc['title'])}.spec.ts",
            "page_objects": _page_objects(rng, module, page),
            "tc_mapping": [tc["id"]],
            "surface": surface_block,
            "health": "healthy",
            "problems": [],
            "created_date": iso(created),
            "modified_date": iso(created),
            "version": 1,
            "_module": module,
            "_true_tc": tc["id"],
            "_true_health": "healthy",
        })

        tc["automation_status"] = "Automated"
        tc["automation_mapping"] = [pid]

    return assets


def _title_for(tc):
    title = tc["title"]
    for prefix in ("Boundary: ", "Negative: ", "Audit: ", "Rule: "):
        if title.startswith(prefix):
            title = title[len(prefix):]
            break
    return title[0].lower() + title[1:]


def strip_internal(assets):
    return [{k: v for k, v in a.items() if not k.startswith("_")} for a in assets]
