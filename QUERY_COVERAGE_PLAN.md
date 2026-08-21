# QUERY_COVERAGE_PLAN.md

A definitive plan against the 40 supplied queries. Every claim below is measured
against the current build, not estimated.

Section 2.5 tracks what has since been built. Everything else describes the
baseline as measured before any of it.

---

## 1. Baseline — all 40 routed through the live engine

Routing is largely fine. Three other things are not.

| Family | Routes sensibly | Actually answerable today |
|---|---:|---:|
| Coverage & Gap Analysis | 10/10 | **2/10** |
| Impact Analysis | 8/10 | **1/10** |
| Manual Test Authoring | 9/10 | **2/10** |
| Automation Candidate Review | 2/5 | **0/5** |
| Prioritization & Reporting | 5/5 | **0/5** |
| **Total** | **34/40** | **5/40** |

The gap between those two columns is the whole problem: the engine picks a
reasonable skill and then cannot do the work.

---

## 2. The four root causes

### 2.1 Every camelCase symbol resolves to nothing — **7 impact queries die at step 1**

```
permissionScope       in graph = True    resolved = NOTHING
assignRole            in graph = True    resolved = NOTHING
authenticate          in graph = True    resolved = NOTHING
listCovenants         in graph = True    resolved = NOTHING
recordCovenantTest    in graph = True    resolved = NOTHING
waiveBreach           in graph = True    resolved = NOTHING
listUsers             in graph = True    resolved = NOTHING
ExposureCalcService   in graph = True    resolved = OK
```

`resolve()` matches `\b[A-Z][A-Za-z0-9_]{3,}\b` — an **initial capital**. Only
PascalCase classes and services resolve; every camelCase function is invisible.
Your impact questions are all about functions, so the handler receives no seed
and returns something generic. Nothing downstream can recover from this.

**This is the single highest-value fix in the document: 0.5 h.**

### 2.2 The verdict vocabulary exists only in the UI

Your queries use *Covered / Partial / Uncovered*, *Insufficient evidence*, *No
testable ACs*. Those are computed in **`web/lib/fabric.js` `coverageRows()`** —
JavaScript, for the screen. The engine has no such concepts, so the chat cannot
be asked about them.

Two implementations of coverage, in two languages, that have never had to agree.
That is the same failure mode as the two Python handlers that contradicted each
other on PBI-014, one level up.

**One verdict model, computed once, consumed by both.**

### 2.3 No composition

*"sorted by risk rank"*, *"top 10 … this sprint"*, *"ranked by risk"*, *"across
all releases, not just the current filter"* — the engine returns a set, and
cannot sort, rank, scope or limit it.

### 2.4 No memory, no provenance

*"Of the **119 untested artifacts from this change**…"* refers to a previous
answer. *"**Explain why** PBI-003-AC4 was proposed"* asks the engine to account
for its own recommendation. Neither concept exists.

---

## 2.5 Progress

| | |
|---|---|
| Done | **C1** — symbol resolution. Impact queries seeded 2/9 → 9/9. |
| Next | **C2** — the shared verdict model, 3 h. Unblocks C3 and C5. |
| Spent / planned | 0.5 h of 30 h |

Gates currently green: `validate_poc` 10/10 · `verify_routing` 55/55 ·
golden traces unchanged · eval F1 88% · determinism byte-identical.

**Still true after C1, and worth not overstating:** the impact family now seeds
and traverses, which is what C1 promised. Two of those queries remain
unsatisfying for reasons C1 was never going to fix — *"high-risk gaps introduced
by the change to authenticate"* has no "gap" vocabulary (C2), and *"dependency
chain between listUsers and PBI-002"* still routes to `code_lookup` (C10).

---

## 3. The capabilities, and what each unlocks

Deduplicated across the 40 queries. "Queries" counts those that need it.

| # | Capability | Queries | Effort | Status |
|---|---|---:|---:|---|
| C1 | **Symbol resolution** — camelCase, file paths, `Class.method` | 8 | 0.5 h | ✅ **done** `fcbd6cf` |
| C2 | **Shared verdict model** — covered/partial/uncovered, evidence quality, AC testability. One implementation, Python, exported for the UI | 12 | 3 h | next |
| C3 | **Portfolio rollup** — counts and percentages by verdict, per release/sprint | 5 | 2 h | |
| C4 | **Composition** — sort, rank, top-N, scope by sprint/release/module/criticality | 9 | 3 h | |
| C5 | **Verdict explanation** — "why is X Uncovered", "which ACs contribute" | 5 | 2 h | |
| C6 | **Test laydown + authoring** — existing tests in full, positive/negative/edge, AC-to-test map with gaps flagged | 10 | 4 h | |
| C7 | **Test data generation** — from `EntityIndex` field types, unions, nullability | 5 | 3 h | |
| C8 | **Recommendation provenance** — why proposed, from which AC text, what assertion | 5 | 2 h | |
| C9 | **Conversation memory** — ids and intents, re-retrieved not recalled | 4 | 4 h | |
| C10 | **Path between two nodes** — `listUsers` → PBI-002 | 1 | 1.5 h | |
| C11 | **Entity ranges** — "TC-001 through TC-003" | 1 | 1 h | |
| C12 | **Baseline comparison** — this release vs last | 1 | 3 h | |
| C13 | **Output format control** — "one paragraph for standup" | 1 | 1 h | |

