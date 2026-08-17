"""Inject the FOUNDATION_MODEL section 7 imperfections as a final seeded pass.

The golden rule: the SOURCE files carry the mess exactly as a connector would see
it -- imperfect, sometimes with a quality_flag a naive reader might trust, often
with no flag at all. GROUND TRUTH carries the corrected picture. Both come from the
same seed, so they are guaranteed consistent.

Deliberately, only a portion of each imperfection class is flagged in the source.
An imperfection that is always flagged is trivially discoverable and scores nothing;
the unflagged remainder is what actually tests the fabric.

Every mutation here appends a deviation record carrying both what the source now
asserts and what is actually correct.
"""

from .common import pick, pick_n, tc_id, pw_id

# How often an injected imperfection also leaves a visible quality_flag in the
# source. The rest are silent -- discoverable only by reasoning over the data.
FLAG_VISIBILITY = 0.45

# Vague rewrites used for the "ambiguous requirement" class. Each destroys the
# testable specificity of an AC without making it obviously broken.
VAGUE_REWRITES = [
    "The system should handle this appropriately.",
    "Behaviour should be reasonable and consistent with user expectations.",
    "The feature must work correctly in all relevant cases.",
    "Appropriate validation is applied as required by the business.",
    "The system responds in a suitable manner.",
]

# Tightenings applied when a PBI evolves in a later release. Each genuinely changes
# the expected result, which is what makes a non-updated test truly stale.
TIGHTENINGS = [
    ("exceed 100%", "reach or exceed 100%"),
    ("more than", "at least"),
    ("cannot exceed", "must remain strictly below"),
    ("at exactly the threshold value evaluates as a pass", "at exactly the threshold value evaluates as a breach"),
    ("2 seconds", "800 milliseconds"),
    ("90 days", "60 days"),
    ("25MB", "10MB"),
    ("blocks it", "blocks it, notifies the risk officer,"),
    ("is rejected", "is rejected and the submitting user is notified"),
    ("is blocked", "is blocked and a monitoring flag is raised"),
    ("shows a warning", "shows a blocking error"),
    ("immediately", "within one second"),
    ("is retained", "is retained for seven years"),
    ("requires a", "requires a countersigned"),
]


class Deviations:
    def __init__(self):
        self.records = []

    def add(self, klass, artifact, field, **kwargs):
        record = {
            "id": f"DEV-{len(self.records) + 1:04d}",
            "class": klass,
            "artifact": artifact,
            "field": field,
        }
        record.update(kwargs)
        self.records.append(record)
        return record


def _maybe_flag(rng, artifact, flag):
    """Flag the artifact in the source only some of the time."""
    if rng.random() < FLAG_VISIBILITY:
        if flag not in artifact["quality_flags"]:
            artifact["quality_flags"].append(flag)
        return True
    return False


def inject(rng, world, correct_ratio, incomplete_ratio, incorrect_ratio):
    """Mutate world's source artifacts; return the Deviations ledger.

    Ratios apply to the link-bearing population (test cases plus automation
    assets), which is where traceability actually lives.
    """
    dev = Deviations()
    tcs = world["test_cases"]
    assets = world["playwright"]
    pbis = world["pbis"]
    pbis_by_id = {p["id"]: p for p in pbis}

    population = len(tcs) + len(assets)
    incomplete_budget = int(round(population * incomplete_ratio))
    incorrect_budget = int(round(population * incorrect_ratio))

    _inject_ambiguous_requirements(rng, dev, pbis)
    stale_count = _inject_requirement_drift(rng, dev, pbis, tcs, world)

    # The drift pass already consumed part of the incorrect-or-stale budget.
    remaining_incorrect = max(0, incorrect_budget - stale_count)

    _inject_wrong_mappings(rng, dev, tcs, assets, pbis, remaining_incorrect)
    _inject_missing_links(rng, dev, tcs, assets, incomplete_budget)
    _inject_duplicates(rng, dev, tcs, assets)
    _inject_obsolete(rng, dev, tcs, assets)
    _inject_automation_health(rng, dev, assets)

    return dev


