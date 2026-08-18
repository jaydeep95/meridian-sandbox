/**
 * M1 borrower detail: dependent fields (M1-07), debounced autosave (M1-06) and
 * KYC completeness (M1-03). The save-state indicator is the autosave contract:
 * a failed save shows "Unsaved changes" rather than silently discarding the edit.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { get, post, ApiError } from '../../web/api';
import RelatedPartyGraph from '../../components/customer/RelatedPartyGraph';

interface Borrower {
  id: string;
  legal_name: string;
  registration_number: string;
  jurisdiction: string;
  entity_type: string;
  status: string;
  team: string;
  group_id: string | null;
  industry_code: string | null;
  risk_segment: string | null;
  kyc_status: string;
}

interface Party {
  id: string;
  name: string;
  relationship_type: string;
  ownership_pct: number | null;
  kyc_complete_items: number;
  kyc_total_items: number;
  screening_result: string | null;
}

type SaveState = 'idle' | 'saving' | 'saved' | 'unsaved';

const ENTITY_TYPES = ['Corporation', 'Partnership', 'Sole Proprietorship', 'Trust'];
const AUTOSAVE_DELAY_MS = 800;

export default function CustomerDetailPage() {
  const { id } = useParams();
  const [borrower, setBorrower] = useState<Borrower | null>(null);
  const [parties, setParties] = useState<Party[]>([]);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    get<{ borrowers: Borrower[] }>('/api/customers')
      .then((r) => setBorrower(r.borrowers.find((b) => b.id === id) ?? null))
      .catch((caught) => setError(caught instanceof ApiError ? caught.message : String(caught)));
    get<{ parties: Party[] }>(`/api/customers/${id}/parties`)
      .then((r) => setParties(r.parties ?? []))
      .catch(() => setParties([]));
  }, [id]);

  /** Debounced: two rapid edits collapse into a single save with the latest values. */
  const scheduleSave = useCallback((next: Borrower) => {
    if (timer.current) clearTimeout(timer.current);
    setSaveState('unsaved');
    timer.current = setTimeout(async () => {
      setSaveState('saving');
      try {
        await post('/api/customers', next);
        setSaveState('saved');
      } catch {
        // Never discard the edit silently.
        setSaveState('unsaved');
      }
    }, AUTOSAVE_DELAY_MS);
  }, []);

  function update(patch: Partial<Borrower>) {
    setBorrower((current) => {
      if (!current) return current;
      const next = { ...current, ...patch };
      scheduleSave(next);
      return next;
    });
  }

  if (error) return <div className="alert err">{error}</div>;
  if (!borrower) return <p className="empty">Loading borrower...</p>;

  const controlling = parties.filter((p) =>
    ['Parent Company', 'Controlling Shareholder'].includes(p.relationship_type),
  );
  const kycPct =
    controlling.length === 0
      ? 0
      : Math.round(
          (controlling.reduce((sum, p) => sum + p.kyc_complete_items / p.kyc_total_items, 0) /
            controlling.length) *
            100,
        );

  return (
    <>
      <header>
        <h2>{borrower.legal_name}</h2>
        <p className="sub">
          M1 Customer &amp; Party &mdash; {borrower.id} &middot;{' '}
          <Link to={`/customers/${borrower.id}/documents`}>Documents</Link>
        </p>
      </header>

      <div className="panel">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <strong>Borrower details</strong>
          <span
            data-t="save-status"
            className={`badge ${saveState === 'saved' ? 'ok' : saveState === 'unsaved' ? 'warn' : ''}`}
          >
            {saveState === 'saving'
              ? 'Saving...'
              : saveState === 'saved'
                ? 'Saved'
                : saveState === 'unsaved'
                  ? 'Unsaved changes'
                  : 'No changes'}
          </span>
        </div>

        <div className="row" style={{ marginTop: 12 }}>
          <div className="field" style={{ flex: '1 1 260px' }}>
            <label htmlFor="legal-name">Legal entity name</label>
            <input
              id="legal-name"
              data-t="legal-entity-name"
              style={{ width: '100%' }}
              value={borrower.legal_name}
              onChange={(e) => update({ legal_name: e.target.value })}
            />
          </div>
          <div className="field" style={{ flex: '1 1 180px' }}>
            <label htmlFor="registration">Registration number</label>
            <input
              id="registration"
              data-t="registration-number"
              style={{ width: '100%' }}
              value={borrower.registration_number}
              onChange={(e) => update({ registration_number: e.target.value })}
            />
          </div>
          <div className="field" style={{ flex: '1 1 180px' }}>
            <label htmlFor="entity-type">Entity type</label>
            <select
              id="entity-type"
              data-t="entity-type"
              style={{ width: '100%' }}
              value={borrower.entity_type}
              onChange={(e) => update({ entity_type: e.target.value })}
            >
              {ENTITY_TYPES.map((type) => (
                <option key={type} value={type}>{type}</option>
              ))}
            </select>
          </div>
        </div>

        {/* Field visibility is entity-type driven, not role driven (M1-07). */}
        {borrower.entity_type === 'Trust' && (
          <div className="row">
            <div className="field" style={{ flex: '1 1 240px' }}>
              <label htmlFor="trustee">Trustee</label>
              <input id="trustee" style={{ width: '100%' }} placeholder="Trustee name" />
            </div>
            <div className="field" style={{ flex: '1 1 240px' }}>
              <label htmlFor="beneficiary">Beneficiary</label>
              <input id="beneficiary" style={{ width: '100%' }} placeholder="Beneficiary name" />
            </div>
          </div>
        )}
        {borrower.entity_type === 'Corporation' && (
          <div className="field">
            <label htmlFor="shareholders">Shareholders of record</label>
            <input id="shareholders" style={{ width: '100%' }} placeholder="Shareholder register reference" />
          </div>
        )}
        {borrower.entity_type === 'Partnership' && (
          <div className="alert warn">
            A partnership requires at least one partner entry before the form can be saved complete.
          </div>
        )}
      </div>

      <div className="panel">
        <strong>KYC completeness</strong>
        <div style={{ marginTop: 8 }}>
          <span
            data-t="kyc-completeness"
            className={`badge ${kycPct === 100 ? 'ok' : 'warn'}`}
          >
            {kycPct}% across {controlling.length} controlling part
            {controlling.length === 1 ? 'y' : 'ies'}
          </span>
        </div>
        <p className="muted" style={{ marginBottom: 0 }}>
          A borrower cannot pass onboarding until every controlling party is 100% complete.
        </p>
      </div>

      <div className="panel">
        <strong>Related parties</strong>
        <RelatedPartyGraph borrowerName={borrower.legal_name} parties={parties} />
      </div>
    </>
  );
}
