---
name: run-meridian-sandbox
description: Run, build, validate, reset, and score the Meridian QA sandbox — the seeded Python generator that emits /data plus paired ground truth, the Node+TS backend, the React+TS frontend, the Playwright estate, and the eval harness that scores a fabric against ground truth. Use when asked to run or rebuild the sandbox data, regenerate /data, start the API server or the web UI, run the backend smoke test, verify the code graph or the data-t selectors, run the Playwright suite, score the eval scenarios, validate referential integrity, or verify seed reproducibility.
---

Meridian is a synthetic QA ecosystem used to validate an AI Quality Context Fabric.
All five phases are built:

| Phase | What | How you run it |
|---|---|---|
| 1 | Seeded Python generator → `/data` + ground truth | `python -m generator.generate` |
| 2 | Node + TS backend implementing the code graph | `corepack pnpm start` |
| 3 | React + TS frontend (13 screens, 85 test selectors) | `corepack pnpm web` |
| 4 | Playwright suite (105 tests, 13 failing by design) | `corepack pnpm e2e` |
| 5 | Eval harness + docs | `corepack pnpm eval` |

Running the app means starting **both** servers: the API on `:3001` and the Vite
dev server on `:5173` (which proxies `/api` to the backend). All paths below are
relative to the repo root.

## Prerequisites

Python 3 (stdlib only) for Phase 1; Node 20+ for Phase 2. No native build step —
the backend uses Node's built-in `node:sqlite`, so nothing compiles.

```bash
python --version   # verified on 3.14.7; any Python 3.9+ works
node --version     # verified on v24.19.0; needs >= 22 for node:sqlite
corepack pnpm --version   # 11.22.0
```

**Use `corepack pnpm`, not `pnpm`.** `corepack enable pnpm` fails on this machine
with `EPERM ... C:\Program Files\nodejs\pnpx.CMD` (needs admin to write the shim),
so bare `pnpm` is not on PATH. Invoking through corepack works without elevation.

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

## Run the backend (Phase 2)

Order matters — **seed, then start, then smoke**:

```bash
corepack pnpm install
corepack pnpm db:seed          # writes app/meridian-app.db (deletes any existing one)
corepack pnpm start            # http://localhost:3001
corepack pnpm smoke            # in a second shell -> 49 checks
```

Then confirm the code still matches the graph Phase 1 emitted:

```bash
corepack pnpm typecheck        # tsc --noEmit, 78 backend modules
corepack pnpm verify:graph     # every code_nodes.json node exists and exports its symbols
```

| script | what it does |
|---|---|
| `db:seed` | Rebuilds `app/meridian-app.db` with the fixture set below |
| `start` | Express server on `:3001` (`dev` for watch mode) |
| `smoke` | Drives both workflows over HTTP; exits non-zero on any failure |
| `typecheck` | `tsc --noEmit` |
| `verify:graph` | Proves disk code matches `data/git/code_nodes.json` |

### What the smoke test proves

49 checks across all seven modules, including both multi-screen workflows:

- **PBI-014 (M2)** — group G-100 sits at 92% of a 10,000,000 limit, so a 1,000,000
  drawdown projects to **102% and is blocked (409)** while 500,000 is permitted and
  recalculates to 97%. Also asserts the blocked drawdown wrote its audit entry.
- **WF-ONBOARD (M4)** — submit → first approval leaves the 6M facility awaiting a
  second → same approver is rejected (409) → distinct approver completes → activate.
- **WF-COVENANT-BREACH (M5→M2→M7)** — failing DSCR test (1.10 vs 1.25 min) raises a
  Severe breach → drawdown suspended → borrower on watchlist → Risk Officer waives
  → suspension lifts.
- **Team scoping (M7)** — a Team-Falcon user cannot see the Team-Osprey borrower in
  any query, and report parameters cannot widen scope.

### Seed fixtures

`u.rm`, `u.analyst`, `u.underwriter`, `u.underwriter2`, `u.riskofficer`, `u.ops`,
`u.admin`, `u.pm` (all Team-Falcon) and `u.osprey` (Team-Osprey). **Password for
every user is `meridian`.** Borrowers `B-001`/`B-002` (group G-100, Team-Falcon)
and `B-003` (Team-Osprey). Facilities `F-1` (8M committed / 6M drawn), `F-2` (1.2M
undrawn), `F-3` (6M, Proposed — above the 5M dual-approval threshold).

