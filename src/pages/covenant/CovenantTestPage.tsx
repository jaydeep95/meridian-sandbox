/** M5-02 / M5-06 covenant test entry with headroom and breach highlighting. */
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { get, post, ApiError } from '../../web/api';
import CovenantGrid from '../../components/covenant/CovenantGrid';
import type { CovenantRow } from '../../components/covenant/CovenantGrid';

export default function CovenantTestPage() {
  const { id } = useParams();
  const [covenants, setCovenants] = useState<CovenantRow[]>([]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [period, setPeriod] = useState('2026-Q1');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // PBI-057: defining a covenant. The service and its audit entry already
  // existed; there was no way in from a screen, which is why every acceptance
  // criterion about DEFINING one read as unimplemented.
  const [draft, setDraft] = useState({
    covenant_type: '', operator: '', threshold: '', frequency: '',
  });
  const [defineError, setDefineError] = useState<string | null>(null);

  // PBI-057-AC1 precondition: covenants may only be defined on a facility in a
  // definable state. The server enforces it; the screen now states it, so a
  // refusal is explicable before you trigger it rather than only after.
  const [facilityState, setFacilityState] = useState<string | null>(null);
  const [definable, setDefinable] = useState(true);

  const load = useCallback(() => {
    get<{ covenants: CovenantRow[]; facility_state: string | null; definable: boolean }>(
      `/api/facilities/${id}/covenants`,
    )
      .then((r) => {
        setCovenants(r.covenants);
        setFacilityState(r.facility_state);
        setDefinable(r.definable);
      })
      .catch((caught) => setError(caught instanceof ApiError ? caught.message : String(caught)));
  }, [id]);

  useEffect(load, [load]);

  async function define() {
    setDefineError(null);
    setNotice(null);
    try {
      // The server validates; the form does not pre-empt it. Duplicating the
      // rule here would let the two drift, and the rule belongs to the domain.
      const created = await post<{ id: string; covenant_type: string }>(
        `/api/facilities/${id}/covenants`,
        {
          covenant_type: draft.covenant_type,
          operator: draft.operator || undefined,
          threshold: draft.threshold,
          frequency: draft.frequency || undefined,
        },
      );
      setNotice(`Covenant ${created.id} defined on ${id}.`);
      setDraft({ covenant_type: '', operator: '', threshold: '', frequency: '' });
      load();
    } catch (caught) {
      setDefineError(caught instanceof ApiError ? caught.message : String(caught));
    }
  }

  async function save() {
    setError(null);
    setNotice(null);
    const entries = Object.entries(values).filter(([, value]) => value !== '');
    if (entries.length === 0) {
      setError('Enter at least one result before saving.');
      return;
    }
    try {
      const results = [];
      for (const [covenantId, value] of entries) {
        const result = await post<{ breachId: string | null; test: { outcome: string } }>(
          `/api/covenants/${covenantId}/tests`,
          { period, result_value: Number(value) },
        );
        results.push(result);
      }
      const breaches = results.filter((r) => r.breachId !== null).length;
      setNotice(
        breaches > 0
          ? `${entries.length} result(s) recorded. ${breaches} breach(es) raised; drawdown may be suspended.`
          : `${entries.length} result(s) recorded. No breaches.`,
      );
      setValues({});
      load();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : String(caught));
    }
  }

  return (
    <>
      <header>
        <h2>
          Covenant tests &mdash; {id}{' '}
          {facilityState && (
            <span
              data-t="facility-state"
              className={`badge ${definable ? 'ok' : 'err'}`}
            >
              {facilityState}
            </span>
          )}
        </h2>
        <p className="sub">
          M5 Covenants &amp; Monitoring &mdash; a severe breach suspends drawdown (WF-COVENANT-BREACH)
        </p>
      </header>

      {error && <div className="alert err">{error}</div>}
      {notice && <div className="alert ok">{notice}</div>}

      <div className="panel">
        <div className="row" style={{ marginBottom: 12 }}>
          <div>
            <label htmlFor="period">Test period</label>
            <select id="period" value={period} onChange={(e) => setPeriod(e.target.value)}>
              {['2026-Q1', '2026-Q2', '2026-Q3', '2026-Q4'].map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </div>
        </div>

        <fieldset className="panel" data-t="covenant-definition-form">
          <legend>Define a covenant</legend>
          {/* The server is still the authority -- this only says in advance what
              it will say on submit, rather than duplicating the rule. */}
          {!definable && facilityState && (
            <div className="alert err" data-t="covenant-define-blocked">
              A covenant cannot be defined on a facility in state {facilityState}.
            </div>
          )}
          {defineError && <div className="alert err" data-t="covenant-error">{defineError}</div>}
          <div className="row">
            <div>
              <label htmlFor="covenant-type">Covenant type</label>
              <input
                id="covenant-type"
                data-t="covenant-type"
                value={draft.covenant_type}
                placeholder="Debt Service Coverage Ratio"
                onChange={(e) => setDraft({ ...draft, covenant_type: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor="covenant-operator">Operator</label>
              <select
                id="covenant-operator"
                data-t="covenant-operator"
                value={draft.operator}
                onChange={(e) => setDraft({ ...draft, operator: e.target.value })}
              >
                <option value="">—</option>
                <option value="min">min</option>
                <option value="max">max</option>
              </select>
            </div>
            <div>
              <label htmlFor="covenant-threshold-input">Threshold</label>
              <input
                id="covenant-threshold-input"
                data-t="covenant-threshold-input"
                type="number"
                step="0.01"
                value={draft.threshold}
                onChange={(e) => setDraft({ ...draft, threshold: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor="covenant-frequency">Test frequency</label>
              <select
                id="covenant-frequency"
                data-t="covenant-frequency"
                value={draft.frequency}
                onChange={(e) => setDraft({ ...draft, frequency: e.target.value })}
              >
                <option value="">—</option>
                <option value="Quarterly">Quarterly</option>
                <option value="Semi-Annual">Semi-Annual</option>
                <option value="Annual">Annual</option>
              </select>
            </div>
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <button data-t="covenant-definition-save" onClick={define}>Define covenant</button>
          </div>
        </fieldset>

        <CovenantGrid
          covenants={covenants}
          values={values}
          onChange={(covenantId, value) =>
            setValues((current) => ({ ...current, [covenantId]: value }))
          }
        />

        <div className="row" style={{ marginTop: 12 }}>
          <button data-t="covenant-save" onClick={save}>Save results</button>
        </div>
      </div>

      <div className="panel">
        <strong>Headroom</strong>
        <p className="muted">
          Headroom uses confirmed financials and current exposure; a breach position shows negative.
        </p>
        {covenants.map((covenant) => {
          const headroom =
            covenant.latest_result === null
              ? null
              : covenant.operator === 'min'
                ? covenant.latest_result - covenant.threshold
                : covenant.threshold - covenant.latest_result;
          return (
            <div key={covenant.id} style={{ marginBottom: 6 }}>
              {covenant.covenant_type}:{' '}
              <span
                data-t="covenant-headroom"
                className={`badge ${headroom === null ? '' : headroom < 0 ? 'err' : 'ok'}`}
              >
                {headroom === null ? 'unavailable' : headroom.toFixed(2)}
              </span>
            </div>
          );
        })}
      </div>
    </>
  );
}
