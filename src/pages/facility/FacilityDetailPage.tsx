/** M2 facility detail: exposure, utilisation, suspension state and commitment fee. */
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { get, ApiError } from '../../web/api';
import DrawdownDialog from '../../components/facility/DrawdownDialog';

interface Facility {
  id: string;
  borrower_id: string;
  facility_type: string;
  committed_amount: number;
  drawn_balance: number;
  currency: string;
  state: string;
  maturity_date: string | null;
  drawdown_suspended: number;
}

interface Exposure {
  group_id: string;
  drawn: number;
  undrawn_committed: number;
  total: number;
  net: number;
  warnings: string[];
}

/** Annual commitment fee rate on the undrawn balance (M2-15). */
const FEE_RATE = 0.005;

export default function FacilityDetailPage() {
  const { id } = useParams();
  const [facility, setFacility] = useState<Facility | null>(null);
  const [exposure, setExposure] = useState<Exposure | null>(null);
  const [limit, setLimit] = useState(0);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    get<{ facilities: Facility[] }>('/api/facilities')
      .then((r) => setFacility(r.facilities.find((f) => f.id === id) ?? null))
      .catch((caught) => setError(caught instanceof ApiError ? caught.message : String(caught)));
    get<{ exposure: Exposure; effective_limit: number }>(`/api/facilities/${id}/exposure`)
      .then((r) => {
        setExposure(r.exposure);
        setLimit(r.effective_limit);
      })
      .catch(() => undefined);
  }, [id]);

  useEffect(load, [load]);

  if (error) return <div className="alert err">{error}</div>;
  if (!facility) return <p className="empty">Loading facility...</p>;

  const undrawn = Math.max(0, facility.committed_amount - facility.drawn_balance);
  const utilisation = limit > 0 && exposure ? exposure.total / limit : 0;
  const accruedFee = Math.round((undrawn * FEE_RATE * 30) / 365);

  return (
    <>
      <header>
        <h2>Facility {facility.id}</h2>
        <p className="sub">
          M2 Exposure &amp; Limits &mdash; {facility.facility_type} &middot;{' '}
          <Link to={`/facilities/${facility.id}/covenants`}>Covenants</Link> &middot;{' '}
          <Link to={`/facilities/${facility.id}/memo`}>Credit memo</Link>
        </p>
      </header>

      {facility.drawdown_suspended === 1 && (
        <div className="alert err" data-t="drawdown-suspended">
          Drawdown suspended following a severe covenant breach. Repayments are still accepted.
        </div>
      )}

      <div className="panel">
        <dl className="kv">
          <dt>Committed amount</dt>
          <dd data-t="committed-amount">
            {facility.currency} {facility.committed_amount.toLocaleString()}
          </dd>

          <dt>Drawn balance</dt>
          <dd data-t="drawn-balance">
            {facility.currency} {facility.drawn_balance.toLocaleString()}
          </dd>

          <dt>Undrawn committed</dt>
          <dd>{facility.currency} {undrawn.toLocaleString()}</dd>

          <dt>Group utilisation</dt>
          <dd data-t="group-utilisation">
            <span className={`badge ${utilisation >= 1 ? 'err' : utilisation >= 0.9 ? 'warn' : 'ok'}`}>
              {(utilisation * 100).toFixed(1)}%
            </span>
            {exposure && (
              <span className="muted" style={{ marginLeft: 8 }}>
                {exposure.total.toLocaleString()} of {limit.toLocaleString()} (group {exposure.group_id})
              </span>
            )}
          </dd>

          <dt>Accrued commitment fee (30d)</dt>
          <dd data-t="accrued-commitment-fee">
            {undrawn === 0 ? '0 (fully drawn)' : `${facility.currency} ${accruedFee.toLocaleString()}`}
          </dd>

          <dt>State</dt>
          <dd><span className="badge">{facility.state}</span></dd>
        </dl>

        {exposure && exposure.warnings.length > 0 && (
          <div className="alert warn" style={{ marginTop: 12 }}>
            {exposure.warnings.join('; ')}
          </div>
        )}

        <div className="row" style={{ marginTop: 16 }}>
          <button
            onClick={() => setDialogOpen(true)}
            disabled={facility.state !== 'Active' || facility.drawdown_suspended === 1}
          >
            Request drawdown
          </button>
        </div>
      </div>

      {dialogOpen && (
        <DrawdownDialog
          facilityId={facility.id}
          currentExposure={exposure?.total ?? 0}
          effectiveLimit={limit}
          onClose={() => setDialogOpen(false)}
          onCompleted={load}
        />
      )}
    </>
  );
}
