"""Build ado/test_cases.json from PBI acceptance criteria.

Every test case is derived from real ACs of a real PBI and its steps reference the
real routes and selectors that content/surfaces.py declares for that PBI's module.
That derivation is what makes the sandbox internally consistent: a step's expected
result is the AC text itself, so when a later release edits an AC and the test is
not updated, the test is genuinely, checkably stale rather than nominally flagged.

Coverage shaping (FOUNDATION_MODEL section 5.2) happens here in the CORRECT pass:
some PBIs get no tests (uncovered) and some ACs are never referenced (partial AC
coverage). These are real coverage gaps, distinct from the section 7 imperfections
that are injected later and recorded as deviations.
"""

from .common import iso, pick, pick_n, sprint_day, tc_id, weighted_pick
from .content.surfaces import MODULE_SURFACES
from .content.vocab import BORROWERS, ENVIRONMENTS, PEOPLE

# AC kind -> the test type that most naturally verifies it.
KIND_TEST_TYPE = {
    "functional": "Functional",
    "boundary": "Boundary",
    "negative": "Negative",
    "business_rule": "Integration",
    "audit": "Integration",
}

# Roles that plausibly perform each module's flows, used for the login step.
MODULE_ROLE = {
    "M1": "Relationship Manager",
    "M2": "Credit Analyst",
    "M3": "Credit Analyst",
    "M4": "Underwriter",
    "M5": "Portfolio Manager",
    "M6": "Portfolio Manager",
    "M7": "System Administrator",
}


def split_ac(text):
    """Split an AC into (setup, action, outcome).

    Handles the Given/when/then shape the banks are authored in, and degrades
    gracefully to (None, None, text) for flat declarative ACs.
    """
    body = text.strip()
    setup = None

    if body.lower().startswith("given "):
        head, _, rest = body[6:].partition(", when ")
        if rest:
            setup, body = head, rest
        else:
            head, _, rest = body[6:].partition(", ")
            if rest:
                setup, body = head, rest
            else:
                body = body[6:]
    elif ", when " in body:
        head, _, rest = body.partition(", when ")
        setup, body = head, rest

    for separator in (", the ", ", it ", "; "):
        if separator in body:
            action, _, outcome = body.partition(separator)
            outcome = (separator.strip(", ;") + " " + outcome).strip()
            return setup, action.strip(), outcome.strip()

    return setup, None, body.strip()


def _sentence(text):
    text = text.strip()
    if not text:
        return text
    return text[0].upper() + text[1:]


def _steps_for(rng, pbi, covered_acs, surface):
    """5-15 meaningful steps referencing the module's real routes and selectors."""
    page = surface["pages"][0] if len(surface["pages"]) == 1 else surface["pages"][
        rng.randrange(len(surface["pages"]))
    ]
    route = page["route"]
    selectors = page["selectors"] + [
        s for comp in surface["components"] for s in comp["selectors"]
    ]

    steps = []

    def add(action, expected=None):
        steps.append({"n": len(steps) + 1, "action": action, "expected": expected})

    add(f"Log in as {MODULE_ROLE[pbi['module']]}")
    add(f"Navigate to {route}", f"{page['symbol']} is displayed")

    for precondition in pbi["preconditions"][:2]:
        add(f"Establish precondition: {precondition}")

    for ac in covered_acs:
        setup, action, outcome = split_ac(ac["text"])
        if setup:
            add(f"Establish state: {setup}")
        selector = pick(rng, selectors)
        if action:
            add(f"On {route}, using {selector}, {action}", _sentence(outcome))
        else:
            add(f"On {route}, inspect {selector} for this criterion",
                _sentence(outcome))

    if any(ac["kind"] == "audit" for ac in covered_acs):
        add("Open the audit trail for the affected entity",
            "An audit entry is present recording the acting user, timestamp and "
            "before/after values")

    # A test covering a single AC can bottom out below the 5-step floor the model
    # sets. Rather than pad, draw the remaining steps from the PBI's own business
    # rules and negative scenarios -- material the test genuinely ought to exercise.
    tail = []
    for rule in pbi["business_rules"]:
        tail.append((f"Confirm the governing business rule still holds: {rule}",
                     f"{_sentence(rule)} is enforced"))
    for negative in pbi["negative_scenarios"]:
        tail.append((f"Attempt the negative case: {negative}",
                     "The attempt is rejected with an explanatory message and no "
                     "state change is persisted"))
    tail.append((f"Reload {route} and re-read the affected fields",
                 "The outcome persists across a reload"))

    index = 0
    while len(steps) < 5 and index < len(tail):
        add(*tail[index])
        index += 1

    return steps[:15]


def _test_data_for(rng, pbi):
    borrower = pick(rng, BORROWERS)
    module = pbi["module"]
    if module in ("M2", "M5"):
        return [
            f"Borrower {borrower} in group G-{rng.randrange(100, 999)}",
            f"Facility F-{rng.randrange(1, 40)} committed "
            f"{rng.randrange(2, 25)}M, drawn {rng.randrange(0, 18)}M",
        ]
    if module == "M3":
        return [f"Borrower {borrower}", "Document pack: financial statement, tax return, board resolution"]
    if module == "M7":
        return [f"Test user in Team-{pick(rng, ['Falcon', 'Osprey', 'Kestrel'])}",
                f"Borrower {borrower}"]
    return [f"Borrower {borrower}"]