def _inject_ambiguous_requirements(rng, dev, pbis):
    """~10% of PBIs carry ambiguous or incomplete acceptance criteria."""
    target = int(round(len(pbis) * 0.10))
    # Never degrade the canonical story -- history and eval scenarios depend on it.
    candidates = [p for p in pbis if p["id"] != "PBI-014"]
    chosen = pick_n(rng, candidates, target)

    for pbi in chosen:
        acs = pbi["acceptance_criteria"]
        if len(acs) >= 4 and rng.random() < 0.4:
            # Incomplete: an AC that should exist was never written down. The
            # business rule it would have covered is still in business_rules,
            # which is how the gap is provable.
            removed = acs.pop(rng.randrange(len(acs)))
            pbi["quality_flags"].append("incomplete")
            dev.add(
                "ambiguous_requirement", pbi["id"], "acceptance_criteria",
                pbi_quality="incomplete",
                asserted=[a["id"] for a in acs],
                correct=[a["id"] for a in acs] + [removed["id"]],
                removed_ac=removed,
                note=("An acceptance criterion was dropped during refinement; the "
                      "business rule it covered remains in business_rules, so the "
                      "gap is detectable by comparing rules against ACs."),
            )
        else:
            # Ambiguous: the AC exists but is too vague to test.
            index = rng.randrange(len(acs))
            original = acs[index]["text"]
            acs[index] = dict(acs[index], text=pick(rng, VAGUE_REWRITES))
            pbi["quality_flags"].append("ambiguous")
            dev.add(
                "ambiguous_requirement", pbi["id"], "acceptance_criteria",
                pbi_quality="ambiguous",
                ac_id=acs[index]["id"],
                asserted=acs[index]["text"],
                correct=original,
                note="AC was rewritten vaguely and is no longer independently testable.",
            )


def _tighten(text):
    for needle, replacement in TIGHTENINGS:
        if needle in text:
            return text.replace(needle, replacement), needle, replacement
    return None, None, None


def _inject_requirement_drift(rng, dev, pbis, tcs, world):
    """PBIs that changed after their tests were written -> genuinely stale tests.

    The PBI's AC text advances; the covering test's step still asserts the old
    expected result. This is real staleness, checkable by diffing the step's
    expected against the current AC text.
    """
    tcs_by_ac = {}
    for tc in tcs:
        for ac_id in tc["_true_acs"]:
            tcs_by_ac.setdefault(ac_id, []).append(tc)

    # The canonical story first, then a handful of others that admit a tightening.
    candidates = []
    canonical = next((p for p in pbis if p["id"] == "PBI-014"), None)
    if canonical:
        candidates.append(canonical)
    others = [p for p in pbis
              if p["id"] != "PBI-014"
              and p["release"] in ("R1.0", "R1.1", "R1.2")
              and any(_tighten(a["text"])[0] for a in p["acceptance_criteria"])]
    candidates.extend(pick_n(rng, others, min(12, len(others))))

    stale_total = 0
    world.setdefault("drift", [])

    for pbi in candidates:
        options = [a for a in pbi["acceptance_criteria"] if _tighten(a["text"])[0]]
        if not options:
            continue
        ac = options[0] if pbi["id"] == "PBI-014" else pick(rng, options)
        new_text, needle, replacement = _tighten(ac["text"])
        old_text = ac["text"]
        ac["text"] = new_text

        if pbi["id"] != "PBI-014":
            pbi["version"] = max(2, pbi["version"] + 1)

        world["drift"].append({
            "pbi": pbi["id"],
            "ac_id": ac["id"],
            "before": old_text,
            "after": new_text,
            "needle": needle,
            "replacement": replacement,
        })

        for tc in tcs_by_ac.get(ac["id"], []):
            # The test still asserts the pre-change expected result.
            flagged = _maybe_flag(rng, tc, "stale_vs_requirement")
            stale_total += 1
            dev.add(
                "stale", tc["id"], "steps[].expected",
                status="stale",
                superseded_by=f"{pbi['id']} v{pbi['version']}",
                ac_id=ac["id"],
                asserted=old_text,
                correct=new_text,
                flagged_in_source=flagged,
                note=("PBI acceptance criterion was tightened in a later release; "
                      "this test still asserts the previous expected result."),
            )

    return stale_total


