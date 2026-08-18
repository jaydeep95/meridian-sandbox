/** M6-04 export menu. A render failure surfaces explicitly, never as an empty file. */
import { useState } from 'react';
import { post, ApiError } from '../../web/api';

interface Props {
  reportKey: string;
  params: Record<string, unknown>;
}

export default function ExportMenu({ reportKey, params }: Props) {
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function run(format: 'pdf' | 'excel' | 'powerpoint') {
    setBusy(format);
    setError(null);
    setNotice(null);
    try {
      const result = await post<{ export: { format: string; bytes: number; header: string } }>(
        `/api/reports/${reportKey}/export`,
        { ...params, format },
      );
      setNotice(`Exported ${result.export.format} (${result.export.bytes} bytes).`);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : String(caught));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <div className="row">
        <button className="secondary" data-t="export-pdf" disabled={busy !== null} onClick={() => run('pdf')}>
          {busy === 'pdf' ? 'Exporting...' : 'Export PDF'}
        </button>
        <button className="secondary" data-t="export-excel" disabled={busy !== null} onClick={() => run('excel')}>
          {busy === 'excel' ? 'Exporting...' : 'Export Excel'}
        </button>
        <button
          className="secondary"
          data-t="export-powerpoint"
          disabled={busy !== null}
          onClick={() => run('powerpoint')}
        >
          {busy === 'powerpoint' ? 'Exporting...' : 'Export PowerPoint'}
        </button>
      </div>

      {error && (
        <div className="alert err" data-t="export-error" style={{ marginTop: 10 }}>
          {error}
        </div>
      )}
      {notice && <div className="alert ok" style={{ marginTop: 10 }}>{notice}</div>}
    </div>
  );
}
