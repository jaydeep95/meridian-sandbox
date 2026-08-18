/** M6-02 parameterized report runner with totals and export (M6-04). */
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { post, ApiError } from '../../web/api';
import ExportMenu from '../../components/report/ExportMenu';

interface ReportResult {
  report_key: string;
  parameters: Record<string, unknown>;
  generated_at: string;
  rows: Record<string, unknown>[];
  totals: Record<string, number>;
}

const TEAMS = ['Team-Falcon', 'Team-Harrier', 'Team-Osprey', 'Team-Kestrel', 'Team-Merlin'];

export default function ReportRunnerPage() {
  const { reportKey } = useParams();
  const [asOf, setAsOf] = useState('');
  const [team, setTeam] = useState('');
  const [result, setResult] = useState<ReportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const params = {
    ...(asOf ? { as_of: asOf } : {}),
    ...(team ? { teams: [team] } : {}),
  };

  async function run() {
    setBusy(true);
    setError(null);
    try {
      setResult(await post<ReportResult>(`/api/reports/${reportKey}/run`, params));
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : String(caught));
      setResult(null);
    } finally {
      setBusy(false);
    }
  }

  const columns = result?.rows.length ? Object.keys(result.rows[0]!) : [];

  return (
    <>
      <header>
        <h2>Report &mdash; {reportKey}</h2>
        <p className="sub">
          M6 Reporting &mdash; parameters may narrow scope but never widen it
        </p>
      </header>

      {error && <div className="alert err">{error}</div>}

      <div className="panel">
        <div className="row">
          <div>
            <label htmlFor="as-of">As-of date</label>
            <input
              id="as-of"
              data-t="report-param-asof"
              type="date"
              value={asOf}
              onChange={(e) => setAsOf(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="team-param">Team</label>
            <select
              id="team-param"
              data-t="report-param-team"
              value={team}
              onChange={(e) => setTeam(e.target.value)}
            >
              <option value="">All permitted teams</option>
              {TEAMS.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          <button data-t="report-run" onClick={run} disabled={busy}>
            {busy ? 'Running...' : 'Run report'}
          </button>
        </div>
      </div>

      {result && (
        <>
          <div className="panel">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <strong>{result.rows.length} rows</strong>
              <span className="muted">
                generated {new Date(result.generated_at).toLocaleString()}
              </span>
            </div>

            {result.rows.length === 0 ? (
              <p className="empty">No rows for these parameters.</p>
            ) : (
              <table style={{ marginTop: 12 }}>
                <thead>
                  <tr>{columns.map((column) => <th key={column}>{column}</th>)}</tr>
                </thead>
                <tbody>
                  {result.rows.slice(0, 25).map((row, index) => (
                    <tr key={index}>
                      {columns.map((column) => (
                        <td key={column}>{String(row[column] ?? '')}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr data-t="report-total-row">
                    <td colSpan={Math.max(1, columns.length)}>
                      <strong>Totals: </strong>
                      {Object.entries(result.totals)
                        .map(([key, value]) => `${key}=${value.toLocaleString()}`)
                        .join('  |  ')}
                    </td>
                  </tr>
                </tfoot>
              </table>
            )}
          </div>

          <div className="panel">
            <strong>Export</strong>
            <p className="muted">
              The export header records the parameters and run timestamp so the file is
              self-describing.
            </p>
            <ExportMenu reportKey={reportKey!} params={params} />
          </div>
        </>
      )}
    </>
  );
}
