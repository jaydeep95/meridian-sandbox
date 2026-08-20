# POC_CURRENT_STATE.md

Repository inspection for QCF concept validation. **No code was modified.**
Read at working tree `b4e71f2` + uncommitted `reasoning_skills.py`, `web/`.

Every claim below was verified by reading the code or by executing a read-only
tracer against the live engine. Nothing is inferred from the previous estimates.

---

## Headline

**The QCF foundation is substantially built and working.** The concept does not
need to be constructed — it needs to be *wired up*. All three POC areas turn out
to be "emit / pass through what already exists", not "build new capability".

| Area | Reality found |
|---|---|
| A — Skills | A full skill registry exists (17 skills, derived routing/validation/prompting). The `.md` skill files are **not connected to it at all**. |
| B — Retrieval | Retrieval works. **Context assembly throws away most of what retrieval returns.** |
| C — App understanding | Every mapping asked for is **already authored** in `generator/content/surfaces.py`. The generator never emits it as edges. |

---

## 1. What already works

### 1.1 Context graph — works
- `data/fabric/metadata_relationships.json`: **1,693 edges, 15 relationship types**, indexed both directions in `DataIndex.adj`.
- Every edge carries `source`, `confidence`, one of 7 `provenance` classes, `status` (active/stale), `version`, `last_modified`, `timestamp`.
- Distribution: 887 edges at confidence 1.0, 745 at 0.9, 61 at 0.8; 1,651 active, **42 stale**.

### 1.2 QA artifact estate — works
98 PBIs · 355 acceptance criteria · 270 test cases · 40 defects · 105 automation
assets · 99 code nodes · 126 history entries · 2 workflows. All internally
consistent; `python -m generator.validate --determinism` passes 8,496 assertions
and a byte-identical reproducibility check.

### 1.3 Reasoning engine — works
`reasoning_server.py` (2,240 lines). Pipeline is sound and correctly ordered:

```
resolve (deterministic ids)  ->  plan (LLM or keyword)  ->  execute (pure Python)
   ->  grade (basis/confidence from evidence)  ->  narrate (guarded)
```

- `resolve()` pins entity ids **before any model sees the question** — good design.
- `Answer` carries `entities`, `evidence` (with `via`, `confidence`, `status`, `flags`), `sourceRefs`, `facts`, `basis`, `confidence`, `missing`.
- `grade()` projects QA vocabulary (confirmed / inferred / suspected / unknown) off edge provenance rather than judging separately.
- Ground-truth isolation is enforced at the point of reading (`read_json` resolves paths before comparing) and reported as `ground_truth_read: false`.

### 1.4 Skill registry — works, but is a *different thing* from the `.md` skills
`reasoning_skills.py` is genuinely well built: one `Skill` dataclass per
capability, and the planner prompt, validator, keyword router and dispatch table
are all **derived** from it. Adding a query capability is one entry.

17 skills registered across 5 domains (coverage, requirements, impact,
automation, traceability, workflow).

### 1.5 Code retrieval on demand — already correct
- `SourceIndex` holds **exports, imports, line counts only** — not file bodies.
- `code_source_ref()` → `SourceIndex.snippet()` fetches a real snippet on demand.
- `GET /node/{id}?source=1` returns full file text on request.
- All 99 code nodes resolve to files that exist on disk.

**This is exactly the behaviour Area B asks for, and it already works.**

### 1.6 Narration guard — works
`OllamaNarrator._verify()` rejects prose containing any identifier or number not
present in the context payload, falling back to the deterministic summary.

### 1.7 Eval harness — works
11 scenarios, set-based P/R/F1 against ground truth, `verify:isolation` enforcing
that only `eval/score.ts` may read ground truth.

### 1.8 UI — works
`qcf-explorer.html` plus four console screens (`qcf-console`, `qa-coverage`,
`qa-impact`, `qa-automation`) and a chat widget. All read `/data` directly and
degrade gracefully when the service is down.

---

## 2. What is partially implemented

| Item | State |
|---|---|
| LLM integration | Ollama client with circuit breaker, planner and narrator all implemented and **running** against `qwen2.5-coder:3b` — but see §4.1: a 3B model under a 90-token cap, asked only to paraphrase. |
| Application understanding | 14 `page` + 7 `ui_component` code nodes exist with route and selector text in their `summary`. 7 `renders` and 21 `calls` edges exist. Selectors are **not** entities. |
| Impact analysis | Implemented as a module-level closure, not a path walk. Returns everything in an affected module. |
| History | 126 change entries with before/after. No execution/run history at all. |
| `expected_path` | Declared on all 11 eval scenarios, typed at `eval/fabric/load.ts:122`, **asserted nowhere**. |

---

## 3. What is missing entirely

