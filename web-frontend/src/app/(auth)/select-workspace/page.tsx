'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronRight, Loader2, Lock } from 'lucide-react';
import { AuthShell, Notice } from '@/components/auth/AuthShell';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { resolveWorkspaceTypeLabel } from '@/lib/workspace/module-visibility';

function SelectWorkspace() {
  const router = useRouter();
  const { logout } = useAuth();
  const { workspaces, clientPortalAccess, switchWorkspace, switchError, isLoading, activeWorkspaceId } = useWorkspace();
  const [opening, setOpening] = useState<string | null>(null);
  const list = workspaces.filter((w) => w.status !== 'ARCHIVED');

  const open = async (id: string) => {
    setOpening(id);
    if (id === activeWorkspaceId) router.replace('/dashboard');
    else await switchWorkspace(id, { redirectTo: '/dashboard' });
    setOpening(null);
  };

  return (
    <AuthShell
      title="Choose a workspace"
      subtitle="You can switch at any time from the sidebar without signing in again."
      footer={
        <button type="button" onClick={() => void logout()} className="font-medium text-primary hover:underline">
          Sign out
        </button>
      }
    >
      {switchError && <Notice className="mb-4">{switchError}</Notice>}
      {isLoading && list.length === 0 ? (
        <Loader2 className="h-6 w-6 animate-spin text-primary" aria-label="Loading workspaces" />
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
          {list.map((w) => {
            const locked = Boolean(w.signInRequirements?.length);
            const role = w.isOwner ? 'Owner' : typeof w.role === 'string' ? w.role : w.role?.name || 'Member';
            return (
              <li key={w.id}>
                <button
                  type="button"
                  disabled={opening !== null}
                  onClick={() => void open(w.id)}
                  className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-surface-hover disabled:opacity-60"
                >
                  <span
                    className="h-8 w-8 shrink-0 rounded-lg"
                    style={{ backgroundColor: w.brandColor || '#4f46e5' }}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{w.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {resolveWorkspaceTypeLabel(w.type)}, {w.type === 'PERSONAL' ? 'private' : role}
                      {locked && ' — extra verification needed'}
                    </span>
                  </span>
                  {opening === w.id ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : locked ? (
                    <Lock className="h-4 w-4 text-muted-foreground" aria-hidden />
                  ) : (
                    <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden />
                  )}
                </button>
              </li>
            );
          })}
          {clientPortalAccess.length > 0 && (
            <li>
              <button
                type="button"
                onClick={() => router.replace('/client-portal')}
                className="flex w-full items-center gap-3 px-4 py-3.5 text-left hover:bg-surface-hover"
              >
                <span className="h-8 w-8 shrink-0 rounded-lg bg-warning" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">Client portal</span>
                  <span className="block text-xs text-muted-foreground">
                    {clientPortalAccess.length} shared {clientPortalAccess.length === 1 ? 'project' : 'projects'}
                  </span>
                </span>
                <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden />
              </button>
            </li>
          )}
        </ul>
      )}
    </AuthShell>
  );
}

export default function SelectWorkspacePage() {
  return (
    <ProtectedRoute>
      <SelectWorkspace />
    </ProtectedRoute>
  );
}
