/** M3-04 / M3-05 credit memo: draft, publish, immutability, PDF export. */
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { get, post, ApiError } from '../../web/api';
import RichTextEditor from '../../components/document/RichTextEditor';

interface Memo {
  id: string;
  memo_state: 'Draft' | 'Published' | null;
  memo_body: string | null;
  version: number;
}

export default function CreditMemoPage() {
  const { id } = useParams();
  const [memo, setMemo] = useState<Memo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(() => {
    get<{ memo: Memo | null }>(`/api/facilities/${id}/memo`)
      .then((r) => setMemo(r.memo))
      .catch(() => setMemo(null));
  }, [id]);

  useEffect(load, [load]);

  const published = memo?.memo_state === 'Published';

  async function save(html: string) {
    await post(`/api/facilities/${id}/memo`, { body: html, borrower_id: 'B-001' });
  }

  async function publish() {
    setError(null);
    setNotice(null);
    try {
      await post(`/api/facilities/${id}/memo/publish`);
      setNotice('Memo published. It is now immutable.');
      load();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : String(caught));
    }
  }

  async function exportPdf() {
    setError(null);
    try {
      const result = await get<{ render: { bytes: number } }>(`/api/facilities/${id}/memo/render`);
      setNotice(`Rendered PDF (${result.render.bytes} bytes).`);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : String(caught));
    }
  }

  return (
    <>
      <header>
        <h2>Credit memo &mdash; {id}</h2>
        <p className="sub">M3 Document Management &mdash; a published memo cannot be edited</p>
      </header>

      {error && <div className="alert err">{error}</div>}
      {notice && <div className="alert ok">{notice}</div>}

      <div className="panel">
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
          <strong>Memo body</strong>
          <span data-t="memo-status" className={`badge ${published ? 'ok' : 'warn'}`}>
            {published ? `Published (v${memo?.version})` : 'Draft'}
          </span>
        </div>

        <RichTextEditor value={memo?.memo_body ?? ''} readOnly={published} onSave={save} />

        <div className="row" style={{ marginTop: 12 }}>
          <button data-t="memo-publish" disabled={published} onClick={publish}>
            {published ? 'Published' : 'Publish memo'}
          </button>
          <button
            className="secondary"
            data-t="memo-export-pdf"
            disabled={!published}
            onClick={exportPdf}
            title="Only a published memo can be rendered"
          >
            Export PDF
          </button>
        </div>
      </div>
    </>
  );
}
