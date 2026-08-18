/** M2-14 facility list: type/state filters with pagination. */
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { get, ApiError } from '../../web/api';

interface Facility {
  id: string;
  borrower_id: string;
  facility_type: string;
  committed_amount: number;
  drawn_balance: number;
  state: string;
  maturity_date: string | null;
  drawdown_suspended: number;
}

const PAGE_SIZE = 10;
const TYPES = [
  'revolving credit facility', 'term loan facility', 'letter of credit facility',
  'equipment finance facility', 'trade finance facility', 'bridge facility',
];

export default function FacilityListPage() {
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [state, setState] = useState('');
  const [type, setType] = useState('');
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams();
    if (state) params.set('state', state);
    if (type) params.set('facility_type', type);
    const query = params.toString() ? `?${params}` : '';
    get<{ facilities: Facility[] }>(`/api/facilities${query}`)
      .then((r) => {
        setFacilities(r.facilities);
        setPage(1);
      })
      .catch((caught) => setError(caught instanceof ApiError ? caught.message : String(caught)));
  }, [state, type]);

  const pageCount = Math.max(1, Math.ceil(facilities.length / PAGE_SIZE));
  const visible = useMemo(
    () => facilities.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [facilities, page],
  );

  return (
    <>
      <header>
        <h2>Facilities</h2>
        <p className="sub">M2 Exposure &amp; Limits</p>
      </header>

      {error && <div className="alert err">{error}</div>}

      <div className="panel">
        <div className="row" style={{ marginBottom: 12 }}>
          <div>
            <label htmlFor="type-filter">Facility type</label>
            <select
              id="type-filter"
              data-t="facility-type-filter"
              value={type}
              onChange={(e) => setType(e.target.value)}
            >
              <option value="">All types</option>
              {TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="state-filter">State</label>
            <select
              id="state-filter"
              data-t="facility-state-filter"
              value={state}
              onChange={(e) => setState(e.target.value)}
            >
              <option value="">All states</option>
              {['Proposed', 'Approved', 'Active', 'Suspended', 'Matured', 'Cancelled'].map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>
          <div className="muted">{facilities.length} facilities</div>
        </div>

        {visible.length === 0 ? (
          <p className="empty">No facilities match the current filters.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Facility</th>
                <th>Borrower</th>
                <th>Type</th>
                <th>Committed</th>
                <th>Drawn</th>
                <th>State</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((facility) => (
                <tr key={facility.id} data-t="facility-row">
                  <td><Link to={`/facilities/${facility.id}`}>{facility.id}</Link></td>
                  <td>{facility.borrower_id}</td>
                  <td>{facility.facility_type}</td>
                  <td>{facility.committed_amount.toLocaleString()}</td>
                  <td>{facility.drawn_balance.toLocaleString()}</td>
                  <td>
                    <span className="badge">{facility.state}</span>
                    {facility.drawdown_suspended === 1 && (
                      <span className="badge err" style={{ marginLeft: 4 }}>suspended</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <div className="row" data-t="facility-pagination" style={{ marginTop: 12 }}>
          <button className="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            Previous
          </button>
          <span>Page {page} of {pageCount}</span>
          <button
            className="secondary"
            disabled={page >= pageCount}
            onClick={() => setPage((p) => p + 1)}
          >
            Next
          </button>
        </div>
      </div>
    </>
  );
}
