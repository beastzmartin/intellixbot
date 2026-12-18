'use client';

import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { PageLoader } from '@/components/loading/PageLoader';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { cn } from '@/lib/utils';
import { Sidebar } from './Sidebar';
import { MobileNav } from './MobileNav';
import { Header } from './Header';
import { RouteAccessGate } from './RouteAccessGate';
import { CommandPalette } from './CommandPalette';
// Heavy dialogs load only when opened, so every page starts faster.
const QuickCreateTaskModal = dynamic(() => import('@/components/tasks/QuickCreateTaskModal').then((m) => m.QuickCreateTaskModal), { ssr: false });
const AddPersonModal = dynamic(() => import('@/components/people/AddPersonModal').then((m) => m.AddPersonModal), { ssr: false });
const WorkspaceAiAssistantDrawer = dynamic(
  () => import('@/components/ai/WorkspaceAiAssistantDrawer').then((m) => m.WorkspaceAiAssistantDrawer),
  { ssr: false },
);
import { PlatformBanners } from '@/components/saas/PlatformBanners';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

const SIDEBAR_COLLAPSED_KEY = 'atmp_sidebar_collapsed';

/** The workspace shell is for signed-in people only, whichever layout mounts it. */
export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <ProtectedRoute>
      <NavFrame>{children}</NavFrame>
    </ProtectedRoute>
  );
}

function NavFrame({ children }: { children: React.ReactNode }) {
  const {
    activeWorkspace,
    activeWorkspaceId,
    isExternalClientOnly,
    hasResolvedContext,
    isLoading,
    isSwitching,
    hasPermission,
    isModuleEnabled,
    refreshContext,
  } = useWorkspace();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  const [aiAssistantOpen, setAiAssistantOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);

  const contextSettled =
    hasResolvedContext &&
    !isLoading &&
    !isSwitching &&
    (Boolean(activeWorkspace) || isExternalClientOnly);
  const isPersonal = (activeWorkspace?.type || '').toUpperCase() === 'PERSONAL';
  const canQuickCreateTask =
    contextSettled &&
    !isExternalClientOnly &&
    Boolean(activeWorkspaceId) &&
    isModuleEnabled('tasks') &&
    hasPermission('task.create');
  const canUseAiTask = canQuickCreateTask && hasPermission('ai.use');
  const canUseAiAssistant =
    contextSettled &&
    !isExternalClientOnly &&
    Boolean(activeWorkspaceId) &&
    hasPermission('ai.use');
  const canInvite =
    contextSettled &&
    !isExternalClientOnly &&
    Boolean(activeWorkspace) &&
    !isPersonal &&
    Boolean(activeWorkspace?.isOwner || hasPermission('invitation.create'));

  useEffect(() => {
    try {
      const saved = localStorage.getItem(SIDEBAR_COLLAPSED_KEY);
      if (saved === '1') setCollapsed(true);
    } catch {
      // Ignore storage access failures
    }
  }, []);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0');
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((v) => !v);
      }
    };
    const handleOpenInvite = () => {
      if (canInvite) setInviteOpen(true);
    };
    window.addEventListener('keydown', handleKey);
    window.addEventListener('workspace:open-invite', handleOpenInvite);
    return () => {
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('workspace:open-invite', handleOpenInvite);
    };
  }, [canInvite]);

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col md:flex-row">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-[80] focus:rounded-lg focus:border focus:border-border focus:bg-surface focus:px-3 focus:py-1.5 focus:text-xs focus:font-medium focus:text-foreground focus:shadow-popover"
      >
        Skip to content
      </a>

      <Sidebar collapsed={collapsed} onToggleCollapse={toggleCollapsed} />

      <div
        className={cn(
          'flex-1 flex flex-col min-w-0',
          collapsed ? 'md:pl-16' : 'md:pl-[248px]',
        )}
      >
        <MobileNav
          open={mobileNavOpen}
          onOpenChange={setMobileNavOpen}
          hideTopBar
        />
        <Header
          sidebarCollapsed={collapsed}
          onToggleSidebar={toggleCollapsed}
          onOpenMobileNav={() => setMobileNavOpen(true)}
          onOpenCommandPalette={() => setCommandPaletteOpen(true)}
          onOpenQuickCreate={() => {
            if (canQuickCreateTask) setQuickCreateOpen(true);
          }}
          onOpenAiAssistant={() => {
            if (canUseAiAssistant) setAiAssistantOpen(true);
          }}
        />
        <PlatformBanners />
        <main
          id="main-content"
          tabIndex={-1}
          className="relative flex-1 px-4 py-5 sm:px-6 sm:py-6 lg:px-8 max-w-[1480px] mx-auto w-full outline-none"
        >
          {isSwitching && (
            <div className="fixed inset-0 z-40 bg-background/80">
              <PageLoader variant="page" label="Switching workspace" immediate />
            </div>
          )}
          <div key={activeWorkspaceId || 'no-ws'}>
            <RouteAccessGate>{children}</RouteAccessGate>
          </div>
        </main>
      </div>

      <CommandPalette
        isOpen={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        onOpenQuickTask={() => {
          setCommandPaletteOpen(false);
          if (canQuickCreateTask) setQuickCreateOpen(true);
        }}
        onOpenAiTask={
          canUseAiTask
            ? () => {
                // One composer for every way in: AI lives inside "New task"
                setCommandPaletteOpen(false);
                setQuickCreateOpen(true);
              }
            : undefined
        }
        onOpenAiAssistant={
          canUseAiAssistant
            ? () => {
                setCommandPaletteOpen(false);
                setAiAssistantOpen(true);
              }
            : undefined
        }
      />

      {canUseAiAssistant && activeWorkspaceId && (
        <WorkspaceAiAssistantDrawer
          open={aiAssistantOpen}
          onClose={() => setAiAssistantOpen(false)}
          workspaceId={activeWorkspaceId}
          workspaceName={activeWorkspace?.name}
        />
      )}

      {canQuickCreateTask && quickCreateOpen && (
        <QuickCreateTaskModal
          isOpen={quickCreateOpen}
          onClose={() => setQuickCreateOpen(false)}
          workspaceId={activeWorkspaceId || undefined}
        />
      )}

      {canInvite && activeWorkspaceId && inviteOpen && (
        <AddPersonModal
          isOpen={inviteOpen}
          onClose={() => setInviteOpen(false)}
          workspaceId={activeWorkspaceId}
          roles={[]}
          departments={[]}
          members={[]}
          onInvited={() => {
            void refreshContext();
          }}
        />
      )}
    </div>
  );
}
