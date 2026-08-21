# DIRECT_MODE_SPEC.md

LLM-direct answering path for the Sunday demo. **Spec only — no code changed.**

Runs beside the existing engine as `POST /ask {"mode": "direct"}`, so the
deterministic path stays intact and the two can be compared on the same question.

---

## The shape

```
L0  LOAD      once at startup   ── the slim map, byte-stable, prompt-cached
L1  RESOLVE   deterministic     ── question -> artifact ids          (reuse, unchanged)
L2  SKILL     deterministic     ── question -> which skills/*.md governs
L3  EXPAND    deterministic     ── ids -> full bodies + 1-hop + code snippet
L4  PROMPT    assembly          ── rules + contract + map + detail + question
L5  CALL      Claude Opus 5     ── effort high, 16k budget
L6  VERIFY    deterministic     ── every cited edge must exist in the graph
L7  RETURN                      ── prose + citations + skill_doc + verification
```

L1, L2, L3 and L6 stay deterministic. Only L5 is the model. That is the whole
difference from "just paste it into Claude": **the answer is free-form, the
citations are checked.**

---

## L0 — the map (measured, then CORRECTED by a live run)

> **Three corrections after running the path end to end. All three would have
> shown up on stage.**
>
> 1. **My token estimates were 2× low.** `chars/4` badly undercounts dense JSON.
>    Real counts from `messages.count_tokens`: the map is **174,385** tokens, not
>    116,093. A live call reported `input_tokens=158,983` against my estimate of
>    79,390.
> 2. **Citations never arrived.** The run hit `stop=max_tokens` at 16,000 output
>    tokens while still writing the report, so it never reached the `CITATIONS:`
>    line. **0 cited, 0 verified.** Citations must come *first*, not last.
> 3. **197 seconds, $1.19** for one cold question at effort `high`. Too slow to
>    stand in front of a room with.

### Map v1 — raw edges (what I first specified)

| Section | Real tokens |
|---|---:|
| stories + AC text | 26,336 |
| tests | 24,798 |
| automation + selectors | 10,018 |
| defects | 1,844 |
| code nodes | 5,962 |
| code edges | 10,791 |
| **relationship edges** | **94,636** ← 54% of the map |
| **Total** | **174,385** |

### Map v2 — ship the derived state, not the raw edges

The 2,120-edge list exists so the model can work out coverage. The engine already
works that out, correctly and stale-aware, so **ship the verdict instead of the
evidence for it**: each AC carries `verdict` (covered / stale_only / uncovered)
plus the tests that produced it.

| | Tokens | Cold | Cached |
|---|---:|---:|---:|
| Map v1 | 174,385 | $0.97 | $0.19 |
| **Map v2** | **91,892** | **$0.56** | **$0.15** |

> **Correction: map v2 is a COST and CORRECTNESS win, not a latency one.**
> Measured afterwards: input size barely affects latency because prefill is
> parallel — 1,830 input tokens answered in 2 s, 67,164 in 5 s. Latency is
> almost entirely OUTPUT generation, which runs sequentially at 55–86 tok/s:
>
> ```
> out    400 tok →  7 s        out  1,208 tok → 14 s        out  2,941 tok → 42 s
> ```
>
> So the 197 s was 16,000 output tokens ÷ ~80 tok/s. The model wrote a
> 12,000-word report because I gave it a 16,000 ceiling and an eight-section
> contract. **The latency lever is answer length, not map size.**

**47% smaller, and coverage verdicts stop being something the model computes.**
Deterministic where determinism matters; the model where judgement matters.
Sanity check on the derived state: 279 covered · 59 uncovered · 17 stale-only.

`code_edges` (10,791) stays raw — traversal is the one thing the model must do
itself, and it did it at 32/32.

---

## L0 — the original estimate, kept for the record

| Section | Items | Tokens |
|---|---:|---:|
| stories + AC text | 98 | 16,186 |
| tests (metadata, no steps) | 270 | 12,419 |
| defects | 40 | 2,826 |
| automation + selectors | 105 | 10,426 |
| code nodes | 99 | 4,839 |
| code edges | 141 | 5,997 |
| relationship edges | 2,120 | 59,114 |
| history | 126 | 4,263 |
| **Total** | | **116,093** |

Raw estate is 413,566 tokens; this is 3.5× smaller because verbose bodies (test
steps, descriptions, defect narratives) are pulled per question at L3 instead.

*(Superseded by the measured figures above.)* The map is byte-identical on every
call, so it caches; only L3 and the question vary.

---

## L1–L7 for five representative queries

### Q1 · Coverage rollup
> *"What percentage of Meridian's 98 stories are fully covered vs partial vs uncovered?"*

| Layer | In | Out |
|---|---|---|
| L1 | question | `[]` — no artifact named |
| L2 | question | `coverage` → `skills/qa_lead.md` |
| L3 | `[]` | nothing extra; the map already has AC-to-test edges with status |
| L4 | | qa_lead §2/§3/§4/§13 + contract + map + question |
| L5 | 117k tok | prose |
| L6 | citations | counts must sum to 98 |
| L7 | | **Verified against my deterministic count: fully 52 · partial 36 · uncovered 10.** Claude returned exactly this. |

### Q2 · Impact
> *"How many artifacts are impacted if I refactor waiveBreach?"*

