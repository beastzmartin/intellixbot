'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { User } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { commandCenterApi, type Overview, type ViewId } from '@/lib/api/command-center.api';
import { WorkspaceNotificationSettings } from '@/components/settings/WorkspaceNotificationSettings';
import { ErrorState, Freshness, LoadingBlock, Restricted, errorMessage } from './primitives';
import { OverviewView } from './OverviewView';
import { WalletView } from './WalletView';
import { ChannelsView } from './ChannelsView';
import { TemplatesView } from './TemplatesView';
import { DeliveriesView } from './DeliveriesView';
import { AnalyticsView } from './AnalyticsView';

const VIEWS: Array<{ id: ViewId; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'wallet', label: 'Wallet & Spend' },
  { id: 'channels', label: 'Messaging Channels' },
  { id: 'policies', label: 'Notification Policies' },
  { id: 'automation', label: 'Rules & Automation' },
  { id: 'templates', label: 'Template Studio' },
  { id: 'deliveries', label: 'Delivery Explorer' },
  { id: 'analytics', label: 'Usage & Analytics' },
];

/**
 * Workspace Notification Command Center (DEC-351). One overview request feeds the header, the action center and the
 * view permissions; each view loads its own detail. All money comes from the server in minor units.
 */
export function CommandCenter() {
  const { activeWorkspaceId, hasPermission, hasResolvedContext, isLoading, isSwitching } = useWorkspace();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const view = (VIEWS.find((v) => v.id === params.get('view'))?.id || 'overview') as ViewId;

  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const loadSeq = useRef(0);

  // Client-side gate aligned with /alerts-wallet route-access & backend overview guard
  const canSee =
    hasPermission('notifications.manage') ||
    hasPermission('notifications.logs.view') ||
    hasPermission('billing.view') ||
    hasPermission('integrations.read');

  const contextSettled = hasResolvedContext && !isLoading && !isSwitching && Boolean(activeWorkspaceId);

  const load = useCallback(async () => {
    if (!contextSettled || !canSee || !activeWorkspaceId) return;
    const seq = ++loadSeq.current;
    setBusy(true);
    try {
      const o = await commandCenterApi.overview(activeWorkspaceId);
      if (seq === loadSeq.current) {
        setOverview(o);
        setError(null);
      }
    } catch (e) {
      if (seq === loadSeq.current) setError(errorMessage(e));
    } finally {
      if (seq === loadSeq.current) setBusy(false);
    }
  }, [activeWorkspaceId, contextSettled, canSee]);

  useEffect(() => {
    setOverview(null);
    if (contextSettled && canSee) {
      void load();
    }
  }, [load, contextSettled, canSee]);

  const go = useCallback(
    (next: ViewId, query?: Record<string, string>) => {
      const q = new URLSearchParams({ view: next, ...(query || {}) });
      router.push(`${pathname}?${q.toString()}`, { scroll: false });
    },
    [router, pathname],
  );

  if (!contextSettled || !activeWorkspaceId) {
    return <div className="mx-auto max-w-7xl p-6"><LoadingBlock rows={2} /></div>;
  }

  if (!canSee) {
    return (
      <div className="mx-auto max-w-4xl p-6">
        <Restricted what="the Notification Command Center" />
      </div>
    );
  }

  const access = overview?.access;
  const allowed: Record<ViewId, boolean> = {
    overview: true,
    wallet: Boolean(access?.billing),
    channels: Boolean(access?.notifications || access?.integrations),
    policies: Boolean(access?.notifications),
    automation: Boolean(access?.notifications),
    templates: Boolean(access?.notifications || access?.integrations),
    deliveries: Boolean(access?.logs),
    analytics: Boolean(access?.logs),
  };

  return (
    <div className="mx-auto max-w-7xl space-y-4 p-4 md:p-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold text-foreground">Notification Command Center</h1>
          <p className="text-xs text-muted-foreground">Manage alerts, messaging channels, wallet spending and delivery reliability.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Freshness at={overview?.generatedAt ?? null} onRefresh={() => void load()} busy={busy} />
          <Link href="/account?tab=notifications" className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs text-foreground hover:bg-muted">
            <User className="h-3.5 w-3.5" aria-hidden />
            My notification preferences
          </Link>
        </div>
      </header>

      <nav aria-label="Command center sections" className="-mx-1 overflow-x-auto">
        <ul className="flex min-w-max gap-0.5 border-b border-border px-1">
          {VIEWS.map((v) => {
            const enabled = !overview || allowed[v.id];
            const active = v.id === view;
            return (
              <li key={v.id}>
                <button
                  type="button"
                  onClick={() => go(v.id)}
                  aria-current={active ? 'page' : undefined}
                  disabled={!enabled}
                  title={enabled ? undefined : 'Not available for your role'}
                  className={cn(
                    '-mb-px border-b-2 px-3 py-2 text-xs font-medium transition-colors',
                    active ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
                    !enabled && 'cursor-not-allowed opacity-40 hover:text-muted-foreground',
                  )}
                >
                  {v.label}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      {!canSee && !overview && !busy ? (
        <Restricted what="The Notification Command Center" />
      ) : error && !overview ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !overview ? (
        <LoadingBlock rows={4} />
      ) : !allowed[view] ? (
        <Restricted what="This section" />
      ) : (
        <>
          {error && <ErrorState message={`Could not refresh: ${error}`} onRetry={() => void load()} />}
          {view === 'overview' && <OverviewView overview={overview} go={go} />}
          {view === 'wallet' && <WalletView ws={activeWorkspaceId} overview={overview} reload={load} />}
          {view === 'channels' && <ChannelsView ws={activeWorkspaceId} overview={overview} reload={load} />}
          {view === 'policies' && (
            <WorkspaceNotificationSettings workspaceId={activeWorkspaceId} tabs={['events', 'channels', 'recipients', 'quiet-hours', 'general']} initialTab="events" />
          )}
          {view === 'automation' && (
            <WorkspaceNotificationSettings workspaceId={activeWorkspaceId} tabs={['rules', 'reminders', 'escalations']} initialTab="rules" />
          )}
          {view === 'templates' && <TemplatesView ws={activeWorkspaceId} overview={overview} />}
          {view === 'deliveries' && <DeliveriesView ws={activeWorkspaceId} access={overview.access} />}
          {view === 'analytics' && <AnalyticsView ws={activeWorkspaceId} />}
        </>
      )}
    </div>
  );
}
