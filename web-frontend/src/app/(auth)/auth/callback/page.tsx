'use client';

import React, { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { refreshAccessToken } from '@/lib/api/client';
import { safeInternalPath } from '@/lib/auth/auth-helpers';
import { useCompleteLogin } from '@/lib/auth/useCompleteLogin';

/** Landing page after Google sign-in: the server already set the session cookies. */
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
    const redirect = safeInternalPath(params.get('redirect'));
    window.history.replaceState(null, '', window.location.pathname);
    void refreshAccessToken().then((ok) =>
      ok ? complete(null, redirect) : router.replace('/login#error=GOOGLE_SIGN_IN_FAILED'),
    );
  }, [complete, router]);
  return (
    <div className="flex min-h-screen items-center justify-center bg-background" role="status" aria-label="Signing you in">
      <Loader2 className="h-7 w-7 animate-spin text-primary" />
    </div>
  );
}