## Run the frontend (Phase 3)

```bash
corepack pnpm db:seed          # 1. seed
corepack pnpm start            # 2. API on :3001
corepack pnpm web              # 3. UI on :5173 (second shell)
```

Open `http://localhost:5173/login`. **Every seeded user's password is `meridian`.**
Sign in as `u.analyst` for covenants, `u.underwriter` for approvals, `u.pm` for
reports, `u.admin` for the admin screens — the sidebar is filtered by active role,
and the server enforces the same matrix independently.

| script | what it does |
|---|---|
| `web` | Vite dev server on `:5173`, proxying `/api` to `:3001` |
| `web:build` | Production build into `dist-web/` |
| `verify:selectors` | Proves all 85 `data-t` selectors Phase 4 needs actually render |

### Screens

13 routes covering all seven modules: customer list/detail, facility list/detail,
document library, credit memo, onboarding wizard, approval queue, covenant tests,
watchlist, dashboard, report runner, login, user admin.

Worth seeing: `/facilities/F-1` shows group utilisation at **92.0% of 10,000,000**,
and opening *Request drawdown* and entering `1000000` shows projected utilisation
jump to **102.0%** with the confirm button disabled — PBI-014-AC1 rendered live
from `ExposureCalcService`.

### Why `verify:selectors` matters

Phase 4's specs reference selectors frozen in `generator/content/surfaces.py`. If a
page fails to render one, the spec fails for a reason unrelated to the deliberately
injected imperfections — which would corrupt the automation-health signal the whole
sandbox exists to measure. The check also asserts the two injected broken selectors
(`[data-t=legacy-exposure-summary]`, `[data-t=removed-in-r13-panel]`) are **absent**,
because that absence is what makes 13 specs genuinely broken rather than merely
labelled so. It follows imports, so a selector rendered by a child component counts
as present on the parent's route — that mirrors the composed DOM a spec sees.

## Run the Playwright suite (Phase 4)

```bash
corepack pnpm db:seed          # 1. fresh seed
corepack pnpm start            # 2. API on :3001
corepack pnpm web              # 3. UI on :5173
corepack pnpm e2e              # 4. 105 tests -> 92 pass, 13 FAIL by design
corepack pnpm verify:health    # 5. the check that actually matters
```

**`pnpm e2e` is supposed to exit non-zero.** 13 tests fail on purpose: 8 broken and
5 obsolete assets. An estate where everything passes cannot exercise an
automation-health evaluation, which is the whole point of the sandbox. The gate is
`verify:health`, not the suite's exit code.

| script | what it does |
|---|---|
| `emit:specs` | Regenerates all 105 tests from the inventory |
| `e2e` | Runs the suite, writes `test-results/results.json` |
| `verify:health` | Asserts each asset behaves as ground truth says |

### How the suite is built

Specs are **generated** from `data/playwright/automation_inventory.json` by
`scripts/emit-specs.ts`, because they must match it exactly — spec_path,
tc_mapping, routes, APIs and selectors. Hand-writing 105 specs against the
inventory would drift the moment the seed changes. Hand-written and permanent:
`tests/support/` (fixtures, API helpers, 22 page objects, global setup).

Each body is chosen by the asset's TRUE health:

| true health | count | body | run outcome |
|---|---|---|---|
| healthy | 65 | real flow, surface + domain assertions | passes |
| flaky | 14 | arbitrary waits, positional selectors, hard-coded ids | passes |
| mismapped | 8 | correct flow, wrong `tc_mapping` | passes |
| duplicate | 5 | same flow as its pair | passes |
| broken | 8 | drives `[data-t=removed-in-r13-panel]` | **fails** |
| obsolete | 5 | drives `[data-t=legacy-exposure-summary]` | **fails** |

### Why `verify:health` checks two things

Runtime outcome alone cannot separate flaky/mismapped/duplicate from healthy — they
all pass. So it checks **runtime** (broken and obsolete must fail, the rest must
pass) *and* **source markers** (every problem in an asset's `problems` array must be
visible in its spec). An asset can carry several problems: `PW-100` was cloned as a
duplicate and then degraded to obsolete, so it records both and its worst problem
sets its health.

