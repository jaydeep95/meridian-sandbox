/** User, role and permission persistence (M7). */
import { all, one, run } from '../db/index';
import type { User } from '../entities/User';

export function findByUsername(username: string): User | undefined {
  return one<User>('SELECT * FROM users WHERE username = $u', { u: username });
}

export function findById(id: string): User | undefined {
  return one<User>('SELECT * FROM users WHERE id = $id', { id });
}

export function findAll(): User[] {
  return all<User>('SELECT * FROM users ORDER BY username');
}

export function save(user: User): void {
  run(
    `INSERT INTO users (id, username, display_name, roles, active_role, teams, authority_limit, active)
     VALUES ($id, $username, $display_name, $roles, $active_role, $teams, $authority_limit, $active)
     ON CONFLICT(id) DO UPDATE SET
       roles = excluded.roles, active_role = excluded.active_role, teams = excluded.teams,
       authority_limit = excluded.authority_limit, active = excluded.active`,
    user as unknown as Record<string, unknown>,
  );
}

/** Permissions derive from the ACTIVE role only, never the union of held roles (M7-13). */
export function findPermissions(username: string): { active_role: string; teams: string[] } | undefined {
  const user = findByUsername(username);
  if (!user) return undefined;
  return {
    active_role: user.active_role,
    teams: user.teams.split(',').map((t) => t.trim()).filter(Boolean),
  };
}

/** The system must always retain at least one active administrator (M7-03). */
export function countActiveAdministrators(): number {
  const row = one<{ n: number }>(
    "SELECT COUNT(*) AS n FROM users WHERE active = 1 AND roles LIKE '%Administrator%'",
  );
  return row?.n ?? 0;
}
