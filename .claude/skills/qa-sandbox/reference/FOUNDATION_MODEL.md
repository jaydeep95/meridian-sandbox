# QA Sandbox — Foundation Model
### The blueprint every later layer (generator, backend, frontend, Playwright, ground truth) must conform to

> **Purpose of this document.** This is the specification, written *before* any data or code is generated, per Section 18 of the brief. It fixes the fictional domain, the modules and how they interact, the exact schema of every artifact, the relationship rules, the dependency graph, the history model, the QA scenarios, and — most importantly — **how the deliberate imperfections (stale / incorrect / missing links) are injected and tracked in ground truth**. Review and correct this before generation; a domain error costs one line here and hundreds of records later.
>
> **Scope of this response:** the model only. The runnable generator and the app/API/Playwright layers conform to this and come next.

---

## 1. The fictional enterprise: **Meridian** — a commercial-lending client onboarding & servicing platform

A mid-market bank's internal platform used by relationship managers, credit analysts, and operations staff to onboard commercial borrowers, manage the documents and covenants of a loan, run approvals, and report to risk/compliance. This domain is chosen deliberately: it is document-heavy, workflow-heavy, permission-heavy, and full of cross-module ripple effects — exactly the surface that stresses coverage, impact, and automation-health reasoning.

Why this domain works for the sandbox goal:
- **Documents matter and are varied** (PDF statements, Excel financials, PowerPoint credit memos, rich-text covenant notes) → exercises the document-management and rich-editor surface.
- **Money + approvals = real business rules** (exposure limits, dual approval, covenant breaches) → acceptance criteria that require interpretation, not "click button, see toast."
- **Regulated = history and audit are first-class** → the evolution/history model has a natural reason to exist.
- **Everything is connected**: a change to how exposure is calculated ripples into limits, approvals, covenants, reporting, and notifications — the cross-module impact the fabric must discover.

---

## 2. The seven business modules (and how they interact)

| # | Module | Owns | Key business rules it enforces |
|---|--------|------|--------------------------------|
| M1 | **Customer & Party** | Borrowers, guarantors, related parties, KYC state | A borrower cannot proceed past onboarding without completed KYC on every controlling party |
| M2 | **Exposure & Limits** | Facilities, drawn/undrawn exposure, limit checks | Total group exposure may not exceed the approved group limit; breaches block drawdown |
| M3 | **Document Management** | Upload/versioning of PDF/Excel/PPT, generated credit memos, covenant notes (rich text) | Certain document types are mandatory per loan stage; a published memo is immutable |
| M4 | **Workflow & Approvals** | Multi-step onboarding → underwriting → approval → activation; dual-approval gates | High-exposure facilities require two distinct approvers; draft/publish for credit memos |
| M5 | **Covenants & Monitoring** | Financial covenants, periodic tests, breach detection | A failed covenant test raises a monitoring flag and (if severe) suspends further drawdown |
| M6 | **Reporting & Dashboard** | Portfolio dashboards, exposure reports, covenant-status reports, exports | Reports must reflect the *approved* state, never draft data |
| M7 | **Administration & Access** | Users, roles, permissions, notifications, audit | Role determines which module actions are visible; every state change writes an audit entry |

### Cross-module interaction map (the ripple surface)

```
M1 Customer ──feeds party/KYC──▶ M4 Workflow ──gates on──▶ M2 Exposure/Limits
      │                               │                          │
      │                               ▼                          ▼
      │                        M3 Documents ◀──memo needs──  M5 Covenants
      │                               │                          │
      └──────────▶ M7 Admin/Audit ◀──all state changes──────────┘
                          │
                          ▼
                   M6 Reporting  (reads approved state from M2, M4, M5)
```

**Concrete ripple examples the fabric must be able to discover (these become impact-analysis eval scenarios):**
- Change the **exposure calculation** (M2 shared service) → affects limit checks (M2), the approval gate threshold (M4), covenant headroom (M5), the exposure report (M6). One code change, four modules, many PBIs/tests.
- Change **KYC completeness rules** (M1) → affects the onboarding workflow gate (M4) and the audit trail (M7).
- Change the **credit-memo publish rule** (M3/M4) → affects document immutability (M3), the approval step (M4), and what reporting is allowed to read (M6).

