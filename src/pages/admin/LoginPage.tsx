/** M7 login and active-role switch. Selectors per content/surfaces.py. */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../web/auth';
import { ApiError } from '../../web/api';

const ROLES = [
  'RelationshipManager', 'CreditAnalyst', 'Underwriter', 'OperationsOfficer',
  'ComplianceOfficer', 'PortfolioManager', 'RiskOfficer', 'Administrator',
];

export default function LoginPage() {
  const { user, login, setActiveRole } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState('u.rm');
  const [password, setPassword] = useState('meridian');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(username, password);
      navigate('/customers');
    } catch (caught) {
      // Generic message by design: it must not reveal whether the user exists.
      setError(caught instanceof ApiError ? caught.message : 'Authentication failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="main" style={{ maxWidth: 420, margin: '80px auto' }}>
      <header>
        <h2>Meridian</h2>
        <p className="sub">Commercial lending platform</p>
      </header>

      <form className="panel" onSubmit={submit}>
        <div className="field">
          <label htmlFor="username">Username</label>
          <input
            id="username"
            data-t="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            style={{ width: '100%' }}
          />
        </div>
        <div className="field">
          <label htmlFor="password">Password</label>
          <input
            id="password"
            type="password"
            data-t="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            style={{ width: '100%' }}
          />
        </div>

        {error && (
          <div className="alert err" data-t="auth-error">
            {error}
          </div>
        )}

        <button type="submit" data-t="login-submit" disabled={busy}>
          {busy ? 'Signing in...' : 'Sign in'}
        </button>
      </form>

      {user && (
        <div className="panel">
          <div className="field">
            <label htmlFor="active-role">Active role</label>
            {/* Permissions derive from the ACTIVE role only, never the union (M7-13). */}
            <select
              id="active-role"
              data-t="active-role-switch"
              value={user.active_role}
              onChange={(e) => { void setActiveRole(e.target.value); }}
            >
              {ROLES.map((role) => (
                <option key={role} value={role}>
                  {role}
                </option>
              ))}
            </select>
          </div>
          <p className="muted">
            Signed in as {user.username}. Switching role re-renders the menu.
          </p>
        </div>
      )}
    </div>
  );
}
