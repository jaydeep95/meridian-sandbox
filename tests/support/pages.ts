/**
 * Page objects for every symbol referenced by automation_inventory.json's
 * page_objects field (22 of them).
 *
 * Each exposes the selectors that page/component actually declares in
 * generator/content/surfaces.py, so a spec drives the same surface the inventory
 * claims it does. AuditPage is API-backed: the audit trail has no UI screen.
 */
import type { Page } from '@playwright/test';

class BasePage {
  constructor(protected readonly page: Page) {}
  locator(selector: string) {
    return this.page.locator(selector);
  }
  async goto(path: string) {
    await this.page.goto(path);
  }
}

// ---- M7 ---------------------------------------------------------------------

export class LoginPage extends BasePage {
  readonly username = '[data-t=username]';
  readonly password = '[data-t=password]';
  readonly submit = '[data-t=login-submit]';
  readonly authError = '[data-t=auth-error]';
  readonly activeRoleSwitch = '[data-t=active-role-switch]';

  async signIn(user: string, secret = 'meridian') {
    await this.page.goto('/login');
    await this.page.fill(this.username, user);
    await this.page.fill(this.password, secret);
    await this.page.click(this.submit);
  }
}

export class UserAdminPage extends BasePage {
  readonly row = '[data-t=user-row]';
  readonly roleAssign = '[data-t=role-assign]';
  readonly teamAssign = '[data-t=team-assign]';
  readonly deactivate = '[data-t=deactivate-user]';
  readonly permissionMatrix = '[data-t=permission-matrix]';
}

export class NotificationList extends BasePage {
  readonly item = '[data-t=notification-item]';
  readonly unread = '[data-t=notification-unread]';
  readonly emptyState = '[data-t=notification-empty-state]';
}

// ---- M1 ---------------------------------------------------------------------

export class CustomerListPage extends BasePage {
  readonly search = '[data-t=customer-search]';
  readonly statusFilter = '[data-t=customer-status-filter]';
  readonly row = '[data-t=customer-row]';
  readonly pagination = '[data-t=customer-pagination]';

  async open() {
    await this.page.goto('/customers');
  }
}

export class CustomerDetailPage extends BasePage {
  readonly legalEntityName = '[data-t=legal-entity-name]';
  readonly registrationNumber = '[data-t=registration-number]';
  readonly entityType = '[data-t=entity-type]';
  readonly kycCompleteness = '[data-t=kyc-completeness]';
  readonly saveStatus = '[data-t=save-status]';

  async open(borrowerId = 'B-001') {
    await this.page.goto(`/customers/${borrowerId}`);
  }
}

export class RelatedPartyGraph extends BasePage {
  readonly node = '[data-t=party-node]';
  readonly edgeLabel = '[data-t=party-edge-label]';
  readonly emptyState = '[data-t=graph-empty-state]';
}

// ---- M2 ---------------------------------------------------------------------

export class FacilityListPage extends BasePage {
  readonly typeFilter = '[data-t=facility-type-filter]';
  readonly stateFilter = '[data-t=facility-state-filter]';
  readonly row = '[data-t=facility-row]';
  readonly pagination = '[data-t=facility-pagination]';

  async open() {
    await this.page.goto('/facilities');
  }
}

export class FacilityDetailPage extends BasePage {
  readonly committedAmount = '[data-t=committed-amount]';
  readonly drawnBalance = '[data-t=drawn-balance]';
  readonly groupUtilisation = '[data-t=group-utilisation]';
  readonly drawdownSuspended = '[data-t=drawdown-suspended]';
  readonly accruedFee = '[data-t=accrued-commitment-fee]';

  async open(facilityId = 'F-1') {
    await this.page.goto(`/facilities/${facilityId}`);
  }

  async openDrawdown() {
    await this.page.getByRole('button', { name: 'Request drawdown' }).click();
  }
}

export class DrawdownDialog extends BasePage {
  readonly amount = '[data-t=drawdown-amount]';
  readonly projectedUtilisation = '[data-t=projected-utilisation]';
  readonly confirm = '[data-t=drawdown-confirm]';
  readonly breachMessage = '[data-t=breach-message]';

  async request(amount: number) {
    await this.page.fill(this.amount, String(amount));
  }
}

// ---- M3 ---------------------------------------------------------------------

export class DocumentLibraryPage extends BasePage {
  readonly typeFilter = '[data-t=document-type-filter]';
  readonly row = '[data-t=document-row]';
  readonly uploadButton = '[data-t=upload-button]';
  readonly versionHistory = '[data-t=version-history]';
  readonly expiryIndicator = '[data-t=expiry-indicator]';

