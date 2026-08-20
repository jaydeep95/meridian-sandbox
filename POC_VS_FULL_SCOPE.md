# POC_VS_FULL_SCOPE.md

What the **17-hour POC** delivers, compared line-by-line against the **20-day
closure plan** ("Closing the QCF Gaps", artifact `fe3e227b`).

---

## Headline

| | Closure plan | POC plan |
|---|---|---|
| Items | 16 | 10 |
| Agent-hours | ~96 (excl. auth) | **17** |
| Model cost | $1,200–1,500 | **$170–255** |
| Human-hours | ~32 | **5** |
| Elapsed | 12–13 days (2 engineers) | **3 days** |
| Optimised for | **capability coverage** | **answer correctness** |

**82% less build. And it is not a subset — 4 of the POC's 10 items were not in
the 20-day plan at all.**

> ### The finding that matters most
>
> The 20-day plan would have shipped 16 capabilities and **still answered
> *"How well is PBI-014 covered?"* incorrectly.**
>
> None of the four root causes found by tracing — stale edges counted as
> coverage, skill misrouting, artifact bodies never retrieved, context truncated
> mid-token — appears anywhere in it. It was built from an architecture audit, so
> it closed *architecture* gaps. It never asked whether the answers were right.
>
> The POC inverts that priority. It buys fewer capabilities and a correct answer.

---

## 1. The 16 closure-plan items → POC treatment

| Wave | Closure item | Cost | POC | Treatment |
|:--:|---|:--:|:--:|---|
| 1 | Normalise surface strings to code nodes | 0.5 d | **C1** (2 h) | ✅ **Full** — identical work |
| 1 | NodeMeta projection + lazy body accessor | 1.5 d | **B1/B2** | ⚠️ **Deliberately inverted** — see §3 |
| 1 | API contracts + selector→component edges | 1.0 d | **C2** (1.5 h) / **C3** (1 h) | ✅ Selectors **full**; ⚠️ contracts **golden-path slice only** (3 endpoints) |
| 2 | Embedding store | 1.5 d | — | ❌ Deferred |
| 2 | Confidence-banded eval | 1.0 d | — | ❌ Deferred — unnecessary without inference edges |
| 2 | Inference edge builder | 2.0 d | — | ❌ Deferred |
| 2 | Knowledge base corpus | 1.5 d | — | ❌ Deferred — **not the same thing as your "knowledge dump", see §4** |
| 3 | Playbook layer + 3 packs + `/run_playbook` | 2.0 d | **A1** (3 h) | ⚠️ **Thin** — skills load and route; no multi-primitive recipes, no `/run_playbook` |
| 3 | Impact playbook: depth, risk, tiers, exclusions | 1.5 d | — | ❌ **Deferred — the largest single loss.** See §5 |
| 3 | What-if analysis | 0.5 d | — | ❌ Deferred |
| 3 | Bounded second-hop retrieval | 1.0 d | **B2** | ⚠️ **Achieved by other means** — content arrives in hop 1; the model does not *choose* what to fetch |
| 4 | Runnable spec generation | 2.0 d | — | ❌ Deferred |
| 4 | Ingest test-execution history | 1.0 d | — | ❌ Deferred |
| 4 | Maintainability + refactoring | 1.0 d | — | ❌ Deferred |
| 4 | Accept/reject decision store | 1.0 d | — | ❌ Deferred |
| 4 | Fabric API auth | 1.0 d | — | ❌ Deferred (you had already excluded it) |

**Tally: 2 full · 4 partial or inverted · 10 deferred.**

---

## 2. The 4 POC items that were **not** in the 20-day plan

These are the ones that fix the wrong answers. All were found by executing traces
against the live engine, not by reading the architecture.

| POC item | Effort | Why it was invisible to the closure plan |
|---|:--:|---|
| **B3 — stale-aware coverage** | 1.5 h | `_coverage()` never reads `edge["status"]`. PBI-014 reports *"4 of 4 verified"*; the truth is 2 of 4. A correctness bug, not an architecture gap — so an architecture audit could not see it. **Highest value-per-hour in either plan.** |
| **A2 — skill routing** | 1.0 h | 2 of 3 golden questions reach the wrong skill; the coverage question drops the named story entirely. Routing existed, so the audit marked it "built". |
| **B1 — QA artifact bodies** | 2.5 h | `entity_of()` selects scalars only — test steps, AC text and defect detail are in memory and never chosen. |
| **B2 — context assembly** | 2.0 h | `_context()` sends bare IDs, discards fetched code snippets, and truncates at 900 chars mid-token into invalid JSON. |

