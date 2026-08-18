/** App chrome: role-aware navigation plus the notification list (M7-02, M7-06). */
import type { ReactNode } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { ROLE_MENU, useAuth } from './auth';
import NotificationList from '../components/admin/NotificationList';

const LABELS: Record<string, string> = {
  '/customers': 'Customers',
  '/facilities': 'Facilities',
  '/approvals': 'Approval queue',
  '/monitoring/watchlist': 'Watchlist',
  '/dashboard': 'Dashboard',
  '/reports/portfolio-exposure': 'Reports',
  '/admin/users': 'Admin: users',
  '/onboarding/APP-1': 'Onboarding',
};

export function Shell({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  // Menu entries are filtered by ACTIVE role; the server still enforces every call.
  const entries = user ? (ROLE_MENU[user.active_role] ?? []) : [];

  return (
    <div className="shell">
      <aside className="sidebar">
        <h1>Meridian</h1>
        <p className="who">
          {user?.username}
          <br />
          {user?.active_role}
        </p>
        <nav>
          {entries.map((path) => (
            <NavLink key={path} to={path} className={({ isActive }) => (isActive ? 'active' : '')}>
              {LABELS[path] ?? path}
            </NavLink>
          ))}
          <a
            href="#logout"
            onClick={(event) => {
              event.preventDefault();
              logout();
              navigate('/login');
            }}
          >
            Sign out
          </a>
        </nav>
      </aside>
      <main className="main">
        <NotificationList />
        {children}
      </main>
    </div>
  );
}
