'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth/AuthContext';

/**
 * Site root: signed-in people go to their dashboard, everyone else to the login page.
 * The session lives in an HttpOnly refresh cookie scoped to /api/v1/auth/refresh, so it can only be
 * checked from the client (AuthContext), not on the server. There is no landing page.
 */
export default function RootPage() {
  const { isAuthenticated, isLoading } = useAuth();
  const router = useRouter();

  // Referral links point here (/?ref=CODE); the code is used at sign-up
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get('ref');
    if (code && /^[A-Za-z0-9]{4,20}$/.test(code)) localStorage.setItem('atmp-referral', code);
  }, []);

  useEffect(() => {
    if (isLoading) return;
    router.replace(isAuthenticated ? '/dashboard' : '/login');
  }, [isLoading, isAuthenticated, router]);

  return (
    <div className="flex min-h-screen items-center justify-center" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading…</span>
      <span className="h-6 w-6 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-foreground" />
    </div>
  );
}
