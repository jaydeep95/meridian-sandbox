"""Build ado/defects.json.

Defects are derived from real acceptance criteria: a defect's `expected` quotes the
AC it violates (with the AC id), and its relationships point at the PBI that owns
that AC, the test cases that cover it, and the automation that runs them. Root
causes name real code-graph symbols, so "which defects touch ExposureCalcService"
is answerable from the data rather than by keyword luck.

DEF-018 is pinned to the canonical undrawn-committed defect from FOUNDATION_MODEL
section 5.3 so the worked example in the model exists in the emitted data.
"""

from .common import def_id, iso, pick, pick_n, sprint_day, weighted_pick
from .content.surfaces import MODULE_SURFACES
from .content.vocab import BROWSERS, ENVIRONMENTS, PEOPLE

CANONICAL_DEFECT = "DEF-018"

CATEGORIES = [
    ("Application", 0.34),
    ("Regression", 0.18),
    ("Data", 0.11),
    ("Environment", 0.08),
    ("Automation", 0.10),
    ("API_Integration", 0.09),
    ("Performance", 0.05),
    ("Configuration", 0.05),
]

# Plausible root causes phrased against the real code layers of each module.
ROOT_CAUSES = {
    "M1": [
        ("KYC completeness summed all parties rather than controlling parties only",
         "CustomerService", "Restricted the completeness aggregate to controlling relationships"),
        ("Registration-number uniqueness check omitted the jurisdiction in the key",
         "CustomerRepository", "Added jurisdiction to the uniqueness index"),
        ("Screening result cache returned the prior result after a legal-name change",
         "KycService", "Keyed the screening cache on name version"),
    ],
    "M2": [
        ("Aggregation query filtered on status='DRAWN'", "ExposureCalcService",
         "Fixed aggregation predicate to include undrawn committed facilities"),
        ("Limit check compared against the proposed rather than the approved limit",
         "LimitService", "Resolved the effective limit from approved records only"),
        ("Currency conversion used the render-time rate instead of the stored daily rate",
         "ExposureCalcService", "Switched to the stored rate for the aggregation date"),
        ("Collateral netting double-counted collateral pledged to two facilities",
         "CollateralNettingRule", "Deduplicated pledges before applying haircuts"),
    ],
    "M3": [
        ("Checklist matched any document version rather than the latest unexpired one",
         "StageDocumentRule", "Restricted matching to latest, unexpired versions"),
        ("Publish handler wrote through to the draft row, leaving published memos mutable",
         "CreditMemoService", "Made publication copy-on-write and enforced immutability"),
        ("Render timeout returned a truncated buffer as a successful response",
         "DocRenderClient", "Propagated the timeout as an explicit render failure"),
    ],
    "M4": [
        ("Dual-approval check compared approver ids as strings of differing case",
         "DualApprovalRule", "Normalised approver identity comparison"),
        ("Stage gate evaluated only the owning module's gates, skipping upstream ones",
         "StageGateRule", "Evaluated the full gate set for the target stage"),
        ("Authority limit was read from the session rather than the current matrix",
         "ApprovalService", "Resolved authority from PermissionService per request"),
    ],
    "M5": [
        ("Severity classification used absolute shortfall rather than the tolerance band",
         "BreachSeverityRule", "Classified against configured tolerance bands"),
        ("Threshold resolution used the current covenant version for historical tests",
         "CovenantThresholdRule", "Resolved the threshold in force at the test date"),
        ("Breach was raised before the test result transaction committed",
         "MonitoringService", "Moved breach raising inside the committing transaction"),
    ],
    "M6": [
        ("As-of report filtered current state instead of reconstructing historical state",
         "ReportingService", "Implemented as-of reconstruction from the transaction history"),
        ("Report scope applied parameters after scoping, allowing scope widening",
         "ReportScopeRule", "Applied team scoping after parameter validation"),
        ("Export dropped rows crossing a sheet boundary without warning",
         "ExportService", "Paginated the export and surfaced the row count"),
    ],
    "M7": [
        ("Permission cache was not invalidated on role revocation",
         "PermissionService", "Invalidated the permission cache on matrix and role changes"),
        ("Team scoping was applied per screen rather than in the repository layer",
         "TeamScopeRule", "Moved scoping into the repository predicate"),
        ("Notification dispatch retried without an idempotency key, duplicating delivery",
         "NotificationService", "Added an idempotency key to dispatch"),
    ],
}

