import { Navigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { PageLoading } from './ui';

interface Props {
  children: React.ReactNode;
  requireOrgAdmin?: boolean;
}

export function ProtectedRoute({ children, requireOrgAdmin }: Props) {
  const { user, loading } = useAuth();

  if (loading) return <PageLoading />;
  if (!user) return <Navigate to="/login" replace />;
  if (requireOrgAdmin && user.orgRole !== 'org_admin') return <Navigate to="/" replace />;

  return <>{children}</>;
}
