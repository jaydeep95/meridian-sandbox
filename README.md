# Meridian — AI-native QA sandbox

A miniature but internally consistent enterprise QA ecosystem, built to **validate an
AI Quality Context Fabric**. It contains a synthetic commercial-lending platform
(backend, frontend, Playwright estate) and the QA artifacts that surround one — PBIs,
test cases, defects, a code graph, an automation inventory, history and a normalized
relationship layer — plus a **separate ground truth** used only to score a fabric's
answers.

The point is not volume. It is that everything agrees with everything else, and that
the places where it *deliberately* disagrees are recorded, so a system can be measured
on whether it found them.

```
requirement ─▶ acceptance criterion ─▶ test case ─▶ Playwright spec ─▶ selector ─▶ page
     │                                     │                              │
     └────────── defect ◀──────────────────┘                       code node ◀─┘
```

---

## Quick start

Requires **Python 3.9+** (stdlib only) and **Node 22+** (for built-in `node:sqlite`).
Use `corepack pnpm`, not bare `pnpm` — see [Gotchas](#gotchas).

```bash
# 1. install
corepack pnpm install

# 2. generate the QA dataset + paired ground truth
python -m generator.generate --seed 42 --reset --sqlite

# 3. seed the application database
corepack pnpm db:seed

# 4. run the app (two shells)
corepack pnpm start      # API  -> http://localhost:3001
corepack pnpm web        # UI   -> http://localhost:5173

# 5. score a fabric against ground truth
corepack pnpm eval
```

Sign in at `http://localhost:5173/login`. **Every seeded user's password is `meridian`.**

---

## What is here

| Phase | Layer | Location | Verify with |
|---|---|---|---|
| 1 | Seeded data generator + ground truth | `generator/` → `data/` | `python -m generator.validate --determinism` |
| 2 | Backend (Node + TS, 78 modules) | `src/` | `pnpm verify:graph`, `pnpm smoke` |
| 3 | Frontend (React + TS, 13 screens) | `src/pages`, `src/components` | `pnpm verify:selectors` |
| 4 | Playwright estate (105 tests) | `tests/` | `pnpm verify:health` |
| 5 | Eval harness + docs | `eval/` | `pnpm eval`, `pnpm verify:isolation` |

Seed-42 dataset: **98 PBIs · 355 acceptance criteria · 270 test cases · 40 defects ·
105 Playwright assets · 99 code nodes · 1,693 relationships · 11 eval scenarios.**

---

## Commands

### Data

```bash
python -m generator.generate --seed 42 --reset --sqlite   # emit /data
python -m generator.validate --determinism                # 8,496 assertions + byte-identical check
python .claude/skills/run-meridian-sandbox/driver.py      # quick content-bank check
```

| flag | effect |
|---|---|
| `--seed N` | master seed (default 42); same seed ⇒ byte-identical output |
| `--reset` | delete the output directory first |
| `--sqlite` | also build `data/meridian.db` (ground truth deliberately excluded) |
| `--correct/--incomplete/--incorrect` | imperfection ratios; **must sum to 1.0** (default `.78/.12/.10`) |
| `--defects N` | defect count (default 40) |

### Application

```bash
corepack pnpm db:seed        # rebuild app/meridian-app.db
corepack pnpm start          # API on :3001   (dev = watch mode)
corepack pnpm web            # UI on :5173    (web:build for production)
corepack pnpm smoke          # 49 backend checks over HTTP
corepack pnpm typecheck      # tsc --noEmit
```

### Automation

```bash
corepack pnpm emit:specs     # regenerate all 105 tests from the inventory
corepack pnpm e2e            # run them -> 92 pass, 13 FAIL by design
corepack pnpm verify:health  # the gate: do they behave as ground truth says?
```

### Evaluation

```bash
corepack pnpm eval                # scorecard across 11 scenarios
corepack pnpm eval -- --detail    # plus what was missed / over-returned
corepack pnpm eval -- SC-05       # a single scenario
corepack pnpm verify:isolation    # prove the fabric cannot read ground truth
```

### Reset

```bash
python -m generator.generate --seed 42 --reset --sqlite   # regenerate /data
rm -rf app && corepack pnpm db:seed                       # rebuild the app DB
rm -rf test-results dist-web                              # clear build artifacts
```

---

## The rule that makes this work

**The fabric must never read `data/ground_truth/`.**

Source files under `data/ado`, `data/git`, `data/playwright` and `data/fabric` carry
the mess exactly as a connector would see it — wrong mappings, dropped links, stale
tests, health labels that lie. Ground truth carries the corrected picture *and* every
injected deviation with its correction. Both come from the same seed, so they are
guaranteed consistent.

`eval/fabric/` is the system under test and reads only `/data`. `eval/score.ts` is the
only module permitted to open ground truth. `pnpm verify:isolation` enforces this — a
fabric that could see the answers would score 1.0 and measure nothing.

---

## Reading the scorecard

```
  coverage             F1  91%   (SC-01, SC-02, SC-03, SC-08)
  automation health    F1  84%   (SC-04, SC-07)
  impact analysis      F1 100%   (SC-05, SC-06)
  traceability         F1  94%   (SC-09, SC-10)
  workflow discovery   F1  52%   (SC-11)
  OVERALL              F1  88%
```

The reference fabric in `eval/fabric/` is a **baseline, not a target**. Its gaps are
the interesting part:

- **SC-04 (55% precision)** — it infers broken specs by checking whether the selectors
  they drive exist, which finds all 18 unhealthy assets, but its duplicate heuristic
  (same route + same selector set) also flags legitimately similar healthy specs.
- **SC-11 (52%)** — workflow membership is *not represented anywhere in `/data`*. There
  is no `WF-ONBOARD` artifact for a connector to read, so the fabric can only
  approximate it from module spans and dependency edges. That gap is the finding:
  workflow-level coverage is invisible without workflow metadata.
- **SC-05/SC-06 (100%)** — honest caveat: both the fabric and ground truth compute
  blast radius as a module-level closure over the code graph, so they agree by
  construction. This scenario proves the traversal works; it is not evidence that
  finer-grained impact analysis would score well.

---

## Gotchas

- **`corepack pnpm`, not `pnpm`.** `corepack enable pnpm` needs admin on Windows
  (`EPERM … C:\Program Files\nodejs\pnpx.CMD`), so the shim is not on PATH.
- **pnpm 11 moved build approval** to `allowBuilds:` in `pnpm-workspace.yaml`.
  The `pnpm.onlyBuiltDependencies` field in `package.json` is silently ignored, and
  without the setting *every* `pnpm <script>` aborts before running.
- **`pnpm e2e` exits non-zero on purpose.** 13 tests fail by design (8 broken,
  5 obsolete). The gate is `pnpm verify:health`, not the suite's exit code.
- **`e2e` and `smoke` both mutate state and neither is idempotent.** The e2e global
  setup submits `APP-1` and raises a breach; that makes smoke's submission check fail
  afterwards. **Re-seed and restart between the two suites.**
- **Re-seeding does not affect a running server** — it keeps its handle on the old
  database file. Always restart after `db:seed`.
- **Restarting the API invalidates all sessions** (they are in-memory). The UI clears
  the stale session and returns to `/login`.
- **Roughly half the injected imperfections carry no `quality_flag`**, and source
  `health` disagrees with true health on 17 assets. That is deliberate: an artifact
  that accurately self-reports its own rot is trivially discoverable and scores
  nothing.

---

## Further reading

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — layer-by-layer design and the
  consistency invariants each verifier enforces
- [`docs/sample-api-requests.http`](docs/sample-api-requests.http) — runnable request
  samples for every endpoint, including the PBI-014 limit breach
- `.claude/skills/qa-sandbox/reference/FOUNDATION_MODEL.md` — the specification every
  layer conforms to
- `.claude/skills/run-meridian-sandbox/SKILL.md` — agent-facing run instructions
