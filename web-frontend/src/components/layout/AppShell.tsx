'use client';

import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { cn } from '@/lib/utils';
import { Sidebar } from './Sidebar';
import { MobileNav } from './MobileNav';
import { Header } from './Header';
import { RouteAccessGate } from './RouteAccessGate';
import { CommandPalette } from './CommandPalette';
import { QuickCreateTaskModal } from '@/components/tasks/QuickCreateTaskModal';
import { AddPersonModal } from '@/components/people/AddPersonModal';
import { PlatformBanners } from '@/components/saas/PlatformBanners';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

/** The workspace shell is for signed-in people only, whichever layout mounts it. */
export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <ProtectedRoute>
      <AppShellFrame>{children}</AppShellFrame>
    </ProtectedRoute>
  );
}

function AppShellFrame({ children }: { children: React.ReactNode }) {
  const { activeWorkspace, activeWorkspaceId, isSwitching, refreshContext } = useWorkspace();
  const [collapsed, setCollapsed] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);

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
      <Sidebar collapsed={collapsed} onToggleCollapse={() => setCollapsed(!collapsed)} />
      <div
        className={cn(
          'flex-1 flex flex-col min-w-0 transition-all duration-300',
          collapsed ? 'md:pl-16' : 'md:pl-64',
        )}
      >
        {activeWorkspace?.brandColor && (
          <div
            className="h-0.5 w-full shrink-0"
            style={{ backgroundColor: activeWorkspace.brandColor }}
          />
        )}
        <MobileNav />
        <Header
          sidebarCollapsed={collapsed}
          onToggleSidebar={() => setCollapsed(!collapsed)}
          onOpenCommandPalette={() => setCommandPaletteOpen(true)}
          onOpenQuickCreate={() => setQuickCreateOpen(true)}
        />
        <PlatformBanners />
        <main className="relative flex-1 p-4 md:p-8 max-w-7xl mx-auto w-full">
          {isSwitching && (
            <div className="fixed inset-0 z-40 flex items-center justify-center bg-background/70 backdrop-blur-xs">
              <div className="flex items-center gap-3 rounded-2xl border border-border bg-surface px-5 py-3 shadow-xl">
                <Loader2 className="h-5 w-5 animate-spin text-primary" />
                <span className="text-sm font-semibold text-foreground">
                  Switching workspace...
                </span>
              </div>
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
      />

      <QuickCreateTaskModal
        isOpen={quickCreateOpen}
        onClose={() => setQuickCreateOpen(false)}
        workspaceId={activeWorkspaceId || undefined}
      />

      {activeWorkspaceId && (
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