  async open(borrowerId = 'B-001') {
    await this.page.goto(`/customers/${borrowerId}/documents`);
  }
}

export class CreditMemoPage extends BasePage {
  readonly publish = '[data-t=memo-publish]';
  readonly status = '[data-t=memo-status]';
  readonly exportPdf = '[data-t=memo-export-pdf]';

  async open(facilityId = 'F-1') {
    await this.page.goto(`/facilities/${facilityId}/memo`);
  }
}

export class RichTextEditor extends BasePage {
  readonly surface = '[data-t=memo-editor]';
  readonly heading = '[data-t=editor-heading]';
  readonly table = '[data-t=editor-table]';
  readonly saveStatus = '[data-t=editor-save-status]';

  async type(text: string) {
    await this.page.click(this.surface);
    await this.page.keyboard.type(text);
  }
}

// ---- M4 ---------------------------------------------------------------------

export class OnboardingWizardPage extends BasePage {
  readonly step = '[data-t=wizard-step]';
  readonly next = '[data-t=wizard-next]';
  readonly submit = '[data-t=wizard-submit]';
  readonly outstandingItems = '[data-t=wizard-outstanding-items]';

  async open(applicationId = 'APP-1') {
    await this.page.goto(`/onboarding/${applicationId}`);
  }

  async advanceToSubmit() {
    for (let i = 0; i < 4; i += 1) {
      await this.page.click(this.next);
    }
  }
}

export class ApprovalQueuePage extends BasePage {
  readonly row = '[data-t=approval-row]';
  readonly approve = '[data-t=approve-action]';
  readonly reject = '[data-t=reject-action]';
  readonly slaIndicator = '[data-t=sla-indicator]';
  readonly authorityBlocked = '[data-t=authority-blocked-reason]';

  async open() {
    await this.page.goto('/approvals');
  }
}

export class RejectReasonDialog extends BasePage {
  readonly reasonCode = '[data-t=reject-reason-code]';
  readonly comment = '[data-t=reject-comment]';
  readonly confirm = '[data-t=reject-confirm]';
}

// ---- M5 ---------------------------------------------------------------------

export class CovenantTestPage extends BasePage {
  readonly grid = '[data-t=covenant-grid]';
  readonly resultInput = '[data-t=covenant-result-input]';
  readonly breachHighlight = '[data-t=breach-highlight]';
  readonly headroom = '[data-t=covenant-headroom]';
  readonly save = '[data-t=covenant-save]';

  async open(facilityId = 'F-1') {
    await this.page.goto(`/facilities/${facilityId}/covenants`);
  }
}

export class CovenantGrid extends BasePage {
  readonly row = '[data-t=covenant-row]';
  readonly threshold = '[data-t=covenant-threshold]';
  readonly statusCell = '[data-t=covenant-status-cell]';
}

export class WatchlistPage extends BasePage {
  readonly row = '[data-t=watchlist-row]';
  readonly monitoringFlag = '[data-t=monitoring-flag]';
  readonly waiveBreach = '[data-t=waive-breach]';

  async open() {
    await this.page.goto('/monitoring/watchlist');
  }
}

// ---- M6 ---------------------------------------------------------------------

export class PortfolioDashboardPage extends BasePage {
  readonly chart = '[data-t=exposure-by-team-chart]';
  readonly segment = '[data-t=chart-segment]';
  readonly freshness = '[data-t=freshness-indicator]';
  readonly filter = '[data-t=dashboard-filter]';

  async open() {
    await this.page.goto('/dashboard');
  }
}

export class ReportRunnerPage extends BasePage {
  readonly asOf = '[data-t=report-param-asof]';
  readonly team = '[data-t=report-param-team]';
  readonly run = '[data-t=report-run]';
  readonly totalRow = '[data-t=report-total-row]';
  readonly exportExcel = '[data-t=export-excel]';

  async open(reportKey = 'portfolio-exposure') {
    await this.page.goto(`/reports/${reportKey}`);
  }
}

export class ExportMenu extends BasePage {
  readonly pdf = '[data-t=export-pdf]';
  readonly excel = '[data-t=export-excel]';
  readonly powerpoint = '[data-t=export-powerpoint]';
  readonly error = '[data-t=export-error]';
}

// ---- Cross-cutting -----------------------------------------------------------

/**
 * The audit trail is API-only in Meridian, so this page object wraps the endpoint
 * rather than a screen. Specs that assert "an audit entry was written" use it.
 */
export class AuditPage {
  constructor(private readonly username: string = 'u.riskofficer') {}

  async entriesFor(entity: string, entityId?: string) {
    const { auditEntries } = await import('./api');
    return auditEntries(this.username, entity, entityId);
  }
}
