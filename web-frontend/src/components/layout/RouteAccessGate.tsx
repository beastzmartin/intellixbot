'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Lock } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { evaluateRouteAccess, getRoutePermission } from '@/lib/workspace/route-access';
import { getRequiredModuleForRoute, WorkspaceModuleKey } from '@/lib/workspace/module-visibility';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

export function RouteAccessGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const {
    activeWorkspace,
    activePermissionMatrix,
    isExternalClientOnly,
    clientPortalAccess,
    workplaceAvailable,
    hasPermission,
    hasWorkplacePermission,
    isModuleEnabled,
    hasResolvedContext,
    isLoading,
    isSwitching,
  } = useWorkspace();
  const rule = getRoutePermission(pathname);
  const requiredModule = getRequiredModuleForRoute(pathname);
  const isAccountRoute = Boolean(
    rule?.accountLevel ||
      pathname === '/account' ||
      pathname?.startsWith('/account/') ||
      pathname === '/super-admin' ||
      pathname?.startsWith('/super-admin/'),
  );
  const isProtectedTenantRoute = Boolean(
    (!isAccountRoute && (rule || requiredModule)) || pathname?.startsWith('/client-portal'),
  );

  // Hold rendering protected tenant routes until the active workspace context settles
  if (
    isProtectedTenantRoute &&
    (!hasResolvedContext || isLoading || isSwitching || (!activeWorkspace && !isExternalClientOnly))
  ) {
    return <Skeleton className="h-40 rounded-2xl" />;
  }

  const decision = evaluateRouteAccess({
    href: pathname,
    workspaceType: activeWorkspace?.type,
    memberType: activePermissionMatrix?.memberType,
    roleKey: activePermissionMatrix?.role?.key || null,
    isExternalClientOnly,
    hasClientPortalAccess: (clientPortalAccess || []).length > 0,
    isOwner: Boolean(activeWorkspace?.isOwner || activePermissionMatrix?.isOwner),
    enabledModules: activeWorkspace?.enabledModules || activePermissionMatrix?.enabledModules || null,
    memberModuleAccess: activeWorkspace?.memberModuleAccess || activePermissionMatrix?.memberModuleAccess || null,
    workplaceAvailable,
    hasPermission,
    hasWorkplacePermission,
    isModuleVisible: (moduleKey) => isModuleEnabled(moduleKey as WorkspaceModuleKey),
  });

  if (decision.allowed) return <>{children}</>;

  const description =
    decision.reason === 'module_disabled'
      ? `This module is disabled for ${activeWorkspace?.name || 'the active workspace'} or restricted on your membership.`
      : decision.reason === 'personal_excluded'
        ? `${decision.section} is only available in team or organization workspaces.`
        : decision.reason === 'guest_excluded'
          ? `${decision.section} is restricted for guest collaborators in ${activeWorkspace?.name || 'this workspace'}.`
          : decision.reason === 'external_client_blocked' || decision.reason === 'client_only'
            ? 'This page is outside your portal scope.'
            : `An owner or administrator of ${activeWorkspace?.name || 'this workspace'} decides who can open this page. Ask them if you need it.`;

  return (
    <div className="mx-auto max-w-md py-20 text-center">
      <Lock className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden />
      <h1 className="mt-4 text-lg font-bold">You don&apos;t have access to {decision.section}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{description}</p>
      <div className="mt-6 flex items-center justify-center gap-3">
        <Link href={decision.redirectTo}>
          <Button>{decision.redirectTo === '/client-portal' ? 'Go to client portal' : 'Go to dashboard'}</Button>
        </Link>
        {pathname?.startsWith('/hrms') || pathname?.startsWith('/attendance') ? (
          <Link href="/tasks">
            <Button variant="secondary">Open Tasks</Button>
          </Link>
        ) : null}
      </div>
    </div>
  );
}
