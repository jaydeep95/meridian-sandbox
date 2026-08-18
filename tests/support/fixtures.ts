/**
 * Shared fixtures: authentication and session handling.
 *
 * Signing in through the real login form rather than seeding localStorage keeps the
 * M7 auth surface genuinely exercised by every spec that depends on it.
 */
import { test as base, expect, type Page } from '@playwright/test';

export const PASSWORD = 'meridian';

/** Seeded users, by the role each spec needs. */
export const USERS = {
  rm: 'u.rm',
  analyst: 'u.analyst',
  underwriter: 'u.underwriter',
  underwriter2: 'u.underwriter2',
  riskOfficer: 'u.riskofficer',
  ops: 'u.ops',
  admin: 'u.admin',
  portfolioManager: 'u.pm',
  osprey: 'u.osprey',
} as const;

export type UserKey = keyof typeof USERS;

/**
 * Which seeded user can actually exercise each route. The server enforces the
 * permission matrix independently of the UI, so a spec that signs in as the wrong
 * role gets a 403 banner instead of the screen it wants.
 */
export const ROUTE_USER: Record<string, UserKey> = {
  '/customers': 'rm',
  '/customers/:id': 'rm',
  '/customers/:id/documents': 'rm',
  '/facilities': 'analyst',
  '/facilities/:id': 'analyst',
  '/facilities/:id/memo': 'analyst',
  '/facilities/:id/covenants': 'analyst',
  '/onboarding/:applicationId': 'rm',
  '/approvals': 'underwriter',
  '/monitoring/watchlist': 'analyst',
  '/dashboard': 'portfolioManager',
  '/reports/:reportKey': 'portfolioManager',
  '/login': 'rm',
  '/admin/users': 'admin',
};

export async function login(page: Page, user: UserKey = 'rm'): Promise<void> {
  await page.goto('/login');
  await page.fill('[data-t=username]', USERS[user]);
  await page.fill('[data-t=password]', PASSWORD);
  await page.click('[data-t=login-submit]');
  await page.waitForURL((url) => !url.pathname.endsWith('/login'), { timeout: 10_000 });
}

/** Resolve a route template to a concrete URL using the seeded fixture ids. */
export function resolveRoute(route: string): string {
  return route
    .replace(':applicationId', 'APP-1')
    .replace(':reportKey', 'portfolio-exposure')
    .replace('/customers/:id', '/customers/B-001')
    .replace('/facilities/:id', '/facilities/F-1')
    .replace(':id', 'B-001');
}

export const test = base.extend<{ signedIn: Page }>({
  signedIn: async ({ page }, use) => {
    await login(page, 'rm');
    await use(page);
  },
});

export { expect };
