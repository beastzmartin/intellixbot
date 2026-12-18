'use client';

import React, { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { authApi } from '@/lib/api/auth.api';
import { refreshAccessToken } from '@/lib/api/client';
import { safeInternalPath } from '@/lib/auth/auth-helpers';
import { useCompleteLogin } from '@/lib/auth/useCompleteLogin';

/** Landing page after Google sign-in: exchanges the one-time callback code or adopts session cookies. */
export default function AuthCallbackPage() {
  const router = useRouter();
  const complete = useCompleteLogin();
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const rawHash = window.location.hash.slice(1);
    const params = new URLSearchParams(rawHash);
    if (params.get('error') || params.get('linkToken') || params.get('phoneVerificationToken')) {
      router.replace(`/login#${rawHash}`);
      return;
    }
    const code = params.get('code');
    const redirect = safeInternalPath(params.get('redirect'));
    window.history.replaceState(null, '', window.location.pathname);

    const run = async () => {
      if (code) {
        try {
          await authApi.exchangeGoogleCode(code);
          await complete(null, redirect);
          return;
        } catch {
          // Fall back to refresh cookie if already set on same origin
        }
      }
      const ok = await refreshAccessToken();
      if (ok) {
        await complete(null, redirect);
      } else {
        router.replace('/login#error=GOOGLE_SIGN_IN_FAILED');
      }
    };
    void run();
  }, [complete, router]);
  return (
    <div className="flex min-h-screen items-center justify-center bg-background" role="status" aria-label="Signing you in">
      <Loader2 className="h-7 w-7 animate-spin text-primary" />
    </div>
  );
}
