/**
 * Global setup: put the app into a state where every screen has content.
 *
 * Several screens are empty on a bare seed -- the approval queue has nothing
 * pending, the watchlist has no flags, nobody has notifications -- so specs that
 * legitimately assert those rows would fail for want of data rather than for a
 * real defect. This drives the same public APIs a user would.
 *
 * Deliberately raises the breach on COV-2 (facility F-2, borrower B-002) so that
 * B-001's F-1 stays drawable: the PBI-014 specs assert 92% utilisation and an
 * enabled drawdown, which a suspension would break.
 */
import { request } from '@playwright/test';

const API = process.env.MERIDIAN_API_URL ?? 'http://localhost:3001';

async function token(ctx: Awaited<ReturnType<typeof request.newContext>>, username: string) {
  const response = await ctx.post('/api/auth/login', {
    data: { username, password: 'meridian' },
  });
  return (await response.json()).token as string;
}

export default async function globalSetup(): Promise<void> {
  const ctx = await request.newContext({ baseURL: API });

  try {
    // 0. Back to the seeded baseline. Specs write to a persistent database, so
    //    without this the estate drifts every run -- counts grow, and a facility
    //    seeded covenant-free does not stay that way. A spec that then fails is
    //    reporting the previous run, not the application.
    const reset = await ctx.post('/api/test/reset', { failOnStatusCode: false });
    if (reset.ok()) {
      console.log('[globalSetup] database reseeded');
    } else {
      console.warn(
        `[globalSetup] no database reset (${reset.status()}). Results will drift `
        + 'across runs. Start the API with MERIDIAN_TEST_RESET=1 to enable it.',
      );
    }

    // 1. Submit APP-1 so the approval queue has a pending item with an SLA clock.
    const rm = await token(ctx, 'u.rm');
    const submitted = await ctx.post('/api/applications/APP-1/submit', {
      headers: { authorization: `Bearer ${rm}` },
      failOnStatusCode: false,
    });
    if (!submitted.ok() && submitted.status() !== 400) {
      console.warn(`[globalSetup] submit returned ${submitted.status()}`);
    }

    // 2. Fail COV-2 so the watchlist has a flagged borrower and notifications exist.
    //    Leverage 4.20 against a 3.50 maximum is a 0.70 shortfall = 20% of the
    //    threshold, well past the 5% tolerance band, so it classifies as Severe.
    const analyst = await token(ctx, 'u.analyst');
    const breach = await ctx.post('/api/covenants/COV-2/tests', {
      headers: { authorization: `Bearer ${analyst}` },
      data: { period: '2026-Q1', result_value: 4.2 },
      failOnStatusCode: false,
    });
    if (!breach.ok()) {
      console.warn(`[globalSetup] covenant test returned ${breach.status()}`);
    }

    console.log('[globalSetup] approval queue and watchlist populated');
  } finally {
    await ctx.dispose();
  }
}
