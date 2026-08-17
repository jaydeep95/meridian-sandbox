"""The Meridian application surface: screens, APIs, and code layers per module.

This is the single authored source that keeps every generated layer consistent.
Code nodes/edges, Playwright surface (routes/apis/selectors), and test-case steps
are all derived from THIS file, so a selector referenced by a spec is a selector a
page actually declares, and an API a spec exercises is an API a controller handles.

Layering follows FOUNDATION_MODEL section 4:
    UI -> API endpoint -> Controller -> Service -> BusinessRule -> Repository -> DBEntity
                              |
                              +-> SharedService  (ExposureCalc / Audit / Notification)
                              +-> ExternalClient (CreditBureau / DocRender)

Phase 2 (backend) must implement exactly these paths and symbols; if the real code
drifts, regenerate code_nodes/code_edges from the code rather than editing this.
"""

REPO = "meridian"

# --- The three shared services and two external clients (the high-blast-radius nodes) ---

SHARED_SERVICES = [
    {
        "symbol": "ExposureCalcService",
        "path": "src/shared/ExposureCalcService.ts",
        "exports": ["calculateGroupExposure", "calculateUtilisation", "calculateNetExposure"],
        "summary": "Aggregates drawn and undrawn committed exposure across a borrowing group, "
                   "applies currency conversion and collateral netting, and returns utilisation "
                   "against the effective limit. Consumed by limit checks, approval thresholds, "
                   "covenant headroom and portfolio reporting.",
    },
    {
        "symbol": "AuditService",
        "path": "src/shared/AuditService.ts",
        "exports": ["writeAuditEntry", "queryAuditTrail"],
        "summary": "Writes immutable audit entries as part of the originating transaction and "
                   "serves audit trail queries. Every state-changing service depends on it.",
    },
    {
        "symbol": "NotificationService",
        "path": "src/shared/NotificationService.ts",
        "exports": ["raiseNotification", "dispatchPending", "resolveRecipients"],
        "summary": "Raises notifications, resolves recipients against current permissions, and "
                   "dispatches asynchronously with bounded retry and a dead-letter state.",
    },
]

EXTERNAL_CLIENTS = [
    {
        "symbol": "CreditBureauClient",
        "path": "src/external/CreditBureauClient.ts",
        "exports": ["lookupEntity", "screenSanctions"],
        "summary": "Simulated credit bureau integration providing entity credit lookups and "
                   "sanctions screening for borrowers and related parties.",
    },
    {
        "symbol": "DocRenderClient",
        "path": "src/external/DocRenderClient.ts",
        "exports": ["renderPdf", "renderExcel", "renderPowerpoint"],
        "summary": "Simulated document rendering integration producing PDF, Excel and PowerPoint "
                   "output for credit memos and report exports.",
    },
]

UTILS = [
    {
        "symbol": "money",
        "path": "src/util/money.ts",
        "exports": ["toMinorUnits", "convertCurrency", "formatAmount"],
        "summary": "Currency-safe amount arithmetic and conversion using stored daily rates.",
    },
    {
        "symbol": "dateWindow",
        "path": "src/util/dateWindow.ts",
        "exports": ["periodBoundaries", "isWithinWindow", "agingBucket"],
        "summary": "Period boundary maths for covenant schedules, SLA clocks and ageing buckets.",
    },
    {
        "symbol": "permissionScope",
        "path": "src/util/permissionScope.ts",
        "exports": ["scopeToTeams", "assertPermission"],
        "summary": "Team-scoping predicate applied in the repository layer and the permission "
                   "assertion helper used by every controller.",
    },
]

# --- Per-module surface definitions -------------------------------------------------
#
# Each module contributes: pages (routes + selectors), one complex ui_component,
# api endpoints, a controller, service(s), business rule(s), a repository and entities.

