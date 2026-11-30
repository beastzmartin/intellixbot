'use client';

import React, { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { Loader2 } from 'lucide-react';

export function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, isLoading, isAuthenticated } = useAuth();
  const { isExternalClientOnly, isLoading: ctxLoading } = useWorkspace();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (!isLoading) {
      if (!isAuthenticated) {
        if (typeof window !== 'undefined') {
          const fullPath = `${window.location.pathname}${window.location.search}`;
          if (fullPath && fullPath !== '/' && !fullPath.startsWith('/login')) {
            router.push(`/login?redirect=${encodeURIComponent(fullPath)}`);
            return;
          }
        }
        router.push('/login');
      } else if (
        !ctxLoading &&
        isExternalClientOnly &&
        !pathname?.startsWith('/client-portal') &&
        !pathname?.startsWith('/account') &&
        !pathname?.startsWith('/select-workspace') &&
        !pathname?.startsWith('/invitations/')
      ) {
        router.push('/client-portal');
      } else if (
        user &&
        !user.onboardingCompleted &&
        !isExternalClientOnly &&
        !pathname?.startsWith('/invitations/') &&
        !pathname?.startsWith('/account') &&
        !pathname?.startsWith('/client-portal')
      ) {
        router.push('/onboarding');
      }
    }
  }, [isLoading, ctxLoading, isAuthenticated, isExternalClientOnly, user, router, pathname]);

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="w-8 h-8 text-primary animate-spin" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return null;
  }

  return <>{children}</>;
}