FAILURE_PHRASINGS = [
    "The condition is not enforced; the action completes as though the rule did not exist.",
    "The value shown differs from the expected result and no error is surfaced.",
    "The operation is rejected even though the criterion is satisfied.",
    "The check passes intermittently, depending on the order of prior actions.",
    "The result is computed from stale state and does not reflect the current record.",
]


def build_defects(rng, pbis, test_cases, assets, target=40):
    """Create defects against real ACs, wired to the tests and automation covering them."""
    tcs_by_pbi = {}
    for tc in test_cases:
        tcs_by_pbi.setdefault(tc["_true_pbi"], []).append(tc)
    pw_by_tc = {a["_true_tc"]: a for a in assets}

    # Candidate PBIs: those with tests, weighted toward higher criticality where
    # defects genuinely cluster.
    candidates = [p for p in pbis if tcs_by_pbi.get(p["id"])]
    weights = {"Critical": 3.0, "High": 2.0, "Medium": 1.0, "Low": 0.5}
    pool = []
    for p in candidates:
        pool.extend([p] * int(weights[p["business_criticality"]] * 2))

    defects = []
    used = set()
    n = 0

    while len(defects) < target and pool:
        n += 1
        pbi = pool[rng.randrange(len(pool))]
        acs = pbi["acceptance_criteria"]
        ac = acs[rng.randrange(len(acs))]
        signature = (pbi["id"], ac["id"])
        if signature in used and len(used) < len(candidates):
            continue
        used.add(signature)

        did = def_id(len(defects) + 1)
        module = pbi["module"]
        cause_text, symbol, resolution = pick(rng, ROOT_CAUSES[module])

        related_tcs = tcs_by_pbi.get(pbi["id"], [])
        # Several defects tie to multiple test cases, per the model.
        linked_tcs = pick_n(rng, [t["id"] for t in related_tcs],
                            min(len(related_tcs), 2 if rng.random() < 0.35 else 1))
        linked_pw = [pw_by_tc[t]["id"] for t in linked_tcs if t in pw_by_tc]

        category = weighted_pick(rng, CATEGORIES)
        severity = weighted_pick(rng, [("Critical", 0.10), ("High", 0.32),
                                       ("Medium", 0.40), ("Low", 0.18)])
        sprint = pbi["sprint"]
        created = sprint_day(sprint, rng.randrange(9, 14))

        # Reopened defects carry a higher version and a later resolution.
        reopened = rng.random() < 0.18
        status = weighted_pick(rng, [("Closed", 0.55), ("Fixed", 0.18),
                                     ("Open", 0.17), ("Deferred", 0.10)])
        if reopened:
            status = "Closed"
        version = 4 if reopened else (2 if status in ("Closed", "Fixed") else 1)
        resolved = sprint_day(sprint, 13) if status in ("Closed", "Fixed") else None

        defects.append({
            "id": did,
            "title": _title_for(pbi, ac, cause_text),
            "description": (
                f"{pbi['title']} does not behave as specified by {ac['id']}. "
                f"Observed while exercising {pbi['module']} {MODULE_SURFACES[module]['area']}."
            ),
            "steps_to_reproduce": _repro_steps(rng, pbi, ac, module),
            "expected": f"{ac['text']} ({ac['id']})",
            "actual": pick(rng, FAILURE_PHRASINGS),
            "severity": severity,
            "priority": pbi["priority"],
            "environment": pick(rng, ENVIRONMENTS),
            "browser": pick(rng, BROWSERS),
            "pbi_relationship": [pbi["id"]],
            "test_case_relationship": linked_tcs,
            "automation_relationship": linked_pw,
            "component": f"{module}/{symbol}",
            "root_cause": cause_text,
            "dev": pick(rng, PEOPLE),
            "team": pbi["dev_team"],
            "reporter": pick(rng, PEOPLE),
            "status": status,
            "category": category,
            "created_date": iso(created),
            "resolved_date": iso(resolved) if resolved else None,
            "resolution": resolution if status in ("Closed", "Fixed") else None,
            "version": version,
            "quality_flags": [],
            "_module": module,
            "_reopened": reopened,
            "_ac": ac["id"],
            "_symbol": symbol,
        })

    _pin_canonical(defects, pbis, test_cases, assets)
    return defects


