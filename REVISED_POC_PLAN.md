# REVISED_POC_PLAN.md

Final POC scope: **three areas, 17 agent-hours.**
Derived from `POC_CURRENT_STATE.md` and `CHATBOT_DIAGNOSIS.md` — both produced
from executed traces, not inspection.

---

## Two findings that change the scope before we start

### 1. Three skill documents, now all in the repo

**Corrected.** An earlier version of this section said only two documents existed
and recommended deriving Test Automation from QA Lead sections. That was based on
a search of `~/Downloads`, which held QA Lead (plus a byte-identical duplicate)
and Impact Analysis. **A third authored document — Test Automation, 21 sections
with its own Preferred Output contract and Golden Rule — does exist**, and the
"derive it from QA Lead" recommendation is withdrawn.

All three are now versioned in `skills/`:

| Registered skill | Document | Output contract |
|---|---|---|
| Coverage | `skills/qa_lead.md` | Executive Summary · Requirement Quality · Coverage · Confidence |
| Test Automation | `skills/test_automation.md` | Automation Assessment · Coverage · New Automation · Confidence |
| Impact Analysis | `skills/impact_analysis.md` | Change Summary · Impact Map · Dependency Chain · Regression Recommendation · Automation Impact · Historical Risk · Exclusions · Confidence |

The Test Automation document is materially better for this than the derived view
would have been: §8 Playwright Reasoning (selector quality, synchronisation, page
objects, assertions, isolation) and §9's eleven-step generation procedure are
exactly what the golden automation question needs, and QA Lead contains neither.

### 2. "The language the engine understands" has a concrete, cheap answer

Both documents already carry a machine-extractable output contract under an
`## N. Output` heading:

```
Impact doc  ## 17. Output
              ### Change Summary   ### Impact Map      ### Dependency Chain
              ### Regression Recommendation            ### Automation Impact
              ### Historical Risk  ### Exclusions      ### Confidence

QA Lead     ## 16. Preferred Output
              ### Executive Summary  ### Requirement Quality  ### Coverage
              ### Test Design        ### Test Data            ### Automation
              ### Impact/Dependencies                         ### Confidence
```

So the compilation step is small and deterministic:

```
.md file
  ├─ ## N. Output  ──▶ ### subsections  ──▶  the answer schema the engine fills
  └─ numbered rule sections ──▶ the system prompt that constrains reasoning
```

No new skill definition language. No rewriting. The `.md` stays the source of
truth; the engine reads it at startup and reports it in `/health`.

---

## Direct answer: will Area 2 fix the chatbot?

**No. It fixes one of your three golden questions, and shipping it alone will
make one of the others worse.**

Measured, per question:

| Golden question | Area 2 alone | Why |
|---|---|---|
| **Coverage** — *"How well is PBI-014 covered?"* | ❌ **No change** | Routes to a portfolio sweep that never mentions PBI-014. Even forced onto the right skill, stale edges are counted as coverage → *"4 of 4 verified"* when the truth is 2 of 4. **Richer content does not change a wrong count.** |
| **Impact** — *"R1.3 tightens the exposure calculation…"* | ✅ **Materially better** | Routing is already correct; artifact content is the binding constraint. |
| **Automation** — *"How should TC-027 be automated?"* | ⚠️ **Partial** | Content would finally arrive, but routing lands on `describe` and the prompt caps output at two sentences / 90 tokens. It cannot produce a design. |

> **Warning — do not ship Area 2 without the context-cap fix.** `_context()` caps
> the payload at 900 characters and already truncates mid-token on the golden
> impact question (`…facilityRoutes.ts#requestDrawdow`). Adding artifact bodies
> without raising that cap makes the payload truncate **earlier**, dropping more
> entities than today. Area 2 done half-way is a regression.

### Three fixes are required, and two of them are already inside your Area 1

| Task | Why it is not optional | Effort |
|---|---|---|
| **T1 — stale-aware coverage** | The only fix for the Coverage golden question. `_coverage()` and `_p_propose_tests()` ignore `edge["status"]`, so a Critical story reports 100% AC coverage when half its criteria rest on a test that stopped matching its requirement on 2024-04-10. Not in your list; **highest correctness-per-hour in the whole plan.** | 1.5 h |
| **T2 — skill routing** | **Required by Area 1.** You cannot demonstrate "the Coverage skill is registered *and actually used*" while the coverage question routes to a portfolio sweep. 2 of 3 questions currently misroute. | 1 h |
| **T3 — prompt budget + output contract** | **Required by Area 1.** "The engine uses the content of the `.md`, not just its name" means the document's output sections must shape the prompt. At `num_predict=90` the model physically cannot emit them. | 1.5 h |

**So the honest answer to "is Area 2 enough":** Area 2 is necessary, insufficient,
and unsafe alone. With T1–T3 it is sufficient, and T2/T3 were already implied by
your own Area 1.

---

## The plan

