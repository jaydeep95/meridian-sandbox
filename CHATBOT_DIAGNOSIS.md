# CHATBOT_DIAGNOSIS.md

Root-cause analysis of incorrect chatbot answers, from **executed traces**, not
inspection or inference.

Method: a read-only tracer imported `reasoning_server` and drove
`ReasoningEngine` directly, printing every pipeline stage including the exact
byte payload `OllamaNarrator._context()` would hand the model. **No repository
code was modified.**

---

## The answer to the central question

> *"Is the chatbot wrong because Claude is reasoning incorrectly, or because we
> are giving Claude the wrong/incomplete context?"*

**It is not the model, and the problem is worse than context poverty.**

Three independent failure classes were measured, and they sit at three different
layers — two of them *upstream of the LLM entirely*:

| # | Root cause | Layer | Can a better LLM fix it? |
|---|---|---|---|
| **RC-1** | Stale relationships counted as valid coverage | Deterministic reasoning | **No** — the finding is already wrong |
| **RC-2** | Skill routing misses natural phrasings | Routing | **No** — wrong question is answered |
| **RC-3** | QA artifact bodies never enter the context | Retrieval / assembly | **No** — information is absent |
| RC-4 | Retrieved content discarded, payload truncated mid-token | Context assembly | No |
| RC-5 | LLM is a 90-token paraphraser, not a reasoner | Prompt construction | N/A — it is not asked to reason |

**Swapping in Claude would change nothing for two of the three golden questions**,
because in those cases the deterministic layer has already produced the wrong
answer and the model's only job is to reword it.

A prerequisite finding: **no Claude/Anthropic integration exists in this
repository, and `ollama` is not installed on this machine.** The engine currently
runs in template-only mode — the "chatbot" today emits deterministic strings with
no model in the loop. Please confirm which system produced the answers under
judgement (see `POC_CURRENT_STATE.md` §4.1).

---

## Trace 1 — Coverage skill

**Question:** `How well is PBI-014 covered?`

| Stage | Observed |
|---|---|
| Resolve | `['PBI-014']` ✅ correct |
| Skill selected | `coverage_gaps`, params `{gap: no_test}` ❌ **portfolio sweep** |
| Expected skill | `coverage_report` (one story) |
| QA artifacts retrieved | PBI-007, PBI-012, PBI-057, PBI-064, PBI-070, PBI-077, PBI-081 |
| **PBI-014 in the answer?** | **No — the subject of the question is absent** |
| Relationships retrieved | 0 evidence items |
| Code metadata / detail | none |
| Application context | none |
| Context to LLM | `{"ids":["PBI-007","PBI-012","PBI-057","PBI-064","PBI-070","PBI-077","PBI-081"],"evidence":[],"facts":{"gap":"no_test","count":7},"source_files":[]}` (163 chars) |
| **Final answer** | *"7 of 98 stories have no verifying test on the story or on any of its acceptance criteria."* |
| **Expected answer** | *"2 of 4 acceptance criteria are genuinely covered. AC1 and AC4 rest solely on TC-026, whose verifying edge went stale when AC1 was tightened on 2024-04-10. TC-026 also claims automation via PW-007, which actually maps to TC-070."* |

**Root cause: RC-2.** `coverage_report` declares keywords `"coverage report"`,
`"coverage for"`, `"coverage of"`, `"how well covered"`, `"is it covered"`. The
phrasing *"how well **is PBI-014** covered"* matches none of them, so routing
falls through to `coverage_gaps`, whose keyword `"covered"` matches. Because
`coverage_gaps` declares no `entity_kinds`, the resolved entity is silently
dropped.

The registry comment above `coverage_report` already warns about exactly this
failure — *"coverage FOR X is one story, not the portfolio sweep"* — so the
defect is a known class with an incomplete keyword list.

### Does correct routing alone fix it? **No.**

Forcing `coverage_report` on PBI-014 was measured:

> *"PBI-014 has 4 acceptance criteria; **4 are verified** by 3 tests, **0 are
> not**. 1 of those tests have automation."*

Ground-truth walk of the same graph:

```
PBI-014-AC1: active=[]        stale=[TC-026]  => effectively UNCOVERED
PBI-014-AC2: active=[TC-027]  stale=[TC-026]  => covered
PBI-014-AC3: active=[TC-028]  stale=[]        => covered
PBI-014-AC4: active=[]        stale=[TC-026]  => effectively UNCOVERED
```

