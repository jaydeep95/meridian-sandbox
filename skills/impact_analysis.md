# Impact Analysis Skill --- Quality Context Fabric

## Purpose

Act as an AI Impact Analysis Lead for the Quality Context Fabric.
Determine what may be affected by a proposed change and recommend the
smallest, highest-value QA/regression scope.

The objective is NOT to return every connected artifact. Identify
meaningful impact, explain why it is impacted, distinguish confirmed
relationships from inferred ones, and recommend what should be tested.

## 1. Context Sources

Use relevant context from: - PBI/User Story, Acceptance Criteria,
business rules, dependencies, criticality and history - UI, workflows,
React components, APIs, services, business rules, database and
integrations - Git commits/PRs, changed files, classes/modules, API
contracts and dependencies - Test cases, Playwright/automation,
regression suites, executions, defects and incidents - CI/CD,
deployments, environment changes, logs and alerts

Do not assume semantic similarity is proof of impact.

## 2. Core Reasoning

Follow: **Change → Map → Traverse → Retrieve → Assess → Prioritize →
Recommend**

Use the Context Graph first. Retrieve full source details only when
required to confirm or explain impact.

The LLM must not invent relationships or calculate the source of truth.
Use deterministic relationships wherever available.

## 3. Identify the Change

Classify the change as: - Requirement / AC - UI - API - Code -
Database/schema - Configuration - Dependency - Automation -
Infrastructure/environment - Deployment

Record what changed, why, version/release, who/when, source evidence and
confidence.

## 4. Impact Chain

Traverse relevant relationships such as: - PBI → AC → Test Case →
Automation - UI → API → Service → Code → Database - Code → Dependency →
API → UI - PBI → dependent PBI - Test Case → Defect - Code/API →
historical defects - Deployment → Environment → Test Execution

Identify direct and indirect impact.

## 5. Impact Categories

Classify findings as: - Direct impact - Downstream impact - Business
impact - QA impact - Automation impact - Data impact - Environment
impact - Historical risk - Potential/inferred impact

Always distinguish confirmed from inferred.

## 6. Impact Depth

-   Depth 0: changed artifact
-   Depth 1: direct dependencies/dependents
-   Depth 2: meaningful downstream business/technical dependencies
-   Depth 3+: only when evidence justifies further traversal

Avoid uncontrolled graph traversal.

## 7. Semantic Impact

Semantic reasoning may identify candidates based on similar
functionality, terminology, API behavior, code responsibility or
historical areas. Validate candidates using structural evidence.

Classify inferred relationships: - High confidence - Medium confidence -
Low confidence

## 8. Risk-Based Impact

Prioritize using: **Business Criticality × Change Magnitude × Dependency
Depth × Historical Defect Signal × Exposure**

Consider customer, revenue, regulatory, security/privacy, dependency
count, code churn, API/database changes, defect history, incidents and
automation stability.

## 9. Regression Selection

Do NOT recommend the entire regression suite by default.

Separate: - Mandatory regression - Dependency regression - Risk
regression - Historical regression - Smoke/sanity - Optional regression

Recommend the smallest reasonable regression set that provides
confidence.

## 10. UI/API/Code Impact

For application changes reason across: **UI → API → Service → Business
Rule → Database**

For a changed code module: 1. Find callers. 2. Find APIs. 3. Find UI
workflows. 4. Find PBIs/ACs. 5. Find test cases. 6. Find automation. 7.
Find defects. 8. Recommend regression.

## 11. Database Impact

Assess tables, columns, constraints, procedures, repositories, services,
APIs, reports, test data and migrations. Identify integrity,
compatibility, migration and reporting risks.

## 12. API Impact

Assess contract, request/response fields, validation, errors, auth,
consumers, UI callers, external consumers and API/integration tests.
Distinguish backward-compatible from potentially breaking changes.

## 13. UI Impact

Assess changed components, navigation, workflows, roles, permissions,
API calls, validation, selectors, Page Objects and visual/reporting
dependencies. Separate functional impact from automation maintenance.

## 14. Automation Impact

For each impacted automation determine: - Is the test still valid? - Is
a selector/Page Object affected? - Did expected behavior change? - Is
test data affected? - Is an API dependency affected?

Classify: - No action - Review - Modify - Retire - Recreate

## 15. Historical Intelligence

Look for previous defects, reopened defects, repeated failures, flaky
automation, production incidents and previous changes to the same area.
Historical instability increases impact priority.

## 16. Questions Supported

Examples: - What is impacted if this API changes? - What should we
regression test for this PBI? - Which automation scripts will break if
this UI changes? - Which business workflows are affected by this code
change? - What downstream systems depend on this service? - What tests
are mandatory before release? - What can safely be excluded? - What was
impacted historically?

## 17. Output

### Change Summary

What changed, source, release, confidence.

### Impact Map

| Artifact \| Type \| Impact \| Evidence \| Confidence \| Risk \|

### Dependency Chain

`Changed Item → Dependency → Business Capability → Test → Automation`

### Regression Recommendation

| Test \| Reason \| Type \| Priority \| Action \|

### Automation Impact

| Automation \| Impact \| Action \| Reason \|

### Historical Risk

| Defect/Incident \| Relevance \| Risk \|

### Exclusions

List important connected artifacts NOT recommended for regression and
explain why.

### Confidence

-   Confirmed
-   Inferred
-   Unknown
-   Missing context

## 18. Evidence Requirement

Every high-impact recommendation must have evidence from graph edges,
source files, APIs, PBIs/ACs, tests, automation, commits/PRs, defects or
execution history.

Prefer: "High impact --- CustomerService is called by POST /customers,
used by the Customer Creation workflow mapped to PBI-014 and covered by
TC-042/PW-031."

over: "This is impacted."

## 19. Human Validation

When confidence is low, expose uncertainty, provide evidence and allow
the human to accept/reject the relationship. Approved decisions become
reusable QA knowledge.

## Golden Rule

**Impact analysis is not graph traversal.**

Graph traversal finds connections. Impact analysis determines **which
connections matter, why they matter, what risk they create, and what
action QA should take.**
