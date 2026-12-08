'use client';

import { useEffect, useState } from 'react';
import { useAuth } from '@/lib/auth/AuthContext';
import { impersonationApi, type ImpersonationStatus } from '@/lib/api/impersonation.api';

function left(ms: number): string {
  if (ms <= 0) return 'ended';
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return `${m}:${String(s).padStart(2, '0')} left`;
}

/** Shown on every page while a platform administrator is signed in as this user. */
export function ImpersonationBanner() {
  const { user, isAuthenticated } = useAuth();
  const [info, setInfo] = useState<ImpersonationStatus | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    if (!isAuthenticated) {
      setInfo(null);
      return;
    }
    let alive = true;
    impersonationApi
      .status()
      .then((s) => alive && setInfo(s.active ? s : null))
      .catch(() => alive && setInfo(null));
    return () => {
      alive = false;
    };
  }, [isAuthenticated, user?.id]);

  useEffect(() => {
    if (!info) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [info]);

  const remaining = info?.expiresAt ? new Date(info.expiresAt).getTime() - now : 0;
  useEffect(() => {
    if (info && remaining <= 0 && !leaving) {
      setLeaving(true);
      void impersonationApi.exit();
    }
  }, [info, remaining, leaving]);

  if (!info) return null;
  const who = user?.displayName || user?.email || user?.phoneNumber || 'this user';
  return (
    <div
      role="status"
      className="sticky top-0 z-[60] flex flex-wrap items-center justify-center gap-x-4 gap-y-1 bg-destructive px-4 py-2 text-sm text-destructive-foreground"
    >
      <span>
        <strong>{info.adminName}</strong> is signed in as <strong>{who}</strong> · {left(remaining)}
      </span>
      <span className="hidden opacity-90 md:inline">Passwords, sign-in methods, payments and the admin console are locked.</span>
      <button
        type="button"
        disabled={leaving}
        onClick={() => {
          setLeaving(true);
          void impersonationApi.exit();
        }}
        className="rounded-md bg-background/15 px-3 py-1 font-medium hover:bg-background/25 disabled:opacity-60"
      >
        {leaving ? 'Returning…' : 'Exit and return to admin'}
      </button>
    </div>
  );
}
