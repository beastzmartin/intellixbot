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
const AiTaskCreatorDialog = dynamic(() => import('@/components/tasks/ai/AiTaskCreatorDialog').then((m) => m.AiTaskCreatorDialog), { ssr: false });
const AddPersonModal = dynamic(() => import('@/components/people/AddPersonModal').then((m) => m.AddPersonModal), { ssr: false });
import { PlatformBanners } from '@/components/saas/PlatformBanners';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

const SIDEBAR_COLLAPSED_KEY = 'atmp_sidebar_collapsed';

/** Full-screen editors hide the app navigation while editing (Automation Studio builder). */
const FOCUS_ROUTES = /^\/automations\/(?!history$|templates$|settings$)[^/]+(\/advanced)?\/?$/;
export const isFocusRoute = (pathname: string | null) => Boolean(pathname && FOCUS_ROUTES.test(pathname));

/** The workspace shell is for signed-in people only, whichever layout mounts it. */
export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <ProtectedRoute>
      <AppShellFrame>{children}</AppShellFrame>
    </ProtectedRoute>
  );
}

function AppShellFrame({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  if (isFocusRoute(pathname)) return <FocusFrame>{children}</FocusFrame>;
  return <NavFrame>{children}</NavFrame>;
}

function FocusFrame({ children }: { children: React.ReactNode }) {
  const { activeWorkspaceId, isSwitching } = useWorkspace();
  return (
    <div id="main-content" className="min-h-screen bg-background text-foreground">
      {isSwitching && (
        <div className="fixed inset-0 z-40 bg-background/80">
          <PageLoader variant="page" label="Switching workspace" immediate />
        </div>
      )}
      <div key={activeWorkspaceId || 'no-ws'}>
        <RouteAccessGate>{children}</RouteAccessGate>
      </div>
    </div>
  );
}

function NavFrame({ children }: { children: React.ReactNode }) {
  const { activeWorkspaceId, isSwitching, refreshContext } = useWorkspace();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  const [aiCreateOpen, setAiCreateOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);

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
      setInviteOpen(true);
    };
    window.addEventListener('keydown', handleKey);
    window.addEventListener('workspace:open-invite', handleOpenInvite);
    return () => {
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('workspace:open-invite', handleOpenInvite);
    };
  }, []);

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
          onOpenQuickCreate={() => setQuickCreateOpen(true)}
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
          setQuickCreateOpen(true);
        }}
        onOpenAiTask={
          activeWorkspaceId
            ? () => {
                setCommandPaletteOpen(false);
                setAiCreateOpen(true);
              }
            : undefined
        }
      />

      {aiCreateOpen && (
      <AiTaskCreatorDialog
        isOpen={aiCreateOpen}
        onClose={() => setAiCreateOpen(false)}
        workspaceId={activeWorkspaceId || undefined}
      />
      )}

      {quickCreateOpen && (
        <QuickCreateTaskModal
          isOpen={quickCreateOpen}
          onClose={() => setQuickCreateOpen(false)}
          workspaceId={activeWorkspaceId || undefined}
        />
      )}

      {activeWorkspaceId && inviteOpen && (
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
