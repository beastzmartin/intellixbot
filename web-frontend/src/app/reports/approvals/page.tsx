'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { ApprovalReports } from '@/components/approvals/ApprovalReports';
import { Note } from '@/components/approvals/shared';
import { Skeleton } from '@/components/ui/Skeleton';
import { ApprovalPermissions, approvalsApi } from '@/lib/api/approvals.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

export default function ApprovalReportsPage() {
  const { activeWorkspaceId } = useWorkspace();
  const [can, setCan] = useState<ApprovalPermissions | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (activeWorkspaceId) approvalsApi.permissions(activeWorkspaceId).then(setCan).catch((e) => setError(e.message));
  }, [activeWorkspaceId]);
  return (
    <div className="mx-auto w-full max-w-6xl space-y-5 px-4 py-6 sm:px-6">
      <header className="space-y-1">
        <Link href="/reports" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"><ChevronLeft className="h-3.5 w-3.5" aria-hidden /> Reports</Link>
        <h1 className="text-xl font-medium tracking-tight">Approval reports</h1>
      </header>
      {error && <Note bad text={error} />}
      {!can && !error && <Skeleton className="h-40 w-full" />}
      {can && !can.reports && <Note text="You may not open approval reports." />}
      {can?.reports && activeWorkspaceId && <ApprovalReports workspaceId={activeWorkspaceId} canExport={can.reportExport} />}
    </div>
  );
}