- **MCP integration** — none. No `.mcp.json`, no MCP server, no MCP client. If MCP was assumed to exist, it does not.
- **Any Anthropic/Claude integration** — none *as found*; the only match for "claude" in the original tree was a docstring in `generator/__init__.py`. A `ClaudeClient` has since been added (§8), so this gap is now closed.
- **Connection between the `.md` skill files and the engine** — the three skill documents are not read, parsed, referenced or loaded by any code path.
- **Embedding store / semantic edges** — none. All 1,693 edges are deterministic.
- **Selector as a graph entity** — selectors exist only as strings inside `PW.surface.selectors` and inside page-node `summary` prose.
- **API contracts** — no request/response fields, validation, error codes or auth per endpoint.
- **Execution history** — no run data, so "flaky" is a label rather than a measurement.

---

## 4. What is broken

### 4.1 The runtime LLM is a 3B local model
**Corrected 20 Aug after starting the service.** An earlier draft of this section
said no LLM was available because the `ollama` binary is not on PATH. That was
wrong: the **Ollama server is running** on `localhost:11434` and
`OllamaClient.reachable()` returns true. Two models are pulled:

| model | size |
|---|---|
| `qwen2.5-coder:3b` | 1.93 GB — the configured planner and narrator |
| `qwen2.5:7b` | 4.68 GB — available, unused (`--draft-model` is empty) |

So the chatbot has been running **with** a model — a 3B one, doing planning and
narration under a 90-token cap.

There is still **no Claude/Anthropic integration in the original code**; one has
now been added (see §8). The brief's observation that answers are poor "even when
using a strong LLM such as Claude" therefore cannot refer to this service as
shipped.

> **Open question for the team:** please confirm which system produced the answers
> being judged — a different deployment, or a manual paste into Claude. The
> diagnosis in `CHATBOT_DIAGNOSIS.md` holds either way, because four of its five
> root causes sit upstream of the model entirely.

### 4.2 Stale edges are counted as valid coverage — **critical**
Traced on the golden story:

```
PBI-014-AC1: active=[]        stale=[TC-026]  => effectively UNCOVERED
PBI-014-AC2: active=[TC-027]  stale=[TC-026]  => covered
PBI-014-AC3: active=[TC-028]  stale=[]        => covered
PBI-014-AC4: active=[]        stale=[TC-026]  => effectively UNCOVERED
```

The engine reports: *"PBI-014 has 4 acceptance criteria; **4 are verified** by 3
tests, **0 are not**."*

The true answer is **2 of 4**. `_coverage()` and `_p_propose_tests()` do not filter
on `edge["status"]`. Consequently `propose_tests` on PBI-014 returns *"No new test
cases are needed"* for a Critical story with two effectively uncovered criteria.

This is a wrong answer produced **before any LLM is involved**.

### 4.3 Context assembly discards retrieved content — **critical**
`OllamaNarrator._context()` builds the entire LLM payload as:

```python
payload = {
    "ids":          [e.id for e in answer.entities[:12]],   # bare IDs only
    "evidence":     [e.claim[:120] for e in answer.evidence[:4]],
    "facts":        {...lists truncated to 12...},
    "source_files": [s.path for s in answer.sourceRefs[:2]],  # path only
}
return json.dumps(payload)[:900]
```

Three losses, all avoidable:
1. `entity_of()` computes `title` and `key_fields` for every entity — **both discarded**; only `e.id` survives.
2. `sourceRefs` carry a fetched `snippet` (594 chars for the golden question) — **discarded**; only the path would be sent.
3. The 900-character cap **truncates mid-token**, producing invalid JSON (measured: `..."src/api/facilityRoutes.ts#requestDrawdow` — cut mid-word).

Because `_verify()` checks prose against this same impoverished payload, the guard
actively *enforces* the poverty: the model is forbidden from mentioning anything
that was trimmed.

### 4.4 Artifact bodies never enter the pipeline — **critical**
`entity_of()` extracts scalar fields only. For a test case it takes `test_type`,
`priority`, `risk`, `automation_status`, `automation_mapping`, `pbi_mapping`,
`quality_flags` — and **never `steps`, `preconditions`, `test_data` or
`objective`**. For a story it never takes `acceptance_criteria` text,
`business_rules` or `description`. For a defect it never takes `description`,
`expected` or `actual`.

The data is loaded in memory and available; it is simply never selected.

### 4.5 Skill routing misses natural phrasings — **critical**
Measured on the three golden questions (keyword mode):

| Question | Routed to | Should be |
|---|---|---|
| "How well is PBI-014 covered?" | `coverage_gaps` (portfolio sweep) | `coverage_report` |
| "If ExposureCalcService changes, what will be impacted?" | `impact` ✅ | `impact` |
| "How should TC-027 be automated?" | `describe` | automation/test-design |

Two of three misroute. Worse, the coverage miss **drops the named entity
entirely**: the answer lists PBI-007, PBI-012, PBI-057… and never mentions
PBI-014, the story that was asked about.

### 4.6 The surface join is severed
`PW-001 --covers_surface--> "POST /api/customers"` targets a **literal string**,
not the `api_endpoint` code node that implements it. 262 edges affected.
`node_kind()` classifies these strings `api_surface`/`route_surface` by regex;
they have no record and no metadata.

