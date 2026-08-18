/** Document persistence with version retention (M3). */
import { all, one, run } from '../db/index';
import type { Document } from '../entities/Document';
import { scopedTeams } from '../rules/TeamScopeRule';
import type { User } from '../entities/User';

export function findScoped(
  user: User,
  borrowerId: string,
  filter: { doc_type?: string; latestOnly?: boolean } = {},
): Document[] {
  const teams = scopedTeams(user);
  if (teams.length === 0) return [];
  const placeholders = teams.map((_, i) => `$t${i}`).join(',');
  const params: Record<string, unknown> = {
    b: borrowerId,
    dtype: filter.doc_type ?? null,
    latest: filter.latestOnly ? 1 : 0,
  };
  teams.forEach((team, i) => {
    params[`t${i}`] = team;
  });
  return all<Document>(
    `SELECT d.* FROM documents d
     JOIN borrowers b ON b.id = d.borrower_id
     WHERE d.borrower_id = $b AND b.team IN (${placeholders})
       AND ($dtype IS NULL OR d.doc_type = $dtype)
       AND ($latest = 0 OR d.superseded = 0)
     ORDER BY d.doc_type, d.version DESC`,
    params,
  );
}

export function findById(id: string): Document | undefined {
  return one<Document>('SELECT * FROM documents WHERE id = $id', { id });
}

export function findVersions(borrowerId: string, docType: string): Document[] {
  return all<Document>(
    'SELECT * FROM documents WHERE borrower_id = $b AND doc_type = $d ORDER BY version ASC',
    { b: borrowerId, d: docType },
  );
}

/** Only the latest unsuperseded version satisfies a checklist item (M3-03). */
export function findLatest(borrowerId: string, docType: string): Document | undefined {
  return one<Document>(
    `SELECT * FROM documents WHERE borrower_id = $b AND doc_type = $d AND superseded = 0
     ORDER BY version DESC LIMIT 1`,
    { b: borrowerId, d: docType },
  );
}

export function findMemo(facilityId: string): Document | undefined {
  return one<Document>(
    `SELECT * FROM documents WHERE facility_id = $f AND doc_type = 'Credit Memo'
     ORDER BY version DESC LIMIT 1`,
    { f: facilityId },
  );
}

export function save(document: Document): void {
  run(
    `INSERT INTO documents (id, borrower_id, facility_id, doc_type, format, version, superseded,
                            expiry_date, memo_state, memo_body, uploaded_at)
     VALUES ($id, $borrower_id, $facility_id, $doc_type, $format, $version, $superseded,
             $expiry_date, $memo_state, $memo_body, $uploaded_at)
     ON CONFLICT(id) DO UPDATE SET
       superseded = excluded.superseded, memo_state = excluded.memo_state,
       memo_body = excluded.memo_body, expiry_date = excluded.expiry_date`,
    document as unknown as Record<string, unknown>,
  );
}

/** Uploading a replacement supersedes prior versions; it never overwrites (M3-02). */
export function supersedePrevious(borrowerId: string, docType: string): void {
  run('UPDATE documents SET superseded = 1 WHERE borrower_id = $b AND doc_type = $d', {
    b: borrowerId,
    d: docType,
  });
}
