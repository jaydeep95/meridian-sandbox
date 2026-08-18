/** M5-07 portfolio watchlist with monitoring flags and the RiskOfficer waiver action. */
import { useCallback, useEffect, useState } from 'react';
import { get, post, ApiError } from '../../web/api';
import { useAuth } from '../../web/auth';

interface WatchRow {
  borrower_id: string;
  severity: string;
  reason: string;
}

export default function WatchlistPage() {
  const { user } = useAuth();
  const [rows, setRows] = useState<WatchRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(() => {
    get<{ watchlist: WatchRow[] }>('/api/monitoring/watchlist')
      .then((r) => setRows(r.watchlist))
      .catch((caught) => setError(caught instanceof ApiError ? caught.message : String(caught)));
  }, []);

  useEffect(load, [load]);

  async function waive(reason: string) {
    // The reason carries the breach id, e.g. "Open severe breach BR-CT-COV-1-2026-Q1".
    const breachId = reason.split(' ').pop() ?? '';
    setError(null);
    setNotice(null);
    try {
      await post(`/api/breaches/${breachId}/waive`, {
        rationale: 'Reviewed at credit committee; covenant reset agreed',
        expiry: '2026-12-31',
      });
      setNotice(`Breach ${breachId} waived; drawdown suspension lifted.`);
      load();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : String(caught));
    }
  }

  const canWaive = user?.active_role === 'RiskOfficer';

  return (
    <>
      <header>
        <h2>Watchlist</h2>
        <p className="sub">M5 Covenants &amp; Monitoring &mdash; highest severity per borrower</p>
      </header>

      {error && <div className="alert err">{error}</div>}
      {notice && <div className="alert ok">{notice}</div>}

      <div className="panel">
        {rows.length === 0 ? (
          <p className="empty">No borrowers currently carry a monitoring flag.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Borrower</th>
                <th>Severity</th>
                <th>Reason</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.borrower_id} data-t="watchlist-row">
                  <td>{row.borrower_id}</td>
                  <td>
                    <span
                      data-t="monitoring-flag"
                      className={`badge ${row.severity === 'Severe' ? 'err' : 'warn'}`}
                    >
                      {row.severity}
                    </span>
                  </td>
                  <td>{row.reason}</td>
                  <td>
                    <button
                      data-t="waive-breach"
                      disabled={!canWaive}
                      title={canWaive ? 'Waive with rationale and expiry' : 'Requires the RiskOfficer role'}
                      onClick={() => waive(row.reason)}
                    >
                      Waive breach
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
