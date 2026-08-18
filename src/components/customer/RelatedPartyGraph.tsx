/**
 * M1-02 related-party graph. Renders one node per active related party with its
 * relationship label, and an explicit empty state rather than a broken graph.
 */

interface Party {
  id: string;
  name: string;
  relationship_type: string;
  ownership_pct: number | null;
  screening_result: string | null;
}

export default function RelatedPartyGraph({
  borrowerName,
  parties,
}: {
  borrowerName: string;
  parties: Party[];
}) {
  if (parties.length === 0) {
    return (
      <p className="empty" data-t="graph-empty-state">
        No related parties recorded for this borrower.
      </p>
    );
  }

  return (
    <div className="graph" style={{ marginTop: 12 }}>
      <div className="node root" data-t="party-node">
        {borrowerName}
        <div className="muted" style={{ fontSize: 11 }}>borrower</div>
      </div>

      {parties.map((party) => (
        <div key={party.id} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="edge" data-t="party-edge-label">
            &mdash; {party.relationship_type}
            {party.ownership_pct !== null ? ` (${party.ownership_pct}%)` : ''} &rarr;
          </span>
          <div className="node" data-t="party-node">
            {party.name}
            {party.screening_result && (
              <div style={{ marginTop: 4 }}>
                <span
                  className={`badge ${
                    party.screening_result === 'Clear'
                      ? 'ok'
                      : party.screening_result === 'Confirmed Match'
                        ? 'err'
                        : 'warn'
                  }`}
                >
                  {party.screening_result}
                </span>
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