MODULE_SURFACES = {
    "M1": {
        "area": "M1 Customer",
        "pages": [
            {"symbol": "CustomerListPage", "path": "src/pages/customer/CustomerListPage.tsx",
             "route": "/customers",
             "selectors": ["[data-t=customer-search]", "[data-t=customer-status-filter]",
                           "[data-t=customer-row]", "[data-t=customer-pagination]"]},
            {"symbol": "CustomerDetailPage", "path": "src/pages/customer/CustomerDetailPage.tsx",
             "route": "/customers/:id",
             "selectors": ["[data-t=legal-entity-name]", "[data-t=registration-number]",
                           "[data-t=entity-type]", "[data-t=kyc-completeness]",
                           "[data-t=save-status]"]},
        ],
        "components": [
            {"symbol": "RelatedPartyGraph", "path": "src/components/customer/RelatedPartyGraph.tsx",
             "selectors": ["[data-t=party-node]", "[data-t=party-edge-label]",
                           "[data-t=graph-empty-state]"]},
        ],
        "apis": [
            {"symbol": "listCustomers", "method": "GET", "path": "/api/customers"},
            {"symbol": "upsertCustomer", "method": "POST", "path": "/api/customers"},
            {"symbol": "addRelatedParty", "method": "POST", "path": "/api/customers/:id/parties"},
        ],
        "api_file": "src/api/customerRoutes.ts",
        "controller": {"symbol": "CustomerController", "path": "src/controllers/CustomerController.ts",
                       "exports": ["list", "upsert", "addParty"]},
        "services": [
            {"symbol": "CustomerService", "path": "src/services/CustomerService.ts",
             "exports": ["createBorrower", "updateBorrower", "mergeBorrowers"],
             "summary": "Borrower and related-party lifecycle, merge handling and status transitions."},
            {"symbol": "KycService", "path": "src/services/KycService.ts",
             "exports": ["evaluateCompleteness", "recordScreeningResult", "flagReviewDue"],
             "summary": "KYC checklist completeness per controlling party, sanctions screening "
                        "results and periodic re-verification flags."},
        ],
        "rules": [
            {"symbol": "KycCompletenessRule", "path": "src/rules/KycCompletenessRule.ts",
             "exports": ["isKycComplete", "outstandingItems"],
             "summary": "Borrower KYC is complete only when every controlling party is 100% complete."},
        ],
        "repository": {"symbol": "CustomerRepository", "path": "src/repositories/CustomerRepository.ts",
                       "exports": ["findScoped", "save", "findRelatedParties"]},
        "entities": [
            {"symbol": "Borrower", "path": "src/entities/Borrower.ts"},
            {"symbol": "RelatedParty", "path": "src/entities/RelatedParty.ts"},
        ],
        "shared": ["AuditService"],
        "external": ["CreditBureauClient"],
    },
    "M2": {
        "area": "M2 Exposure",
        "pages": [
            {"symbol": "FacilityListPage", "path": "src/pages/facility/FacilityListPage.tsx",
             "route": "/facilities",
             "selectors": ["[data-t=facility-type-filter]", "[data-t=facility-state-filter]",
                           "[data-t=facility-row]", "[data-t=facility-pagination]"]},
            {"symbol": "FacilityDetailPage", "path": "src/pages/facility/FacilityDetailPage.tsx",
             "route": "/facilities/:id",
             "selectors": ["[data-t=committed-amount]", "[data-t=drawn-balance]",
                           "[data-t=group-utilisation]", "[data-t=drawdown-suspended]",
                           "[data-t=accrued-commitment-fee]"]},
        ],
        "components": [
            {"symbol": "DrawdownDialog", "path": "src/components/facility/DrawdownDialog.tsx",
             "selectors": ["[data-t=drawdown-amount]", "[data-t=projected-utilisation]",
                           "[data-t=drawdown-confirm]", "[data-t=breach-message]"]},
        ],
        "apis": [
            {"symbol": "listFacilities", "method": "GET", "path": "/api/facilities"},
            {"symbol": "createFacility", "method": "POST", "path": "/api/facilities"},
            {"symbol": "requestDrawdown", "method": "POST", "path": "/api/facilities/:id/drawdown"},
        ],
        "api_file": "src/api/facilityRoutes.ts",
        "controller": {"symbol": "FacilityController", "path": "src/controllers/FacilityController.ts",
                       "exports": ["list", "create", "drawdown"]},
        "services": [
            {"symbol": "FacilityService", "path": "src/services/FacilityService.ts",
             "exports": ["createFacility", "recordDrawdown", "recordRepayment", "transitionState"],
             "summary": "Facility lifecycle, drawdown and repayment recording, and drawdown "
                        "suspension in response to covenant breaches."},
            {"symbol": "LimitService", "path": "src/services/LimitService.ts",
             "exports": ["proposeLimit", "approveLimit", "effectiveLimit", "grantTemporaryExcess"],
             "summary": "Group and single-obligor limit proposal, approval, and temporary excess "
                        "handling; resolves the effective limit used by limit checks."},
        ],
        "rules": [
            {"symbol": "GroupLimitRule", "path": "src/rules/GroupLimitRule.ts",
             "exports": ["checkDrawdownAgainstLimit", "projectedUtilisation"],
             "summary": "Blocks a drawdown whose projected group exposure exceeds the effective "
                        "limit; aggregation is inclusive of undrawn committed and the requested amount."},
            {"symbol": "CollateralNettingRule", "path": "src/rules/CollateralNettingRule.ts",
             "exports": ["eligibleCollateral", "netExposure"],
             "summary": "Applies haircuts and staleness exclusion to collateral, capped at drawn balance."},
        ],
        "repository": {"symbol": "FacilityRepository", "path": "src/repositories/FacilityRepository.ts",
                       "exports": ["findScoped", "save", "findByGroup", "saveTransaction"]},
        "entities": [
            {"symbol": "Facility", "path": "src/entities/Facility.ts"},
            {"symbol": "FacilityTransaction", "path": "src/entities/FacilityTransaction.ts"},
        ],
        "shared": ["ExposureCalcService", "AuditService", "NotificationService"],
        "external": [],
    },
    "M3": {
        "area": "M3 Documents",
        "pages": [
            {"symbol": "DocumentLibraryPage", "path": "src/pages/document/DocumentLibraryPage.tsx",
             "route": "/customers/:id/documents",
             "selectors": ["[data-t=document-type-filter]", "[data-t=document-row]",
                           "[data-t=upload-button]", "[data-t=version-history]",
                           "[data-t=expiry-indicator]"]},
            {"symbol": "CreditMemoPage", "path": "src/pages/document/CreditMemoPage.tsx",
             "route": "/facilities/:id/memo",
             "selectors": ["[data-t=memo-publish]", "[data-t=memo-status]",
                           "[data-t=memo-export-pdf]"]},
        ],
        "components": [
            {"symbol": "RichTextEditor", "path": "src/components/document/RichTextEditor.tsx",
             "selectors": ["[data-t=memo-editor]", "[data-t=editor-heading]",
                           "[data-t=editor-table]", "[data-t=editor-save-status]"]},
        ],
        "apis": [
            {"symbol": "listDocuments", "method": "GET", "path": "/api/customers/:id/documents"},
            {"symbol": "uploadDocument", "method": "POST", "path": "/api/customers/:id/documents"},
            {"symbol": "publishMemo", "method": "POST", "path": "/api/facilities/:id/memo/publish"},
        ],
        "api_file": "src/api/documentRoutes.ts",
        "controller": {"symbol": "DocumentController", "path": "src/controllers/DocumentController.ts",
                       "exports": ["list", "upload", "publish"]},
        "services": [
            {"symbol": "DocumentService", "path": "src/services/DocumentService.ts",
             "exports": ["upload", "newVersion", "checkExpiry", "extractFinancials"],
             "summary": "Document upload, versioning, expiry tracking and structured extraction "
                        "from standard-template financial statements."},
            {"symbol": "CreditMemoService", "path": "src/services/CreditMemoService.ts",
             "exports": ["saveDraft", "publish", "renderToPdf"],
             "summary": "Credit memo draft authoring, publication with immutability, and rendering."},
        ],
        "rules": [
            {"symbol": "StageDocumentRule", "path": "src/rules/StageDocumentRule.ts",
             "exports": ["mandatoryTypesForStage", "checklistCompleteness"],
             "summary": "Mandatory document types per loan stage; only latest unexpired versions count."},
        ],
        "repository": {"symbol": "DocumentRepository", "path": "src/repositories/DocumentRepository.ts",
                       "exports": ["findScoped", "save", "findVersions"]},
        "entities": [
            {"symbol": "Document", "path": "src/entities/Document.ts"},
        ],
        "shared": ["AuditService"],
        "external": ["DocRenderClient"],
    },
    "M4": {
        "area": "M4 Workflow",
        "pages": [
            {"symbol": "OnboardingWizardPage", "path": "src/pages/workflow/OnboardingWizardPage.tsx",
             "route": "/onboarding/:applicationId",
             "selectors": ["[data-t=wizard-step]", "[data-t=wizard-next]",
                           "[data-t=wizard-submit]", "[data-t=wizard-outstanding-items]"]},
            {"symbol": "ApprovalQueuePage", "path": "src/pages/workflow/ApprovalQueuePage.tsx",
             "route": "/approvals",
             "selectors": ["[data-t=approval-row]", "[data-t=approve-action]",
                           "[data-t=reject-action]", "[data-t=sla-indicator]",
                           "[data-t=authority-blocked-reason]"]},
        ],
        "components": [
            {"symbol": "RejectReasonDialog", "path": "src/components/workflow/RejectReasonDialog.tsx",
             "selectors": ["[data-t=reject-reason-code]", "[data-t=reject-comment]",
                           "[data-t=reject-confirm]"]},
        ],
        "apis": [
            {"symbol": "submitApplication", "method": "POST", "path": "/api/applications/:id/submit"},
            {"symbol": "decideApproval", "method": "POST", "path": "/api/approvals/:id/decision"},
            {"symbol": "activateFacility", "method": "POST", "path": "/api/facilities/:id/activate"},
        ],
        "api_file": "src/api/workflowRoutes.ts",
        "controller": {"symbol": "WorkflowController", "path": "src/controllers/WorkflowController.ts",
                       "exports": ["submit", "decide", "activate"]},
        "services": [
            {"symbol": "WorkflowService", "path": "src/services/WorkflowService.ts",
             "exports": ["advanceStage", "submitForApproval", "withdraw"],
             "summary": "Workflow stage transitions with module gate validation, submission and withdrawal."},
            {"symbol": "ApprovalService", "path": "src/services/ApprovalService.ts",
             "exports": ["recordDecision", "routeByAuthority", "applyConditions", "delegate"],
             "summary": "Approval decision recording, authority-based routing, dual approval, "
                        "conditional approvals and delegation."},
        ],
        "rules": [
            {"symbol": "DualApprovalRule", "path": "src/rules/DualApprovalRule.ts",
             "exports": ["requiresDualApproval", "assertDistinctApprovers"],
             "summary": "Facilities above the dual-approval threshold require two distinct approvers; "
                        "the threshold is evaluated against committed amount via ExposureCalcService."},
            {"symbol": "StageGateRule", "path": "src/rules/StageGateRule.ts",
             "exports": ["evaluateGates", "outstandingGateItems"],
             "summary": "Evaluates every module-owned gate guarding a stage transition."},
        ],
        "repository": {"symbol": "ApprovalRepository", "path": "src/repositories/ApprovalRepository.ts",
                       "exports": ["findQueueFor", "save", "findHistory"]},
        "entities": [
            {"symbol": "Application", "path": "src/entities/Application.ts"},
        ],
        "shared": ["ExposureCalcService", "AuditService", "NotificationService"],
        "external": [],
    },
    "M5": {
        "area": "M5 Covenants",
        "pages": [
            {"symbol": "CovenantTestPage", "path": "src/pages/covenant/CovenantTestPage.tsx",
             "route": "/facilities/:id/covenants",
             "selectors": ["[data-t=covenant-grid]", "[data-t=covenant-result-input]",
                           "[data-t=breach-highlight]", "[data-t=covenant-headroom]",
                           "[data-t=covenant-save]"]},
            {"symbol": "WatchlistPage", "path": "src/pages/covenant/WatchlistPage.tsx",
             "route": "/monitoring/watchlist",
             "selectors": ["[data-t=watchlist-row]", "[data-t=monitoring-flag]",
                           "[data-t=waive-breach]"]},
        ],
        "components": [
            {"symbol": "CovenantGrid", "path": "src/components/covenant/CovenantGrid.tsx",
             "selectors": ["[data-t=covenant-row]", "[data-t=covenant-threshold]",
                           "[data-t=covenant-status-cell]"]},
        ],
        "apis": [
            {"symbol": "listCovenants", "method": "GET", "path": "/api/facilities/:id/covenants"},
            {"symbol": "recordCovenantTest", "method": "POST", "path": "/api/covenants/:id/tests"},
            {"symbol": "waiveBreach", "method": "POST", "path": "/api/breaches/:id/waive"},
        ],
        "api_file": "src/api/covenantRoutes.ts",
        "controller": {"symbol": "CovenantController", "path": "src/controllers/CovenantController.ts",
                       "exports": ["list", "recordTest", "waive"]},
        "services": [
            {"symbol": "CovenantService", "path": "src/services/CovenantService.ts",
             "exports": ["defineCovenant", "recordTestResult", "reviseResult", "amendCovenant"],
             "summary": "Covenant definition, versioned amendment with effective dates, and test "
                        "result entry and revision."},
            {"symbol": "MonitoringService", "path": "src/services/MonitoringService.ts",
             "exports": ["raiseBreach", "classifySeverity", "waiveBreach", "watchlist"],
             "summary": "Breach raising and severity classification, waiver lifecycle, monitoring "
                        "flags and the portfolio watchlist."},
        ],
        "rules": [
            {"symbol": "BreachSeverityRule", "path": "src/rules/BreachSeverityRule.ts",
             "exports": ["classify", "suspendsDrawdown"],
             "summary": "Derives breach severity from shortfall magnitude against tolerance bands; "
                        "severe breaches suspend drawdown."},
            {"symbol": "CovenantThresholdRule", "path": "src/rules/CovenantThresholdRule.ts",
             "exports": ["evaluate", "thresholdInForceAt"],
             "summary": "Inclusive comparison for minimum covenants, exclusive for maximum; resolves "
                        "the threshold version in force at the test date."},
        ],
        "repository": {"symbol": "CovenantRepository", "path": "src/repositories/CovenantRepository.ts",
                       "exports": ["findScoped", "save", "findTestHistory"]},
        "entities": [
            {"symbol": "Covenant", "path": "src/entities/Covenant.ts"},
            {"symbol": "Breach", "path": "src/entities/Breach.ts"},
        ],
        "shared": ["ExposureCalcService", "AuditService", "NotificationService"],
        "external": [],
    },
    "M6": {
        "area": "M6 Reporting",
        "pages": [
            {"symbol": "PortfolioDashboardPage", "path": "src/pages/report/PortfolioDashboardPage.tsx",
             "route": "/dashboard",
             "selectors": ["[data-t=exposure-by-team-chart]", "[data-t=chart-segment]",
                           "[data-t=freshness-indicator]", "[data-t=dashboard-filter]"]},
            {"symbol": "ReportRunnerPage", "path": "src/pages/report/ReportRunnerPage.tsx",
             "route": "/reports/:reportKey",
             "selectors": ["[data-t=report-param-asof]", "[data-t=report-param-team]",
                           "[data-t=report-run]", "[data-t=report-total-row]",
                           "[data-t=export-excel]"]},
        ],
        "components": [
            {"symbol": "ExportMenu", "path": "src/components/report/ExportMenu.tsx",
             "selectors": ["[data-t=export-pdf]", "[data-t=export-excel]",
                           "[data-t=export-powerpoint]", "[data-t=export-error]"]},
        ],
        "apis": [
            {"symbol": "getDashboard", "method": "GET", "path": "/api/dashboard"},
            {"symbol": "runReport", "method": "POST", "path": "/api/reports/:reportKey/run"},
            {"symbol": "exportReport", "method": "POST", "path": "/api/reports/:reportKey/export"},
        ],
        "api_file": "src/api/reportRoutes.ts",
        "controller": {"symbol": "ReportController", "path": "src/controllers/ReportController.ts",
                       "exports": ["dashboard", "run", "export"]},
        "services": [
            {"symbol": "ReportingService", "path": "src/services/ReportingService.ts",
             "exports": ["runReport", "asOfExposure", "concentration", "pipeline", "trend"],
             "summary": "Parameterized report execution including as-of historical reconstruction, "
                        "concentration ranking, pipeline ageing and exposure trend series."},
            {"symbol": "ExportService", "path": "src/services/ExportService.ts",
             "exports": ["exportPdf", "exportExcel", "exportPowerpoint"],
             "summary": "Report export in three formats with self-describing parameter headers."},
        ],
        "rules": [
            {"symbol": "ReportScopeRule", "path": "src/rules/ReportScopeRule.ts",
             "exports": ["narrowToPermitted"],
             "summary": "Report parameters may narrow scope but never widen it beyond the user's teams."},
        ],
        "repository": {"symbol": "ReportRepository", "path": "src/repositories/ReportRepository.ts",
                       "exports": ["queryScoped", "queryAsOf", "saveSchedule"]},
        "entities": [
            {"symbol": "ReportDefinition", "path": "src/entities/ReportDefinition.ts"},
        ],
        "shared": ["ExposureCalcService", "AuditService"],
        "external": ["DocRenderClient"],
    },
    "M7": {
        "area": "M7 Administration",
        "pages": [
            {"symbol": "LoginPage", "path": "src/pages/admin/LoginPage.tsx",
             "route": "/login",
             "selectors": ["[data-t=username]", "[data-t=password]", "[data-t=login-submit]",
                           "[data-t=auth-error]", "[data-t=active-role-switch]"]},
            {"symbol": "UserAdminPage", "path": "src/pages/admin/UserAdminPage.tsx",
             "route": "/admin/users",
             "selectors": ["[data-t=user-row]", "[data-t=role-assign]", "[data-t=team-assign]",
                           "[data-t=deactivate-user]", "[data-t=permission-matrix]"]},
        ],
        "components": [
            {"symbol": "NotificationList", "path": "src/components/admin/NotificationList.tsx",
             "selectors": ["[data-t=notification-item]", "[data-t=notification-unread]",
                           "[data-t=notification-empty-state]"]},
        ],
        "apis": [
            {"symbol": "authenticate", "method": "POST", "path": "/api/auth/login"},
            {"symbol": "listUsers", "method": "GET", "path": "/api/admin/users"},
            {"symbol": "assignRole", "method": "POST", "path": "/api/admin/users/:id/roles"},
        ],
        "api_file": "src/api/adminRoutes.ts",
        "controller": {"symbol": "AdminController", "path": "src/controllers/AdminController.ts",
                       "exports": ["login", "listUsers", "assignRole"]},
        "services": [
            {"symbol": "UserService", "path": "src/services/UserService.ts",
             "exports": ["authenticate", "assignRole", "deactivate", "switchActiveRole"],
             "summary": "Authentication, session lifecycle, user and role administration, and "
                        "multi-role active-role switching."},
            {"symbol": "PermissionService", "path": "src/services/PermissionService.ts",
             "exports": ["evaluate", "updateMatrix", "permittedTeams"],
             "summary": "Permission matrix evaluation and administration; resolves the permitted "
                        "team set consumed by every repository."},
        ],
        "rules": [
            {"symbol": "TeamScopeRule", "path": "src/rules/TeamScopeRule.ts",
             "exports": ["scopedTeams", "assertVisible"],
             "summary": "Team scoping enforced in the repository layer so every query path inherits it."},
        ],
        "repository": {"symbol": "UserRepository", "path": "src/repositories/UserRepository.ts",
                       "exports": ["findByUsername", "save", "findPermissions"]},
        "entities": [
            {"symbol": "User", "path": "src/entities/User.ts"},
            {"symbol": "AuditEntry", "path": "src/entities/AuditEntry.ts"},
        ],
        "shared": ["AuditService", "NotificationService"],
        "external": ["CreditBureauClient"],
    },
}

