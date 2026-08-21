# REASONING_ENGINE_PLAN.md

Why chat answers are thin, what closes it, and a step model where every stage has
a typed input, a typed output and a gate you can run.

Worked against one query — **"please write test cases for PBI-XYZ"** — because it
exercises every layer. Section 7 shows the same steps carrying an impact question.

---

## 0. Fix this first — two handlers contradict each other

Measured on PBI-014, same story, same run:

```
coverage_report : 4 acceptance criteria; 2 verified by 2 current tests.
                  2 rest only on a stale test (TC-026) and are effectively
                  unverified: PBI-014-AC1, PBI-014-AC4.
propose_tests   : 4 acceptance criteria; 4 are verified by a test and 0 are not.
                  No new test cases are needed.
```

I made `_coverage` stale-aware in W1 and never did `_p_propose_tests`. A client
who asks both questions in one session sees the system disagree with itself, and
every other claim becomes suspect. **0.5 h, and it must land before any demo.**

The general rule this implies: *stale-awareness is not a property of one handler.*
Any handler that counts coverage must read `edge["status"]`. Worth a shared helper
rather than a third copy of the logic.

---

## 1. Why the chat output is thin

Five distinct causes. Only one is about the model.

| # | Cause | Evidence |
|---|---|---|
| 1 | **Existing tests are never laid down.** `propose_tests` returns only *uncovered* ACs and their drafts. If an AC has a test, the answer is silent about it. | PBI-014 → `entities: ['PBI-014']`. TC-026/027/028 absent. |
| 2 | **No positive / negative / edge dimension.** The data has it; nothing reads it. | `test_type`: Functional 110, Boundary 22, **Negative 14**, Integration 62, E2E 16, API 3. `ac.kind`: functional, boundary, **negative**, business_rule, audit. `PBI-014.negative_scenarios` is populated. |
| 3 | **AC quality is never checked in this flow.** `requirement_quality` exists and works — it calls PBI-081 *"ambiguous: unmeasurable wording 'appropriate'"* — but `propose_tests` never calls it, so an unusable AC gets a confident draft test. | separate primitives, never composed |
| 4 | **No conversation memory.** `/ask` is stateless; there is no session concept anywhere in the service. | "and for PBI-020?" resolves nothing |
| 5 | **The document shapes the answer but does not drive retrieval.** §12 says use defect history; `_coverage` never fetched the defect. | DEF-018, one hop from PBI-014, absent from the payload |

Nothing here needs a better model. Four of five are retrieval and composition.

---

## 2. The step model

Every stage becomes a function with a **typed input, a typed output and a gate**.
That is what makes it testable in isolation, and it is the thing the current
engine lacks — today `ask()` is one opaque call from question to prose.

```
Step = name · input schema · output schema · gate (a runnable assertion)
```

Fixtures live in `tests/reasoning/fixtures/*.json`: a question, and the expected
output of each step. A regression is then a diff at a named stage rather than
"the answer looks worse".

| Step | Input | Output | Gate |
|---|---|---|---|
| **S1 resolve** | question: str | `ids: [node_id]` | named ids resolve; invented ids do not; ambiguous names return >1 |
| **S2 plan** | question, ids | `{primitive, params, source}` | a routing fixture set: 30 phrasings → expected primitive. **This is the test that catches "write manual test cases" misrouting.** |
| **S3 retrieve** | primitive, params | `Answer{entities, evidence, facts}` | every artifact the governing document's sections need is present. Declared per playbook, so it is checkable. |
| **S4 assess** | Answer | `[{ac, verdict, evidence}]` | verdict ∈ covered / stale-only / uncovered / not-testable; fixture-pinned per AC |
| **S5 compose** | assessed Answer | `{section: content}` | every section in the document's contract is populated or explicitly `insufficient context` |
| **S6 narrate** | sections, rules, data | prose | guard passes; `narration_source == model` |
| **S7 remember** | session, turn | updated session | a follow-up referring to "it" resolves to the prior entity |

Each is independently runnable. `scripts/trace_golden.py` already prints S1–S3
and S6; it needs S4, S5 and S7 added.

---

## 3. The pipeline for "write test cases for PBI-XYZ"

```
S1  resolve            "PBI-014" ──▶ [PBI-014]

S2  plan               ──▶ primitive=test_design, skill=coverage (qa_lead.md)

S3  retrieve  ← PLAYBOOK, the document's sections decide what is fetched
      requirement_quality   §3   is each AC usable at all?
      coverage_report       §4   per-AC coverage, status-aware
      test_laydown    NEW   §4   full detail of every existing test
      propose_tests   FIX   §6   new tests for uncovered AND stale-only ACs
      technique_advice      §5   which techniques apply, from entity types
      defects               §12  prior defects for error-guessing
                            ──▶ one merged Answer

S4  assess             per AC, one of:
      COVERED          test exists, link active        ──▶ lay it down
      STALE-ONLY       test exists, link stale         ──▶ lay it down + flag + propose replacement
      UNCOVERED        no test                          ──▶ propose new
      NOT TESTABLE     AC ambiguous / one-liner / absent ──▶ do NOT propose; ask for clarification

S5  compose            qa_lead.md §16 contract:
      Executive Summary · Requirement Quality · Coverage
      Test Design · Test Data · Confidence

S6  narrate + guard    sectioned prose, verified

S7  remember           session keeps {PBI-014, test_design} for follow-ups
```