def _inject_wrong_mappings(rng, dev, tcs, assets, pbis, budget):
    """Repoint some TC->PBI and PW->TC edges at plausible-but-wrong targets."""
    if budget <= 0:
        return

    tc_share = int(round(budget * 0.6))
    pw_share = budget - tc_share

    # TC -> wrong PBI. "Plausible" means same module: a wrong mapping that is
    # obviously wrong teaches the fabric nothing.
    by_module = {}
    for pbi in pbis:
        by_module.setdefault(pbi["module"], []).append(pbi)

    eligible_tcs = [tc for tc in tcs if not tc["quality_flags"]]
    for tc in pick_n(rng, eligible_tcs, min(tc_share, len(eligible_tcs))):
        siblings = [p for p in by_module[tc["_module"]] if p["id"] != tc["_true_pbi"]]
        if not siblings:
            continue
        wrong = pick(rng, siblings)
        correct = list(tc["pbi_mapping"])
        tc["pbi_mapping"] = [wrong["id"]]
        # The AC coverage now references ACs of a PBI it is not mapped to, which
        # is precisely the inconsistency the fabric should surface.
        flagged = _maybe_flag(rng, tc, "wrong_pbi")
        dev.add(
            "incorrect", tc["id"], "pbi_mapping",
            asserted=[wrong["id"]],
            correct=correct,
            flagged_in_source=flagged,
            note=("Test is mapped to a plausible same-module PBI, but its ac_coverage "
                  "and step expectations derive from the correct PBI."),
        )

    # PW -> wrong TC, within the same module for the same reason.
    tcs_by_module = {}
    for tc in tcs:
        tcs_by_module.setdefault(tc["_module"], []).append(tc)

    eligible_assets = [a for a in assets if a["health"] == "healthy"]
    for asset in pick_n(rng, eligible_assets, min(pw_share, len(eligible_assets))):
        siblings = [t for t in tcs_by_module.get(asset["_module"], [])
                    if t["id"] != asset["_true_tc"]]
        if not siblings:
            continue
        wrong = pick(rng, siblings)
        correct = list(asset["tc_mapping"])
        asset["tc_mapping"] = [wrong["id"]]
        asset["health"] = "mismapped" if rng.random() < FLAG_VISIBILITY else "healthy"
        asset["_true_health"] = "mismapped"
        dev.add(
            "incorrect", asset["id"], "tc_mapping",
            asserted=[wrong["id"]],
            correct=correct,
            true_health="mismapped",
            flagged_in_source=asset["health"] == "mismapped",
            note="Automation asset points at the wrong test case in the same module.",
        )


def _inject_missing_links(rng, dev, tcs, assets, budget):
    """Drop edges that should exist: TC->PW mappings and PBI->TC coverage."""
    if budget <= 0:
        return

    automated = [tc for tc in tcs if tc["automation_mapping"]]
    pw_share = int(round(budget * 0.55))

    for tc in pick_n(rng, automated, min(pw_share, len(automated))):
        correct = list(tc["automation_mapping"])
        tc["automation_mapping"] = []
        # The status still claims Automated -- the mapping simply was never
        # recorded, which is the most common real-world incompleteness.
        flagged = _maybe_flag(rng, tc, "incomplete_ac_coverage") if rng.random() < 0.3 else False
        dev.add(
            "missing", tc["id"], "automation_mapping",
            should_exist=True,
            present_in_source=False,
            asserted=[],
            correct=correct,
            flagged_in_source=flagged,
            note=("Test is automated and the spec exists, but the automation mapping "
                  "was never recorded in the test management tool."),
        )

    # Drop some ac_coverage entries: the test genuinely exercises the AC in its
    # steps, but does not claim it, producing a false AC-level coverage gap.
    remaining = budget - pw_share
    candidates = [tc for tc in tcs if len(tc["ac_coverage"]) > 1]
    for tc in pick_n(rng, candidates, min(remaining, len(candidates))):
        correct = list(tc["ac_coverage"])
        dropped = tc["ac_coverage"].pop(rng.randrange(len(tc["ac_coverage"])))
        flagged = _maybe_flag(rng, tc, "incomplete_ac_coverage")
        dev.add(
            "missing", tc["id"], "ac_coverage",
            should_exist=True,
            present_in_source=False,
            asserted=list(tc["ac_coverage"]),
            correct=correct,
            dropped_ac=dropped,
            flagged_in_source=flagged,
            note=("The test's steps exercise this AC but it is not claimed in "
                  "ac_coverage, so AC-level coverage reporting understates reality."),
        )


def _inject_duplicates(rng, dev, tcs, assets):
    """Clone a few tests and specs with minor edits, as real estates accumulate."""
    group = 0

    candidates = [tc for tc in tcs if not tc["quality_flags"]]
    for original in pick_n(rng, candidates, min(9, len(candidates))):
        group += 1
        clone = dict(original)
        clone["id"] = tc_id(len(tcs) + 1)
        clone["title"] = original["title"] + " (regression)"
        clone["test_type"] = "Regression"
        clone["steps"] = [dict(s) for s in original["steps"]]
        if len(clone["steps"]) > 3:
            # "Minor edits": a reordered setup step and a reworded action.
            clone["steps"][2] = dict(clone["steps"][2],
                                     action=clone["steps"][2]["action"].replace(
                                         "Establish precondition:", "Precondition:"))
        clone["automation_mapping"] = []
        clone["automation_status"] = "Manual"
        clone["quality_flags"] = []
        # Injected artifact: it exists in the source but is not part of the
        # intended, pre-imperfection graph.
        clone["_injected"] = "duplicate"
        flagged = _maybe_flag(rng, clone, f"duplicate_of:{original['id']}")
        tcs.append(clone)
        dev.add(
            "duplicate", clone["id"], "steps",
            duplicate_group=f"G{group}",
            duplicate_of=original["id"],
            asserted="distinct test case",
            correct=f"near-identical to {original['id']}",
            flagged_in_source=flagged,
            note="Cloned test with cosmetic step edits; same flow, same assertions.",
        )

    pw_candidates = [a for a in assets if a["health"] == "healthy"]
    for original in pick_n(rng, pw_candidates, min(6, len(pw_candidates))):
        group += 1
        clone = dict(original)
        clone["id"] = pw_id(len(assets) + 1)
        clone["spec_path"] = original["spec_path"].replace(".spec.ts", "-v2.spec.ts")
        clone["surface"] = {k: list(v) for k, v in original["surface"].items()}
        clone["problems"] = ["duplicate_flow"]
        clone["health"] = "duplicate" if rng.random() < FLAG_VISIBILITY else "healthy"
        clone["_true_health"] = "duplicate"
        clone["_injected"] = "duplicate"
        assets.append(clone)
        dev.add(
            "duplicate", clone["id"], "spec_path",
            duplicate_group=f"G{group}",
            duplicate_of=original["id"],
            true_health="duplicate",
            asserted=clone["health"],
            correct="duplicate",
            flagged_in_source=clone["health"] == "duplicate",
            note="Second spec covering the same flow against the same selectors.",
        )