## Run the eval harness (Phase 5)

```bash
corepack pnpm eval                # scorecard across 11 scenarios
corepack pnpm eval -- --detail    # plus what was missed / over-returned
corepack pnpm eval -- SC-05       # a single scenario
corepack pnpm verify:isolation    # prove the fabric cannot read ground truth
```

The fabric (`eval/fabric/`) reads `/data` only; `eval/score.ts` is the **only** module
permitted to open `data/ground_truth`. `verify:isolation` enforces both halves of that
— it fails if the fabric references ground truth, and equally if the scorer does not.

Reference-fabric baseline at seed 42: coverage 91%, automation health 84%, impact
analysis 100%, traceability 94%, workflow discovery 52%, **overall F1 88%**. The gaps
are the deliverable, not a defect — see the README for why SC-04 over-flags and why
SC-11 cannot score well (workflow membership is not represented in `/data`).

## Docs

- `README.md` — setup, all commands, reset, gotchas
- `docs/ARCHITECTURE.md` — layer design and the invariant each verifier enforces
- `docs/sample-api-requests.http` — runnable samples; every figure in it is verified
  (F-1 at 92%, a 1M drawdown returning 409 at 102%, breach `BR-CT-COV-1-2026-Q1`)

## Gotchas

- **`pnpm e2e` and `pnpm smoke` both mutate app state, and neither is idempotent.**
  The e2e global setup submits APP-1 and raises a breach so the approval queue and
  watchlist have rows; that makes the smoke test's "application submits" check fail
  afterwards. **Re-seed and restart between the two suites.**
- **The e2e breach is raised on COV-2 (facility F-2, borrower B-002) deliberately.**
  Raising it on F-1 would suspend drawdown on B-001, and the PBI-014 specs assert
  92% utilisation with an enabled drawdown button. Do not move it.
- **Restarting the API invalidates all sessions.** Sessions live in memory, so any
  open browser tab gets a 401 on its next call. The client clears the stale session
  and redirects to `/login` — that is correct, not a bug, but it means you must sign
  in again after every backend restart.
- **The frontend and backend share one `src/` tree.** `src/pages` and
  `src/components` are frontend (Vite only bundles what `main.tsx` imports);
  everything else is backend. This is deliberate: the code graph declares both under
  `src/`, so splitting them would break `verify:graph`.
- **The backend has support endpoints beyond the 21 graph-declared ones** (memo
  read/save/render, application read, party list, group exposure, notifications,
  active-role switch, audit search). The graph describes a connector's sampled view,
  not an exhaustive inventory; `verify:graph` checks graph→disk, so extra endpoints
  are fine. Do not add them to `code_nodes.json` — Phase 1 data is frozen and the
  Playwright inventory only references the declared 21.
- **Re-seeding does NOT affect a running server.** `db:seed` deletes and recreates
  the database file, but a running server keeps its open handle to the old one, so
  the smoke test then runs against stale state and fails in confusing ways (facility
  already Active, exposure inflated). **Always restart the server after seeding.**
  On Windows: `taskkill //F //IM node.exe`, then seed, then start.
- **pnpm 11 moved build approval.** `pnpm.onlyBuiltDependencies` in `package.json`
  is silently ignored (it warns), and `only-built-dependencies[]` in `.npmrc` does
  nothing. The setting that works is `allowBuilds:` in **`pnpm-workspace.yaml`**.
  Without it, esbuild's postinstall is skipped and *every* `pnpm <script>` aborts
  with `ERR_PNPM_IGNORED_BUILDS` before running — even though tsx itself works fine.
- **Express 5 types `req.params.x` as `string | string[]`**, which fails `tsc` at
  every call site. Use the `param(req, 'id')` helper in `src/api/session.ts` rather
  than casting.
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
- **`verify:graph` reports `MISSING EXPORT`** — the code and `code_nodes.json` have
  drifted. Either add the export or regenerate the graph from the code; never leave
  the graph asserting something the code does not do, since Phase 4/5 trust it.
- **Smoke test fails with `Invalid facility transition Active to Approved`** — you
  ran it twice without re-seeding. The workflow checks are stateful by design;
  restart from a fresh seed (see the re-seeding gotcha above).
