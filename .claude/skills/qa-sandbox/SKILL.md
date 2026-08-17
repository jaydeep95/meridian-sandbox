---
name: qa-sandbox-builder
description: "Build the Meridian AI-native QA sandbox â€” a realistic miniature enterprise QA ecosystem (React+TS frontend, Node+TS backend, source-code dependency graph, ~100 PBIs, ~250 test cases, ~40 defects, ~110 Playwright assets, history/evolution, a normalized fabric relationship layer, and a separate ground-truth dataset) used to validate an AI Quality Context Fabric for coverage, traceability, impact analysis and automation health. Use when asked to 'build the QA sandbox', 'generate the sandbox datasets', 'build Meridian', 'create the QA test ecosystem', 'scaffold the fabric sandbox', or to build any single layer of it (generator, backend, frontend, Playwright, eval harness). This is a PHASED, multi-run build â€” never attempt the whole thing in one pass. Do NOT use for production QA tooling, real client data, or the fabric product itself; this builds only the synthetic sandbox it is validated against."
---

# QA Sandbox Builder (Meridian)

Build a realistic miniature enterprise QA ecosystem that an AI Quality Context Fabric
can be validated against. **The full specification is `reference/FOUNDATION_MODEL.md` â€” read it
before building anything.** This file is the executable, phased procedure; the model is the
source of truth for the domain, schemas, relationships, history, imperfection strategy, and
ground truth.

## The single most important rule

