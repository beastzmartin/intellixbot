'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Megaphone, X } from 'lucide-react';
import { saasApi, Site } from '@/lib/api/saas.api';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

const REFERRAL_KEY = 'atmp-referral';

/** Announcements, maintenance notices, and the subscription state of the open workspace. */
export function PlatformBanners() {
  const { user } = useAuth();
  const { activeWorkspace, hasPermission } = useWorkspace();
  const [items, setItems] = useState<Awaited<ReturnType<typeof saasApi.announcements>>>([]);
  const [site, setSite] = useState<Site | null>(null);
  useEffect(() => {
    if (!user?.id) return;
    let live = true;
    saasApi.announcements().then((a) => live && setItems(a), () => undefined);
    saasApi.site().then((s) => live && setSite(s), () => undefined);
    const code = localStorage.getItem(REFERRAL_KEY);
    if (code) {
      localStorage.removeItem(REFERRAL_KEY);
      saasApi.attribute(code).catch(() => undefined);
    }
    return () => {
      live = false;
    };
  }, [user?.id]);

  const ws = activeWorkspace as (typeof activeWorkspace & { access?: string; subscriptionStatus?: string }) | null;
  const billing = hasPermission('billing.view');
  const state =
    ws?.access === 'READ_ONLY'
      ? 'This workspace is read-only because its subscription is not active. Your data is kept.'
      : ws?.subscriptionStatus === 'PAST_DUE' || ws?.subscriptionStatus === 'GRACE_PERIOD'
        ? 'The subscription of this workspace needs renewal. Access continues during the grace period.'
        : null;
  const m = site?.maintenance;
  const upcoming = m?.scheduledStart && new Date(m.scheduledEnd || m.scheduledStart) > new Date();
  return (
    <>
      {m && m.mode !== 'OFF' && <Bar tone="warning">{m.message || 'The platform is under maintenance. Some actions are paused.'}</Bar>}
      {upcoming && m?.mode === 'OFF' && (
        <Bar tone="info">
          Planned maintenance: {new Date(m.scheduledStart as string).toLocaleString()}
          {m.scheduledEnd && ` to ${new Date(m.scheduledEnd).toLocaleString()}`}.
        </Bar>
      )}
      {state && (
        <Bar tone="warning">
          {state}{' '}
          {billing && (
            <Link href="/billing" className="font-semibold underline">
              Review billing
            </Link>
          )}
        </Bar>
      )}
      {items.map((a) => (
        <Bar
          key={a.id}
          tone={a.type === 'SECURITY' || a.type === 'INCIDENT' ? 'warning' : 'info'}
          onClose={() => {
            setItems((x) => x.filter((i) => i.id !== a.id));
            saasApi.dismiss(a.id).catch(() => undefined);
          }}
        >
          <strong className="font-semibold">{a.title}</strong> {a.body}{' '}
          {a.actionUrl && (
            <a href={a.actionUrl} className="font-semibold underline">
              Learn more
            </a>
          )}
        </Bar>
      ))}
    </>
  );
}

function Bar({ tone, children, onClose }: { tone: 'info' | 'warning'; children: React.ReactNode; onClose?: () => void }) {
  return (
    <div role="status" className={`flex items-start gap-3 border-b px-4 py-2.5 text-sm md:px-8 ${tone === 'warning' ? 'border-warning/30 bg-warning/10' : 'border-border bg-surface-hover'}`}>
      <Megaphone className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1 break-words">{children}</p>
      {onClose && (
        <button type="button" aria-label="Dismiss" onClick={onClose} className="rounded p-0.5 hover:bg-surface-active">
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}
