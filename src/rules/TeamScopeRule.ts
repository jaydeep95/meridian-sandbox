/**
 * Team scoping, enforced in the repository layer so every query path inherits it
 * consistently rather than each screen reimplementing it (M7-08).
 */
import type { User } from '../entities/User';
import { scopeToTeams } from '../util/permissionScope';

export function scopedTeams(user: User): string[] {
  return scopeToTeams(user);
}

/**
 * A record outside the user's teams reads as not-found rather than as a permission
 * error, so the existence of other teams' borrowers is not disclosed (M7-08).
 */
export function assertVisible(user: User, team: string): void {
  if (!scopedTeams(user).includes(team)) {
    const error = new Error('Not found') as Error & { status: number };
    error.status = 404;
    throw error;
  }
}
