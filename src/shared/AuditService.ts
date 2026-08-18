/**
 * Immutable audit trail. Every state-changing service depends on this module, which
 * is what makes it a genuine high-blast-radius node in the code graph.
 *
 * The write is part of the originating transaction: if it throws, the caller's
 * operation must fail too, so state never changes without an audit record (M7-05).
 */
import { all, run } from '../db/index';
import type { AuditEntry } from '../entities/AuditEntry';

export function writeAuditEntry(entry: Omit<AuditEntry, 'id' | 'occurred_at'> & { occurred_at?: string }): void {
  run(
    `INSERT INTO audit_entries (entity, entity_id, action, actor, actor_role, before_value, after_value, occurred_at)
     VALUES ($entity, $entity_id, $action, $actor, $actor_role, $before_value, $after_value, $occurred_at)`,
    {
      entity: entry.entity,
      entity_id: entry.entity_id,
      action: entry.action,
      actor: entry.actor,
      actor_role: entry.actor_role ?? null,
      before_value: entry.before_value ?? null,
      after_value: entry.after_value ?? null,
      occurred_at: entry.occurred_at ?? new Date().toISOString(),
    },
  );
}

export function queryAuditTrail(filter: { entity?: string; entity_id?: string; actor?: string } = {}): AuditEntry[] {
  return all<AuditEntry>(
    `SELECT * FROM audit_entries
     WHERE ($entity IS NULL OR entity = $entity)
       AND ($entity_id IS NULL OR entity_id = $entity_id)
       AND ($actor IS NULL OR actor = $actor)
     ORDER BY id ASC`,
    { entity: filter.entity ?? null, entity_id: filter.entity_id ?? null, actor: filter.actor ?? null },
  );
}
