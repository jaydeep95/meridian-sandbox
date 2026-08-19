# Meridian — architecture

How the five layers fit together, and what keeps them honest.

The governing constraint is **internal consistency**: a selector a Playwright spec
drives must be a selector a page declares; an API a spec exercises must be an endpoint
a controller handles; a test case's expected result must be the acceptance criterion it
covers. Volume without that consistency is worthless, so every layer ships with a
verifier that fails loudly when it drifts.

---

## 1. Layers

```
generator/  ──emits──▶  data/                     Phase 1  (Python, seeded)
                          │
    ┌─────────────────────┼──────────────────────────┐
    │                     │                          │
 git/code_nodes      playwright/inventory       ado/pbis, test_cases
    │                     │                          │
    ▼                     ▼                          ▼
  src/  (backend + frontend)          tests/  (105 specs)        eval/
  Phase 2 + 3                          Phase 4                   Phase 5
```

| Layer | Language | Entry point | Verifier |
|---|---|---|---|
| 1 Generator | Python 3, stdlib | `generator/generate.py` | `generator/validate.py` |
| 2 Backend | Node 22 + TS + Express 5 | `src/server.ts` | `scripts/verify-code-graph.ts` |
| 3 Frontend | React 19 + Vite | `src/main.tsx` | `scripts/verify-selectors.ts` |
| 4 Automation | Playwright | `tests/` | `scripts/verify-automation-health.ts` |
| 5 Evaluation | Node + TS | `eval/run.ts` | `scripts/verify-isolation.ts` |
| — Exploration | Python 3, stdlib | `reasoning_server.py`, `pbi_graph.py` | `GET /health` |

---

## 2. The authored spine

Two files are hand-written and everything else derives from them:

**`generator/content/pbi_m1..m7.py`** — 98 authored lending scenarios. Each carries a
business problem, description, preconditions, 3–5 acceptance criteria of mixed kinds,
business rules and negative scenarios. No filler; this is the domain truth.

**`generator/content/surfaces.py`** — the application surface: every screen, route,
`data-t` selector, API endpoint and code-layer symbol, per module. This is the file
that makes cross-layer consistency possible, because the code graph, the Playwright
surface and the test-case steps are all derived from it.

Change `surfaces.py` and the generator, backend contract, frontend contract and spec
suite all move together. That is by design.

---

## 3. Data model (`/data`)

```
data/ado          pbis.json  test_cases.json  defects.json
data/git          code_nodes.json  code_edges.json
data/playwright   automation_inventory.json
data/history      history_log.json
data/fabric       metadata_relationships.json     ← the normalized relationship layer
data/scenarios    eval_scenarios.json  workflows.json
data/ground_truth ground_truth.json               ← EVALUATION ONLY
data/meridian.db  optional SQLite convenience index (ground truth excluded)
```

Each directory mimics one connector's output, so synthetic sources can later be
swapped for real ADO/Git/Playwright connectors without redesigning the core — the
fabric only ever consumes the normalized shape in `metadata_relationships.json`.

### Generation order (non-negotiable)

1. **Correct graph first.** PBIs → test cases derived from their ACs → automation for a
   weighted subset → defects raised against real ACs.
2. **Imperfections injected as a final seeded pass** (`generator/imperfections.py`),
   each deviation recorded in ground truth with its correction.
3. **History, relationships, ground truth and scenarios** built from the result.

Reversing 1 and 2 would make it impossible to say what the truth was.

### Confidence is never computed

Relationship confidence comes from a fixed provenance scale — `ado_link` 1.00,
`id_pattern` 0.90, `automation_map` 0.90, `commit_mining` 0.85, `inferred` ≤0.70. It is
a lookup, never a model's judgement.

---

## 4. Backend (`src/`)

Fixed layering, one file per code-graph node:

```
api_endpoint ─▶ controller ─▶ service ─▶ business_rule
                                 │           │
                                 ├──▶ repository ─▶ db_entity
                                 ├──▶ shared_service   (ExposureCalc / Audit / Notification)
                                 └──▶ external_client  (CreditBureau / DocRender)
```

78 backend modules. Persistence is Node's built-in `node:sqlite` — no native build.

**Team scoping lives in the repository layer**, not per screen, so every query path
inherits it. **Audit writes are part of the originating transaction**, so state never
changes without a record.

`ExposureCalcService` is the deliberate high-blast-radius node: limit checks (M2), the
dual-approval threshold (M4), covenant headroom (M5) and portfolio reporting (M6) all
depend on it. One change, four modules — the ripple `SC-05` asks a fabric to discover.

### Support endpoints

The backend exposes a handful of endpoints beyond the 21 the code graph declares
(memo read/save/render, application read, party list, group exposure, notifications,
active-role switch, audit search). The graph models a connector's *sampled* view, not
an exhaustive inventory; `verify:graph` checks graph→disk, so extras are fine. Do not
add them to `code_nodes.json` — Phase 1 data is frozen and the Playwright inventory
references only the declared 21.

---

## 5. Frontend (`src/pages`, `src/components`)