---

## 3. Application surface (what the React app exposes — the Playwright target)

Screens map to modules; workflows span screens. This list is the contract the frontend and Playwright layers must honor.

| Screen / area | Module | Notable UI complexity |
|---|---|---|
| Login / role switch | M7 | auth, role-based menu |
| Customer list | M1 | table: sort/filter/paginate |
| Customer detail + KYC | M1 | complex form, dependent fields, autosave |
| Facility / exposure setup | M2 | dynamic fields, live limit validation |
| Document library | M3 | upload/download, type filters, versions |
| Credit memo editor | M3/M4 | **rich-text (CKEditor-like)**, draft/publish, autosave |
| Onboarding workflow | M4 | **multi-step wizard across screens/APIs** |
| Approval queue | M4 | dual-approval, permission-gated actions |
| Covenant tests | M5 | data-entry grid, breach highlighting |
| Portfolio dashboard | M6 | embedded charts/report, export (PDF/Excel/PPT) |
| Reports | M6 | parameterized report, export |
| Admin: users & roles | M7 | RBAC management |
| Notifications | M7 | async/background-driven list |

Two workflows are deliberately **multi-screen, multi-API** (the end-to-end backbone):
- **WF-ONBOARD**: Customer create → KYC → facility/exposure → mandatory docs → submit for approval → dual approval → activation.
- **WF-COVENANT-BREACH**: Covenant test entry → breach detected → monitoring flag → drawdown suspension → notification → report reflects breach.

---

## 4. Source-code architecture (the code graph the generator emits and the backend later implements)

Fixed layering so code-level dependency analysis is real, not documented:

```
UI Component → API Endpoint → Controller → Service → Business-Rule module → Repository → DB Entity
                                              │
                                              ├──▶ Shared Service (e.g., ExposureCalcService, AuditService)
                                              └──▶ External Integration (simulated: CreditBureauClient, DocRenderClient)
```

**Node types in the code graph** (each becomes a `code` artifact with a stable ID):
`ui_component · page · api_endpoint · controller · service · business_rule · repository · db_entity · shared_service · external_client · util`

**Edge types in the code graph:** `renders · calls · handled_by · delegates_to · uses_rule · reads_writes · depends_on_shared · calls_external`

Target ≈ **70–90 meaningful code modules** (comfortably inside the 50–100 ask) distributed across the seven modules, with **at least 3 shared services** (ExposureCalcService, AuditService, NotificationService) and **2 external clients** (CreditBureauClient, DocRenderClient) so cross-service dependencies are genuine. The shared services are the deliberate "high-blast-radius" nodes.

---

## 5. Artifact data model (exact field schemas — the source-of-record for the JSON/CSV files)

Storage decision (from your choice): **JSON/CSV per source**, kept logically independent so each mimics a real connector. One directory per source:

```
/data
  /ado          pbis.json  test_cases.json  defects.json
  /git          code_nodes.json  code_edges.json
  /playwright   automation_inventory.json
  /history      history_log.json          (evolution across releases)
  /fabric       metadata_relationships.json   (the normalized relationship layer)
  /ground_truth ground_truth.json         (evaluation only — never read by the fabric)
  /scenarios    eval_scenarios.json
```

### 5.1 PBI / User Story (`ado/pbis.json`) — ~100 records

