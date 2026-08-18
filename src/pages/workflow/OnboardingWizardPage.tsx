/**
 * M4-01 multi-step onboarding wizard (WF-ONBOARD).
 *
 * Steps unlock strictly in order and each step's gate is owned by its module, so a
 * blocked submission lists the outstanding items the SERVER reported -- navigating
 * straight to the submit step cannot bypass them (M4-07).
 */
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { get, post, ApiError } from '../../web/api';

interface Application {
  id: string;
  borrower_id: string;
  facility_id: string | null;
  stage: string;
  status: string;
}

const STEPS = [
  { key: 'customer', label: '1. Customer', module: 'M1' },
  { key: 'kyc', label: '2. KYC', module: 'M1' },
  { key: 'facility', label: '3. Facility', module: 'M2' },
  { key: 'documents', label: '4. Documents', module: 'M3' },
  { key: 'submit', label: '5. Submit', module: 'M4' },
];

export default function OnboardingWizardPage() {
  const { applicationId } = useParams();
  const [application, setApplication] = useState<Application | null>(null);
  const [step, setStep] = useState(0);
  const [outstanding, setOutstanding] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(() => {
    get<{ application: Application }>(`/api/applications/${applicationId}`)
      .then((r) => setApplication(r.application))
      .catch((caught) => setError(caught instanceof ApiError ? caught.message : String(caught)));
  }, [applicationId]);

  useEffect(load, [load]);

  async function submit() {
    setError(null);
    setNotice(null);
    setOutstanding([]);
    try {
      await post(`/api/applications/${applicationId}/submit`);
      setNotice('Application submitted for approval.');
      load();
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError(caught.message);
        setOutstanding(caught.outstanding ?? []);
      } else {
        setError(String(caught));
      }
    }
  }

  const submitted = application?.status === 'Submitted' || application?.status === 'Approved';

  return (
    <>
      <header>
        <h2>Onboarding &mdash; {applicationId}</h2>
        <p className="sub">
          M4 Workflow &mdash; WF-ONBOARD spans M1 KYC, M2 exposure, M3 documents and M4 approval
        </p>
      </header>

      {error && <div className="alert err">{error}</div>}
      {notice && <div className="alert ok">{notice}</div>}

      <div className="panel">
        <div className="wizard-steps">
          {STEPS.map((definition, index) => (
            <div
              key={definition.key}
              data-t="wizard-step"
              className={index < step ? 'done' : index === step ? 'current' : 'locked'}
            >
              {definition.label}
              <div className="muted" style={{ fontSize: 11 }}>{definition.module}</div>
            </div>
          ))}
        </div>

        {application && (
          <dl className="kv" style={{ marginBottom: 16 }}>
            <dt>Borrower</dt>
            <dd>{application.borrower_id}</dd>
            <dt>Facility</dt>
            <dd>{application.facility_id ?? 'not linked'}</dd>
            <dt>Stage</dt>
            <dd><span className="badge">{application.stage}</span></dd>
            <dt>Status</dt>
            <dd><span className="badge">{application.status}</span></dd>
          </dl>
        )}

        {outstanding.length > 0 && (
          <div className="alert warn" data-t="wizard-outstanding-items">
            <strong>Outstanding before submission:</strong>
            <ul style={{ margin: '6px 0 0 18px' }}>
              {outstanding.map((item) => <li key={item}>{item}</li>)}
            </ul>
          </div>
        )}

        <div className="row">
          <button
            className="secondary"
            disabled={step === 0}
            onClick={() => setStep((s) => Math.max(0, s - 1))}
          >
            Back
          </button>
          <button
            data-t="wizard-next"
            disabled={step >= STEPS.length - 1}
            onClick={() => setStep((s) => Math.min(STEPS.length - 1, s + 1))}
          >
            Next step
          </button>
          <button
            data-t="wizard-submit"
            disabled={step < STEPS.length - 1 || submitted}
            onClick={submit}
          >
            {submitted ? 'Submitted' : 'Submit for approval'}
          </button>
        </div>
      </div>
    </>
  );
}
