/** Credit memo draft authoring, publication with immutability, and rendering (M3). */
import * as DocumentRepository from '../repositories/DocumentRepository';
import * as AuditService from '../shared/AuditService';
import { renderPdf } from '../external/DocRenderClient';
import type { Document } from '../entities/Document';
import type { RenderedDocument } from '../external/DocRenderClient';
import type { User } from '../entities/User';

export class ValidationError extends Error {
  readonly status = 400;
}

export class ImmutabilityError extends Error {
  readonly status = 409;
}

export function saveDraft(actor: User, facilityId: string, borrowerId: string, body: string): Document {
  const existing = DocumentRepository.findMemo(facilityId);

  // A published memo cannot be edited; changes require a new version (M3-05).
  if (existing?.memo_state === 'Published') {
    throw new ImmutabilityError(
      `Memo for ${facilityId} is published and immutable; publish a new version instead`,
    );
  }

  const memo: Document = existing
    ? { ...existing, memo_body: body }
    : {
        id: `MEMO-${facilityId}`,
        borrower_id: borrowerId,
        facility_id: facilityId,
        doc_type: 'Credit Memo',
        format: 'Rich Text',
        version: 1,
        superseded: 0,
        expiry_date: null,
        memo_state: 'Draft',
        memo_body: body,
        uploaded_at: new Date().toISOString(),
      };

  DocumentRepository.save(memo);
  AuditService.writeAuditEntry({
    entity: 'Document',
    entity_id: memo.id,
    action: 'memo_draft_saved',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: null,
    after_value: JSON.stringify({ length: body.length }),
  });
  return memo;
}

export function publish(actor: User, facilityId: string): Document {
  const memo = DocumentRepository.findMemo(facilityId);
  if (!memo) throw new ValidationError(`No memo exists for facility ${facilityId}`);
  if (memo.memo_state === 'Published') {
    throw new ImmutabilityError('Memo is already published');
  }
  if (!memo.memo_body?.trim()) throw new ValidationError('Cannot publish an empty memo');

  const published: Document = { ...memo, memo_state: 'Published' };
  DocumentRepository.save(published);
  AuditService.writeAuditEntry({
    entity: 'Document',
    entity_id: memo.id,
    action: 'memo_published',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: JSON.stringify({ state: 'Draft' }),
    after_value: JSON.stringify({ state: 'Published', version: published.version }),
  });
  return published;
}

/** Only published memos can be rendered (M3-07). */
export function renderToPdf(actor: User, facilityId: string): RenderedDocument {
  const memo = DocumentRepository.findMemo(facilityId);
  if (!memo) throw new ValidationError(`No memo exists for facility ${facilityId}`);
  if (memo.memo_state !== 'Published') {
    throw new ValidationError('Only a published memo can be rendered');
  }
  const rendered = renderPdf(`Credit Memo ${facilityId} v${memo.version}`, memo.memo_body ?? '');
  AuditService.writeAuditEntry({
    entity: 'Document',
    entity_id: memo.id,
    action: 'memo_rendered',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: null,
    after_value: JSON.stringify({ format: rendered.format, bytes: rendered.bytes }),
  });
  return rendered;
}
