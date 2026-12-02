import React from 'react';
import { MotionConfig } from 'motion/react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './hooks/useAuth';
import { PeriodProvider } from './hooks/usePeriod';
import { DashboardLayout } from './layouts/DashboardLayout';
import { AccountsPage } from './pages/AccountsPage';
import { BillsPage } from './pages/BillsPage';
import { BudgetsPage } from './pages/BudgetsPage';
import { BusinessesPage } from './pages/BusinessesPage';
import { DashboardPage } from './pages/DashboardPage';
import { EmergencyFundPage } from './pages/EmergencyFundPage';
import { FamilyPage } from './pages/FamilyPage';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { InvestmentsPage } from './pages/InvestmentsPage';
import { LoginPage } from './pages/LoginPage';
import { MobileAppPage } from './pages/MobileAppPage';
import { PosAppPage } from './pages/PosAppPage';
import { RegisterPage } from './pages/RegisterPage';
import { ReportsPage } from './pages/ReportsPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { SavingsPage } from './pages/SavingsPage';
import { SettingsPage } from './pages/SettingsPage';
import { TransactionsPage } from './pages/TransactionsPage';
import { ErrorBoundary } from './components/ui/ErrorBoundary';

function LoginRedirectFallback() {
  const { isPosOnly } = useAuth();
  const location = useLocation();
  if (isPosOnly) {
    return <Navigate to="/pos" replace />;
  }
  const isStandalone =
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(display-mode: standalone)').matches ||
      Boolean((window.navigator as { standalone?: boolean }).standalone));
  const fromPath = (location.state as { from?: string } | null)?.from;
  const target = fromPath === '/mobile' || isStandalone ? '/mobile' : fromPath === '/pos' ? '/pos' : '/';
  return <Navigate to={target} replace />;
}

function UnauthenticatedRedirect() {
  const location = useLocation();
  return <Navigate to="/login" state={{ from: location.pathname }} replace />;
}

function AppRoutes() {
  const { user, loading, isPosOnly } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-sm text-slate-500">
        Memuat ruang kerja Family Finance...
      </div>
    );
  }

  if (!user) {
    return (
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="*" element={<UnauthenticatedRedirect />} />
      </Routes>
    );
  }

  if (isPosOnly) {
    return (
      <Routes>
        <Route path="/pos" element={<PosAppPage />} />
        <Route path="*" element={<Navigate to="/pos" replace />} />
      </Routes>
    );
  }

  return (
    <PeriodProvider key={user.id}>
      <Routes>
        <Route path="/login" element={<LoginRedirectFallback />} />
        <Route path="/register" element={<Navigate to="/" replace />} />
        <Route path="/forgot-password" element={<Navigate to="/" replace />} />
        <Route path="/reset-password" element={<Navigate to="/" replace />} />

        <Route path="/mobile" element={<MobileAppPage />} />
        <Route path="/pos" element={<PosAppPage />} />

        <Route element={<DashboardLayout />}>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/transactions" element={<TransactionsPage />} />
          <Route path="/accounts" element={<AccountsPage />} />
          <Route path="/budgets" element={<BudgetsPage />} />
          <Route path="/savings" element={<SavingsPage />} />
          <Route path="/emergency-fund" element={<EmergencyFundPage />} />
          <Route path="/investments" element={<InvestmentsPage />} />
          <Route path="/bills" element={<BillsPage />} />
          <Route path="/businesses" element={<BusinessesPage />} />
          <Route path="/reports" element={<ReportsPage />} />
          <Route path="/family" element={<FamilyPage />} />
          <Route path="/settings" element={<SettingsPage />} />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </PeriodProvider>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <AuthProvider>
        <BrowserRouter>
          <ErrorBoundary>
            <AppRoutes />
          </ErrorBoundary>
        </BrowserRouter>
      </AuthProvider>
    </MotionConfig>
  );
}