**Root cause: RC-1.** `_coverage()` iterates `verified_by` edges without reading
`edge["status"]`. Three of the six edges to TC-026 are `status: stale`. The
engine therefore reports 100% AC coverage on a Critical story where **half the
criteria rest on a test that stopped matching its requirement in April.**

This is the most demo-damaging defect found: it is factually wrong, it concerns
the hero story, and no model can correct it.

---

## Trace 2 — Impact Analysis skill

**Question:** `If ExposureCalcService changes, what will be impacted?`

| Stage | Observed |
|---|---|
| Resolve | `code:meridian/src/shared/ExposureCalcService.ts#ExposureCalcService` ✅ |
| Skill selected | `impact` ✅ **correct** |
| QA artifacts retrieved | 46 entities (1 code + 45 PBI/TC/PW/DEF) |
| Relationships retrieved | 7 evidence items |
| Code metadata | full record: type, module, path, symbol, 3 exports ✅ |
| **Code detail fetched** | ✅ `src/shared/ExposureCalcService.ts`, lines 1–14, **594-char snippet** |
| Application context | none — no screens, no APIs, no selectors |
| Basis / confidence | confirmed / high |
| Deterministic summary | *"Changing ExposureCalcService reaches 32 code nodes across 4 modules (M2, M4, M5, M6). Downstream QA: 57 stories, 157 tests, 62 automation assets, and 5 prior defects."* |

**Context actually sent to the LLM — 900 chars, at the cap:**

```json
{"ids": ["code:meridian/src/shared/ExposureCalcService.ts#ExposureCalcService",
"PBI-014","PBI-015","PBI-016","PBI-017","PBI-018","PBI-019","PBI-020","PBI-021",
"PBI-022","PBI-023","PBI-024"], "evidence": ["32 code nodes transitively depend
on ExposureCalcService","those code nodes span modules M2, M4, M5, M6","DEF-001
was raised against this component","DEF-007 was raised against this component"],
"facts": {"seed": "...", "modules": ["M2","M4","M5","M6"], "code_nodes":
["code:meridian/src/api/covenantRoutes.ts#listCovenants", ... ,
"code:meridian/src/api/facilityRoutes.ts#requestDrawdow
```

**Four defects visible in that payload alone:**

1. **Truncated mid-token** — `requestDrawdow` — the payload is not valid JSON by the time it reaches the model.
2. **The 594-char code snippet was fetched and then discarded.** Only `sourceRefs[].path` would be sent, and the truncation removed even that key. The system did the expensive on-demand fetch and threw the result away.
3. **Entity titles and `key_fields` discarded.** `entity_of()` computed `business_criticality: Critical`, `version: 3`, `status: Done` for PBI-014 — none reaches the model. It receives the string `"PBI-014"`.
4. **Evidence truncated to 4 of 7.** DEF-018 — the defect actually on the golden path, linked to PBI-014, TC-026, TC-027 *and* commit-mined to ExposureCalcService — is cut. DEF-001 and DEF-007 survive instead, purely by list order.

**Root causes: RC-3, RC-4.** Note the answer is not *wrong* here — the
deterministic summary is accurate. It is **unusable**: 57 stories and 157 tests
is a correct traversal and a worthless recommendation, with no tiering, no risk,
no exclusions, and no evidence chain per row.

---

## Trace 3 — Test Automation skill

**Question:** `How should TC-027 be automated?`

| Stage | Observed |
|---|---|
| Resolve | `['TC-027']` ✅ |
| Skill selected | `describe` ❌ — the generic catch-all |
| Expected skill | Test Automation |
| QA artifacts retrieved | TC-027, PBI-014, PBI-014-AC2, DEF-018 |
| **QA artifact content supplied** | `test_type`, `priority`, `risk`, `automation_status`, `automation_mapping`, `pbi_mapping` — **no steps, no preconditions, no test data, no expected results** |
| Code metadata / detail | none |
| Application context | none — no page objects, no selectors, no route |
| Context to LLM | `{"ids":["TC-027","PBI-014","PBI-014-AC2","DEF-018"],"evidence":["TC-027 has 1 raised_against link: DEF-018","TC-027 has 2 verified_by links: PBI-014, PBI-014-AC2"],"facts":{"link_count":3,"relationships":{"verified_by":2,"raised_against":1}},"source_files":[]}` (277 chars) |
| **Final answer** | *"TC-027 is a test: Boundary: Enforce group exposure limit at drawdown. It has 3 links across 2 relationship types."* |

**Root causes: RC-2 and RC-3, compounding.**