def _pin_canonical(defects, pbis, test_cases, assets):
    """Force DEF-018 to be the model's worked example against PBI-014-AC3."""
    if len(defects) < 18:
        return
    canonical = defects[17]
    pbi = next((p for p in pbis if p["id"] == "PBI-014"), None)
    if pbi is None:
        return
    ac3 = next((a for a in pbi["acceptance_criteria"] if a["id"] == "PBI-014-AC3"), None)
    if ac3 is None:
        return

    linked_tcs = [tc["id"] for tc in test_cases if tc["_true_pbi"] == "PBI-014"][:2]
    linked_pw = [a["id"] for a in assets if a["_true_tc"] in linked_tcs]

    canonical.update({
        "title": "Undrawn committed excluded from group exposure",
        "description": (
            "Group exposure aggregation sums only drawn balances, so a group shows "
            "headroom it does not have and a drawdown that should breach the group "
            "limit is permitted."
        ),
        "steps_to_reproduce": [
            "Log in as Credit Analyst",
            "Open a group holding one drawn facility and one undrawn committed facility",
            "Navigate to /facilities/:id and read [data-t=group-utilisation]",
            "Compare the displayed utilisation against drawn plus undrawn committed",
        ],
        "expected": f"{ac3['text']} ({ac3['id']})",
        "actual": "Only drawn amounts summed; group shows headroom it doesn't have",
        "severity": "High",
        "priority": "High",
        "pbi_relationship": ["PBI-014"],
        "test_case_relationship": linked_tcs,
        "automation_relationship": linked_pw,
        "component": "M2/ExposureCalcService",
        "root_cause": "Aggregation query filtered on status='DRAWN'",
        "status": "Closed",
        "category": "Application",
        "resolution": "Fixed aggregation predicate",
        "version": 4,
        "_module": "M2",
        "_reopened": True,
        "_ac": "PBI-014-AC3",
        "_symbol": "ExposureCalcService",
    })


def _title_for(pbi, ac, cause_text):
    kind_prefix = {
        "boundary": "Boundary not enforced",
        "negative": "Invalid input accepted",
        "business_rule": "Business rule bypassed",
        "audit": "Audit entry missing",
        "functional": "Incorrect behaviour",
    }[ac["kind"]]
    return f"{kind_prefix}: {pbi['title'][0].lower()}{pbi['title'][1:]}"


def _repro_steps(rng, pbi, ac, module):
    surface = MODULE_SURFACES[module]
    page = surface["pages"][rng.randrange(len(surface["pages"]))]
    selector = pick(rng, page["selectors"])
    steps = [
        f"Log in with a role permitted to access {surface['area']}",
        f"Navigate to {page['route']}",
    ]
    if pbi["preconditions"]:
        steps.append(f"Establish precondition: {pbi['preconditions'][0]}")
    steps.append(f"Exercise the criterion described by {ac['id']} via {selector}")
    steps.append("Observe the result against the expected behaviour below")
    return steps


def strip_internal(defects):
    return [{k: v for k, v in d.items() if not k.startswith("_")} for d in defects]