| # | Area | Existing | Change | Effort | Pri |
|---|---|---|---|---:|:--:|
| A1 | Skills | Registry exists; `.md` unreferenced | Move 2 docs into `skills/`; parse `## N. Output` → answer schema; register 3 skills (Coverage, Test Automation, Impact) as section views; expose in `/health` | 3.0 h | P0 |
| A2 | Skills | Keyword lists miss NL phrasings | **T2** — extend keywords; entity-kind override so a named story never falls to a portfolio sweep | 1.0 h | P0 |
| A3 | Skills | `num_predict=90`, "two short sentences" | **T3** — raise budget; render the loaded skill's sections; fabrication guard unchanged | 1.5 h | P0 |
| B1 | QA content | `entity_of()` selects scalars only | Add a `body` projection per kind: AC text, TC objective/preconditions/test_data/steps, defect expected/actual/root_cause, PW page_objects/selectors, relevant history | 2.5 h | P0 |
| B2 | QA content | `_context()` sends bare ids, 900-char cap, truncates mid-token | Send title + key_fields + body + the already-fetched code snippet; raise cap; serialise per entity so truncation can never corrupt JSON | 2.0 h | P0 |
| B3 | QA content | Stale ignored | **T1** — status-aware coverage and test proposals | 1.5 h | P0 |
| C1 | Knowledge dump | 262 `covers_surface` edges target literal strings | Emit `(method,path)` → `code:{repo}/{api_file}#{symbol}` and `route` → page node, from `surfaces.py` | 2.0 h | P0 |
| C2 | Knowledge dump | Selectors are strings; page objects unlinked | Emit `selector → page / ui_component` and `PW → page_object` edges from `surfaces.py` | 1.5 h | P0 |
| C3 | Knowledge dump | No contracts | Emit method/path/handler/fields for the **3 golden-path endpoints only** | 1.0 h | P1 |
| D1 | Validation | — | Re-run the 3 traces, capture before/after, write `POC_VALIDATION.md` | 1.0 h | P0 |

**Total 17.0 h · P0 subset 16.0 h.**

### Code retrieval stays exactly as it is

`SourceIndex` already holds exports/imports/line-counts only; `code_source_ref()`
fetches a snippet on demand; `/node/{id}?source=1` returns full text on request.
**Area 2's code half is already correct — B2 simply stops discarding the snippet
it already fetches.** No change to the retrieval strategy, no NodeMeta refactor.

### Area 3 is an emission step, not reverse engineering

`generator/content/surfaces.py` already declares every mapping you asked for —
per-page routes and selectors, per-component selectors, `method+path→symbol` plus
`api_file`, and the full page→api→controller→service→rule→repository→entity
chain. Verified on the golden path: PW-007's selectors
`[data-t=drawdown-confirm]` and `[data-t=projected-utilisation]` belong to
`DrawdownDialog`, and `[data-t=facility-type-filter]` to `FacilityListPage` —
exactly matching PW-007's declared `page_objects`. **The join is a dictionary
lookup.** C1 and C2 emit what is already authored; nothing is inferred.

---

## Execution order and gates

```
STEP 1 (5 h)  B3 stale-aware ──▶ B1 artifact body ──▶ B2 context assembly
              GATE: Coverage question becomes factually correct (2 of 4, not 4 of 4)

STEP 2 (5.5h) A2 routing ──▶ A1 load .md + schema ──▶ A3 prompt sections
              GATE: all three questions reach the right skill; /health lists 3 skills
                    with their source .md and section list

STEP 3 (3.5h) C1 surface join ──▶ C2 selector edges
              GATE: PW-007 ──▶ DrawdownDialog ──▶ [data-t=drawdown-confirm] traversable;
                    POST /api/facilities/:id/drawdown resolves to requestDrawdown

STEP 4 (2 h)  C3 contract slice ──▶ D1 POC_VALIDATION.md
```

After every step: re-run the three traces, diff against baseline, confirm
`pnpm eval` has not regressed and `pnpm verify:isolation` still passes.

---

## Cost

| | Agent h | Human h | Model cost | Elapsed |
|---|---:|---:|---:|---:|
| P0 only | 16 | 5 | $160–240 | 3 days |
| **Full (P0+P1)** | **17** | **5** | **$170–255** | **3 days** |

Opus 5 at $5/$25 per MTok with caching (~$10–15 per agent-hour here). Runtime
inference is local and free.

**There is no meaningful reduction below ~13 h** without dropping one of your
three areas. The previous 17-hour figure and this one match because that plan was
already scoped to exactly these three items — the reduction from 41 h to 17 h has
already been taken.

---

## Not building

embeddings · vector store · semantic search · inference edges · full NodeMeta
refactor · knowledge base / RAG · maintainability scoring · execution history ·
decision store · what-if · runnable spec generation · banded eval · regression
tiering and formal exclusion lists · auth · multi-tenancy · MCP · complete
contract discovery · React reverse engineering · Playwright discovery engine ·
UI redesign · production hardening

---

## Decisions needed before implementation

1. **Test Automation skill** — confirm deriving it from QA Lead §5/§6/§8/§11 as a
   section view, rather than authoring a third `.md`. *(Recommended.)*
2. **Which LLM runs the POC.** No Anthropic integration exists and `ollama` is not
   installed on this machine — the engine is template-only today. Adding a Claude
   client behind the existing `Narrator` / `OllamaClient` interfaces is **~2 h**
   and those seams were built for it. **Recommended**, because A3 depends on a
   model that can follow a sectioned output contract. *(Not counted in the 17 h.)*
3. **Confirm which system produced the answers you judged as wrong**, so the
   diagnosis is weighted correctly.
4. **Accept T1 into scope** — it is not in your three areas but it is the only fix
   for the Coverage golden question, and the cheapest correctness win available.