```jsonc
{
  "id": "PBI-014",
  "title": "Enforce group exposure limit at drawdown",
  "type": "User Story",                 // User Story | PBI
  "module": "M2",                        // owning business module
  "business_problem": "Relationship managers can currently request a drawdown that pushes a borrowing group above its approved group limit, creating unbooked credit risk.",
  "description": "…multi-paragraph, real business context…",
  "business_context": "Regulatory exposure aggregation is at the *group* level, not the individual borrower.",
  "preconditions": ["Group limit approved", "At least one active facility"],
  "acceptance_criteria": [               // MULTIPLE, scenario-rich — not one GWT line
    {"id":"PBI-014-AC1","text":"Given a group at 92% limit utilisation, when a drawdown would exceed 100%, the system blocks it and shows the projected utilisation.","kind":"functional"},
    {"id":"PBI-014-AC2","text":"Partial drawdowns up to the remaining headroom are permitted and recalculate utilisation.","kind":"boundary"},
    {"id":"PBI-014-AC3","text":"Exposure aggregation includes undrawn committed facilities.","kind":"business_rule"},
    {"id":"PBI-014-AC4","text":"A blocked drawdown writes an audit entry with the requesting user and projected breach amount.","kind":"audit"}
  ],
  "business_rules": ["Group exposure = Σ drawn + Σ undrawn committed", "Limit check is inclusive of the requested amount"],
  "negative_scenarios": ["Drawdown request with a stale limit (limit changed mid-session) must re-validate"],
  "priority": "High", "business_criticality": "Critical",
  "depends_on": ["PBI-009"],             // PBI→PBI dependency
  "owner": "…", "product_owner": "…", "dev_team": "Team-Falcon",
  "status": "Done", "sprint": "S7", "release": "R1.2",
  "created_date": "…", "modified_date": "…",
  "version": 3,                          // links into history_log
  "quality_flags": []                    // filled by generator: [] | ["ambiguous"] | ["incomplete"] (see §7)
}
```

Realism requirements baked into generation:
- ACs average **3–5 per PBI**, spanning functional / boundary / negative / business-rule / audit kinds.
- **~10% of PBIs carry `ambiguous` or `incomplete`** in `quality_flags` (vague AC, or missing AC entirely) — deliberately, and recorded in ground truth as such.
- **Some PBIs changed after their tests were written** (version ≥ 2 with a history entry that alters an AC) — these are the seeds for "test no longer matches requirement."

### 5.2 Test Case (`ado/test_cases.json`) — ~250 records

```jsonc
{
  "id":"TC-071", "title":"Block drawdown exceeding group limit",
  "objective":"Verify drawdown is blocked and projected utilisation shown when group would exceed 100%.",
  "pbi_mapping":["PBI-014"],            // may map to >1; may be WRONG (see §7)
  "ac_coverage":["PBI-014-AC1","PBI-014-AC4"],   // which ACs this test claims to cover (enables AC-level gap)
  "preconditions":["Group at 92% utilisation"],
  "test_data":["Group G-100 with facilities F-1 (drawn 8M), F-2 (undrawn 1M)"],
  "steps":[                              // 5–15 meaningful steps
    {"n":1,"action":"Log in as Relationship Manager","expected":null},
    {"n":2,"action":"Open facility F-1 drawdown","expected":null},
    {"n":3,"action":"Request drawdown of 1.5M","expected":"Projected utilisation shown as 108%"},
    {"n":4,"action":"Confirm","expected":"Drawdown blocked; breach message displayed"},
    {"n":5,"action":"Open audit log","expected":"Entry present with user and projected breach amount"}
  ],
  "test_type":"Functional",             // Functional|Integration|Regression|Negative|Boundary|Role|DataValidation|Workflow|UI|API|E2E
  "functional_area":"M2 Exposure",
  "priority":"High","risk":"High",
  "automation_status":"Automated",      // Automated|Manual|Planned
  "automation_mapping":["PW-045"],      // may be empty; may be WRONG
  "environment":"QA","owner":"…",
  "created_date":"…","modified_date":"…","version":2,
  "quality_flags":[]                    // [] | ["duplicate_of:TC-072"] | ["obsolete"] | ["stale_vs_requirement"] | ["wrong_pbi"] | ["incomplete_ac_coverage"]
}
```

