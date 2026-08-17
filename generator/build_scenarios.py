"""Build scenarios/eval_scenarios.json -- the 10 QA questions as scored scenarios.

Expected answers are read out of ground truth (never hand-listed), so a scenario's
expected_answer_ids are exactly what the seed actually produced. Changing the seed
changes both together and the scenarios stay correct.

Covers the ten required areas from FOUNDATION_MODEL section 9: uncovered
requirements, incomplete AC coverage, tests without automation, obsolete/duplicate
automation, API-change impact, code-change regression, failure triage, weakly
covered critical workflows, tests misaligned to current requirement, and full
traceability of one PBI.
"""

from .content.surfaces import WORKFLOWS


def build_scenarios(world, truth, key_to_id):
    pbis_by_id = {p["id"]: p for p in world["pbis"]}
    tcs_by_id = {t["id"]: t for t in world["test_cases"]}
    coverage = truth["coverage_truth"]
    automation = truth["automation_truth"]
    links = truth["link_truth"]

    exposure_node = next(
        (nid for nid, v in truth["code_impact"].items()
         if v["symbol"] == "ExposureCalcService"), None
    )
    exposure_impact = truth["code_impact"].get(exposure_node, {})

    docrender_node = next(
        (nid for nid, v in truth["code_impact"].items()
         if v["symbol"] == "DocRenderClient"), None
    )
    docrender_impact = truth["code_impact"].get(docrender_node, {})

    # Critical PBIs whose coverage is weak: uncovered, or only partially covered
    # at AC level, or covered only by tests with no automation.
    weakly_covered = []
    for pbi in world["pbis"]:
        if pbi["business_criticality"] != "Critical":
            continue
        pid = pbi["id"]
        tcs = truth["correct_graph"]["pbi_to_test_cases"].get(pid, [])
        if not tcs:
            weakly_covered.append(pid)
            continue
        if pid in coverage["partial_ac_coverage"]:
            weakly_covered.append(pid)
            continue
        automated = any(
            truth["correct_graph"]["test_case_to_playwright"].get(t) for t in tcs
        )
        if not automated:
            weakly_covered.append(pid)
    weakly_covered = sorted(set(weakly_covered))

    unhealthy = sorted(
        aid for aid, health in automation["true_health"].items()
        if health in ("broken", "obsolete", "duplicate")
    )
    flaky = sorted(
        aid for aid, health in automation["true_health"].items() if health == "flaky"
    )

    # Failure triage: defects grouped by whether the cause is the application, the
    # automation estate, the environment, or the data.
    triage = {"Application": [], "Automation": [], "Environment": [], "Data": []}
    for defect in world["defects"]:
        bucket = defect["category"]
        if bucket in triage:
            triage[bucket].append(defect["id"])
    triage = {k: sorted(v) for k, v in triage.items()}

    onboard = WORKFLOWS["WF-ONBOARD"]
    onboard_pbis = sorted(
        key_to_id[k] for k in onboard["bank_keys"] if k in key_to_id
    )
    onboard_tcs = sorted(
        t for p in onboard_pbis
        for t in truth["correct_graph"]["pbi_to_test_cases"].get(p, [])
    )

    scenarios = [
        {
            "id": "SC-01",
            "question": "Which requirements have no test coverage at all?",
            "seed_change": None,
            "expected_path": ["PBI", "PBI-verified_by->TestCase (absent)"],
            "expected_answer_ids": {"pbis": coverage["uncovered_pbis"]},
            "why": ("A PBI with no verified_by edge to any test case is an outright "
                    "coverage gap. Some are low-value stories, but the critical ones "
                    "in this list are genuine risk."),
            "scoring": "precision/recall of returned IDs vs expected_answer_ids",
        },
        {
            "id": "SC-02",
            "question": "Which requirements are only partially covered at acceptance-criterion level?",
            "seed_change": None,
            "expected_path": ["PBI-has_ac->AC", "AC-verified_by->TestCase (absent for some ACs)"],
            "expected_answer_ids": {
                "pbis": sorted(coverage["partial_ac_coverage"]),
                "acceptance_criteria": sorted(
                    ac for acs in coverage["partial_ac_coverage"].values() for ac in acs
                ),
            },
            "why": ("PBI-level coverage looks complete while individual acceptance "
                    "criteria are never verified. This is the gap that PBI-level "
                    "coverage reporting structurally cannot see."),
            "scoring": "precision/recall of returned IDs vs expected_answer_ids",
        },
        {
            "id": "SC-03",
            "question": "Which high-priority test cases have no automation?",
            "seed_change": None,
            "expected_path": ["TestCase", "TestCase-automated_by->Playwright (absent)"],
            "expected_answer_ids": {
                "test_cases": coverage["unautomated_high_priority_tests"]
            },
            "why": ("High-priority manual tests are the regression risk when release "
                    "cadence increases. Note that some tests assert automation exists "
                    "while the mapping was never recorded -- see link_truth.missing_links."),
            "scoring": "precision/recall of returned IDs vs expected_answer_ids",
        },
        {
            "id": "SC-04",
            "question": "Which automation assets are obsolete, duplicated, or broken and should be retired or fixed?",
            "seed_change": None,
            "expected_path": ["Playwright", "Playwright-covers_surface->route/api (unresolvable or duplicated)"],
            "expected_answer_ids": {"playwright": unhealthy},
            "why": ("The source `health` field is only sometimes correct -- roughly half "
                    "of unhealthy assets still claim `healthy`. The true labels must be "
                    "derived from the assets' problems and surface, not trusted."),
            "scoring": "precision/recall of returned IDs vs expected_answer_ids",
        },
        {
            "id": "SC-05",
            "question": "If the exposure calculation changes, which QA assets need regression?",
            "seed_change": exposure_node,
            "expected_path": [
                "code->delegates_to<-Service", "Service<-handled_by<-API",
                "API<-covers_surface<-PW", "PW<-automated_by<-TC",
                "TC<-verified_by<-PBI", "PBI->raised_against<-Defect",
            ],
            "expected_answer_ids": {
                "pbis": exposure_impact.get("pbis", []),
                "test_cases": exposure_impact.get("test_cases", []),
                "playwright": exposure_impact.get("playwright", []),
                "defects": exposure_impact.get("defects", []),
            },
            "why": ("ExposureCalcService is a shared service feeding limit checks, "
                    "approval thresholds, covenant headroom and the exposure report; "
                    "regression must cover every downstream PBI/test across four modules."),
            "scoring": "precision/recall of returned IDs vs expected_answer_ids",
        },
        {
            "id": "SC-06",
            "question": "If the document render integration changes, which QA assets are impacted?",
            "seed_change": docrender_node,
            "expected_path": [
                "code->calls_external<-Service", "Service<-handled_by<-API",
                "API<-covers_surface<-PW", "PW<-automated_by<-TC", "TC<-verified_by<-PBI",
            ],
            "expected_answer_ids": {
                "pbis": docrender_impact.get("pbis", []),
                "test_cases": docrender_impact.get("test_cases", []),
                "playwright": docrender_impact.get("playwright", []),
                "defects": docrender_impact.get("defects", []),
            },
            "why": ("An external client with inbound calls_external edges from both the "
                    "memo and report export paths -- impact spans document management "
                    "and reporting, which are owned by different teams."),
            "scoring": "precision/recall of returned IDs vs expected_answer_ids",
        },
        {
            "id": "SC-07",
            "question": "A nightly run failed. Which failures are application defects versus automation, environment, or data problems?",
            "seed_change": None,
            "expected_path": ["Defect->category", "Defect-regressed->Playwright/Service"],
            "expected_answer_ids": {
                "application_defects": triage["Application"],
                "automation_problems": triage["Automation"],
                "environment_problems": triage["Environment"],
                "data_problems": triage["Data"],
                "flaky_automation": flaky,
            },
            "why": ("Triage quality is what makes a failing suite actionable. Flaky "
                    "assets are listed separately: they produce failures that are neither "
                    "application defects nor environment problems."),
            "scoring": "precision/recall per bucket vs expected_answer_ids",
        },
        {
            "id": "SC-08",
            "question": "Which business-critical requirements are weakly covered?",
            "seed_change": None,
            "expected_path": ["PBI(business_criticality=Critical)", "coverage + automation depth"],
            "expected_answer_ids": {"pbis": weakly_covered},
            "why": ("Critical PBIs that are uncovered, partially covered at AC level, or "
                    "covered only by unautomated tests. This is the question a release "
                    "manager actually asks before sign-off."),
            "scoring": "precision/recall of returned IDs vs expected_answer_ids",
        },
        {
            "id": "SC-09",
            "question": "Which tests no longer match the current version of their requirement?",
            "seed_change": None,
            "expected_path": ["PBI(version>=2)-has_ac->AC", "AC-verified_by->TestCase(status=stale)"],
            "expected_answer_ids": {
                "test_cases": links["stale_tests"],
                "pbis": sorted({
                    tcs_by_id[t]["_true_pbi"] for t in links["stale_tests"]
                    if t in tcs_by_id
                }),
            },
            "why": ("The PBI's acceptance criterion was tightened in a later release and "
                    "the covering test still asserts the previous expected result. Only "
                    "some carry a stale_vs_requirement flag; the rest must be found by "
                    "comparing step expectations against current AC text and history."),
            "scoring": "precision/recall of returned IDs vs expected_answer_ids",
        },
        {
            "id": "SC-10",
            "question": "Show the full traceability of PBI-014 from requirement to code, tests, automation and defects.",
            "seed_change": None,
            "expected_path": [
                "PBI->has_ac->AC", "AC->verified_by->TC", "TC->automated_by->PW",
                "PW->covers_surface->API", "API->handled_by->Controller",
                "Controller->delegates_to->Service", "Service->depends_on_shared->ExposureCalcService",
                "Defect->raised_against->PBI",
            ],
            "expected_answer_ids": {
                "pbis": [truth["canonical_traceability"]["pbi"]],
                "acceptance_criteria": truth["canonical_traceability"]["acceptance_criteria"],
                "test_cases": truth["canonical_traceability"]["test_cases"],
                "playwright": truth["canonical_traceability"]["playwright"],
                "defects": truth["canonical_traceability"]["defects"],
                "depends_on": truth["canonical_traceability"]["depends_on"],
            },
            "why": ("The canonical story from the foundation model, evolved across R1.0 "
                    "to R1.2. Full traceability must survive the fact that one covering "
                    "test is stale and its automation was re-pointed."),
            "scoring": "precision/recall of returned IDs vs expected_answer_ids",
        },
        {
            "id": "SC-11",
            "question": "Which QA assets cover the end-to-end onboarding workflow, and where is it weakest?",
            "seed_change": None,
            "expected_path": ["Workflow->PBI", "PBI->verified_by->TC", "TC->automated_by->PW"],
            "expected_answer_ids": {
                "pbis": onboard_pbis,
                "test_cases": onboard_tcs,
                "playwright": sorted(
                    pw for t in onboard_tcs
                    for pw in truth["correct_graph"]["test_case_to_playwright"].get(t, [])
                ),
            },
            "why": ("WF-ONBOARD spans four modules and six APIs. Workflow-level coverage "
                    "is invisible to per-module coverage reporting, which is why a "
                    "multi-screen workflow is the classic blind spot."),
            "scoring": "precision/recall of returned IDs vs expected_answer_ids",
        },
    ]

    return scenarios
