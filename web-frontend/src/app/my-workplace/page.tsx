'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Lock, RefreshCw, UserCheck } from 'lucide-react';
import { myWorkplaceApi, type MyWorkplaceOverviewResponse } from '@/lib/api/my-workplace.api';
import { MY_WORKPLACE_FEATURE_KEYS, MY_WORKPLACE_FEATURES_META } from '@/lib/workspace/my-workplace-access';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { Button } from '@/components/ui/Button';
import { MyWorkplaceOverview, type WorkplaceSectionTab } from '@/components/workplace/MyWorkplaceOverview';
import { MyWorkplaceProfilePanel } from '@/components/workplace/MyWorkplaceProfilePanel';
import { MyWorkplaceRequestsPanel } from '@/components/workplace/MyWorkplaceRequestsPanel';
import { MyWorkplaceTimeLeavePanel } from '@/components/workplace/MyWorkplaceTimeLeavePanel';
import { MyWorkplacePayBenefitsPanel } from '@/components/workplace/MyWorkplacePayBenefitsPanel';
import { MyWorkplaceRecordsSupportPanel } from '@/components/workplace/MyWorkplaceRecordsSupportPanel';

export default function MyWorkplacePage() {
  const { activeWorkspaceId, activeWorkspace, workplaceAvailable, hasResolvedContext } = useWorkspace();
  const [activeTab, setActiveTab] = useState<WorkplaceSectionTab>('overview');
  const [overview, setOverview] = useState<MyWorkplaceOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeWorkspaceId || !workplaceAvailable) {
      setOverview(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await myWorkplaceApi.getOverview(activeWorkspaceId);
      setOverview(res);
    } catch (e: any) {
      setError(e?.message || 'Unable to load My Workplace self-service workspace.');
      setOverview(null);
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, workplaceAvailable]);

  useEffect(() => {
    void load();
  }, [load]);

  const authorizedTabs = useMemo(() => {
    const list: Array<{ id: WorkplaceSectionTab; label: string }> = [{ id: 'overview', label: 'Overview' }];
    if (!overview) return list;
    for (const key of MY_WORKPLACE_FEATURE_KEYS) {
      if (overview.features[key]) {
        list.push({ id: key, label: MY_WORKPLACE_FEATURES_META[key].shortLabel });
      }
    }
    return list;
  }, [overview]);

  useEffect(() => {
    if (!authorizedTabs.some((t) => t.id === activeTab)) {
      setActiveTab('overview');
    }
  }, [authorizedTabs, activeTab]);

  if (!hasResolvedContext || loading) {
    return (
      <div className="mx-auto max-w-6xl space-y-4 p-4 sm:p-6">
        <div className="h-24 animate-pulse rounded-2xl bg-muted/60" />
        <div className="h-64 animate-pulse rounded-2xl bg-muted/40" />
      </div>
    );
  }

  if (!workplaceAvailable || error || !overview) {
    return (
      <div className="mx-auto max-w-xl py-16 text-center space-y-3">
        <Lock className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden />
        <h1 className="text-lg font-bold text-foreground">My Workplace Unavailable</h1>
        <p className="text-xs text-muted-foreground">
          {error || `No self-service features are enabled or authorized for your account in ${activeWorkspace?.name || 'this workspace'}.`}
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium text-primary">
            <UserCheck className="h-4 w-4" />
            <span>Employee Self-Service</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-foreground">My Workplace</h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Your personal attendance, leave, pay, documents, policies, and request center in {activeWorkspace?.name || 'your workspace'}.
          </p>
        </div>
        <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
          <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
          Refresh
        </Button>
      </header>

      {/* Accessible Single-Row Scrollable Tab Bar */}
      <div
        role="tablist"
        aria-label="My Workplace sections"
        className="flex items-center gap-1 overflow-x-auto border-b border-border pb-px"
      >
        {authorizedTabs.map((tab) => {
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setActiveTab(tab.id)}
              className={`shrink-0 border-b-2 px-3 py-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                selected
                  ? 'border-primary text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Active Section Panel */}
      {activeWorkspaceId && activeTab === 'overview' && (
        <MyWorkplaceOverview overview={overview} onSelectTab={setActiveTab} />
      )}
      {activeWorkspaceId && activeTab === 'requests' && overview.features.requests && (
        <MyWorkplaceRequestsPanel workspaceId={activeWorkspaceId} />
      )}
      {activeWorkspaceId && activeTab === 'profile' && overview.features.profile && (
        <MyWorkplaceProfilePanel workspaceId={activeWorkspaceId} />
      )}
      {activeWorkspaceId &&
        (activeTab === 'attendance' || activeTab === 'shifts' || activeTab === 'leave' || activeTab === 'holidays') &&
        overview.features[activeTab] && (
          <MyWorkplaceTimeLeavePanel
            workspaceId={activeWorkspaceId}
            section={activeTab}
            canApplyLeave={overview.permissions.canApplyLeave}
            canSubmitCorrection={overview.permissions.canSubmitCorrection}
          />
        )}
      {activeWorkspaceId &&
        (activeTab === 'payslips' || activeTab === 'expenses') &&
        overview.features[activeTab] && (
          <MyWorkplacePayBenefitsPanel
            workspaceId={activeWorkspaceId}
            section={activeTab}
            canSubmitExpense={overview.permissions.canSubmitExpense}
          />
        )}
      {activeWorkspaceId &&
        (activeTab === 'assets' ||
          activeTab === 'documents' ||
          activeTab === 'policies' ||
          activeTab === 'helpdesk' ||
          activeTab === 'grievances' ||
          activeTab === 'onboarding' ||
          activeTab === 'training' ||
          activeTab === 'reports') &&
        overview.features[activeTab] && (
          <MyWorkplaceRecordsSupportPanel
            workspaceId={activeWorkspaceId}
            section={activeTab}
            canSubmitHelpdesk={overview.permissions.canSubmitHelpdesk}
            canSubmitGrievance={overview.permissions.canSubmitGrievance}
          />
        )}
    </div>
  );
}
