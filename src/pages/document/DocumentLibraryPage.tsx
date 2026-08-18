/** M3-01 / M3-02 / M3-11 document library: type filter, versions, expiry flags. */
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { get, post, ApiError } from '../../web/api';

interface Doc {
  id: string;
  doc_type: string;
  format: string;
  version: number;
  superseded: number;
  expiry_date: string | null;
  uploaded_at: string;
}

const TYPES = [
  'Financial Statement', 'Tax Return', 'Credit Memo', 'Board Resolution',
  'KYC Identification', 'Loan Agreement', 'Insurance Certificate',
];

export default function DocumentLibraryPage() {
  const { id } = useParams();
  const [documents, setDocuments] = useState<Doc[]>([]);
  const [docType, setDocType] = useState('');
  const [latestOnly, setLatestOnly] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    const params = new URLSearchParams();
    if (docType) params.set('doc_type', docType);
    if (latestOnly) params.set('latest', 'true');
    const query = params.toString() ? `?${params}` : '';
    get<{ documents: Doc[] }>(`/api/customers/${id}/documents${query}`)
      .then((r) => setDocuments(r.documents))
      .catch((caught) => setError(caught instanceof ApiError ? caught.message : String(caught)));
  }, [id, docType, latestOnly]);

  useEffect(load, [load]);

  async function upload() {
    setError(null);
    try {
      await post(`/api/customers/${id}/documents`, {
        id: `DOC-${Date.now().toString(36)}`,
        doc_type: docType || 'Financial Statement',
        format: 'PDF',
        facility_id: null,
        expiry_date: null,
      });
      load();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : String(caught));
    }
  }

  const today = new Date().toISOString().slice(0, 10);

  return (
    <>
      <header>
        <h2>Documents &mdash; {id}</h2>
        <p className="sub">M3 Document Management &mdash; uploads version, never overwrite</p>
      </header>

      {error && <div className="alert err">{error}</div>}

      <div className="panel">
        <div className="row" style={{ marginBottom: 12 }}>
          <div>
            <label htmlFor="doc-type-filter">Document type</label>
            <select
              id="doc-type-filter"
              data-t="document-type-filter"
              value={docType}
              onChange={(e) => setDocType(e.target.value)}
            >
              <option value="">All types</option>
              {TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="latest-only">View</label>
            <select
              id="latest-only"
              value={latestOnly ? 'latest' : 'all'}
              onChange={(e) => setLatestOnly(e.target.value === 'latest')}
            >
              <option value="all">All versions</option>
              <option value="latest">Latest versions only</option>
            </select>
          </div>
          <button data-t="upload-button" onClick={upload}>Upload document</button>
        </div>

        {documents.length === 0 ? (
          <p className="empty">No documents match the current filters.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Document</th>
                <th>Type</th>
                <th>Format</th>
                <th>Version</th>
                <th>Expiry</th>
                <th>Uploaded</th>
              </tr>
            </thead>
            <tbody>
              {documents.map((doc) => {
                const expired = doc.expiry_date !== null && doc.expiry_date < today;
                return (
                  <tr key={doc.id} data-t="document-row">
                    <td>{doc.id}</td>
                    <td>{doc.doc_type}</td>
                    <td>{doc.format}</td>
                    <td data-t="version-history">
                      v{doc.version}
                      {doc.superseded === 1 && (
                        <span className="badge" style={{ marginLeft: 6 }}>superseded</span>
                      )}
                    </td>
                    <td>
                      {doc.expiry_date === null ? (
                        <span className="muted">n/a</span>
                      ) : (
                        <span
                          data-t="expiry-indicator"
                          className={`badge ${expired ? 'err' : 'warn'}`}
                        >
                          {expired ? 'Expired' : doc.expiry_date}
                        </span>
                      )}
                    </td>
                    <td>{doc.uploaded_at.slice(0, 10)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
