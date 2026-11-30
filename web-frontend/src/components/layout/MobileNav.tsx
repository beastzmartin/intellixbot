'use client';

import React, { useMemo, useState } from 'react';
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

export function MobileNav() {
  const pathname = usePathname();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const {
    activeWorkspace,
    activePermissionMatrix,
    navigationGroups,
    securityContext,
    hasPermission,
    isExternalClientOnly,
  } = useWorkspace();
  const { activeModule, attendanceAvailable } = useModule();

  const isPersonal = (activeWorkspace?.type || '').toUpperCase() === 'PERSONAL';
  const canInviteInActive =
    !isExternalClientOnly &&
    Boolean(activeWorkspace) &&
    !isPersonal &&
    (activeWorkspace?.isOwner ||
      hasPermission('invitation.create'));

  const resolvedGroups = useMemo(() => {
    const groups =
      navigationGroups && navigationGroups.length > 0
        ? navigationGroups
        : resolveFallbackNavigationGroups({
            workspaceType: activeWorkspace?.type,
            isOwner: Boolean(activeWorkspace?.isOwner || activePermissionMatrix?.isOwner),
            isExternalClientOnly,
            memberType: activePermissionMatrix?.memberType,
            enabledModules:
              activeWorkspace?.enabledModules || activePermissionMatrix?.enabledModules || null,
            memberModuleAccess:
              activeWorkspace?.memberModuleAccess || activePermissionMatrix?.memberModuleAccess || null,
            hasPermission,
          });

    const targetModGroup =
      activeModule === 'attendance' && attendanceAvailable ? 'attendance' : 'tasks';
    return groups
      .map((g) => ({
        ...g,
        items: g.items.filter(
          (i) => i.moduleGroup === targetModGroup || i.moduleGroup === 'client',
        ),
      }))
      .filter((g) => g.items.length > 0);
  }, [
    navigationGroups,
    activeWorkspace,
    activePermissionMatrix,
    isExternalClientOnly,
    hasPermission,
    activeModule,
    attendanceAvailable,
  ]);

  return (
    <>
      <div className="flex md:hidden items-center justify-between gap-2 border-b border-border bg-surface px-3 py-2">
        <div className="min-w-0 flex-1">
          {isExternalClientOnly ? (
            <Link href="/client-portal" className="text-sm font-bold text-primary">
              Client Portal
            </Link>
          ) : (
            <WorkspaceSwitcher />
          )}
        </div>

        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-background text-foreground"
          aria-label="Open mobile navigation"
        >
          <Menu className="h-5 w-5" />
        </button>
      </div>

      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div className="fixed inset-0 bg-black/50 backdrop-blur-xs" onClick={() => setDrawerOpen(false)} />
          <div className="relative z-10 flex h-full w-72 flex-col bg-sidebar text-foreground shadow-2xl border-r border-border">
            <div className="flex items-center justify-between border-b border-border px-4 py-3">
              <div className="min-w-0">
                <div className="truncate text-sm font-bold">{activeWorkspace?.name || 'Navigation'}</div>
                {securityContext?.role && (
                  <div className="truncate text-[10px] font-medium text-muted-foreground">
                    {securityContext.role.name}
                    {securityContext.designation ? ` · ${securityContext.designation}` : ''}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-surface-hover"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {attendanceAvailable && (
              <div className="border-b border-border p-3">
                <ModuleSwitcher />
              </div>
            )}

            <nav className="flex-1 overflow-y-auto p-3 space-y-4">
              {resolvedGroups.map((group) => (
                <div key={group.key} className="space-y-1">
                  <div className="px-2 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    {group.label}
                  </div>
                  {group.items.map((item) => {
                    const Icon = resolveNavIcon(item.icon);
                    const active =
                      pathname === item.href ||
                      (item.href !== '/' && pathname?.startsWith(`${item.href}/`));
                    return (
                      <Link
                        key={item.id}
                        href={item.href}
                        onClick={() => setDrawerOpen(false)}
                        className={cn(
                          'flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium',
                          active
                            ? 'bg-primary text-primary-foreground'
                            : 'text-muted-foreground hover:bg-sidebar-hover hover:text-foreground',
                        )}
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        <span>{item.label}</span>
                      </Link>
                    );
                  })}
                </div>
              ))}
            </nav>

            {canInviteInActive && (
              <div className="border-t border-border p-3">
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    window.dispatchEvent(new CustomEvent('workspace:open-invite'));
                  }}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground"
                >
                  <UserPlus className="h-4 w-4" />
                  Add Person
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
