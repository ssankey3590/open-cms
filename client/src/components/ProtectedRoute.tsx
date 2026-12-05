import { Navigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { PageLoading } from './ui';
import { ChoosePasswordPage } from '../pages/ChoosePasswordPage';

interface Props {
  children: React.ReactNode;
  requireOrgAdmin?: boolean;
}

export function ProtectedRoute({ children, requireOrgAdmin }: Props) {
  const { user, loading } = useAuth();

  if (loading) return <PageLoading />;
  if (!user) return <Navigate to="/login" replace />;
  // A temporary password from an org admin: nothing else works until it's replaced.
  if (user.mustChangePassword) return <ChoosePasswordPage />;
  if (requireOrgAdmin && user.orgRole !== 'org_admin') return <Navigate to="/" replace />;

  return <>{children}</>;
}
