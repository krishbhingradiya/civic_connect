import React, { Suspense, lazy } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { useAuth } from './context/AuthContext';

// Layouts & Primary Landing Page (Eager for instant first paint)
import CitizenLayout from './components/layout/CitizenLayout';
import AdminLayout from './components/layout/AdminLayout';
import MunicipalityAdminLayout from './components/layout/MunicipalityAdminLayout';
import FieldWorkerLayout from './components/layout/FieldWorkerLayout';
import HomePage from './pages/citizen/HomePage';

// Lazy-Loaded Citizen Pages
const ReportPage = lazy(() => import('./pages/citizen/ReportPage'));
const TrackReportPage = lazy(() => import('./pages/citizen/TrackReportPage'));
const MyReportsPage = lazy(() => import('./pages/citizen/MyReportsPage'));
const IssueDetailPage = lazy(() => import('./pages/citizen/IssueDetailPage'));
const MapPage = lazy(() => import('./pages/citizen/MapPage'));
const ProfilePage = lazy(() => import('./pages/citizen/ProfilePage'));

// Lazy-Loaded Auth & System Notice Pages
const LoginPage = lazy(() => import('./pages/auth/LoginPage'));
const RegisterPage = lazy(() => import('./pages/auth/RegisterPage'));
const PortalDeprecatedNotice = lazy(() => import('./pages/common/PortalDeprecatedNotice'));

// Lazy-Loaded Admin Pages
const DashboardPage = lazy(() => import('./pages/admin/DashboardPage'));
const IssuesPage = lazy(() => import('./pages/admin/IssuesPage'));
const IssueDetailAdminPage = lazy(() => import('./pages/admin/IssueDetailAdminPage'));
const LiveMapPage = lazy(() => import('./pages/admin/LiveMapPage'));
const DepartmentsPage = lazy(() => import('./pages/admin/DepartmentsPage'));
const OfficersPage = lazy(() => import('./pages/admin/OfficersPage'));
const AnalyticsPage = lazy(() => import('./pages/admin/AnalyticsPage'));
const CredentialManagementPage = lazy(() => import('./pages/admin/CredentialManagementPage'));

// Lazy-Loaded Municipality Admin Pages
const MunicipalityDashboardPage = lazy(() => import('./pages/municipality/MunicipalityDashboardPage'));
const MunicipalityChallengesPage = lazy(() => import('./pages/municipality/MunicipalityChallengesPage'));
const MunicipalityMapPage = lazy(() => import('./pages/municipality/MunicipalityMapPage'));
const MunicipalityProjectsPage = lazy(() => import('./pages/municipality/MunicipalityProjectsPage'));
const MunicipalityAnalyticsPage = lazy(() => import('./pages/municipality/MunicipalityAnalyticsPage'));
const MunicipalityReportsPage = lazy(() => import('./pages/municipality/MunicipalityReportsPage'));
const MunicipalityProfilePage = lazy(() => import('./pages/municipality/MunicipalityProfilePage'));

// Lazy-Loaded Government Field Worker Pages
const FieldWorkerDashboardPage = lazy(() => import('./pages/fieldWorker/FieldWorkerDashboardPage'));
const FieldWorkerChallengesPage = lazy(() => import('./pages/fieldWorker/FieldWorkerChallengesPage'));
const FieldWorkerChallengeDetailPage = lazy(() => import('./pages/fieldWorker/FieldWorkerChallengeDetailPage'));
const FieldWorkerVerificationPage = lazy(() => import('./pages/fieldWorker/FieldWorkerVerificationPage'));
const FieldWorkerBeforeAfterPage = lazy(() => import('./pages/fieldWorker/FieldWorkerBeforeAfterPage'));
const FieldWorkerProjectsPage = lazy(() => import('./pages/fieldWorker/FieldWorkerProjectsPage'));
const FieldWorkerProjectDetailPage = lazy(() => import('./pages/fieldWorker/FieldWorkerProjectDetailPage'));
const FieldWorkerMapPage = lazy(() => import('./pages/fieldWorker/FieldWorkerMapPage'));
const FieldWorkerReportsPage = lazy(() => import('./pages/fieldWorker/FieldWorkerReportsPage'));
const FieldWorkerActivityPage = lazy(() => import('./pages/fieldWorker/FieldWorkerActivityPage'));
const FieldWorkerProfilePage = lazy(() => import('./pages/fieldWorker/FieldWorkerProfilePage'));

function RouteLoader() {
  return (
    <div className="min-h-[50vh] flex flex-col items-center justify-center gap-2 text-xs text-slate-500 py-16">
      <div className="w-6 h-6 border-2 border-blue-900 border-t-transparent rounded-full animate-spin" />
      <span className="font-semibold">Loading portal view...</span>
    </div>
  );
}

