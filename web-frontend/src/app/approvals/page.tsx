'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Settings } from 'lucide-react';
import { ApprovalCenter } from '@/components/approvals/ApprovalCenter';
import { ApprovalReports } from '@/components/approvals/ApprovalReports';
import { DelegationsPanel } from '@/components/approvals/DelegationsPanel';
import { Skeleton } from '@/components/ui/Skeleton';
import { ApprovalPermissions, approvalsApi } from '@/lib/api/approvals.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';

function Approvals() {
  const { activeWorkspaceId, workspaceEpoch } = useWorkspace();
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const [can, setCan] = useState<ApprovalPermissions | null>(null);
  useEffect(() => {
    if (activeWorkspaceId) approvalsApi.permissions(activeWorkspaceId).then(setCan).catch(() => setCan(null));
  }, [activeWorkspaceId, workspaceEpoch]);
  const tabs = [['inbox', 'Inbox'], ['delegations', 'Delegations'], ...(can?.reports ? [['reports', 'Reports']] : [])];
  const tab = tabs.some(([k]) => k === params.get('tab')) ? params.get('tab')! : 'inbox';
  if (!activeWorkspaceId) return <Skeleton className="h-40 w-full" />;
  return (
    <div className="mx-auto w-full max-w-6xl space-y-5 px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-medium tracking-tight">Approvals</h1>
        {can?.ruleEdit && <Link href="/settings/tasks?tab=approval" className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs text-muted-foreground hover:bg-surface-hover hover:text-foreground"><Settings className="h-4 w-4" aria-hidden /> Rules and settings</Link>}
      </header>
      <div role="tablist" aria-label="Approvals" className="flex gap-4 border-b border-border">
        {tabs.map(([k, t]) => <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => router.replace(k === 'inbox' ? path : `${path}?tab=${k}`, { scroll: false })} className={cn('-mb-px border-b-2 px-1 pb-2 text-sm', tab === k ? 'border-primary font-medium' : 'border-transparent text-muted-foreground hover:text-foreground')}>{t}</button>)}
      </div>
      {tab === 'inbox' && <ApprovalCenter key={activeWorkspaceId} />}
      {tab === 'delegations' && <DelegationsPanel workspaceId={activeWorkspaceId} canCreate={Boolean(can?.delegate)} canManage={Boolean(can?.reassign)} />}
      {tab === 'reports' && <ApprovalReports workspaceId={activeWorkspaceId} canExport={Boolean(can?.reportExport)} />}
    </div>
  );
}

export default function ApprovalsPage() {
  return <Suspense fallback={<Skeleton className="h-40 w-full" />}><Approvals /></Suspense>;
}
