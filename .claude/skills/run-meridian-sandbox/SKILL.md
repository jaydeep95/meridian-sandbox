---
name: run-meridian-sandbox
description: Run, build, validate, and reset the Meridian QA-sandbox generator — the seeded Python generator that emits /data (PBIs, test cases, defects, code graph, Playwright inventory, history, relationships) plus paired ground truth. Use when asked to run or rebuild the sandbox data, regenerate /data, check the generator, validate referential integrity, or verify seed reproducibility.
---

Meridian is a synthetic QA ecosystem used to validate an AI Quality Context Fabric.
Right now the repo contains **Phase 1 only**: a seeded Python generator that emits
all data artifacts and their paired ground truth. There is no backend, frontend, or
Playwright suite yet (Phases 2–4), so there is no server or UI to launch — "running
this project" means running the generator and then the validator.

Two commands do everything: `generator.generate` emits, `generator.validate` proves
the emission hangs together. All paths below are relative to the repo root.

## Prerequisites

Python 3, standard library only. No dependencies, no virtualenv, no install step.

```bash
python --version   # verified on 3.14.7; any Python 3.9+ works
```

## Run (agent path)

Generate everything from a seed, then verify it:

```bash
python -m generator.generate --seed 42 --reset --sqlite
python -m generator.validate --determinism
```

The first command prints a realism report (volumes, AC distribution, imperfection
tallies, coverage truth, automation health). The second runs ~8,500 assertions and
prints PASS/FAIL. Both exit non-zero on failure, so they chain safely in CI.

### generator.generate

| flag | effect |
|---|---|
| `--seed N` | master seed (default 42); same seed ⇒ byte-identical output |
| `--reset` | delete the output dir before generating |
| `--sqlite` | also build `data/meridian.db` (ground truth deliberately excluded) |
| `--out DIR` | output directory (default `./data`) |
| `--correct/--incomplete/--incorrect` | imperfection ratios; **must sum to 1.0** (default .78/.12/.10) |
| `--defects N` | defect count (default 40) |
| `--quiet` | suppress the realism report |

### generator.validate

| flag | effect |
|---|---|
| `--determinism` | generate twice into temp dirs and diff every JSON byte-for-byte |
| `--data DIR` | validate a directory other than `./data` |

It checks schema conformance (FOUNDATION_MODEL §5.1–5.5), referential integrity on
every mapping, **selector integrity** (every selector a spec drives must be declared
by a real page in `generator/content/surfaces.py`), ground-truth consistency, and
that all 11 eval scenarios have answerable expected IDs.

### Quick content-bank check

To validate only the authored PBI banks without generating (fast, useful while
editing `generator/content/pbi_*.py`):

```bash
python .claude/skills/run-meridian-sandbox/driver.py
```

Checks required fields, key uniqueness, the 3–5 AC rule, and AC-kind/priority enums
across every `pbi_*.py`, then prints a per-module distribution report.

## Output

```
data/ado          pbis.json  test_cases.json  defects.json
data/git          code_nodes.json  code_edges.json
data/playwright   automation_inventory.json
data/history      history_log.json
data/fabric       metadata_relationships.json
data/ground_truth ground_truth.json     <- EVALUATION ONLY
data/scenarios    eval_scenarios.json
data/meridian.db  <- only with --sqlite
```

Current seed-42 volumes: 98 PBIs / 355 ACs / 270 test cases / 40 defects /
105 Playwright assets / 99 code nodes / 1,693 relationships / 11 scenarios.

## Gotchas

- **`--correct + --incomplete + --incorrect` must sum to exactly 1.0** or the run
  aborts with an error before writing anything. This is deliberate: silently
  renormalising would make the emitted imperfection share untraceable to the flags.
- **Ground truth must never be read by the fabric.** `data/ground_truth/` is for the
  evaluator only. The `--sqlite` index deliberately omits it — verified by a test in
  the validation flow — so the answers are not one JOIN away from the system under test.
- **The bank sizes are load-bearing.** M1 has exactly 13 scenarios so that M2-01
  lands on `PBI-014`, the canonical story whose R1.0→R1.2 evolution the history model
  realizes. `build_pbis.py` asserts this and fails loudly if a bank changes size —
  fix the bank, not the assertion.
- **Roughly half of injected imperfections carry no `quality_flag`.** That is by
  design (`FLAG_VISIBILITY = 0.45` in `imperfections.py`): an always-flagged
  imperfection is trivially discoverable and scores nothing. Do not "fix" source
  records whose flags look inconsistent with ground truth — that inconsistency *is*
  the test.
- **Source `health` disagrees with true health on ~17 Playwright assets.** Same
  reason. `ground_truth.automation_truth.true_health` is authoritative.
- **`generator/content/` has no `__init__`-based imports in the driver.** The quick
  content-bank driver loads each `pbi_*.py` by path via `importlib`, so it works on
  draft files that are not yet wired into `banks.py`.

## Troubleshooting

- **`AssertionError: Bank ordering drifted: M2-01 became PBI-0NN, expected PBI-014`** —
  a scenario bank changed size. Restore the count (M1=13, M2=15) or, if the change is
  intentional, update `CANONICAL_PBI` in `build_pbis.py` *and* the pinned ids in
  `build_history.py`, `build_defects.py` and the eval scenarios together.
- **Validator reports `selector X is not declared by any page`** — a spec drives a
  selector missing from `content/surfaces.py`. Either add it to the owning page's
  `selectors` list or, if it is meant to be a broken selector, route it through the
  imperfection pass so a ground-truth deviation explains it.
- **Validator reports `N steps, expected 5-16`** — a test case fell below the model's
  5-step floor. `_steps_for` in `build_test_cases.py` backfills from the PBI's
  business rules and negative scenarios; check that the PBI actually declares some.
- **Garbled `§`/box characters in Windows terminals** — display artifact only.
  Prefix with `PYTHONIOENCODING=utf-8` if you need exact glyphs.
