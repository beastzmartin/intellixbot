'use client';

import { useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { LoginSuccess } from '@/lib/api/auth.api';
import { workspacesApi } from '@/lib/api/workspaces.api';
import { useAuth } from './AuthContext';
import { resolvePostLoginRoute } from './auth-helpers';

/** Adopts a new session and sends the person to the place their role and workspace authorize. */
export function useCompleteLogin() {
  const router = useRouter();
  const { refreshProfile } = useAuth();
  return useCallback(
    async (result: Pick<LoginSuccess, 'onboardingRequired'> | null, redirect?: string | null) => {
      const profile = await refreshProfile();
      const ctx = await workspacesApi.getContext().catch(() => null);
      router.replace(
        resolvePostLoginRoute(ctx as never, {
          redirect,
          onboardingRequired: result ? result.onboardingRequired : profile ? !profile.onboardingCompleted : false,
        }),
      );
    },
    [router, refreshProfile],
  );
}
