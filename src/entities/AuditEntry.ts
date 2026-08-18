/** An immutable audit record written inside the originating transaction (M7). */
export interface AuditEntry {
  id?: number;
  entity: string;
  entity_id: string;
  action: string;
  actor: string;
  actor_role: string | null;
  before_value: string | null;
  after_value: string | null;
  occurred_at: string;
}
