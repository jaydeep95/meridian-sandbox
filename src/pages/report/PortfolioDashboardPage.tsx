/** M6-01 portfolio dashboard: exposure chart, drill-through segments, freshness. */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { get, ApiError } from '../../web/api';

interface Dashboard {
  teams: string[];
  exposure_totals: {
    drawn: number;
    undrawn_committed: number;
    total_exposure: number;
    facilities: number;
  };
  top_groups: { group_id: string; exposure: number; pct_of_portfolio: number; flagged: boolean }[];
  freshness: { computed_at: string; cached: boolean };
}

export default function PortfolioDashboardPage() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [team, setTeam] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    get<Dashboard>('/api/dashboard')
      .then(setData)
      .catch((caught) => setError(caught instanceof ApiError ? caught.message : String(caught)));
  }, []);

  if (error) return <div className="alert err">{error}</div>;
  if (!data) return <p className="empty">Loading dashboard...</p>;

  const groups = team ? data.top_groups.filter((g) => g.group_id.includes(team)) : data.top_groups;
  const max = Math.max(1, ...groups.map((g) => g.exposure));

  return (
    <>
      <header>
        <h2>Portfolio dashboard</h2>
        <p className="sub">M6 Reporting &mdash; approved state only, never draft data</p>
      </header>

      <div className="panel">
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
          <div>
            <label htmlFor="dashboard-filter">Filter</label>
            <select
              id="dashboard-filter"
              data-t="dashboard-filter"
              value={team}
              onChange={(e) => setTeam(e.target.value)}
            >
              <option value="">All groups</option>
              {data.top_groups.map((g) => (
                <option key={g.group_id} value={g.group_id}>{g.group_id}</option>
              ))}
            </select>
          </div>
          <span data-t="freshness-indicator" className="badge">
            {data.freshness.cached ? 'Cached' : 'Live'} &middot;{' '}
            {new Date(data.freshness.computed_at).toLocaleTimeString()}
          </span>
        </div>

        <dl className="kv">
          <dt>Total exposure</dt>
          <dd>{data.exposure_totals.total_exposure.toLocaleString()}</dd>
          <dt>Drawn</dt>
          <dd>{data.exposure_totals.drawn.toLocaleString()}</dd>
          <dt>Undrawn committed</dt>
          <dd>{data.exposure_totals.undrawn_committed.toLocaleString()}</dd>
          <dt>Facilities</dt>
          <dd>{data.exposure_totals.facilities}</dd>
          <dt>Permitted teams</dt>
          <dd>{data.teams.join(', ') || <span className="muted">none</span>}</dd>
        </dl>
      </div>

      <div className="panel">
        <strong>Exposure by group</strong>
        {groups.length === 0 ? (
          <p className="empty">No groups in scope for the current filter.</p>
        ) : (
          <div className="chart" data-t="exposure-by-team-chart" style={{ marginTop: 12 }}>
            {groups.map((group) => (
              // Drill-through: each segment links to its constituent facilities (M6-10).
              <Link
                key={group.group_id}
                to="/facilities"
                data-t="chart-segment"
                className="bar-row"
                style={{ textDecoration: 'none', color: 'inherit' }}
              >
                <span className="bar-label">{group.group_id}</span>
                <span className="bar-track">
                  <span
                    className="bar-fill"
                    style={{ width: `${Math.round((group.exposure / max) * 100)}%` }}
                  />
                </span>
                <span className="bar-value">
                  {group.exposure.toLocaleString()} ({group.pct_of_portfolio}%)
                  {group.flagged && <span className="badge err" style={{ marginLeft: 6 }}>conc.</span>}
                </span>
              </Link>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