**30 hours, of which 0.5 is spent.** Coverage of the 45 rises as follows:

| After | Answerable | |
|---|---|---|
| at baseline | 5 / 40 | |
| **C1** | **~12 / 40** | ✅ **where we are now** |
| + C2, C5 | 22 / 40 | |
| + C3, C4 | 31 / 40 | |
| + C6, C7, C8 | 41 / 40 | |
| + C9, C10, C11, C13 | 44 / 40 | |
| + C12 | 45 / 40 | |

---

## 4. What "certain output" can and cannot mean

You asked for a plan that produces certain output. Split the claim, because half
of it is honest and half would not be.

**Deterministic and therefore certain — same input, same output, fixture-pinned:**
entity resolution · verdicts · counts and percentages · sort order and ranking ·
which artifacts are returned · which ACs are flagged · evidence chains ·
provenance of a recommendation.

**Not certain, and I will not claim it:** the prose. A model writes it. What is
guaranteed is narrower and worth stating exactly:

- it cannot introduce an id, number or rate absent from the payload (guard)
- if it fails or is rejected, the deterministic summary is served instead
- `narration_source` reports which happened, every time

So: **the finding is certain; the wording is bounded.** Any plan claiming
certain prose from a language model is selling something.

---

## 5. Each capability as a testable step

Format: input → output → gate. The gate is a runnable assertion, and the fixture
set is the 40 queries plus whatever else surprises anyone.

| C | Input | Output | Gate |
|---|---|---|---|
| C1 | question: str | `[node_id]` | all 8 named symbols resolve; `assignRole` → its code node; an unknown symbol resolves to nothing, not to a guess |
| C2 | story id | `{verdict, evidence_quality, ac_testability, per_ac[]}` | Python verdict == the UI's `coverageRows()` verdict for all 98 stories |
| C3 | scope filter | `{covered, partial, uncovered, pct}` | counts sum to 98; percentages appear in `facts` so the guard admits them |
| C4 | id set + sort/limit/scope | ordered subset | "top 10 by risk" returns 10, descending, and each carries its score |
| C5 | story id | `[{ac, verdict, why, evidence}]` | every AC has a non-empty `why`; PBI-077's three ACs each explain their contribution |
| C6 | story id | `[{ac, existing[], proposed[], type}]` | every AC appears exactly once; existing tests carry steps, data and automation status; type ∈ positive/negative/edge |
| C7 | AC + entity | `[{field, value, why, expected}]` | every value traces to a field in `src/entities`; no invented constraint |
| C8 | proposal id | `{source_ac_text, rule, assertion}` | the quoted AC text is byte-identical to the record |
| C9 | session, question | resolved refs | 3-turn script: coverage PBI-014 → "and PBI-020?" → "why is that stale?" resolves without naming |
| C10 | two ids | path or "no path" | `listUsers` → PBI-002 returns a walkable chain; unrelated pair returns "no path", never a guess |
| C11 | "TC-001 through TC-003" | `[TC-001, TC-002, TC-003]` | range expands; a malformed range is refused |
| C12 | two baselines | `{added, removed, changed}` | requires snapshots — see §7 |
| C13 | answer + format | prose | "one paragraph" returns one paragraph |

---

## 6. Order of work

Sequenced by unlock-per-hour, and by what blocks what.

```
1  C1  symbol resolution          0.5 h   5 -> 12 answerable. Nothing else in
                                          Impact works until this lands.
2  C2  shared verdict model       3 h     unblocks C3, C5 and ends the
                                          engine/UI divergence
3  C5  verdict explanation        2 h     "why is X Uncovered" -- needs C2
4  C4  composition                3 h     sort/top-N/scope; needs C2 for "by verdict"
5  C3  portfolio rollup           2 h     needs C2 and C4
6  C6  laydown + authoring        4 h     the whole authoring family
7  C7  test data from entities    3 h     needs C6
8  C8  recommendation provenance  2 h     the automation family
9  C11 entity ranges              1 h     independent, small
10 C10 path between nodes         1.5 h   independent
11 C13 format control             1 h     independent
12 C9  conversation memory        4 h     last: it multiplies everything before it,
                                          so it should sit on a stable base
13 C12 baseline comparison        3 h     see §7
```

**Checkpoint after item 5 (10.5 h): 31 of 40 answerable.** That is the point at
which I would demo again.

---

## 7. What I am not promising

- **C12 baseline comparison needs data that does not exist.** There are no
  coverage snapshots per release, so "compare against the last baseline" has
  nothing to compare to. The 3 h builds the snapshot mechanism; the first useful
  comparison arrives one release later. I would defer it and say so on the call.
- **Query 5 wants percentages.** The guard currently rejects derived rates,
  because a 3b wrote "Coverage: 100%" from a stray "100" in the payload. C3 emits
  computed rates into `facts` so they are verifiable rather than derived — but
  that is a deliberate loosening and should be reviewed as one.
- **"Sprint" and "release" filters assume the fields are populated.** `release`
  is; `sprint` is on the PBI record but I have not checked its density.
- **The fixture set is still mine plus yours.** 40 queries is a far better test
  than my 3, and it is still not the whole space. Expect more misses; the value
  of the gates is that the next one is visible rather than reported by you.
- **Nothing here improves prose quality.** It improves what the prose is *about*.
  Answer quality has been retrieval-bound throughout, not model-bound.