### 4.7 The LLM is a paraphraser, not a reasoner
`NARRATION_PROMPT` instructs: *"Rewrite the FINDING below as at most two short
sentences"*, with `num_predict=90`. The model cannot produce the structured,
sectioned, evidence-backed output the `.md` skills specify, and cannot correct a
wrong finding — it only rewords `answer.summary`.

---

## 5. Area C in detail — the important finding

`generator/content/surfaces.py` is described in its own docstring as *"the single
authored source that keeps every generated layer consistent"*. It **already
declares every mapping Area C asks for**:

```python
"M2": {
  "pages": [
    {"symbol": "FacilityListPage", "path": "...", "route": "/facilities",
     "selectors": ["[data-t=facility-type-filter]", ...]},
    {"symbol": "FacilityDetailPage", "route": "/facilities/:id",
     "selectors": ["[data-t=group-utilisation]", ...]}],
  "components": [
    {"symbol": "DrawdownDialog", "path": "src/components/facility/DrawdownDialog.tsx",
     "selectors": ["[data-t=drawdown-amount]", "[data-t=projected-utilisation]",
                   "[data-t=drawdown-confirm]", "[data-t=breach-message]"]}],
  "apis": [{"symbol": "requestDrawdown", "method": "POST",
            "path": "/api/facilities/:id/drawdown"}, ...],
  "api_file": "src/api/facilityRoutes.ts",
  "controller": {...}, "services": [...], "rules": [...],
  "repository": {...}, "entities": [...],
}
```

So the chain is authored end to end:

```
route -> page -> selectors            (declared)
component -> selectors                (declared)
method+path -> api symbol -> api_file (declared)
page -> api -> controller -> service -> rule -> repository -> entity  (declared)
```

**What the generator emits:** page and ui_component code nodes, 7 `renders`
edges, 21 `calls` edges.

**What the generator drops:** selectors as entities, selector→page/component
edges, page_object→code-node edges, and the route/api→code-node join.

Verified on the golden path: PW-007 declares `page_objects: ["FacilityListPage",
"DrawdownDialog"]` and selectors `[data-t=drawdown-confirm]`,
`[data-t=projected-utilisation]`, `[data-t=facility-type-filter]`. In
`surfaces.py`, the first two belong to `DrawdownDialog` and the third to
`FacilityListPage` — an **exact match**. The join is a dictionary lookup, not an
inference problem.

> **Area C is therefore not "broken application understanding". It is authored,
> correct, and unemitted.** No reverse engineering, no RAG, no vector store is
> required — only a generator emission step.

---

## 6. Summary table

| Capability | Works | Partial | Broken | Missing |
|---|:-:|:-:|:-:|:-:|
| Context graph + provenance | ● | | | |
| QA artifact estate | ● | | | |
| Deterministic traversal | ● | | | |
| Code detail on demand | ● | | | |
| Narration fabrication guard | ● | | | |
| Eval + ground-truth isolation | ● | | | |
| Console UI + explorer | ● | | | |
| Skill *registry* | ● | | | |
| Skill `.md` integration | | | | ● |
| Coverage correctness (stale) | | | ● | |
| Skill routing (NL phrasings) | | | ● | |
| QA artifact body in context | | | ● | |
| Context assembly / truncation | | | ● | |
| Surface (route/API) join | | | ● | |
| Selector → component | | | | ● |
| API contracts | | | | ● |
| Impact precision (path vs module) | | ● | | |
| LLM runtime | | | ● | |
| MCP | | | | ● |
| Embeddings / semantic edges | | | | ● |
| Execution history | | | | ● |

---

## 7. Reuse position

**Reuse without change:** the graph, the artifact estate, `DataIndex`,
`SourceIndex`, `EntityIndex`, `code_source_ref`, `Answer`/`Evidence`/`SourceRef`,
`grade()`, the fabrication guard, `QueryPlanner`, the skill registry mechanism,
`/node/{id}?source=1`, the eval harness, isolation enforcement, all four console
screens and the explorer.

**Change surgically:** `_context()`, `entity_of()`, `_coverage()`,
`_p_propose_tests()`, the keyword lists in `reasoning_skills.py`, and one
generator emission step in `build_relationships.py`.

**Do not build:** anything in the brief's §7 exclusion list. None of it is
required for the golden path.

---

## 8. Change log (implementation phase)

Appended as steps land. Everything above describes the repository **as found**.

| Step | Change | File |
|---|---|---|
| 0 | Golden-question trace harness + captured baseline | `scripts/trace_golden.py`, `baseline/before.json` |
| 1.1 | `_coverage()` is stale-aware: covered / stale-only / uncovered | `reasoning_server.py` |
| 2.1 | Routing override — a named story outranks a portfolio keyword | `reasoning_server.py` |
| — | `ClaudeClient`, duck-typed to `OllamaClient`; `--provider auto\|claude\|ollama` | `reasoning_server.py` |
| 1.2 | `artifact_body()` + `artifact_history()` — QA artifacts carry content; code nodes deliberately return `{}` | `reasoning_server.py` |
| 1.3 | `_context()` rebuilt: per-entity budget, whole-payload accounting, code snippet forwarded, cannot truncate mid-token | `reasoning_server.py` |
