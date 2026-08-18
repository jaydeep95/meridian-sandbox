/** Thin fetch wrapper for the Phase 2 backend. Vite proxies /api to :3001. */

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly detail?: unknown,
    readonly outstanding?: string[],
  ) {
    super(message);
  }
}

const TOKEN_KEY = 'meridian.token';

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (token === null) localStorage.removeItem(TOKEN_KEY);
  else localStorage.setItem(TOKEN_KEY, token);
}

export async function api<T = any>(
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const token = getToken();
  const response = await fetch(path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const text = await response.text();
  const payload = text ? JSON.parse(text) : null;

  if (!response.ok) {
    // A 401 means the session is gone (expired, or the server restarted). Keeping
    // the cached user would leave the UI claiming a signed-in identity the server
    // no longer recognises, so drop it and return to login.
    if (response.status === 401 && !path.endsWith('/api/auth/login')) {
      setToken(null);
      localStorage.removeItem('meridian.user');
      if (window.location.pathname !== '/login') window.location.assign('/login');
    }
    throw new ApiError(
      response.status,
      payload?.error ?? `Request failed with ${response.status}`,
      payload?.detail,
      payload?.outstanding,
    );
  }
  return payload as T;
}

export const get = <T = any>(path: string) => api<T>('GET', path);
export const post = <T = any>(path: string, body?: unknown) => api<T>('POST', path, body);
