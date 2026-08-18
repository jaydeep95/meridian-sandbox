/** Document upload, versioning, expiry tracking and financial extraction (M3). */
import * as DocumentRepository from '../repositories/DocumentRepository';
import * as AuditService from '../shared/AuditService';
import type { Document } from '../entities/Document';
import type { User } from '../entities/User';

export class ValidationError extends Error {
  readonly status = 400;
}

const MAX_BYTES = 25 * 1024 * 1024;
const ACCEPTED_FORMATS = ['PDF', 'Excel', 'PowerPoint', 'Rich Text'];

/** Document types restricted to the owning team and compliance (M3-09). */
const SENSITIVE_TYPES = ['KYC Identification'];

export function upload(
  actor: User,
  input: Omit<Document, 'version' | 'superseded' | 'uploaded_at'>,
  sizeBytes = 1024,
): Document {
  if (!input.doc_type) throw new ValidationError('Document type is mandatory at upload');
  if (!ACCEPTED_FORMATS.includes(input.format)) {
    throw new ValidationError(`Unsupported format; accepted formats are ${ACCEPTED_FORMATS.join(', ')}`);
  }
  if (sizeBytes > MAX_BYTES) throw new ValidationError('File exceeds the 25MB size limit');

  const existing = DocumentRepository.findVersions(input.borrower_id, input.doc_type);
  const version = existing.length + 1;
  if (existing.length > 0) DocumentRepository.supersedePrevious(input.borrower_id, input.doc_type);

  const document: Document = {
    ...input,
    version,
    superseded: 0,
    uploaded_at: new Date().toISOString(),
  };
  DocumentRepository.save(document);
  AuditService.writeAuditEntry({
    entity: 'Document',
    entity_id: document.id,
    action: version === 1 ? 'uploaded' : 'version_added',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: null,
    after_value: JSON.stringify({ type: document.doc_type, version }),
  });
  return document;
}

/** A new version never overwrites; prior versions stay retrievable (M3-02). */
export function newVersion(actor: User, borrowerId: string, docType: string, format: string): Document {
  const previous = DocumentRepository.findLatest(borrowerId, docType);
  if (!previous) throw new ValidationError(`No existing ${docType} to version for ${borrowerId}`);
  return upload(actor, {
    id: `DOC-${Date.now().toString(36)}`,
    borrower_id: borrowerId,
    facility_id: previous.facility_id,
    doc_type: docType,
    format,
    expiry_date: previous.expiry_date,
    memo_state: previous.memo_state,
    memo_body: previous.memo_body,
  });
}

/** An expired document no longer satisfies a checklist item (M3-11). */
export function checkExpiry(
  documents: Document[],
  today = new Date().toISOString().slice(0, 10),
): { expired: Document[]; expiringSoon: Document[] } {
  const soonCutoff = new Date(today);
  soonCutoff.setDate(soonCutoff.getDate() + 30);
  const soon = soonCutoff.toISOString().slice(0, 10);

  return {
    expired: documents.filter((d) => d.expiry_date !== null && d.expiry_date < today),
    expiringSoon: documents.filter(
      (d) => d.expiry_date !== null && d.expiry_date >= today && d.expiry_date <= soon,
    ),
  };
}

/**
 * Structured extraction from a standard-template Excel statement (M3-12).
 * Extracted figures are advisory and must be confirmed before covenant use.
 */
export function extractFinancials(document: Document): {
  available: boolean;
  confirmed: boolean;
  figures: Record<string, number>;
  gaps: string[];
} {
  if (document.format !== 'Excel' || document.doc_type !== 'Financial Statement') {
    return { available: false, confirmed: false, figures: {}, gaps: ['Not a standard-template workbook'] };
  }
  const body = document.memo_body ? JSON.parse(document.memo_body) : {};
  const expected = ['ebitda', 'total_debt', 'current_assets'];
  const figures: Record<string, number> = {};
  const gaps: string[] = [];
  for (const key of expected) {
    // A missing line item is reported as a gap, never substituted with zero.
    if (typeof body[key] === 'number') figures[key] = body[key];
    else gaps.push(key);
  }
  return { available: true, confirmed: false, figures, gaps };
}

export function isSensitive(docType: string): boolean {
  return SENSITIVE_TYPES.includes(docType);
}
