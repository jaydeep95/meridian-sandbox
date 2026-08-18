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

  const load = useCallback(() => {
    get<{ covenants: CovenantRow[] }>(`/api/facilities/${id}/covenants`)
      .then((r) => setCovenants(r.covenants))
      .catch((caught) => setError(caught instanceof ApiError ? caught.message : String(caught)));
  }, [id]);

  useEffect(load, [load]);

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
        <h2>Covenant tests &mdash; {id}</h2>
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
