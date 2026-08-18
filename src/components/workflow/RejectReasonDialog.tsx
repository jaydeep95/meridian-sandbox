/** M4-04 rejection dialog. A structured reason code is mandatory; a comment alone is not. */
import { useState } from 'react';

const REASON_CODES = [
  'INSUFFICIENT_FINANCIALS',
  'EXPOSURE_APPETITE',
  'KYC_INCOMPLETE',
  'COLLATERAL_SHORTFALL',
  'POLICY_EXCEPTION',
];

interface Props {
  applicationId: string;
  onClose: () => void;
  onReject: (reasonCode: string, comment: string) => Promise<void>;
}

export default function RejectReasonDialog({ applicationId, onClose, onReject }: Props) {
  const [reasonCode, setReasonCode] = useState('');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Reject {applicationId}</h3>

        <div className="field">
          <label htmlFor="reject-reason">Reason code (required)</label>
          <select
            id="reject-reason"
            data-t="reject-reason-code"
            style={{ width: '100%' }}
            value={reasonCode}
            onChange={(e) => setReasonCode(e.target.value)}
          >
            <option value="">Select a reason...</option>
            {REASON_CODES.map((code) => (
              <option key={code} value={code}>{code}</option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="reject-comment">Comment</label>
          <textarea
            id="reject-comment"
            data-t="reject-comment"
            rows={4}
            style={{ width: '100%' }}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="What must change before resubmission?"
          />
        </div>

        <div className="row">
          <button
            className="danger"
            data-t="reject-confirm"
            disabled={busy || reasonCode === ''}
            onClick={async () => {
              setBusy(true);
              try {
                await onReject(reasonCode, comment);
                onClose();
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? 'Rejecting...' : 'Confirm rejection'}
          </button>
          <button className="secondary" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
