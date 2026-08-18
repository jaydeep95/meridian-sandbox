/** SPA entry point. Routes mirror the routes declared in content/surfaces.py. */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './web/auth';
import { Shell } from './web/Shell';
import './web/styles.css';

import LoginPage from './pages/admin/LoginPage';
import UserAdminPage from './pages/admin/UserAdminPage';
import CustomerListPage from './pages/customer/CustomerListPage';
import CustomerDetailPage from './pages/customer/CustomerDetailPage';
import FacilityListPage from './pages/facility/FacilityListPage';
import FacilityDetailPage from './pages/facility/FacilityDetailPage';
import DocumentLibraryPage from './pages/document/DocumentLibraryPage';
import CreditMemoPage from './pages/document/CreditMemoPage';
import OnboardingWizardPage from './pages/workflow/OnboardingWizardPage';
import ApprovalQueuePage from './pages/workflow/ApprovalQueuePage';
import CovenantTestPage from './pages/covenant/CovenantTestPage';
import WatchlistPage from './pages/covenant/WatchlistPage';
import PortfolioDashboardPage from './pages/report/PortfolioDashboardPage';
import ReportRunnerPage from './pages/report/ReportRunnerPage';

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  return <Shell>{children}</Shell>;
}

function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/" element={<Navigate to="/customers" replace />} />
      <Route path="/customers" element={<RequireAuth><CustomerListPage /></RequireAuth>} />
      <Route path="/customers/:id" element={<RequireAuth><CustomerDetailPage /></RequireAuth>} />
      <Route path="/customers/:id/documents" element={<RequireAuth><DocumentLibraryPage /></RequireAuth>} />
      <Route path="/facilities" element={<RequireAuth><FacilityListPage /></RequireAuth>} />
      <Route path="/facilities/:id" element={<RequireAuth><FacilityDetailPage /></RequireAuth>} />
      <Route path="/facilities/:id/memo" element={<RequireAuth><CreditMemoPage /></RequireAuth>} />
      <Route path="/facilities/:id/covenants" element={<RequireAuth><CovenantTestPage /></RequireAuth>} />
      <Route path="/onboarding/:applicationId" element={<RequireAuth><OnboardingWizardPage /></RequireAuth>} />
      <Route path="/approvals" element={<RequireAuth><ApprovalQueuePage /></RequireAuth>} />
      <Route path="/monitoring/watchlist" element={<RequireAuth><WatchlistPage /></RequireAuth>} />
      <Route path="/dashboard" element={<RequireAuth><PortfolioDashboardPage /></RequireAuth>} />
      <Route path="/reports/:reportKey" element={<RequireAuth><ReportRunnerPage /></RequireAuth>} />
      <Route path="/admin/users" element={<RequireAuth><UserAdminPage /></RequireAuth>} />
      <Route path="*" element={<Navigate to="/customers" replace />} />
    </Routes>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <App />
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
);
