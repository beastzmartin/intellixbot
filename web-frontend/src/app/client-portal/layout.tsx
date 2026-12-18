'use client';

import React, { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { PageLoader } from '@/components/loading/PageLoader';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

function ClientPortalBoundary({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { isExternalClientOnly, clientPortalAccess, hasResolvedContext, isLoading } = useWorkspace();

  const canAccessClientPortal =
    isExternalClientOnly || (Array.isArray(clientPortalAccess) && clientPortalAccess.length > 0);

  useEffect(() => {
    if (hasResolvedContext && !isLoading && !canAccessClientPortal) {
      router.replace('/dashboard');
    }
  }, [hasResolvedContext, isLoading, canAccessClientPortal, router]);

  if (!hasResolvedContext || isLoading || !canAccessClientPortal) {
    return <PageLoader variant="fullscreen" label="Opening client portal" />;
  }

  return <>{children}</>;
}

export default function ClientPortalLayout({ children }: { children: React.ReactNode }) {
  return (
    <ProtectedRoute>
      <ClientPortalBoundary>{children}</ClientPortalBoundary>
    </ProtectedRoute>
  );
}
