'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Lock } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { canOpenRoute, getRoutePermission } from '@/lib/workspace/route-access';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

export function RouteAccessGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { activeWorkspace, hasPermission, isLoading } = useWorkspace();
  const rule = getRoutePermission(pathname);

  if (!rule || (!activeWorkspace && !isLoading)) return <>{children}</>;
  // The page is not mounted until the answer is known, so it never asks the server for denied data
  if (!activeWorkspace) return <Skeleton className="h-40 rounded-2xl" />;
  if (canOpenRoute(pathname, hasPermission)) return <>{children}</>;

  return (
    <div className="mx-auto max-w-md py-20 text-center">
      <Lock className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden />
      <h1 className="mt-4 text-lg font-bold">You don&apos;t have access to {rule.section}</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        An owner or administrator of {activeWorkspace.name} decides who can open this page. Ask them if you need it.
      </p>
      <Link href="/dashboard" className="mt-6 inline-block">
        <Button>Go to dashboard</Button>
      </Link>
    </div>
  );
}