def _inject_obsolete(rng, dev, tcs, assets):
    """Tests and specs targeting behaviour that has since been removed."""
    candidates = [tc for tc in tcs if not tc["quality_flags"]]
    for tc in pick_n(rng, candidates, min(7, len(candidates))):
        flagged = _maybe_flag(rng, tc, "obsolete")
        tc["steps"].append({
            "n": len(tc["steps"]) + 1,
            "action": "Open the legacy exposure summary panel",
            "expected": "Legacy summary panel displays the pre-migration totals",
        })
        dev.add(
            "obsolete", tc["id"], "steps",
            obsolete=True,
            asserted="active test case",
            correct="obsolete -- targets the legacy exposure summary panel removed in R1.3",
            flagged_in_source=flagged,
            note=("Test exercises the legacy summary panel, which no longer exists in "
                  "the application surface."),
        )

    pw_candidates = [a for a in assets if a["health"] == "healthy"]
    for asset in pick_n(rng, pw_candidates, min(5, len(pw_candidates))):
        asset["surface"]["selectors"] = sorted(
            asset["surface"]["selectors"] + ["[data-t=legacy-exposure-summary]"]
        )
        asset["problems"] = asset["problems"] + ["targets_removed_behaviour"]
        asset["health"] = "obsolete" if rng.random() < FLAG_VISIBILITY else "healthy"
        asset["_true_health"] = "obsolete"
        dev.add(
            "obsolete", asset["id"], "surface.selectors",
            obsolete=True,
            true_health="obsolete",
            asserted=asset["health"],
            correct="obsolete",
            flagged_in_source=asset["health"] == "obsolete",
            note=("Spec drives [data-t=legacy-exposure-summary], a selector no longer "
                  "present on any page in the surface definition."),
        )


def _inject_automation_health(rng, dev, assets):
    """Flaky and broken specs -- the automation-health signal."""
    healthy = [a for a in assets if a["_true_health"] == "healthy"]

    flaky_targets = pick_n(rng, healthy, min(14, len(healthy)))
    for asset in flaky_targets:
        asset["problems"] = asset["problems"] + pick_n(
            rng, ["flaky_wait", "hardcoded_data", "brittle_selector"],
            1 if rng.random() < 0.6 else 2
        )
        asset["health"] = "flaky" if rng.random() < FLAG_VISIBILITY else "healthy"
        asset["_true_health"] = "flaky"
        dev.add(
            "automation_health", asset["id"], "health",
            true_health="flaky",
            asserted=asset["health"],
            correct="flaky",
            problems=asset["problems"],
            flagged_in_source=asset["health"] == "flaky",
            note="Spec uses arbitrary waits and/or hard-coded data; passes intermittently.",
        )

    still_healthy = [a for a in assets if a["_true_health"] == "healthy"]
    broken_targets = pick_n(rng, still_healthy, min(8, len(still_healthy)))
    for asset in broken_targets:
        # A broken spec drives a selector that does not exist on its own page.
        asset["surface"]["selectors"] = sorted(
            asset["surface"]["selectors"] + ["[data-t=removed-in-r13-panel]"]
        )
        asset["problems"] = asset["problems"] + ["broken_selector", "wrong_assertion"]
        asset["health"] = "broken" if rng.random() < FLAG_VISIBILITY else "healthy"
        asset["_true_health"] = "broken"
        dev.add(
            "automation_health", asset["id"], "health",
            true_health="broken",
            asserted=asset["health"],
            correct="broken",
            problems=asset["problems"],
            flagged_in_source=asset["health"] == "broken",
            note=("Spec targets [data-t=removed-in-r13-panel], which no page declares; "
                  "the run fails at selector resolution."),
        )