**Internal consistency is the entire value.** Every PBI's acceptance criteria must match its
test cases' steps, which must match Playwright selectors, which must hit real API endpoints,
which must live in real service files, which must touch real DB entities â€” and the ground truth
must accurately describe all of it, *including the deliberately injected imperfect links*.
Volume without consistency is the failure mode the brief explicitly forbids ("do not generate
dummy records to meet the numbers"). If you cannot keep a layer consistent with the model,
STOP and build a smaller slice rather than a broken large one.

## This is a phased, multi-run build â€” do not do it all at once

The full ecosystem is a multi-week build. Attempting it in one response produces broken
traceability. Build in this fixed order, one phase per run, validating each before the next:

```
Phase 0  Confirm parameters      (domain, volumes, imperfection ratios, SQLite yes/no)
Phase 1  The generator           â†’ emits all DATA artifacts + paired ground truth
Phase 2  Backend  (Node+TS)      â†’ real endpoints/services/repos matching the code graph
Phase 3  Frontend (React+TS)     â†’ the screens/workflows in the model Â§3
Phase 4  Playwright              â†’ real specs matching the inventory, incl. injected problems
Phase 5  Eval harness + docs     â†’ runs scenarios vs ground truth; README; architecture
```

Announce which phase you are building, build only that phase, verify it, then tell the user
what to run next. Never silently roll phases together.

## Phase 0 â€” Confirm parameters (do this first, every fresh build)

Read `reference/FOUNDATION_MODEL.md` Â§12 and confirm with the user (use their answers, don't assume):
- **Domain**: default Meridian commercial lending. (Alternatives listed in the model.)
- **Volumes**: default 100 PBIs / 250 TCs / 40 defects / ~110 Playwright / ~80 code nodes.
- **Imperfection ratios**: default 78% correct / 12% incomplete / 10% incorrect-or-stale.
- **SQLite load layer**: yes/no (source of record stays JSON/CSV per source regardless).
- **Stack specifics**: package manager (npm/pnpm), DB for the app (SQLite recommended for local), port assumptions.

If the user already answered these earlier in the conversation, use those answers and skip re-asking.

## Phase 1 â€” The generator (build this before any app code)

Write a **seeded, parameterized generator** (Python recommended; single `--seed` reproducibility).
It emits the directory tree from the model Â§5 exactly:

```
/data
  /ado          pbis.json  test_cases.json  defects.json
  /git          code_nodes.json  code_edges.json
  /playwright   automation_inventory.json
  /history      history_log.json
  /fabric       metadata_relationships.json
  /ground_truth ground_truth.json      # generated FROM THE SAME SEED, never read by the fabric
  /scenarios    eval_scenarios.json
```

Generator requirements (all from the model â€” do not deviate):
1. **Generate the correct graph first, then inject imperfections as a final seeded pass** (model Â§7). Every injected deviation (missing/incorrect/stale/duplicate/obsolete/bad-health) is written to `ground_truth.json` with its correction. Source files carry the mess; ground truth carries the truth.
2. **Field schemas exactly as model Â§5.1â€“Â§5.5.** ACs are multi-scenario (3â€“5 each, mixed kinds), steps are 5â€“15 where meaningful, no one-line filler.
3. **Confidence/provenance from the model Â§6.2 scale â€” never computed by an LLM.**
4. **History (model Â§8):** versioned artifacts get ordered history entries; realize the canonical PBI-014 R1.0â†’R1.2 evolution concretely.
5. **Imperfection ratios are CLI flags** (`--correct 0.78 --incomplete 0.12 --incorrect 0.10`).
6. **Ground truth is separate and evaluation-only** (model Â§9, brief Â§13). The fabric must never read `/ground_truth`.
7. **Reset/reload:** re-running with the same seed reproduces byte-identical output; a `--reset` clears `/data` first.

Verify Phase 1: load every emitted file, assert referential integrity on the *intended* edges
(every TC.pbi_mapping resolves except where ground truth says it's deliberately wrong; every
injected deviation appears in ground truth). Print the realism report: counts, AC distribution,
imperfection tallies, uncovered-PBI count, automation-health breakdown.

## Phase 2 â€” Backend (Node + TS)

Implement the model Â§4 layering as REAL code: `UIâ†’APIâ†’Controllerâ†’Serviceâ†’BusinessRuleâ†’Repositoryâ†’DBEntity`,
with the 3 shared services (ExposureCalc, Audit, Notification) and 2 external clients
(CreditBureau, DocRender) as genuine modules with real inbound dependencies. The code that
exists on disk must match `git/code_nodes.json` and `code_edges.json` â€” regenerate that pair
from the actual code if they drift. ~70â€“90 modules. Include the two multi-screen workflows'
APIs (WF-ONBOARD, WF-COVENANT-BREACH).

## Phase 3 â€” Frontend (React + TS)

Build the model Â§3 screens and both multi-screen workflows. Include the genuinely complex
surfaces (rich-text memo editor, multi-step onboarding wizard, dual-approval queue, exports,
tables with sort/filter/paginate, dependent fields, autosave) â€” these are what make Playwright
realistic. Use stable `data-t=` test attributes so the Playwright layer's selectors resolve.

## Phase 4 â€” Playwright

Write real specs matching `playwright/automation_inventory.json`, including page objects,
API helpers, auth/session handling, and the **deliberately injected problems** (flaky waits,
brittle selectors, hard-coded data, duplicates, broken selectors, wrong assertions, mismapping,
missing automation). Each asset's true health label must match ground truth.

## Phase 5 â€” Eval harness + docs

Build a runner that loads `/data` (never `/ground_truth`) into a simple graph, executes the
10 scenarios in `scenarios/eval_scenarios.json`, and scores returned IDs vs
`ground_truth.json` (precision/recall for coverage, traceability, relationship discovery,
dependency discovery, impact, automation-health). Write the README (exact setup/run/reset
commands), architecture doc, and sample API requests (brief Â§17).

## Definition of done (whole sandbox)
- All `/data` files emitted, internally consistent, imperfections tracked in ground truth.
- Backend runs; its code matches the git graph. Frontend runs; workflows work end to end.
- Playwright specs run against the app; health labels match ground truth.
- Eval harness scores the 10 scenarios against ground truth.
- README lets a new machine set up, run, and reset with the documented commands.
- Ground truth is used ONLY by the evaluator, never by the fabric.

## Refuse / redirect
- "Build it all in one go" â†’ explain the phased order; build Phase 1 only.
- Request to let the fabric read ground truth â†’ refuse (invalidates evaluation).
- Request to skip imperfection tracking â†’ refuse (breaks scoring).
- Request to inflate record counts with filler â†’ refuse (violates realism-over-volume).
