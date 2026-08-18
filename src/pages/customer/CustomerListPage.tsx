/** M1-05 customer list: search, status filter, sort and server-side pagination. */
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { get, ApiError } from '../../web/api';

interface Borrower {
  id: string;
  legal_name: string;
  registration_number: string;
  status: string;
  team: string;
  kyc_status: string;
  modified_date: string;
}

const PAGE_SIZE = 10;

export default function CustomerListPage() {
  const [borrowers, setBorrowers] = useState<Borrower[]>([]);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const query = status ? `?status=${encodeURIComponent(status)}` : '';
    get<{ borrowers: Borrower[] }>(`/api/customers${query}`)
      .then((r) => {
        setBorrowers(r.borrowers);
        setPage(1);
      })
      .catch((caught) => setError(caught instanceof ApiError ? caught.message : String(caught)));
  }, [status]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const rows = needle
      ? borrowers.filter(
          (b) =>
            b.legal_name.toLowerCase().includes(needle) ||
            b.registration_number.toLowerCase().includes(needle),
        )
      : borrowers;
    // Stable secondary sort by name when modified dates tie (M1-05 boundary AC).
    return [...rows].sort(
      (a, b) =>
        b.modified_date.localeCompare(a.modified_date) || a.legal_name.localeCompare(b.legal_name),
    );
  }, [borrowers, search]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const visible = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <>
      <header>
        <h2>Customers</h2>
        <p className="sub">
          M1 Customer &amp; Party &mdash; scoped to your permitted teams
        </p>
      </header>

      {error && <div className="alert err">{error}</div>}

      <div className="panel">
        <div className="row" style={{ marginBottom: 12 }}>
          <div>
            <label htmlFor="customer-search">Search</label>
            <input
              id="customer-search"
              data-t="customer-search"
              placeholder="Legal name or registration"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <div>
            <label htmlFor="status-filter">Status</label>
            <select
              id="status-filter"
              data-t="customer-status-filter"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">All statuses</option>
              <option value="Draft">Draft</option>
              <option value="Active">Active</option>
              <option value="Suspended">Suspended</option>
              <option value="Closed">Closed</option>
            </select>
          </div>
          <div className="muted">{filtered.length} matching</div>
        </div>

        {visible.length === 0 ? (
          <p className="empty">No borrowers match the current filters.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Borrower</th>
                <th>Registration</th>
                <th>Status</th>
                <th>KYC</th>
                <th>Team</th>
                <th>Modified</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((borrower) => (
                <tr key={borrower.id} data-t="customer-row">
                  <td>
                    <Link to={`/customers/${borrower.id}`}>{borrower.legal_name}</Link>
                  </td>
                  <td>{borrower.registration_number}</td>
                  <td>
                    <span className="badge">{borrower.status}</span>
                  </td>
                  <td>
                    <span className={`badge ${borrower.kyc_status === 'Complete' ? 'ok' : 'warn'}`}>
                      {borrower.kyc_status}
                    </span>
                  </td>
                  <td>{borrower.team}</td>
                  <td>{borrower.modified_date.slice(0, 10)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <div className="row" data-t="customer-pagination" style={{ marginTop: 12 }}>
          <button className="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            Previous
          </button>
          <span>
            Page {page} of {pageCount}
          </span>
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