function ProtectedRoute({ children, allowedRoles }: { children: React.ReactNode; allowedRoles?: string[] }) {
  const { user, isAuthenticated, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-xs text-slate-500">
        Loading session...
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  if (allowedRoles && user && !allowedRoles.includes(user.role)) {
    return <Navigate to="/" replace />;
  }

  return <>{children}</>;
}

export default function App() {
  return (
    <Suspense fallback={<RouteLoader />}>
      <Routes>
      {/* Citizen & Public Portal Routes */}
      <Route element={<CitizenLayout />}>
        <Route path="/" element={<HomePage />} />
        <Route path="/report" element={<ReportPage />} />
        <Route path="/track" element={<TrackReportPage />} />
        <Route path="/issues/:id" element={<IssueDetailPage />} />
        <Route path="/map" element={<MapPage />} />
        
        {/* Protected Citizen Routes */}
        <Route
          path="/my-reports"
          element={
            <ProtectedRoute>
              <MyReportsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/profile"
          element={
            <ProtectedRoute>
              <ProfilePage />
            </ProtectedRoute>
          }
        />
      </Route>

      {/* Standalone Auth Pages */}
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />

      {/* Municipal Operations Center (Staff / Admin) */}
      <Route
        path="/admin"
        element={
          <ProtectedRoute
            allowedRoles={[
              'field_officer',
              'department_officer',
              'municipal_admin',
              'super_admin',
            ]}
          >
            <AdminLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<DashboardPage />} />
        <Route path="issues" element={<IssuesPage />} />
        <Route path="issues/:id" element={<IssueDetailAdminPage />} />
        <Route path="map" element={<LiveMapPage />} />
        <Route path="departments" element={<DepartmentsPage />} />
        <Route path="officers" element={<OfficersPage />} />
        <Route
          path="credentials"
          element={
            <ProtectedRoute allowedRoles={['super_admin']}>
              <CredentialManagementPage />
            </ProtectedRoute>
          }
        />
        <Route path="analytics" element={<AnalyticsPage />} />
      </Route>

      {/* Government Super Admin Alias Route */}
      <Route path="/government/credentials" element={<Navigate to="/admin/credentials" replace />} />

      {/* Explicit Retirement Notice for Deprecated University & Industry Portals */}
      <Route path="/portal-deprecated" element={<PortalDeprecatedNotice />} />
      <Route path="/university/*" element={<PortalDeprecatedNotice />} />
      <Route path="/university" element={<PortalDeprecatedNotice />} />
      <Route path="/faculty/*" element={<PortalDeprecatedNotice />} />
      <Route path="/faculty" element={<PortalDeprecatedNotice />} />
      <Route path="/industry-admin/*" element={<PortalDeprecatedNotice />} />
      <Route path="/industry-admin" element={<PortalDeprecatedNotice />} />
      <Route path="/industry/*" element={<PortalDeprecatedNotice />} />
      <Route path="/industry" element={<PortalDeprecatedNotice />} />
      <Route path="/student-lead/*" element={<PortalDeprecatedNotice />} />
      <Route path="/student-lead" element={<PortalDeprecatedNotice />} />
      <Route path="/csr/*" element={<PortalDeprecatedNotice />} />
      <Route path="/csr" element={<PortalDeprecatedNotice />} />
      <Route path="/corporate-partner/*" element={<PortalDeprecatedNotice />} />
      <Route path="/corporate-partner" element={<PortalDeprecatedNotice />} />

      {/* Municipality Admin Portal (Strictly Municipal Admin & Super Admin) */}
      <Route
        path="/municipality-admin"
        element={
          <ProtectedRoute allowedRoles={['municipal_admin', 'super_admin']}>
            <MunicipalityAdminLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="dashboard" replace />} />
        <Route path="dashboard" element={<MunicipalityDashboardPage />} />
        <Route path="challenges" element={<MunicipalityChallengesPage />} />
        <Route path="map" element={<MunicipalityMapPage />} />
        <Route path="universities" element={<PortalDeprecatedNotice />} />
        <Route path="industry" element={<PortalDeprecatedNotice />} />
        <Route path="projects" element={<MunicipalityProjectsPage />} />
        <Route path="analytics" element={<MunicipalityAnalyticsPage />} />
        <Route path="reports" element={<MunicipalityReportsPage />} />
        <Route path="profile" element={<MunicipalityProfilePage />} />
      </Route>

      {/* Government Field Worker Portal (Strictly Field Worker, Field Officer & Super Admin) */}
      <Route
        path="/field-worker"
        element={
          <ProtectedRoute allowedRoles={['field_worker', 'field_officer', 'super_admin']}>
            <FieldWorkerLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="dashboard" replace />} />
        <Route path="dashboard" element={<FieldWorkerDashboardPage />} />
        <Route path="challenges" element={<FieldWorkerChallengesPage />} />
        <Route path="challenges/:id" element={<FieldWorkerChallengeDetailPage />} />
        <Route path="verification" element={<FieldWorkerVerificationPage />} />
        <Route path="verification/:id" element={<FieldWorkerVerificationPage />} />
        <Route path="before-after" element={<FieldWorkerBeforeAfterPage />} />
        <Route path="projects" element={<FieldWorkerProjectsPage />} />
        <Route path="projects/:id" element={<FieldWorkerProjectDetailPage />} />
        <Route path="map" element={<FieldWorkerMapPage />} />
        <Route path="reports" element={<FieldWorkerReportsPage />} />
        <Route path="reports/:id" element={<FieldWorkerReportsPage />} />
        <Route path="activity" element={<FieldWorkerActivityPage />} />
        <Route path="profile" element={<FieldWorkerProfilePage />} />
      </Route>

      {/* Fallback */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </Suspense>
  );
}
