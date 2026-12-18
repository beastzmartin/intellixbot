'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Menu, UserPlus, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { useModule } from '@/lib/module/ModuleContext';
import {
  resolveFallbackNavigationGroups,
  resolveNavIcon,
} from '@/lib/navigation/navigation-registry';
import { WorkspaceSwitcher } from './WorkspaceSwitcher';
import { ModuleSwitcher } from './ModuleSwitcher';
import { useLocationNavVisible } from '@/lib/location-intel/useLocationNav';
import { evaluateRouteAccess } from '@/lib/workspace/route-access';
import type { WorkspaceModuleKey } from '@/lib/workspace/module-visibility';

const PRESERVED_ACRONYMS = new Set(['HR', 'AI', 'UI', 'QA']);

function formatGroupLabel(label: string): string {
  return label
    .trim()
    .split(/\s+/)
    .map((word, idx) => {
      if (PRESERVED_ACRONYMS.has(word)) return word;
      if (idx === 0) return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
      return word.toLowerCase();
    })
    .join(' ');
}

export interface MobileNavProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTopBar?: boolean;
}

export function MobileNav({
  open: controlledOpen,
  onOpenChange,
  hideTopBar = false,
}: MobileNavProps = {}) {
  const pathname = usePathname();
  const [internalOpen, setInternalOpen] = useState(false);
  const drawerOpen = controlledOpen ?? internalOpen;
  const setDrawerOpen = (next: boolean) => {
    if (onOpenChange) onOpenChange(next);
    else setInternalOpen(next);
  };

  const closeBtnRef = useRef<HTMLButtonElement>(null);

  const {
    activeWorkspace,
    activeWorkspaceId,
    activePermissionMatrix,
    navigationGroups,
    workplaceAvailable,
    hasWorkplacePermission,
    securityContext,
    hasPermission,
    isModuleEnabled,
    isExternalClientOnly,
    hasResolvedContext,
    isLoading,
    isSwitching,
  } = useWorkspace();
  const { activeModule, attendanceAvailable, hrmsAvailable } = useModule();
  const isPersonal = (activeWorkspace?.type || '').toUpperCase() === 'PERSONAL';
  const contextSettled =
    hasResolvedContext &&
    !isLoading &&
    !isSwitching &&
    (Boolean(activeWorkspace) || isExternalClientOnly);
  const memberTypeOrRole = (
    activePermissionMatrix?.memberType ||
    activePermissionMatrix?.role?.key ||
    ''
  ).toUpperCase();
  const isRestrictedMember = [
    'GUEST',
    'PROJECT_COLLABORATOR',
    'CLIENT',
    'EXTERNAL_CLIENT',
    'CLIENT_EXTERNAL',
  ].includes(memberTypeOrRole);
  const isOwnerActor = Boolean(activeWorkspace?.isOwner || activePermissionMatrix?.isOwner);
  const hasAnyLocationPerm = [
    'location_intel.tracked',
    'location_intel.live_view',
    'location_intel.history_view',
    'location_intel.reports_view',
    'location_intel.exceptions_review',
    'location_intel.settings_manage',
    'location_intel.places_manage',
  ].some((p) => hasPermission?.(p));

  const locationNavVisible = useLocationNavVisible(
    contextSettled &&
      !isExternalClientOnly &&
      !isPersonal &&
      !isRestrictedMember &&
      hasAnyLocationPerm
      ? activeWorkspaceId
      : null,
    Boolean(isOwnerActor || hasPermission?.('location_intel.settings_manage')),
    Boolean(
      contextSettled &&
        !isExternalClientOnly &&
        !isPersonal &&
        !isRestrictedMember &&
        (isOwnerActor || hasAnyLocationPerm),
    ),
  );

  useEffect(() => {
    setDrawerOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  useEffect(() => {
    if (!drawerOpen) return;
    const before = document.activeElement as HTMLElement | null;
    closeBtnRef.current?.focus({ preventScroll: true });
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      before?.focus?.({ preventScroll: true });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawerOpen]);

  const canInviteInActive =
    contextSettled &&
    !isExternalClientOnly &&
    Boolean(activeWorkspace) &&
    !isPersonal &&
    !isRestrictedMember &&
    (isOwnerActor || hasPermission('invitation.create'));

  const resolvedGroups = useMemo(() => {
    if (!contextSettled) return [];

    const groups =
      navigationGroups && navigationGroups.length > 0
        ? navigationGroups
        : resolveFallbackNavigationGroups({
            workspaceType: activeWorkspace?.type,
            isOwner: Boolean(activeWorkspace?.isOwner || activePermissionMatrix?.isOwner),
            isExternalClientOnly,
            memberType: activePermissionMatrix?.memberType,
            roleKey: activePermissionMatrix?.role?.key || null,
            enabledModules:
              activeWorkspace?.enabledModules || activePermissionMatrix?.enabledModules || null,
            memberModuleAccess:
              activeWorkspace?.memberModuleAccess ||
              activePermissionMatrix?.memberModuleAccess ||
              null,
            workplaceAvailable,
            hasPermission,
            hasWorkplacePermission,
          });

    const targetModGroup =
      activeModule === 'hrms' && hrmsAvailable
        ? 'hrms'
        : activeModule === 'attendance' && attendanceAvailable
          ? 'attendance'
          : 'tasks';
    return groups
      .map((g) => ({
        ...g,
        items: g.items.filter((i) => {
          if (i.moduleGroup !== targetModGroup && i.moduleGroup !== 'client') return false;
          if (i.id === 'location-intelligence' && !locationNavVisible) return false;
          if (isPersonal && i.excludeInPersonal) return false;
          if (isRestrictedMember && i.excludeForGuest) return false;
          if (i.requiredModule && !isModuleEnabled(i.requiredModule as WorkspaceModuleKey)) return false;
          return evaluateRouteAccess({
            href: i.href,
            workspaceType: activeWorkspace?.type,
            memberType: activePermissionMatrix?.memberType,
            roleKey: activePermissionMatrix?.role?.key || null,
            isExternalClientOnly,
            isOwner: isOwnerActor,
            enabledModules: activeWorkspace?.enabledModules || activePermissionMatrix?.enabledModules || null,
            memberModuleAccess: activeWorkspace?.memberModuleAccess || activePermissionMatrix?.memberModuleAccess || null,
            workplaceAvailable,
            hasPermission,
            hasWorkplacePermission,
            isModuleVisible: (m) => isModuleEnabled(m as WorkspaceModuleKey),
          }).allowed;
        }),
      }))
      .filter((g) => g.items.length > 0);
  }, [
    contextSettled,
    navigationGroups,
    activeWorkspace,
    activePermissionMatrix,
    isExternalClientOnly,
    isPersonal,
    workplaceAvailable,
    hasPermission,
    hasWorkplacePermission,
    isModuleEnabled,
    activeModule,
    attendanceAvailable,
    hrmsAvailable,
    locationNavVisible,
  ]);

  return (
    <>
      {!hideTopBar && (
        <div className="flex md:hidden items-center justify-between gap-2 border-b border-border bg-surface px-3 h-14">
          <div className="min-w-0 flex-1">
            {isExternalClientOnly ? (
              <Link href="/client-portal" className="text-sm font-medium text-foreground">
                Client portal
              </Link>
            ) : (
              <WorkspaceSwitcher />
            )}
          </div>

          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-expanded={drawerOpen}
            aria-label="Open mobile navigation"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-foreground"
          >
            <Menu className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>
      )}

      {drawerOpen && (
        <div
          className="fixed inset-0 z-50 flex md:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation"
        >
          <div
            className="fixed inset-0 bg-black/50"
            onClick={() => setDrawerOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col border-r border-sidebar-border bg-sidebar text-foreground shadow-popover">
            <div className="flex h-14 items-center justify-between border-b border-sidebar-border px-4">
              <div className="min-w-0">
                <div className="truncate text-sm font-medium text-foreground">
                  {activeWorkspace?.name || 'Navigation'}
                </div>
                {securityContext?.role && (
                  <div className="truncate text-xs text-muted-foreground">
                    {securityContext.role.name}
                    {securityContext.designation ? ` · ${securityContext.designation}` : ''}
                  </div>
                )}
              </div>
              <button
                ref={closeBtnRef}
                type="button"
                aria-label="Close navigation"
                onClick={() => setDrawerOpen(false)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sidebar-hover hover:text-foreground"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>

            {!isExternalClientOnly && (
              <div className="border-b border-sidebar-border p-3">
                <WorkspaceSwitcher />
              </div>
            )}

            {(attendanceAvailable || hrmsAvailable) && (
              <div className="border-b border-sidebar-border p-3">
                <ModuleSwitcher />
              </div>
            )}

            <nav aria-label="Mobile workspace navigation" className="flex-1 overflow-y-auto p-3">
              {resolvedGroups.map((group, idx) => (
                <div key={group.key} className={cn(idx > 0 && 'mt-5')}>
                  <div className="mb-1.5 px-2 text-xs font-medium text-muted-foreground">
                    {formatGroupLabel(group.label)}
                  </div>
                  <ul className="space-y-0.5">
                    {group.items.map((item) => {
                      const Icon = resolveNavIcon(item.icon);
                      const active =
                        pathname === item.href ||
                        (item.href !== '/' && pathname?.startsWith(`${item.href}/`));
                      return (
                        <li key={item.id}>
                          <Link
                            href={item.href}
                            aria-current={active ? 'page' : undefined}
                            onClick={() => setDrawerOpen(false)}
                            className={cn(
                              'relative flex min-h-10 items-center gap-2.5 rounded-lg border px-2.5 py-2 text-sm transition-colors duration-150',
                              active
                                ? 'bg-sidebar-active border-border text-foreground font-medium shadow-card'
                                : 'border-transparent text-muted-foreground hover:bg-sidebar-hover hover:text-foreground',
                            )}
                          >
                            {active && (
                              <span
                                aria-hidden="true"
                                className="absolute left-0 top-2 bottom-2 w-0.5 rounded-full bg-primary"
                              />
                            )}
                            <span className="flex h-4 w-4 shrink-0 items-center justify-center [&_svg]:stroke-[1.5]">
                              <Icon className="h-4 w-4" aria-hidden />
                            </span>
                            <span className="truncate">{item.label}</span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </nav>

            {canInviteInActive && (
              <div className="border-t border-sidebar-border p-3">
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    window.dispatchEvent(new CustomEvent('workspace:open-invite'));
                  }}
                  className="flex h-9 w-full items-center justify-center gap-2 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover"
                >
                  <UserPlus className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
                  <span>Add person</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
