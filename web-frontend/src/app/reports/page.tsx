'use client';

import React, { Suspense, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ReportCenter } from '@/components/reports/center/ReportCenter';
import { Skeleton } from '@/components/ui/Skeleton';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

export default function ReportsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <ReportsScreen />
    </Suspense>
  );
}

function ReportsScreen() {
  const { activeWorkspace, hasPermission } = useWorkspace();
  const router = useRouter();
  const params = useSearchParams();
  const legacy = params.get('shared') || params.get('reportId');

  // Links to saved live analytics keep working
  useEffect(() => {
    if (legacy) router.replace(`/reports/analytics?${params.toString()}`);
  }, [legacy, params, router]);

  if (legacy) return <Skeleton className="h-64" />;
  if (!activeWorkspace) return <p className="py-16 text-center text-sm text-muted-foreground">Select a workspace to see its reports.</p>;
  // A key per workspace: nothing of one workspace stays on screen after switching to another
  return (
    <ReportCenter
      key={activeWorkspace.id}
      workspaceId={activeWorkspace.id}
      workspaceName={activeWorkspace.name}
      analyticsHref={hasPermission('reports.view') ? '/reports/analytics' : undefined}
      canAudit={hasPermission('reports.view_audit_logs')}
      canManageTemplates={hasPermission('reports.manage_templates')}
    />
  );
}
