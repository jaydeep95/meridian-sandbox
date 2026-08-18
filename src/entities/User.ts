/** A platform user. Permissions derive from active_role only, never the union (M7). */
export interface User {
  id: string;
  username: string;
  display_name: string;
  roles: string;
  active_role: string;
  teams: string;
  authority_limit: number;
  active: number;
}
