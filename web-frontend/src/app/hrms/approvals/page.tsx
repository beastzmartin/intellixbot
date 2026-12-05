'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { Settings } from 'lucide-react';
import { ApprovalCenter } from '@/components/approvals/ApprovalCenter';
import { DelegationsPanel } from '@/components/approvals/DelegationsPanel';
import { HrmsAccessBanner, HrmsPageHeader } from '@/components/hrms/HrmsShell';
import { Skeleton } from '@/components/ui/Skeleton';
import { ApprovalPermissions, approvalsApi } from '@/lib/api/approvals.api';
import { hrmsApi, type HrmsSubscriptionState } from '@/lib/api/hrms.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';

function HrmsApprovalsContent() {
  const { activeWorkspaceId, workspaceEpoch } = useWorkspace();
  const [subState, setSubState] = useState<HrmsSubscriptionState | null>(null);
  const [perms, setPerms] = useState<ApprovalPermissions | null>(null);
  const [tab, setTab] = useState<'inbox' | 'delegations'>('inbox');

  useEffect(() => {
    if (!activeWorkspaceId) return;
    Promise.all([
      hrmsApi.getStatus(activeWorkspaceId).catch(() => null),
      approvalsApi.permissions(activeWorkspaceId).catch(() => null),
    ]).then(([st, p]) => {
      setSubState(st);
      setPerms(p);
    });
  }, [activeWorkspaceId, workspaceEpoch]);

  if (!activeWorkspaceId) return <Skeleton className="h-40 w-full" />;

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 px-6 py-6">
      <HrmsPageHeader
        title="HRMS approval inbox"
        subtitle="Centralized multi-level approvals, delegations, escalations, and SLA tracking for leave, shift swaps, overtime, WFH, and policy exceptions"
        actions={
          <Link
            href="/approvals"
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-medium text-foreground hover:bg-surface-hover"
          >
            <Settings className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
            <span>Workspace approvals</span>
          </Link>
        }
      />

      <HrmsAccessBanner state={subState} />

      <div role="tablist" aria-label="HRMS approval sections" className="flex gap-5 border-b border-border">
        <button
          role="tab"
          type="button"
          aria-selected={tab === 'inbox'}
          onClick={() => setTab('inbox')}
          className={cn(
            '-mb-px border-b-2 px-1 pb-2.5 text-sm',
            tab === 'inbox' ? 'border-primary font-medium text-foreground' : 'border-transparent text-muted-foreground',
          )}
        >
          Approval inbox
        </button>
        <button
          role="tab"
          type="button"
          aria-selected={tab === 'delegations'}
          onClick={() => setTab('delegations')}
          className={cn(
            '-mb-px border-b-2 px-1 pb-2.5 text-sm',
            tab === 'delegations' ? 'border-primary font-medium text-foreground' : 'border-transparent text-muted-foreground',
          )}
        >
          Delegations
        </button>
      </div>

      {tab === 'inbox' && <ApprovalCenter key={`hrms-${activeWorkspaceId}`} defaultModule="HRMS" />}
      {tab === 'delegations' && (
        <DelegationsPanel
          workspaceId={activeWorkspaceId}
          canCreate={Boolean(perms?.delegate)}
          canManage={Boolean(perms?.reassign)}
        />
      )}
    </div>
  );
}

export default function HrmsApprovalsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-40 w-full" />}>
      <HrmsApprovalsContent />
    </Suspense>
  );
}