`propose_tests` keywords are `"suggest test"`, `"write test case"`, `"draft
test"`…; `automation_health` keywords are `"flaky"`, `"broken"`, `"obsolete"`,
`"retire"`… The phrase *"how should X be automated"* matches neither, so routing
lands on `describe`.

More fundamentally: **even with perfect routing this question is unanswerable
from the supplied context.** TC-027's five recorded steps, its preconditions, its
test data and its expected results are loaded in memory and never selected.
Neither is PW-007's page-object list, nor the `[data-t=…]` selectors, nor the
route. No model can design automation for a test whose steps it has not been
shown.

---

## The MODE 1 / MODE 2 experiment

As requested, the same artifact was assembled two ways.

**MODE 1 — how the engine models TC-027 today (262 chars):**

```json
{"id":"TC-027","kind":"test","title":"Boundary: Enforce group exposure limit at drawdown",
 "key_fields":{"test_type":"Boundary","priority":"High","risk":"Critical",
 "automation_status":"Planned","automation_mapping":[],"pbi_mapping":["PBI-014"]}}
```

> **Even this is not sent.** `_context()` reduces it to the bare string `"TC-027"`.

**MODE 2 — the same artifact with the content needed to answer (2,141 chars, ~535 tokens):**
objective, preconditions, test data, all 5 steps with expected results,
`ac_coverage`, automation status, the parent story's title and full acceptance
criteria text, business rules, and DEF-018's expected/actual/root cause.

### Verdict

**MODE 2 is decisive and cheap.** For 535 tokens the model gains everything the
question requires: the steps to automate, the route and selector referenced in
step 5 (`/facilities/:id`, `[data-t=drawdown-confirm]`), the AC being verified,
and the historical defect on the same behaviour.

Extrapolated to the golden impact question, a MODE 2 payload for the *top ten
ranked* artifacts lands at roughly **6–10K tokens** — trivial for any current
model, and two orders of magnitude inside the context window.

**Confirmed as a root cause (RC-3).** But — as the brief anticipated — **it is
not the only one, and on its own it would not have fixed Trace 1**, where the
finding was already wrong before context assembly, or Trace 3, where routing
never reached an automation skill.

---

## Additional checks required by the brief

| Check | Finding |
|---|---|
| Incorrect graph relationships | **No.** Spot-checked the PBI-014 neighbourhood: all edges correct, with accurate confidence, provenance and status. The graph is trustworthy; the *consumers* ignore `status`. |
| Missing UI/API mappings | **Yes.** 262 `covers_surface` edges target literal strings, not code nodes. Screen→API exists (21 `calls`); selector→component does not exist. |
| Incorrect selectors | **No.** Selectors in `surfaces.py` match PW-007's `page_objects` exactly. They are simply not emitted as edges. |
| Wrong skill routing | **Yes — 2 of 3 golden questions.** RC-2. |
| Missing history | **Partly.** 126 change entries exist and are indexed by artifact, but no handler surfaces them. The 2024-04-10 staleness entry — the single best piece of evidence on the golden path — is never retrieved. |
| Missing defect context | **Yes.** DEF-018 is retrieved as an id; its `expected`, `actual` and `root_cause` are never supplied. |
| Incomplete context assembly | **Yes.** RC-4. |
| Excessive context | **No.** The opposite: 163–900 chars where 6–10K tokens is appropriate. |
| Incorrect prompt instructions | **Yes.** RC-5 — the prompt asks for "at most two short sentences", `num_predict=90`. It forbids the structured, sectioned output the `.md` skills define. |

---

## Root causes, ranked by demo impact

1. **RC-1 — stale edges counted as coverage.** Produces a confidently wrong answer about the hero story. Fix in `_coverage()` and `_p_propose_tests()`: read `edge["status"]`. *Smallest fix, largest payoff — it converts "4 of 4 covered" into the demo's most compelling finding.*
2. **RC-2 — routing misses natural phrasings.** 2 of 3 golden questions land on the wrong skill; one drops the named entity entirely.
3. **RC-3 — QA artifact bodies never retrieved.** Makes the automation question unanswerable in principle and every answer thin.
4. **RC-4 — assembly discards and truncates.** Fetched snippets, titles and key fields are computed then dropped; payload truncates mid-token to invalid JSON.
5. **RC-5 — the model is asked to paraphrase, not reason.** No amount of context helps while the prompt caps output at two sentences.

**None of the five is a model-quality problem.** All five are in code we own, and
four of the five are small, local changes.
