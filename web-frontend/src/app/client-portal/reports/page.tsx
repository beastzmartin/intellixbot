'use client';

import React, { Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { ReportCenter } from '@/components/reports/center/ReportCenter';
import { Skeleton } from '@/components/ui/Skeleton';

/** The same center, limited by the server to shared tasks and client-safe columns. */
function ClientReports() {
  const params = useSearchParams();
  const workspaceId = params.get('workspaceId') || '';
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(workspaceId)) {
    return <p className="py-16 text-center text-sm text-muted-foreground">Open reports from one of your projects.</p>;
  }
  return <ReportCenter key={workspaceId} workspaceId={workspaceId} workspaceName={params.get('name') || 'Client portal'} client />;
}

export default function ClientReportsPage() {
  return (
    <main className="mx-auto min-h-screen max-w-7xl space-y-4 bg-background px-4 py-6 text-foreground sm:px-6">
      <Link href="/client-portal" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" aria-hidden /> Client portal</Link>
      <Suspense fallback={<Skeleton className="h-64" />}><ClientReports /></Suspense>
    </main>
  );
}
