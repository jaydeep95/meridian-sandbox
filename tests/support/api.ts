/**
 * API helpers. Specs use these to set up state and to assert against the backend
 * directly (the audit trail has no UI surface, so it is checked here).
 */
import { request, type APIRequestContext } from '@playwright/test';

const API_BASE = process.env.MERIDIAN_API_URL ?? 'http://localhost:3001';

export async function apiContext(username: string, password = 'meridian'): Promise<{
  ctx: APIRequestContext;
  token: string;
}> {
  const ctx = await request.newContext({ baseURL: API_BASE });
  const response = await ctx.post('/api/auth/login', { data: { username, password } });
  const body = await response.json();
  return { ctx, token: body.token };
}

export async function authedGet(username: string, path: string): Promise<any> {
  const { ctx, token } = await apiContext(username);
  const response = await ctx.get(path, { headers: { authorization: `Bearer ${token}` } });
  const body = await response.json();
  await ctx.dispose();
  return body;
}

export async function authedPost(username: string, path: string, data: unknown): Promise<{
  status: number;
  body: any;
}> {
  const { ctx, token } = await apiContext(username);
  const response = await ctx.post(path, {
    headers: { authorization: `Bearer ${token}` },
    data: data as Record<string, unknown>,
    failOnStatusCode: false,
  });
  const body = await response.json().catch(() => null);
  const status = response.status();
  await ctx.dispose();
  return { status, body };
}

/** Audit entries for an entity. The audit surface is API-only in this app. */
export async function auditEntries(
  username: string,
  entity: string,
  entityId?: string,
): Promise<{ action: string; actor: string; entity_id: string }[]> {
  const query = entityId
    ? `/api/audit?entity=${entity}&entity_id=${entityId}`
    : `/api/audit?entity=${entity}`;
  const body = await authedGet(username, query);
  return body.entries ?? [];
}