def _coverage_plan(rng, pbi):
    """Decide how many tests this PBI gets and which ACs each covers.

    Returns a list of AC-subsets (possibly empty -> the PBI is uncovered).
    """
    acs = pbi["acceptance_criteria"]
    criticality = pbi["business_criticality"]
    priority = pbi["priority"]

    # Uncovered PBIs are a deliberate, real coverage gap. Weighted so low-value
    # stories are far likelier to be uncovered than critical ones -- but a couple
    # of critical gaps are exactly what the eval scenarios need to find.
    uncovered_chance = {
        ("Critical", "Critical"): 0.02,
        ("High", "Critical"): 0.03,
    }.get((priority, criticality), 0.06 if criticality in ("Critical", "High") else 0.20)

    if rng.random() < uncovered_chance:
        return []

    target = weighted_pick(rng, [(2, 0.45), (3, 0.42), (4, 0.13)])
    if criticality == "Critical":
        target = max(target, 3)

    # Partial AC coverage: deliberately leave one AC unreferenced on a minority of
    # PBIs. This is the ONLY source of AC-level gaps in the correct pass -- the
    # remaining ACs are all distributed across the tests below, so a partial-coverage
    # finding is always traceable to this decision rather than to sampling luck.
    coverable = list(acs)
    if len(acs) >= 3 and rng.random() < 0.25:
        drop = rng.randrange(len(coverable))
        coverable = coverable[:drop] + coverable[drop + 1:]

    if not coverable:
        return []

    # Distribute every coverable AC round-robin so each is covered at least once.
    plans = [[] for _ in range(target)]
    for i, ac in enumerate(coverable):
        plans[i % target].append(ac)

    for i, plan in enumerate(plans):
        if not plan:
            plan.append(coverable[i % len(coverable)])
        # Realistic overlap: tests often assert a neighbouring criterion too.
        if len(coverable) > 1 and rng.random() < 0.35:
            extra = coverable[(i + 1) % len(coverable)]
            if extra not in plan:
                plan.append(extra)

    # Keep AC order stable within each test for readability.
    return [[ac for ac in coverable if ac in plan] for plan in plans]


def build_test_cases(rng, pbis):
    """Return (test_cases, coverage_truth) for the correct, pre-imperfection graph."""
    test_cases = []
    n = 0

    for pbi in pbis:
        surface = MODULE_SURFACES[pbi["module"]]
        plans = _coverage_plan(rng, pbi)

        for subset in plans:
            n += 1
            tid = tc_id(n)
            dominant_kind = subset[0]["kind"]
            test_type = KIND_TEST_TYPE[dominant_kind]
            # Weight the estate toward Functional / Regression / E2E per the model.
            if rng.random() < 0.22:
                test_type = weighted_pick(
                    rng, [("Regression", 0.45), ("E2E", 0.30), ("Workflow", 0.15), ("API", 0.10)]
                )

            sprint = pbi["sprint"]
            created = sprint_day(sprint, rng.randrange(4, 10))
            modified = sprint_day(sprint, rng.randrange(10, 14))

            objective = (
                f"Verify {pbi['title'][0].lower()}{pbi['title'][1:]} -- "
                + " ".join(_sentence(split_ac(ac["text"])[2]) for ac in subset[:2])
            )

            test_cases.append({
                "id": tid,
                "title": _title_for(pbi, subset),
                "objective": objective,
                "pbi_mapping": [pbi["id"]],
                "ac_coverage": [ac["id"] for ac in subset],
                "preconditions": list(pbi["preconditions"]),
                "test_data": _test_data_for(rng, pbi),
                "steps": _steps_for(rng, pbi, subset, surface),
                "test_type": test_type,
                "functional_area": surface["area"],
                "priority": pbi["priority"],
                "risk": pbi["business_criticality"],
                "automation_status": "Manual",       # set by build_playwright
                "automation_mapping": [],            # set by build_playwright
                "environment": pick(rng, ENVIRONMENTS),
                "owner": pick(rng, PEOPLE),
                "created_date": iso(created),
                "modified_date": iso(modified),
                "version": 1,
                "quality_flags": [],
                "_module": pbi["module"],
                "_true_pbi": pbi["id"],
                "_true_acs": [ac["id"] for ac in subset],
            })

    return test_cases


def _title_for(pbi, subset):
    kind = subset[0]["kind"]
    prefix = {
        "boundary": "Boundary:",
        "negative": "Negative:",
        "audit": "Audit:",
        "business_rule": "Rule:",
        "functional": "",
    }[kind]
    base = pbi["title"]
    return f"{prefix} {base}".strip()


def strip_internal(test_cases):
    return [{k: v for k, v in tc.items() if not k.startswith("_")} for tc in test_cases]