# Scenario-bank keys whose PBI genuinely exercises a shared service or external client
# beyond its module default. Drives the cross-module impact edges the fabric must find.
PBI_EXTRA_TOUCHES = {
    "M1-04": ["CreditBureauClient"],
    "M1-03": ["AuditService"],
    "M2-01": ["ExposureCalcService", "AuditService"],
    "M2-03": ["ExposureCalcService"],
    "M2-07": ["ExposureCalcService", "NotificationService"],
    "M2-08": ["ExposureCalcService"],
    "M2-10": ["ExposureCalcService"],
    "M2-11": ["NotificationService"],
    "M2-13": ["ExposureCalcService"],
    "M3-07": ["DocRenderClient"],
    "M3-12": ["DocRenderClient"],
    "M4-02": ["ExposureCalcService"],
    "M4-05": ["ExposureCalcService"],
    "M4-13": ["NotificationService"],
    "M5-03": ["ExposureCalcService", "NotificationService"],
    "M5-06": ["ExposureCalcService"],
    "M5-10": ["NotificationService"],
    "M6-01": ["ExposureCalcService"],
    "M6-02": ["ExposureCalcService"],
    "M6-04": ["DocRenderClient"],
    "M6-05": ["ExposureCalcService"],
    "M7-10": ["CreditBureauClient"],
    "M7-14": ["NotificationService"],
}