13 routes, 21 code-graph nodes, **85 `data-t` selectors**. Backend and frontend share
one `src/` tree because the code graph declares both under `src/`; Vite bundles only
what `main.tsx` imports.

Two selectors must **never** exist — `[data-t=legacy-exposure-summary]` and
`[data-t=removed-in-r13-panel]`. Their absence is what makes 13 injected specs
genuinely broken rather than merely labelled so, and `verify:selectors` asserts it.

---

## 6. Automation (`tests/`)

`tests/support/` is hand-written and permanent: auth fixtures, API helpers, 22 page
objects, and a global setup that populates the approval queue and watchlist.

The 105 specs are **generated** from `automation_inventory.json` by
`scripts/emit-specs.ts`, because they must match it exactly on spec_path, tc_mapping,
routes, APIs and selectors. Each body is chosen by the asset's true health:

| true health | n | run outcome |
|---|---|---|
| healthy | 65 | pass |
| flaky | 14 | pass (arbitrary waits, positional selectors, hard-coded ids) |
| mismapped | 8 | pass (correct flow, wrong `tc_mapping`) |
| duplicate | 5 | pass |
| broken | 8 | **fail** |
| obsolete | 5 | **fail** |

Runtime outcome alone cannot distinguish flaky/mismapped/duplicate from healthy — they
all pass — so `verify:health` also checks that each asset's problems are visible in its
spec source. An asset can carry several problems and the worst one sets its health:
`PW-100` was cloned as a duplicate, then degraded to obsolete.

---

## 7. Evaluation (`eval/`)

```
eval/fabric/load.ts      reads /data          ← system under test
eval/fabric/graph.ts     builds the context graph
eval/fabric/answers.ts   answers the scenarios
eval/score.ts            reads ground truth   ← evaluator, and ONLY this
eval/run.ts              orchestrates + reports
```

The boundary is the whole design. `scripts/verify-isolation.ts` scans `eval/fabric/`
and `src/` for any ground-truth reference and fails the build if it finds one, while
also asserting `eval/score.ts` *does* read it — otherwise nothing is being scored.

Scoring is per-key precision/recall/F1, macro-averaged across a scenario's answer keys
so a large key cannot mask a failure in a small one, then averaged into five
capability areas.

### The exploration tools are bound by the same rule

`reasoning_server.py` is a second consumer of `/data` with the same constraint: its
`read_json()` raises on any path under `data/ground_truth`, and `/health` reports
`ground_truth_read: false`. It differs from the eval fabric in one way — it also
indexes the **real source** under `/src` (95 files; all 99 code nodes resolve to files
that exist), so a question about a code node is answered by opening the file, not by
paraphrasing `summary`. That is how it reports graph-vs-code export drift.

Answering is `resolve → classify → execute → narrate`. The first three are pure graph
and file work; `narrate` is a one-method `Narrator` interface holding a fully-populated
`Answer` (summary, entities, evidence with per-edge confidence/provenance/status,
sourceRefs). A local LLM implements that interface later to reword — it cannot change a
finding, because the finding is already complete before narration runs.

`pbi_graph.py` is the terminal equivalent: same guard, same source-only view, with a
layered walk by default and `--exhaustive` for the full connected component.

---

## 8. Invariants each verifier enforces

| Verifier | Asserts |
|---|---|
| `generator/validate.py` | Schema conformance; every mapping resolves; every intended edge is either present or explained by a ground-truth deviation; byte-identical output per seed |
| `verify-code-graph.ts` | Every backend graph node exists on disk and exports its declared symbols; no dangling edges |
| `verify-selectors.ts` | Every declared selector renders (following imports, mirroring the composed DOM); the injected broken selectors are absent |
| `verify-automation-health.ts` | Broken/obsolete specs fail, the rest pass; every injected problem is visible in the spec source |
| `verify-isolation.ts` | The fabric cannot read ground truth; the evaluator can |

Together these are the reason a change in one layer cannot silently break another.

---

## 9. Known limitations

- **Workflow membership is now emitted** to `data/scenarios/workflows.json` by
  `generator/build_workflows.py`, so a connector can read which stories make up
  `WF-ONBOARD` and `WF-COVENANT-BREACH` and in what order. Membership and step order
  are authored; each step's `covers` list is source-derived, so a step whose coverage
  was dropped or mis-pointed shows as genuinely weak. The eval fabric in `eval/fabric/`
  does **not** yet consume it — `SC-11` still approximates workflow membership from
  module spans and scores ~52%. Teaching `workflowCoverage()` to read the new file is
  the cheapest remaining win.
- **Impact analysis is module-grained.** Both the fabric and ground truth compute blast
  radius as a module-level closure, so `SC-05`/`SC-06` agree by construction. A
  symbol-level impact model would be a stricter test.
- **The code graph has 99 nodes**, above the ≈70–90 the foundation model targets, though
  within the brief's 50–100. Trimming further would have cost surface richness that the
  Playwright layer depends on.
- **`app/meridian-app.db` is not the source of record.** It is derived from
  `src/db/seed.ts` and rebuilt on every `db:seed`.
