/** Team-scoping predicate applied in the repository layer, plus the assertion helper. */
import type { User } from '../entities/User';

export class PermissionError extends Error {
  readonly status = 403;
}

export function scopeToTeams(user: Pick<User, 'teams'>): string[] {
  return user.teams.split(',').map((t) => t.trim()).filter(Boolean);
}

/**
 * Assert the acting user holds a permission under their ACTIVE role.
 * Hiding an action in the UI never substitutes for this check (M7-02).
 */
export function assertPermission(
  user: Pick<User, 'active_role'>,
  allowed: readonly string[],
  action: string,
): void {
  if (!allowed.includes(user.active_role)) {
    throw new PermissionError(
      `Role '${user.active_role}' may not perform '${action}' (requires one of: ${allowed.join(', ')})`,
    );
  }
}