# The two deliberately multi-screen, multi-API workflows (FOUNDATION_MODEL section 3).
WORKFLOWS = {
    "WF-ONBOARD": {
        "title": "Customer onboarding through to facility activation",
        "modules": ["M1", "M2", "M3", "M4"],
        "routes": ["/customers/:id", "/facilities/:id", "/customers/:id/documents",
                   "/onboarding/:applicationId", "/approvals"],
        "apis": ["POST /api/customers", "POST /api/facilities",
                 "POST /api/customers/:id/documents", "POST /api/applications/:id/submit",
                 "POST /api/approvals/:id/decision", "POST /api/facilities/:id/activate"],
        "bank_keys": ["M1-01", "M1-03", "M2-02", "M3-03", "M4-01", "M4-02", "M4-07", "M4-08"],
    },
    "WF-COVENANT-BREACH": {
        "title": "Covenant test entry through breach, suspension, notification and report",
        "modules": ["M5", "M2", "M7", "M6"],
        "routes": ["/facilities/:id/covenants", "/facilities/:id", "/monitoring/watchlist",
                   "/reports/:reportKey"],
        "apis": ["POST /api/covenants/:id/tests", "POST /api/breaches/:id/waive",
                 "GET /api/facilities", "POST /api/reports/:reportKey/run"],
        "bank_keys": ["M5-02", "M5-03", "M2-07", "M5-10", "M7-06", "M6-03"],
    },
}

MODULE_ORDER = ["M1", "M2", "M3", "M4", "M5", "M6", "M7"]
