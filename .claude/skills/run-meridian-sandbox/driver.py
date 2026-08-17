#!/usr/bin/env python3
"""Validate Meridian sandbox generator content banks.

There is no assembled app yet (Phase 1 of the qa-sandbox-builder spec is
still in progress: only raw scenario-bank content exists under
generator/content/, not the generator script that assembles it into
/data/ado/pbis.json). This is the "drive it" harness for the current
state of the unit: it imports every content module, validates each
scenario record against the intermediate schema those banks follow
(see generator/content/pbi_m1.py + reference/FOUNDATION_MODEL.md §5.1),
and prints a realism report. Run it after adding/editing any
generator/content/pbi_*.py file.
"""
import argparse
import importlib.util
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
CONTENT_DIR = REPO_ROOT / "generator" / "content"

AC_KINDS = {"functional", "boundary", "negative", "business_rule", "audit"}
PRIORITIES = {"Critical", "High", "Medium", "Low"}
REQUIRED_SCENARIO_FIELDS = [
    "key", "module", "title", "business_problem", "description",
    "business_context", "preconditions", "ac_facts", "business_rules",
    "negative_scenarios", "priority", "criticality",
]
VOCAB_LISTS = [
    "MODULES", "ROLES", "TEAMS", "PEOPLE", "BORROWERS", "GUARANTORS",
    "FACILITY_TYPES", "DOCUMENT_TYPES", "COVENANT_TYPES", "REPORT_TYPES",
    "KYC_ITEMS", "STAGES", "RELEASES", "SPRINTS", "ENVIRONMENTS",
    "BROWSERS", "PERMISSION_ROLES",
]


def load_module(path: Path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def validate_scenario_bank(modname, scenarios, errors):
    seen_keys = set()
    kind_counts, priority_counts, criticality_counts = {}, {}, {}
    for i, s in enumerate(scenarios):
        loc = f"{modname}[{i}] ({s.get('key', '?')})"
        for field in REQUIRED_SCENARIO_FIELDS:
            if field not in s:
                errors.append(f"{loc}: missing field '{field}'")
        key = s.get("key")
        if key in seen_keys:
            errors.append(f"{loc}: duplicate key '{key}'")
        seen_keys.add(key)

        ac_facts = s.get("ac_facts", [])
        if not (3 <= len(ac_facts) <= 5):
            errors.append(
                f"{loc}: ac_facts has {len(ac_facts)} entries, model §5.1 expects 3-5"
            )
        for kind, _text in ac_facts:
            if kind not in AC_KINDS:
                errors.append(f"{loc}: unknown AC kind '{kind}'")
            kind_counts[kind] = kind_counts.get(kind, 0) + 1

        priority = s.get("priority")
        if priority not in PRIORITIES:
            errors.append(f"{loc}: invalid priority '{priority}'")
        priority_counts[priority] = priority_counts.get(priority, 0) + 1

        criticality = s.get("criticality")
        if criticality not in PRIORITIES:
            errors.append(f"{loc}: invalid criticality '{criticality}'")
        criticality_counts[criticality] = criticality_counts.get(criticality, 0) + 1

    return kind_counts, priority_counts, criticality_counts


def validate_vocab(mod, errors):
    missing = [name for name in VOCAB_LISTS if not hasattr(mod, name)]
    for name in missing:
        errors.append(f"vocab: missing expected table '{name}'")
    modules = getattr(mod, "MODULES", {})
    expected_modules = {f"M{i}" for i in range(1, 8)}
    missing_modules = expected_modules - set(modules)
    if missing_modules:
        errors.append(f"vocab.MODULES: missing keys {sorted(missing_modules)}")
    return {name: len(getattr(mod, name)) for name in VOCAB_LISTS if hasattr(mod, name)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--content-dir", default=str(CONTENT_DIR),
        help="directory of generator content modules (default: generator/content)",
    )
    args = parser.parse_args()
    content_dir = Path(args.content_dir)

    if not content_dir.is_dir():
        print(f"error: content dir not found: {content_dir}", file=sys.stderr)
        return 1

    errors = []
    pbi_files = sorted(content_dir.glob("pbi_*.py"))
    vocab_path = content_dir / "vocab.py"

    total_scenarios = 0
    combined_kind_counts, combined_priority_counts, combined_criticality_counts = {}, {}, {}

    print("=== Meridian generator content validation ===")
    print(f"content dir: {content_dir}\n")

    for path in pbi_files:
        mod = load_module(path)
        scenarios = getattr(mod, "SCENARIOS", None)
        if scenarios is None:
            errors.append(f"{path.name}: no SCENARIOS list found")
            continue
        kind_counts, priority_counts, criticality_counts = validate_scenario_bank(
            path.stem, scenarios, errors
        )
        total_scenarios += len(scenarios)
        for d, combined in (
            (kind_counts, combined_kind_counts),
            (priority_counts, combined_priority_counts),
            (criticality_counts, combined_criticality_counts),
        ):
            for k, v in d.items():
                combined[k] = combined.get(k, 0) + v
        print(f"{path.stem}: {len(scenarios)} scenarios, AC kinds {kind_counts}")

    if vocab_path.exists():
        vocab_mod = load_module(vocab_path)
        vocab_counts = validate_vocab(vocab_mod, errors)
        print(f"\nvocab: {vocab_counts}")
    else:
        errors.append("vocab.py not found")

    print(f"\n--- Realism report ---")
    print(f"total scenarios: {total_scenarios}")
    print(f"AC kind distribution: {combined_kind_counts}")
    print(f"priority distribution: {combined_priority_counts}")
    print(f"criticality distribution: {combined_criticality_counts}")

    if errors:
        print(f"\n{len(errors)} validation error(s):", file=sys.stderr)
        for e in errors:
            print(f"  - {e}", file=sys.stderr)
        return 1

    print("\nOK: all content banks valid.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