### What the answer then contains, per AC

| AC | Verdict | Laid down | Proposed |
|---|---|---|---|
| PBI-014-AC1 | stale-only | TC-026: Functional, 9 steps, 2 data items, Automated → PW-007 | replacement asserting the tightened threshold |
| PBI-014-AC2 | covered | TC-026 (stale) + TC-027: Boundary, 5 steps, Planned | — |
| PBI-014-AC3 | covered | TC-028: E2E, 5 steps, Manual | — |
| PBI-014-AC4 | stale-only | TC-026 only | replacement for the audit-entry criterion |
| — | negative scenario | none | *"Drawdown with a stale limit must re-validate"* is recorded on the story and has no test |

That last row is the kind of finding the current answer cannot produce, because
`negative_scenarios` is never read.

---

## 4. New work required

| Item | What it does | Effort |
|---|---|---|
| **Fix `propose_tests` stale-awareness** | ends the contradiction in §0; treat stale-only as needing a test | **0.5 h** |
| **`test_laydown` primitive** | for each AC, every existing test with type, priority, preconditions, steps, expected results, test data, automation status and health | 2 h |
| **Positive / negative / edge classification** | derive from `test_type` + `ac.kind` + `negative_scenarios`; report per-AC balance and what is missing. No new data needed. | 1 h |
| **AC-quality gate in the flow** | call `requirement_quality` first; an AC judged ambiguous or one-liner gets a clarification request, not a fabricated test | 1 h |
| **`derive_acceptance_criteria`** | for a story with missing or unusable ACs, read the implementing code and propose ACs — clearly marked *proposed, from code, requires human approval* | 3 h |
| **Playbook layer** | the document declares its recipe; closes gap 5 for every skill at once | 4 h |
| **Conversation memory** | §5 | 4 h |
| **Step harness + fixtures** | S4/S5/S7 added to the tracer, 30-phrase routing set, per-AC verdict fixtures | 3 h |

**18.5 h.** The first four (4.5 h) are what make the target query answer well;
the rest is what makes it hold up across the other query families.

---

## 5. Conversation memory

Today every question starts cold. The design that fits this engine:

```
Session {
  id,
  turns: [ {question, primitive, entity_ids, skill, summary, ts} ],
  focus: {entity_ids, primitive}     # what "it" currently means
}
```

**Resolution rules, applied in S1 before the planner runs:**

| Follow-up | Resolves using |
|---|---|
| *"and for PBI-020?"* | prior **primitive**, new entity |
| *"what about the negative ones?"* | prior entity + primitive, adds a filter |
| *"why is that stale?"* | prior entity, switches primitive to evidence detail |
| *"write them"* | prior **proposal set** from the last answer |

**Two constraints that matter more than the feature:**

1. **Memory stores ids and intents, never prose.** A summary in the session is
   fine; free text the model can mine is not, because the fabrication guard
   verifies against the *current* payload. An id remembered from turn 2 that is
   not retrieved in turn 5 would be rejected — correctly. So a remembered entity
   must be **re-retrieved**, not recalled.
2. **Bounded.** Last N turns, ids only, explicit reset. An unbounded session
   becomes an untracked context window.

Transport: `POST /ask {question, session_id}`; response echoes `session_id` and
`focus`. The UI already has a chat panel to hold it.

**Gate:** a scripted three-turn conversation — *"coverage for PBI-014"* → *"and
PBI-020?"* → *"why is that one stale?"* — where turn 3 resolves to PBI-020
without it being named.

---

## 6. Does this generalise?

The same seven steps carry an impact question; only the playbook changes.

```
"what breaks if ExposureCalcService changes?"

S3 retrieve   impact_analysis.md declares:
                code_lookup      §3   what changed
                impact           §4,6 the reach, depth-tiered
                defects          §15  historical signal
                stale_links      §14  compromised verification
                automation_health §14 selector / page-object exposure   ← not fetched today
                history          §15  previous changes to this area     ← not fetched today

S4 assess     per artifact: mandatory / historical / risk / dependency / excluded
S5 compose    Change Summary · Impact Map · Dependency Chain ·
              Regression Recommendation · Automation Impact ·
              Historical Risk · Exclusions · Confidence
```

Two rows are marked as not fetched today — that is exactly gap 5, and the
playbook closes it here as well as for coverage.

The same shape covers *"fix this failing test"* (laydown → defect history →
selector health → recommendation) and *"is this requirement ready?"*
(requirement_quality → coverage → dependency → verdict).

---

## 7. Order of work

```
1  fix propose_tests stale-awareness          0.5 h   ends the self-contradiction
2  test_laydown + pos/neg/edge + AC gate      4 h     the target query answers well
3  playbook layer                             4 h     documents drive retrieval
4  step harness + fixtures                    3 h     every stage independently testable
5  conversation memory                        4 h     follow-ups work
6  derive_acceptance_criteria from code       3 h     the AC-less case
```

Steps 1–2 are worth doing before the next demo regardless. Step 4 should come
before 5 and 6, because without fixtures each new capability is another thing
verified only by reading the output.
