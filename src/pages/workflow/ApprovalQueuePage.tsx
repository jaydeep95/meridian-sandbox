/**
 * M4-03 approval queue: permission-gated actions, SLA ageing, and the
 * authority-blocked reason shown against items above the user's delegated limit.
 */
import { useCallback, useEffect, useState } from 'react';
import { get, post, ApiError } from '../../web/api';
import { useAuth } from '../../web/auth';
import RejectReasonDialog from '../../components/workflow/RejectReasonDialog';
import { DUAL_APPROVAL_THRESHOLD } from '../../rules/DualApprovalRule';

interface QueueItem {
  id: string;
  borrower_id: string;
  facility_id: string | null;
  stage: string;
  status: string;
  submitted_at: string | null;
}

/** SLA target for an approval decision, in hours. */
const SLA_HOURS = 48;

export default function ApprovalQueuePage() {
  const { user } = useAuth();
  const [items, setItems] = useState<QueueItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);

  const load = useCallback(() => {
    get<{ items: QueueItem[] }>('/api/approvals')
      .then((r) => setItems(r.items))
      .catch((caught) => setError(caught instanceof ApiError ? caught.message : String(caught)));
  }, []);

  useEffect(load, [load]);

  async function decide(id: string, decision: 'Approve' | 'Reject', reasonCode?: string, comment?: string) {
    setError(null);
    setNotice(null);
    try {
      const result = await post<{ awaiting_second_approval: boolean }>(
        `/api/approvals/${id}/decision`,
        { decision, reason_code: reasonCode, comment },
      );
      setNotice(
        result.awaiting_second_approval
          ? `${id} recorded. A second, distinct approver is still required.`
          : `${id} ${decision === 'Approve' ? 'approved' : 'rejected'}.`,
      );
      load();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : String(caught));
    }
  }

  const canDecide = user?.active_role === 'Underwriter' || user?.active_role === 'RiskOfficer';

  function slaHoursElapsed(submittedAt: string | null): number {
    if (!submittedAt) return 0;
    return Math.floor((Date.now() - Date.parse(submittedAt)) / 3_600_000);
  }

  return (
    <>
      <header>
        <h2>Approval queue</h2>
        <p className="sub">
          M4 Workflow &amp; Approvals &mdash; dual approval at or above{' '}
          <span data-t="dual-approval-threshold">
            {DUAL_APPROVAL_THRESHOLD.toLocaleString()}
          </span>
        </p>
      </header>

      {error && <div className="alert err">{error}</div>}
      {notice && <div className="alert ok">{notice}</div>}

      <div className="panel">
        {items.length === 0 ? (
          <p className="empty">Nothing awaiting your decision.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Application</th>
                <th>Borrower</th>
                <th>Facility</th>
                <th>Age / SLA</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const elapsed = slaHoursElapsed(item.submitted_at);
                const overdue = elapsed > SLA_HOURS;
                return (
                  <tr key={item.id} data-t="approval-row">
                    <td>{item.id}</td>
                    <td>{item.borrower_id}</td>
                    <td>{item.facility_id ?? '-'}</td>
                    <td>
                      <span
                        data-t="sla-indicator"
                        className={`badge ${overdue ? 'err' : 'ok'}`}
                      >
                        {elapsed}h {overdue ? '(overdue)' : `of ${SLA_HOURS}h`}
                      </span>
                    </td>
                    <td>
                      {canDecide ? (
                        <div className="row">
                          <button data-t="approve-action" onClick={() => decide(item.id, 'Approve')}>
                            Approve
                          </button>
                          <button
                            className="danger"
                            data-t="reject-action"
                            onClick={() => setRejecting(item.id)}
                          >
                            Reject
                          </button>
                        </div>
                      ) : (
                        // Visible but disabled, with the reason shown (M4-03/M4-05).
                        <span className="badge warn" data-t="authority-blocked-reason">
                          Your active role ({user?.active_role}) holds no approval authority
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {rejecting && (
        <RejectReasonDialog
          applicationId={rejecting}
          onClose={() => setRejecting(null)}
          onReject={(reasonCode, comment) => decide(rejecting, 'Reject', reasonCode, comment)}
        />
      )}
    </>
  );
}
