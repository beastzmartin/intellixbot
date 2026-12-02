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

  const mustOnboard = Boolean(
    user &&
      !user.onboardingCompleted &&
      !isExternalClientOnly &&
      !pathname?.startsWith('/invitations/') &&
      !pathname?.startsWith('/account') &&
      !pathname?.startsWith('/client-portal'),
  );

  useEffect(() => {
    const onPhoneGate = () => {
      if (!pathname?.startsWith('/account') && !pathname?.startsWith('/login')) {
        router.replace('/account?tab=methods');
      }
    };
    window.addEventListener('atmp:phone-verification-required', onPhoneGate);
    return () => window.removeEventListener('atmp:phone-verification-required', onPhoneGate);
  }, [pathname, router]);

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
      } else if (mustOnboard && !pathname?.startsWith('/onboarding')) {
        router.replace('/onboarding');
      }
    }
  }, [isLoading, ctxLoading, isAuthenticated, isExternalClientOnly, mustOnboard, router, pathname]);

  // The page behind is not shown, not even for a moment, while setup is still open
  if (isLoading || (mustOnboard && !pathname?.startsWith('/onboarding'))) {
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