**7 hours — 41% of the POC — buying correctness that 96 hours of the closure plan
did not.**

---

## 3. The one place the two plans directly contradict

| | Closure plan (Wave 1, item 2) | POC (B1 + B2) |
|---|---|---|
| **QA artifacts** | Make them **lazy** — NodeMeta projection, bodies behind an accessor | Make them **eagerly available** — full content into the reasoning context |
| **Code** | (unchanged) | Stays **detail-on-demand** — already correct, B2 just stops discarding the fetched snippet |

These are opposite instructions, and the POC is right for this objective. NodeMeta
was a **scale** fix (98 PBIs is fine; 10,000 is not). Applied now it would have
made the chatbot *worse*, because the diagnosis shows the failure is **too little
artifact content reaching the model, not too much**.

NodeMeta remains correct for production and stays on the roadmap. It is simply
the wrong thing to do first.

---

## 4. Terminology warning — two different "knowledge" items

Do not read the deferred *Knowledge base corpus* as losing your Area 3.

| | Closure plan "Knowledge base corpus" | Your "knowledge dump" (POC Area C) |
|---|---|---|
| What | Architecture docs, data dictionary, standards — chunked and embedded for RAG | React screen/component map, screen→API, Playwright page objects, selector→ui_component, API contracts |
| POC | ❌ Deferred | ✅ **Delivered** (C1, C2, C3) |

**You get 100% of what you asked for in Area 3.** What is deferred is a document
corpus you did not ask for and the golden path does not use.

---

## 5. What you actually lose

Ranked by how much a client would notice:

1. **Regression tiering + formal exclusion list** *(closure Wave 3)* — the "57 → 6 with 51 excluded and a reason each" moment. The POC narrows and ranks with evidence, but does not classify into the Impact doc's six tiers or produce a formal exclusion table. **This is the biggest loss. ~6 h to add back.**
2. **Runnable generated spec** *(Wave 4)* — no green Playwright run on stage. ~4 h.
3. **Semantic band** *(Wave 2, all 6 days)* — no medium-confidence edges. The client cannot be shown inferred-vs-confirmed. Expect *"where is the AI?"*
4. **What-if** *(Wave 3)* — no hypothetical-change variant. ~2 h.
5. **Decision store** *(Wave 4)* — no "the system learns" beat. ~3 h.
6. **Execution history, maintainability, auth, `/run_playbook`, second-hop choice** — invisible in a 12-minute demo.

---

## 6. What you gain that the closure plan never offered

| Gain | Evidence |
|---|---|
| **Coverage question becomes factually correct** | *"2 of 4 ACs genuinely verified; AC1 and AC4 rest on TC-026, stale since 2024-04-10"* — instead of *"4 of 4 verified"* |
| **All 3 golden questions reach the right skill** | Currently 1 of 3 |
| **The 3 `.md` skills actually drive the answer** | Output sections parsed from the docs shape the prompt |
| **Evidence-backed answers with real artifact content** | Test steps, AC text, defect root cause, code snippet — measured at ~535 tokens for one artifact |
| **A stale-test finding no spreadsheet can produce** | The demo's single most compelling moment, and it is free once B3 lands |
| **3 days instead of 13** | |

---

## 7. Golden-question scorecard

| Question | Today | After closure plan | After POC |
|---|:--:|:--:|:--:|
| *How well is PBI-014 covered?* | ❌ Wrong story returned | ❌ **Still "4 of 4"** | ✅ **Correct** |
| *R1.3 tightens the exposure calc — what do we test?* | ⚠️ Accurate but unusable (57/157/62) | ✅ Tiered + exclusions | ⚠️ **Ranked + evidenced, not tiered** |
| *How should TC-027 be automated?* | ❌ *"It has 3 links"* | ✅ Generated + running spec | ✅ **Design grounded in real selectors** |

**Today 0 of 3. Closure plan 2 of 3. POC 2 of 3 — but a different two, and it
fixes the one the closure plan could not.**

---

## 8. Recommendation

Take the 17-hour POC. Then decide on **one** add-back before the demo:

| Add-back | Effort | Buys |
|---|:--:|---|
| **Regression tiering + exclusions** | **+6 h** | The 57→6 moment. **Recommended if the demo is impact-led.** |
| Runnable spec | +4 h | The strongest single moment, if the demo is automation-led |
| Semantic band | +11 h | Answers "where is the AI?" — poor value at POC stage |

**17 h + 6 h = 23 agent-hours (~$300, 4 days)** covers every golden question at
full strength. That is still **76% below** the closure plan, and it is the version
I would put in front of a client.
