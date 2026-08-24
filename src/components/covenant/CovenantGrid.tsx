/** M5-02 covenant grid rows: threshold, latest status and breach highlighting. */

export interface CovenantRow {
  id: string;
  covenant_type: string;
  operator: 'min' | 'max';
  threshold: number;
  frequency: string;
  version: number;
  latest_result: number | null;
  latest_outcome: 'Pass' | 'Fail' | null;
}

interface Props {
  covenants: CovenantRow[];
  values: Record<string, string>;
  onChange: (covenantId: string, value: string) => void;
}

export default function CovenantGrid({ covenants, values, onChange }: Props) {
  if (covenants.length === 0) {
    return <p className="empty">No covenants defined on this facility.</p>;
  }

  return (
    <table data-t="covenant-grid">
      <thead>
        <tr>
          <th>Covenant</th>
          <th>Threshold</th>
          <th>Version</th>
          <th>Frequency</th>
          <th>Latest result</th>
          <th>Status</th>
          <th>This period</th>
        </tr>
      </thead>
      <tbody>
        {covenants.map((covenant) => {
          const entered = Number(values[covenant.id]);
          const hasEntry = values[covenant.id] !== undefined && values[covenant.id] !== '';
          // Inclusive for minimum covenants, exclusive for maximum (M5-02 boundary).
          const wouldBreach = hasEntry
            ? covenant.operator === 'min'
              ? entered < covenant.threshold
              : entered > covenant.threshold
            : covenant.latest_outcome === 'Fail';

          return (
            <tr
              key={covenant.id}
              data-t="covenant-row"
              className={wouldBreach ? 'breach' : ''}
            >
              <td>{covenant.covenant_type}</td>
              <td data-t="covenant-threshold">
                {covenant.operator === 'min' ? '>=' : '<='} {covenant.threshold}
              </td>
              {/* A covenant is versioned by effective date and amending one is
                  audited against the previous threshold (PBI-057-AC4). Which
                  version a row is showing is part of reading it correctly. */}
              <td data-t="covenant-version">{covenant.version}</td>
              <td>{covenant.frequency}</td>
              <td>{covenant.latest_result ?? <span className="muted">not tested</span>}</td>
              <td data-t="covenant-status-cell">
                {wouldBreach ? (
                  <span className="badge err" data-t="breach-highlight">Breach</span>
                ) : covenant.latest_outcome === 'Pass' ? (
                  <span className="badge ok">Pass</span>
                ) : (
                  <span className="badge">Pending</span>
                )}
              </td>
              <td>
                <input
                  data-t="covenant-result-input"
                  type="number"
                  step="0.01"
                  style={{ width: 110 }}
                  value={values[covenant.id] ?? ''}
                  onChange={(e) => onChange(covenant.id, e.target.value)}
                  placeholder="result"
                />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