| Layer | In | Out |
|---|---|---|
| L1 | question | `code:…covenantRoutes.ts#waiveBreach` |
| L2 | | `impact_analysis` → `skills/impact_analysis.md` |
| L3 | seed | full record + `code_source_ref` snippet + 1-hop neighbours |
| L4 | | impact §3–§9/§14/§15/§18 + 8-section contract + map + detail |
| L5 | ~118k tok | Change Summary · Impact Map · Dependency Chain · Regression Recommendation · Automation Impact · Historical Risk · Exclusions · Confidence |
| L6 | cited edges | each `A --rel--> B` must exist in the 2,120 |
| L7 | | **Traversal verified: on `ExposureCalcService`, Claude returned the reverse closure at 32/32, precision and recall 100%, in 15 s.** |

### Q3 · Authoring
> *"Write positive and negative manual test cases for PBI-057's financial covenant ACs."*

| Layer | In | Out |
|---|---|---|
| L1 | question | `[PBI-057]` |
| L2 | | `coverage` → `qa_lead.md` (§5 Test Design, §6 Recommendation, §8 Test Data) |
| L3 | PBI-057 | full story body, 4 AC texts, **existing tests with steps**, `Covenant`/`Facility` entity field types and state unions, defects on the story |
| L4 | | rules + contract + map + detail |
| L5 | ~119k tok | Executive Summary · Requirement Quality · Coverage · Test Design · Test Data · Confidence |
| L6 | cited ids | every AC id and test id must exist |
| L7 | | positive/negative/edge cases per AC, data values traceable to `Covenant.threshold` (numeric), `Covenant.operator` (`min\|max`), `Facility.state` (6 states incl. `Cancelled`) |

### Q4 · Automation provenance
> *"Explain why PBI-003-AC4 was proposed as an automation candidate."*

| Layer | In | Out |
|---|---|---|
| L1 | question | `[PBI-003-AC4]` |
| L2 | | `test_automation` → `skills/test_automation.md` |
| L3 | AC | AC text verbatim, its story, coverage state, sibling automation, page objects |
| L4 | | §2/§3/§8/§9/§20 + contract |
| L6 | | the quoted AC text must be **byte-identical** to the record |
| L7 | | the AC text, why it qualifies (no verifying test), reusable assets, proposed assertion |

### Q5 · Prioritisation
> *"Top 5 uncovered, high-risk stories with no automation coverage."*

| Layer | In | Out |
|---|---|---|
| L1 | question | `[]` |
| L2 | | `coverage` → `qa_lead.md` |
| L3 | `[]` | map suffices — criticality, AC edges, automation status all present |
| L5 | 117k tok | ranked five with reason per row |
| L6 | | each id exists; each has no active `automated_by` edge |
| L7 | | five stories, criticality and gap cited |

---

## The one thing that genuinely gets worse

**The fabrication guard weakens, and I want that on the record.**

Today it verifies that every id and number in the prose appears in the payload.
When the payload is the whole estate, *every* id is in it — so the check passes
trivially and stops meaning anything.

The replacement is stronger, not weaker, but it is different: **verify claimed
relationships, not tokens.** The model returns citations alongside the prose:

```json
{"claim": "TC-026 verifies PBI-014-AC1",
 "edge":  "PBI-014-AC1 --verified_by--> TC-026"}
```

L6 checks each cited edge against the 2,120 real edges. A relationship the graph
does not contain is rejected and named in the response. That catches the failure
that matters — an invented *connection* — which the token check never did.

What it does not catch: a true-but-irrelevant claim, or a wrong number derived
from real data. Percentages are the exposed case, which is why L6 recomputes the
rollup counts deterministically and compares.

---

## What I would keep from the current build

| Keep | Why |
|---|---|
| Ground-truth isolation | `data/ground_truth` never enters the prompt. It is the only reason any score means anything. |
| `validate_poc.py` | Scores answers against data the model never saw — works identically for either mode. |
| The three `skills/*.md` | They supply the rules and the output contract. Unchanged. |
| `resolve()` after C1 | L1 is deterministic and already correct. |
| The deterministic engine | Stays as `mode=graph`. It is the fallback if a live call fails on stage. |

---

## Effort and risk

| Item | Effort |
|---|---:|
| L0 map builder + cache breakpoint | 1.5 h |
| L3 expander (bodies, 1-hop, code snippet) | 1.5 h |
| L4/L5 direct prompt + call | 1 h |
| L6 citation verifier + rollup recompute | 2 h |
| `mode=direct` wiring + `/health` + UI toggle | 1 h |
| Run all 40, record answers | 1 h |
| **Total** | **8 h** |

### Risks for a Sunday demo

- **Latency is the real risk: 197 s measured** at effort `high` with a
  16,000-token ceiling. Mitigations **in order of actual effect**, corrected by
  measurement: cap output at ~2,000 (the whole story — 25-30 s); trim the
  contract from 8 sections to 4 for demo questions; ask for tables rather than
  prose paragraphs; `effort: medium` where judgement is not needed. Map size and
  the prompt cache barely move latency — they move cost.
- **Non-determinism.** The same question can route or phrase differently run to run. Rehearse the exact wording you will use, and keep `mode=graph` as the fallback.
- **Cost.** ~$0.13/question warm, ~$0.66 cold. Immaterial for a demo, material for a product.
- **It does not scale past this dataset.** 98 stories fits in a prompt; 8,000 does not. If asked, that is what the retrieval layer is for — and it still exists behind `mode=graph`.

---

## Recommendation

**Build direct mode for Sunday, keep graph mode as the fallback.** Direct answers
more of the 45, sooner, and with better prose. Graph mode is the answer to
"does this work on our repository", and having both on one endpoint makes that a
one-word switch rather than an argument.
