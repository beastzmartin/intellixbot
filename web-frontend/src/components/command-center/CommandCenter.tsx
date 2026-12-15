'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { BarChart3, BellRing, FileText, LayoutDashboard, MessagesSquare, Search as SearchIcon, ShieldCheck, User, Wallet, Workflow } from 'lucide-react';
import { PageHero, PremiumPage, SegmentedTabs, type SegmentItem } from '@/components/premium/kit';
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

const VIEWS: Array<{ id: ViewId; label: string; icon: SegmentItem<ViewId>['icon'] }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'wallet', label: 'Wallet & Spend', icon: Wallet },
  { id: 'channels', label: 'Messaging Channels', icon: MessagesSquare },
  { id: 'policies', label: 'Notification Policies', icon: ShieldCheck },
  { id: 'automation', label: 'Rules & Automation', icon: Workflow },
  { id: 'templates', label: 'Template Studio', icon: FileText },
  { id: 'deliveries', label: 'Delivery Explorer', icon: SearchIcon },
  { id: 'analytics', label: 'Usage & Analytics', icon: BarChart3 },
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
    return <div className="mx-auto max-w-7xl"><LoadingBlock rows={2} /></div>;
  }

  if (!canSee) {
    return (
      <div className="mx-auto max-w-4xl">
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
    <PremiumPage flush width="max-w-7xl" className="space-y-5">
      <PageHero
        icon={BellRing}
        crumbs={[{ label: 'Administration' }, { label: 'Notification Command Center' }]}
        title="Notification Command Center"
        description="Manage alerts, messaging channels, wallet spending and delivery reliability."
        actions={
          <>
            <Freshness at={overview?.generatedAt ?? null} onRefresh={() => void load()} busy={busy} />
            <Link href="/account?tab=notifications" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-foreground transition-colors hover:border-border-strong hover:bg-surface-hover">
              <User className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
              My notification preferences
            </Link>
          </>
        }
      />

      <nav aria-label="Command center sections">
        <SegmentedTabs
          label="Command center sections"
          mode="nav"
          value={view}
          onChange={(id) => go(id)}
          items={VIEWS.map((v) => {
            const enabled = !overview || allowed[v.id];
            return { id: v.id, label: v.label, icon: v.icon, disabled: !enabled, title: enabled ? undefined : 'Not available for your role' };
          })}
        />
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
    </PremiumPage>
  );
}