Coverage-shaping requirements (the whole point):
- Distribution across all test types, weighted toward Functional / Regression / E2E.
- **PBIs with zero tests** (uncovered) and **PBIs with partial AC coverage** (some ACs never referenced by any test's `ac_coverage`).
- **Duplicates** (near-identical steps, flagged `duplicate_of`).
- **Obsolete** tests (target a since-removed behavior).
- **Stale** tests (`stale_vs_requirement`: PBI changed in a later release; the test still asserts the old expected result).
- **Wrong mapping** (`wrong_pbi`: mapped to a plausible-but-incorrect PBI).

### 5.3 Defect (`ado/defects.json`) — ~40 records

```jsonc
{
  "id":"DEF-018","title":"Undrawn committed excluded from group exposure",
  "description":"…","steps_to_reproduce":["…"],
  "expected":"Undrawn committed facilities included in aggregation (PBI-014-AC3)",
  "actual":"Only drawn amounts summed; group shows headroom it doesn't have",
  "severity":"High","priority":"High","environment":"QA","browser":"Chrome 121",
  "pbi_relationship":["PBI-014"], "test_case_relationship":["TC-073"],
  "automation_relationship":["PW-045"],       // where applicable
  "component":"M2/ExposureCalcService","root_cause":"Aggregation query filtered on status='DRAWN'",
  "dev":"…","team":"Team-Falcon","reporter":"…",
  "status":"Closed","category":"Application",  // Application|Regression|Data|Environment|Automation|API_Integration|Performance|Configuration
  "created_date":"…","resolved_date":"…","resolution":"Fixed aggregation predicate",
  "version":4,                                 // reopened → history shows the reopen
  "quality_flags":[]
}
```

- Several defects tie to **multiple test cases**.
- Some are **closed-then-reopened** (visible in history).
- Categories spread across the eight realistic buckets, several pointing at shared services (high-value for impact reasoning).

### 5.4 Code nodes/edges (`git/`) — ~70–90 nodes

`code_nodes.json`: `{id, type, module, path, symbol, exports[], summary}`
`code_edges.json`: `{from, to, edge_type}` using the code edge types in §4.
IDs: `code:<repo>/<path>#<symbol>` (file+symbol level). Shared services and external clients are explicit nodes with many inbound `depends_on_shared` / `calls_external` edges.

### 5.5 Playwright inventory (`playwright/automation_inventory.json`) — ~100–120 assets

```jsonc
{
  "id":"PW-045","title":"drawdown group-limit block",
  "spec_path":"tests/exposure/drawdown-limit.spec.ts",
  "page_objects":["FacilityPage","DrawdownDialog","AuditPage"],
  "tc_mapping":["TC-071"],              // may be empty/wrong
  "surface":{"routes":["/facility/:id/drawdown"],"apis":["POST /api/facilities/:id/drawdown"],"selectors":["[data-t=drawdown-amount]"]},
  "health":"healthy",                    // healthy|flaky|broken|obsolete|duplicate|mismapped  (this is a GENERATED label, and also ground-truth)
  "problems":[],                         // e.g. ["flaky_wait","brittle_selector","hardcoded_data","wrong_assertion"]
  "created_date":"…","modified_date":"…","version":2
}
```

Deliberate estate problems, each recorded in ground truth:
- `flaky` (arbitrary sleeps), `broken` (selector no longer exists in app surface), `obsolete` (covers removed behavior), `duplicate` (two specs, same flow), `mismapped` (wrong TC/PBI), plus **missing automation** for some high-priority tests.

---

## 6. Relationship model (the fabric metadata layer + the edge catalog)

`fabric/metadata_relationships.json` is the **normalized relationship layer** — the thing that later becomes the Context Graph. Every relationship is one record:

```jsonc
{
  "id":"REL-000123",
  "from":"PBI-014","to":"TC-071","rel":"verified_by",
  "source":"ado",                        // which connector asserted it
  "confidence":0.90,                     // per the provenance scale below
  "provenance":"ado_link",               // ado_link|id_pattern|commit_mining|automation_map|human|inferred
  "status":"active",                     // active|stale|superseded
  "version":1,"last_modified":"…","timestamp":"…"
}
```

### 6.1 Edge catalog (which relationships are allowed between which entity types)

| Relationship | From → To | Typical source | Base confidence |
|---|---|---|---|
| `has_ac` | PBI → AC | ado | 1.00 |
| `depends_on` | PBI → PBI | ado | 1.00 (declared) |
| `verified_by` | PBI/AC → TestCase | ado link / id-pattern | 1.00 / 0.90 |
| `automated_by` | TestCase → Playwright | automation_map | 0.90 |
| `covers_surface` | Playwright → API/route | playwright parse | 0.95 |
| `handled_by` | API → Controller/Service | git | 1.00 |
| `delegates_to` | Service → Service/Shared | git | 1.00 |
| `reads_writes` | Repository → DB entity | git | 1.00 |
| `calls_external` | Service → External client | git | 1.00 |
| `raised_against` | Defect → PBI/TestCase | ado | 1.00 |
| `regressed` | Defect → Playwright/Service | ado/git | 0.85 |

### 6.2 Provenance → confidence scale (used everywhere, never LLM-computed)

`ado_link`/declared/git-structural = **1.00** · `id_pattern` = **0.90** · `automation_map` = **0.90** · `commit_mining` = **0.85** · `inferred` = **≤0.70** · `human` (confirmed) = **1.00**.

---

## 7. Imperfection model (the most important section — how "realistic mess" is injected *and tracked*)

The brief demands ~**75–80% correct, 10–15% incomplete, 5–10% incorrect/stale**. This must be **deliberate, controlled, and fully recorded in ground truth**, so the AI system can be *scored* on whether it discovered the truth. The generator applies imperfections as a final, seeded pass and writes every deviation to ground truth.

| Imperfection class | Injected where | How | Recorded in ground truth as |
|---|---|---|---|
| **Missing** (incomplete) | PBI→TC, TC→PW | drop an edge that *should* exist | `should_exist: true, present_in_source: false` |
| **Incorrect** | TC→PBI, PW→TC | repoint an edge to a plausible-but-wrong target | `asserted: X, correct: Y` |
| **Stale** | PBI→TC after a PBI change | keep old edge but mark PBI version advanced | `status: stale, superseded_by: …` |
| **Ambiguous requirement** | PBI ACs | vague AC / missing AC | `pbi_quality: ambiguous` |
| **Duplicate** | TC, PW | clone with minor edits | `duplicate_group: G7` |
| **Obsolete** | TC, PW | target removed behavior | `obsolete: true` |
| **Automation health** | PW | inject flaky/broken/etc. | `true_health: broken` |

**Golden rule:** the *source* files (`/ado`, `/git`, `/playwright`, `/fabric`) contain the mess as it would appear to a connector — imperfect, with `quality_flags`/`confidence`/`status` that a *naive* reader might trust. The **ground truth** (`/ground_truth`) contains the *corrected, complete* picture. The two are generated together from the same seed so they are guaranteed consistent, but ground truth is **never** read by the fabric — only by the evaluator (Section 13 of the brief).

Ratios are generator parameters (`--correct 0.78 --incomplete 0.12 --incorrect 0.10`) so you can tune realism without re-authoring.

---

## 8. History / evolution model (`history/history_log.json`)

Every versioned artifact (PBIs, TCs, PWs, Defects with version ≥ 2) has ordered history entries:

```jsonc
{
  "artifact":"PBI-014","version":3,"release":"R1.2","date":"…","actor":"…",
  "change_type":"ac_modified",           // created|status_changed|owner_changed|ac_added|ac_modified|mapping_changed|reopened
  "before":{"acceptance_criteria":"…v2 text…"},
  "after":{"acceptance_criteria":"…v3 text…"},
  "note":"Tightened AC1 threshold from >100% to ≥100%; TC-071 not updated → becomes stale"
}
```

The canonical worked example the brief gives is realized concretely:

```
R1.0:  PBI-014 (v1) ──verified_by──▶ TC-071 ──automated_by──▶ PW-045
R1.1:  PBI-014 (v2) adds AC3 (undrawn committed) ──▶ TC-071 + TC-073 ; PW-045
R1.2:  PBI-014 (v3) tightens AC1 ; TC-071 NOT updated (now stale) ; PW-045 → PW-102 (re-pointed)
```

The fabric must be able to answer both **current state** and **how it evolved** — so history is a first-class source, not a changelog comment.

---

## 9. QA scenarios & ground-truth approach (Sections 14, 15, 13)

The 10 required QA questions each become an **eval scenario** in `scenarios/eval_scenarios.json`:

```jsonc
{
  "id":"SC-05",
  "question":"If the exposure calculation changes, which QA assets need regression?",
  "seed_change":"code:meridian/services/ExposureCalcService.ts#calculateGroupExposure",
  "expected_path":["code→delegates_to←Service","Service←handled_by←API","API←covers_surface←PW","PW←automated_by←TC","TC←verified_by←PBI","PBI→raised_against←Defect"],
  "expected_answer_ids":{"pbis":["PBI-014","PBI-009","PBI-031"],"test_cases":["TC-071","TC-073","TC-090"],"playwright":["PW-045","PW-102"],"defects":["DEF-018"]},
  "why":"ExposureCalcService is a shared service feeding limit checks, approval thresholds, covenant headroom and the exposure report; regression must cover every downstream PBI/test.",
  "scoring":"precision/recall of returned IDs vs expected_answer_ids"
}
```

At least **10 scenarios**, covering: uncovered requirements, incomplete-AC coverage, tests without automation, obsolete/duplicate automation, API-change impact, code-change regression, failure triage (defect vs automation vs env vs data), weakly-covered critical workflows, tests misaligned to current requirement, and full traceability of one PBI.

**Ground-truth approach:** ground truth is generated *alongside* the imperfect source from one seed, contains the complete correct graph + every injected deviation's correction + the true automation-health labels, lives only in `/ground_truth`, and is consumed **only** by the evaluator to score coverage / traceability / relationship-discovery / dependency-discovery / impact / automation-health accuracy. It is never an input to the fabric.

---

## 10. Fabric-readiness & connector abstraction (Section 12)

Each source directory mimics one connector's output. The later system reads through a thin connector interface (`AdoConnector`, `GitConnector`, `PlaywrightConnector`, `DefectConnector`, `DbConnector`) so the synthetic files can be swapped for real enterprise connectors **without redesigning the core** — the fabric only ever sees the normalized `metadata_relationships.json` shape from §6, regardless of whether the source is synthetic or real ADO. This is the seam that makes the sandbox disposable and the fabric permanent.

---

## 11. What conforms to this model next (build order after your review)

1. **Generator** (Python): emits every file in §5–§9 from one seed, applies §7 imperfections, writes paired ground truth. Deliverables 5,6,8,9,10,11,16 + data half of 13.
2. **Backend** (Node/TS): implements the §4 code graph as real endpoints/services/repositories so `git/` reflects actual code. Deliverables 2,4, part of 1.
3. **Frontend** (React/TS): the §3 screens/workflows. Deliverable 3.
4. **Playwright**: real specs matching the §5.5 inventory (including the injected problems). Deliverable 7.
5. **Eval harness + docs**: runs §9 scenarios against a fabric, scores vs ground truth; README/architecture. Deliverables 12,13(eval),14,15,17.

Each step is validated against this model before the next begins, so internal consistency is preserved end to end.

---

## 12. Open decisions for your review (cheap to change now)

1. **Domain** — Meridian commercial lending. Alternative if you'd rather: healthcare claims, insurance underwriting, or B2B SaaS subscription billing. All satisfy the document/workflow/permission needs; lending maximizes "money + approvals + covenants" business-rule richness.
2. **Volume vs realism split** — defaults: 100 PBIs / 250 TCs / 40 defects / ~110 PW / ~80 code nodes. Tunable.
3. **Imperfection ratios** — default 78% correct / 12% incomplete / 10% incorrect-or-stale. Tunable per generator flags.
4. **DB** — you chose JSON/CSV per source as source-of-record. A later optional SQLite *load* (for convenient graph queries) can be added without changing the source layout; say if you want that seam included now.
