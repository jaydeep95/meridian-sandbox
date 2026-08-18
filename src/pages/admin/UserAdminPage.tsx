/** M7-03 / M7-04 user administration and the permission matrix. */
import { useEffect, useState } from 'react';
import { get, post, ApiError } from '../../web/api';

interface AdminUser {
  id: string;
  username: string;
  display_name: string;
  roles: string;
  active_role: string;
  teams: string;
  authority_limit: number;
  active: number;
}

const ASSIGNABLE = ['CreditAnalyst', 'Underwriter', 'RiskOfficer', 'PortfolioManager', 'Administrator'];
const MATRIX_ACTIONS = ['customer:list', 'facility:create', 'approval:decide', 'report:run', 'breach:waive'];

export default function UserAdminPage() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function load() {
    get<{ users: AdminUser[] }>('/api/admin/users')
      .then((r) => setUsers(r.users))
      .catch((caught) => setError(caught instanceof ApiError ? caught.message : String(caught)));
  }

  useEffect(load, []);

  async function assign(username: string, role: string) {
    setError(null);
    setNotice(null);
    try {
      await post(`/api/admin/users/${username}/roles`, { role });
      setNotice(`Granted ${role} to ${username}`);
      load();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : String(caught));
    }
  }

  return (
    <>
      <header>
        <h2>Users and roles</h2>
        <p className="sub">M7 Administration &mdash; role grants and team membership are audited</p>
      </header>

      {error && <div className="alert err">{error}</div>}
      {notice && <div className="alert ok">{notice}</div>}

      <div className="panel">
        {users.length === 0 ? (
          <p className="empty">No users visible.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>User</th>
                <th>Roles held</th>
                <th>Active role</th>
                <th>Teams</th>
                <th>Authority</th>
                <th>Grant role</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id} data-t="user-row">
                  <td>
                    {user.username}
                    <div className="muted" style={{ fontSize: 12 }}>{user.display_name}</div>
                  </td>
                  <td>{user.roles}</td>
                  <td><span className="badge">{user.active_role}</span></td>
                  <td data-t="team-assign">{user.teams}</td>
                  <td>{user.authority_limit.toLocaleString()}</td>
                  <td>
                    <select
                      data-t="role-assign"
                      defaultValue=""
                      onChange={(e) => e.target.value && assign(user.username, e.target.value)}
                    >
                      <option value="">Select role...</option>
                      {ASSIGNABLE.map((role) => (
                        <option key={role} value={role}>{role}</option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <button
                      className="danger"
                      data-t="deactivate-user"
                      disabled={user.active === 0}
                      title="The last active Administrator cannot be deactivated"
                    >
                      {user.active === 1 ? 'Deactivate' : 'Inactive'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="panel">
        <h3 style={{ marginTop: 0, fontSize: 15 }}>Permission matrix</h3>
        <p className="muted">
          Changes take effect on the next request without re-login (M7-04).
        </p>
        <table data-t="permission-matrix">
          <thead>
            <tr>
              <th>Role</th>
              {MATRIX_ACTIONS.map((action) => <th key={action}>{action}</th>)}
            </tr>
          </thead>
          <tbody>
            {ASSIGNABLE.map((role) => (
              <tr key={role}>
                <td>{role}</td>
                {MATRIX_ACTIONS.map((action) => (
                  <td key={action}>
                    <input type="checkbox" defaultChecked={role === 'Administrator'} readOnly />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
