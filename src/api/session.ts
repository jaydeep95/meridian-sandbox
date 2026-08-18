/**
 * Minimal session handling for the sandbox.
 *
 * Sessions carry a username and expire on idle timeout (M7-01). The active role is
 * re-read from the database on every request, so a role revoked mid-session takes
 * effect on the NEXT request rather than at session end (M7-02).
 */
import type { Request } from 'express';
import * as UserRepository from '../repositories/UserRepository';
import type { User } from '../entities/User';

const IDLE_TIMEOUT_MS = 30 * 60 * 1000;

interface Session {
  username: string;
  lastSeen: number;
}

const sessions = new Map<string, Session>();

export class AuthError extends Error {
  readonly status = 401;
}

export function issueSession(user: User): string {
  const token = `SESS-${user.username}-${Date.now().toString(36)}`;
  sessions.set(token, { username: user.username, lastSeen: Date.now() });
  return token;
}

export function currentUser(req: Request): User {
  const token = (req.header('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const session = sessions.get(token);
  if (!session) throw new AuthError('No active session; authenticate first');

  if (Date.now() - session.lastSeen > IDLE_TIMEOUT_MS) {
    sessions.delete(token);
    throw new AuthError('Session expired through idle timeout');
  }
  session.lastSeen = Date.now();

  const user = UserRepository.findByUsername(session.username);
  // A deactivated user's session is invalidated immediately, not at next expiry.
  if (!user || user.active !== 1) {
    sessions.delete(token);
    throw new AuthError('User is no longer active');
  }
  return user;
}

export function clearSessions(): void {
  sessions.clear();
}

/**
 * Express 5 types route params as string | string[]. Every route here declares
 * single-value params, so this narrows once instead of casting at each call site.
 */
export function param(req: Request, name: string): string {
  const value = (req.params as Record<string, string | string[]>)[name];
  return Array.isArray(value) ? (value[0] ?? '') : (value ?? '');
}
