import { lazy, Suspense } from 'react';
import { createBrowserRouter, RouterProvider, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './contexts/AuthProvider';
import { ProtectedRoute } from './components/ProtectedRoute';
import { ColorSchemeSync } from './components/ColorSchemeSync';
import { RouteErrorBoundary } from './components/ErrorBoundary';
import { LoginPage } from './pages/LoginPage';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { HomePage } from './pages/HomePage';
import { TeamPage } from './pages/TeamPage';
import { ProjectPage } from './pages/project/ProjectPage';
import { UsersPage } from './pages/UsersPage';
import { RetentionPage } from './pages/RetentionPage';
import { OrgAuditPage } from './pages/OrgAuditPage';
import { SsoSettingsPage } from './pages/SsoSettingsPage';
import { AccessTokensPage } from './pages/AccessTokensPage';
import { SettingsPage } from './pages/SettingsPage';
import { BlockGroupBuilderPage, ReusableBlockBuilderPage, SchemaBuilderPage, SectionBuilderPage } from './pages/schema/SchemaBuilderPage';
import { TaxonomyEditorPage } from './pages/taxonomies/TaxonomyEditorPage';
import { EntryEditorPage } from './pages/entries/EntryEditorPage';
import { TemplateEditorPage } from './pages/templates/TemplateEditorPage';
import { Loading } from './components/ui';

// The help site carries all the articles, so it loads only when opened.
const HelpPage = lazy(() => import('./pages/help/HelpPage'));

function AppRoutes() {
  return (
    <>
      {/* A page that fails to render shows an error instead of a blank page. */}
      <RouteErrorBoundary>
      <AuthProvider>
        <ColorSchemeSync />
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/" element={<ProtectedRoute><HomePage /></ProtectedRoute>} />
          <Route path="/teams/:teamId" element={<ProtectedRoute><TeamPage /></ProtectedRoute>} />
          <Route path="/teams/:teamId/sections/:uid" element={<ProtectedRoute><SectionBuilderPage /></ProtectedRoute>} />
          <Route path="/projects/:projectId" element={<ProtectedRoute><ProjectPage /></ProtectedRoute>} />
          <Route path="/projects/:projectId/content-types/:uid" element={<ProtectedRoute><SchemaBuilderPage kind="content-type" /></ProtectedRoute>} />
          <Route path="/projects/:projectId/global-fields/:uid" element={<ProtectedRoute><SchemaBuilderPage kind="global-field" /></ProtectedRoute>} />
          <Route path="/projects/:projectId/reusable-blocks/:uid" element={<ProtectedRoute><ReusableBlockBuilderPage /></ProtectedRoute>} />
          <Route path="/projects/:projectId/block-groups/:uid" element={<ProtectedRoute><BlockGroupBuilderPage /></ProtectedRoute>} />
          <Route path="/projects/:projectId/taxonomies/:uid" element={<ProtectedRoute><TaxonomyEditorPage /></ProtectedRoute>} />
          <Route path="/projects/:projectId/entries/:entryId" element={<ProtectedRoute><EntryEditorPage /></ProtectedRoute>} />
          <Route path="/projects/:projectId/templates/:templateId" element={<ProtectedRoute><TemplateEditorPage /></ProtectedRoute>} />
          <Route path="/account/settings" element={<ProtectedRoute><SettingsPage /></ProtectedRoute>} />
          <Route path="/account/tokens" element={<ProtectedRoute><AccessTokensPage /></ProtectedRoute>} />
          <Route path="/admin/users" element={<ProtectedRoute requireOrgAdmin><UsersPage /></ProtectedRoute>} />
          <Route path="/admin/retention" element={<ProtectedRoute requireOrgAdmin><RetentionPage /></ProtectedRoute>} />
          <Route path="/admin/audit" element={<ProtectedRoute requireOrgAdmin><OrgAuditPage /></ProtectedRoute>} />
          <Route path="/admin/sso" element={<ProtectedRoute requireOrgAdmin><SsoSettingsPage /></ProtectedRoute>} />
          {/* No sign-in needed: it's how-to help, and it opens in its own tab. */}
          <Route path="/help/*" element={<Suspense fallback={<Loading />}><HelpPage /></Suspense>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
      </RouteErrorBoundary>
    </>
  );
}

// A data router, so pages can ask before in-app links leave unsaved changes (useBlocker);
// the routes themselves stay declared in AppRoutes.
const router = createBrowserRouter([{ path: '*', element: <AppRoutes /> }]);

function App() {
  return <RouterProvider router={router} />;
}

export default App;
