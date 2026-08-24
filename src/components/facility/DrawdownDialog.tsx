/**
 * M2-05 / PBI-014 drawdown dialog.
 *
 * Live projected utilisation updates as the amount is edited, submission is
 * disabled above 100%, and a server-side breach renders the breach message.
 * Client-side validation passing is never sufficient -- the server re-validates.
 */
import { useState } from 'react';
import { post, ApiError } from '../../web/api';

interface Props {
  facilityId: string;
  currentExposure: number;
  effectiveLimit: number;
  onClose: () => void;
  onCompleted: () => void;
}

export default function DrawdownDialog({
  facilityId,
  currentExposure,
  effectiveLimit,
  onClose,
  onCompleted,
}: Props) {
  const [amount, setAmount] = useState('');
  const [breach, setBreach] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const requested = Number(amount) || 0;
  // Limit check is inclusive of the requested amount (PBI-014 business rule).
  const projected = effectiveLimit > 0 ? (currentExposure + requested) / effectiveLimit : 0;
  // R1.3: landing on exactly 100% is permitted. Only a drawdown that takes the
  // group ABOVE its approved limit is a breach. Mirrors GroupLimitRule.
  const wouldBreach = projected > 1;

  async function confirm() {
    setBusy(true);
    setBreach(null);
    try {
      await post(`/api/facilities/${facilityId}/drawdown`, { amount: requested });
      onCompleted();
      onClose();
    } catch (caught) {
      setBreach(caught instanceof ApiError ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Request drawdown &mdash; {facilityId}</h3>

        <div className="field">
          <label htmlFor="drawdown-amount">Amount</label>
          <input
            id="drawdown-amount"
            data-t="drawdown-amount"
            type="number"
            style={{ width: '100%' }}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="e.g. 1000000"
          />
        </div>

        <p>
          Projected group utilisation:{' '}
          <span
            data-t="projected-utilisation"
            className={`badge ${wouldBreach ? 'err' : projected >= 0.9 ? 'warn' : 'ok'}`}
          >
            {(projected * 100).toFixed(1)}%
          </span>
        </p>

        {wouldBreach && requested > 0 && (
          <div className="alert err">
            This drawdown would reach or exceed 100% of the approved group limit.
          </div>
        )}

        {breach && (
          <div className="alert err" data-t="breach-message">
            {breach}
          </div>
        )}

        <div className="row" style={{ marginTop: 12 }}>
          <button
            data-t="drawdown-confirm"
            disabled={busy || requested <= 0 || wouldBreach}
            onClick={confirm}
          >
            {busy ? 'Submitting...' : 'Confirm drawdown'}
          </button>
          <button className="secondary" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
