'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Briefcase,
  CheckCircle2,
  ExternalLink,
  FolderKanban,
  Globe,
  Layers,
  Lock,
  LogOut,
  MailCheck,
  Moon,
  Plus,
  RefreshCw,
  Settings,
  Shield,
  Star,
  Sun,
  User,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Avatar } from '@/components/ui/Avatar';
import { cn } from '@/lib/utils';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { workspacesApi } from '@/lib/api/workspaces.api';
import { resolveWorkspaceTypeLabel } from '@/lib/workspace/module-visibility';
import { useTheme } from '@/components/theme/ThemeProvider';
import { CreateWorkspaceWizardModal } from '@/components/workspaces/CreateWorkspaceWizardModal';

type GlobalMyWorkData = Awaited<ReturnType<typeof workspacesApi.getGlobalMyWork>>;

export interface AccountCenterModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: 'profile' | 'workspaces' | 'my-work' | 'invitations';
}

export function AccountCenterModal({
  isOpen,
  onClose,
  initialTab = 'profile',
}: AccountCenterModalProps) {
  const { user, logout } = useAuth();
  const {
    workspaces,
    activeWorkspaceId,
    personalWorkspace,
    accountType,
    clientPortalAccess,
    pendingInvitations,
    switchWorkspace,
    toggleFavoriteWorkspace,
    hasPermission,
    canUseWorkspaces,
  } = useWorkspace();
  const { theme, setTheme } = useTheme();

  const [tab, setTab] = useState<'profile' | 'workspaces' | 'my-work' | 'invitations'>(initialTab);
  const [globalWork, setGlobalWork] = useState<GlobalMyWorkData | null>(null);
  const [loadingWork, setLoadingWork] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setTab(canUseWorkspaces ? initialTab : initialTab === 'invitations' ? initialTab : 'profile');
  }, [isOpen, initialTab, canUseWorkspaces]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen || tab !== 'my-work') return;
    let cancelled = false;
    setLoadingWork(true);
    workspacesApi
      .getGlobalMyWork()
      .then((res) => {
        if (!cancelled) setGlobalWork(res);
      })
      .catch(() => {
        if (!cancelled) setGlobalWork(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingWork(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, tab]);

  if (!isOpen) return null;

  const clientWorkspaces = Array.isArray(clientPortalAccess) ? clientPortalAccess : [];

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Account center"
          className="w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden rounded-2xl border border-border bg-surface-elevated text-foreground shadow-popover"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-4 border-b border-border px-5 py-4">
            <div className="flex items-center gap-3 min-w-0">
              <Avatar
                src={user?.avatarUrl}
                name={user?.displayName || user?.phoneNumber || 'U'}
                className="h-10 w-10"
              />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="truncate text-base font-medium text-foreground">
                    {user?.displayName || 'Account center'}
                  </h2>
                  <Badge variant="secondary">
                    {accountType || 'INTERNAL'}
                  </Badge>
                </div>
                <p className="truncate text-xs text-muted-foreground">
                  {[user?.phoneNumber, user?.email].filter(Boolean).join(' · ')}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
              aria-label="Close account center"
            >
              <X className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </div>

          {/* Navigation Tabs */}
          <div className="flex flex-wrap gap-1 border-b border-border bg-muted/40 px-5 py-2" role="tablist">
            {[
              { id: 'profile', label: 'My account', icon: User },
              ...(canUseWorkspaces
                ? [
                    { id: 'workspaces', label: `Workspaces (${workspaces.length})`, icon: Briefcase },
                    { id: 'my-work', label: 'Cross-workspace work', icon: Layers },
                  ]
                : []),
              {
                id: 'invitations',
                label: `Invitations${pendingInvitations.length ? ` (${pendingInvitations.length})` : ''}`,
                icon: MailCheck,
              },
            ].map((item) => {
              const Icon = item.icon;
              const isSelected = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setTab(item.id as any)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors duration-150',
                    isSelected
                      ? 'bg-surface text-foreground border border-border shadow-card'
                      : 'border border-transparent text-muted-foreground hover:text-foreground',
                  )}
                >
                  <Icon className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto p-5 space-y-5">
            {tab === 'profile' && (
              <div className="space-y-5">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="rounded-xl border border-border bg-background p-4 space-y-1">
                    <div className="text-xs font-medium text-muted-foreground">
                      Identity & access
                    </div>
                    <div className="text-sm font-medium text-foreground">
                      {user?.displayName || 'Verified account'}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {user?.phoneNumber || 'No mobile number added'}
                    </div>
                    {user?.email && <div className="text-xs text-muted-foreground">{user.email}</div>}
                  </div>

                  <div className="rounded-xl border border-border bg-background p-4 space-y-2">
                    <div className="text-xs font-medium text-muted-foreground">
                      Appearance
                    </div>
                    <div className="flex items-center gap-1.5">
                      {[
                        { value: 'light', label: 'Light', icon: Sun },
                        { value: 'dark', label: 'Dark', icon: Moon },
                        { value: 'system', label: 'System', icon: Globe },
                      ].map((opt) => {
                        const Icon = opt.icon;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => setTheme(opt.value as any)}
                            className={cn(
                              'flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors duration-150',
                              theme === opt.value
                                ? 'border-border-strong bg-surface-active text-foreground'
                                : 'border-border bg-surface text-muted-foreground hover:text-foreground',
                            )}
                          >
                            <Icon className="h-3.5 w-3.5" strokeWidth={1.5} />
                            <span>{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {personalWorkspace && (
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-border bg-background p-4">
                    <div className="flex items-center gap-3">
                      <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-surface text-muted-foreground">
                        <Lock className="h-4 w-4" strokeWidth={1.5} />
                      </div>
                      <div>
                        <div className="text-sm font-medium text-foreground">
                          {personalWorkspace.name}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          Private personal tasks, ideas, and deadlines
                        </div>
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant={activeWorkspaceId === personalWorkspace.id ? 'secondary' : 'primary'}
                      onClick={() => {
                        onClose();
                        void switchWorkspace(personalWorkspace.id, { redirectTo: '/dashboard' });
                      }}
                    >
                      {activeWorkspaceId === personalWorkspace.id ? 'Active' : 'Open personal'}
                    </Button>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href="/account" onClick={onClose}>
                      <Button size="sm" className="gap-1.5">
                        <Shield className="h-3.5 w-3.5" strokeWidth={1.5} />
                        Account & security
                      </Button>
                    </Link>
                    <Link href="/notifications" onClick={onClose}>
                      <Button size="sm" variant="outline">
                        Notifications
                      </Button>
                    </Link>
                    {canUseWorkspaces && hasPermission('workspaces.view') && (
                      <Link href="/workspaces" onClick={onClose}>
                        <Button size="sm" variant="outline">
                          Workspaces
                        </Button>
                      </Link>
                    )}
                    {hasPermission('billing.view') && (
                      <Link href="/billing" onClick={onClose}>
                        <Button size="sm" variant="outline">
                          Billing
                        </Button>
                      </Link>
                    )}
                    <Link href="/support" onClick={onClose}>
                      <Button size="sm" variant="outline">
                        Support
                      </Button>
                    </Link>
                    {hasPermission('settings.update') && (
                      <Link href="/settings" onClick={onClose}>
                        <Button size="sm" variant="outline" className="gap-1.5">
                          <Settings className="h-3.5 w-3.5" strokeWidth={1.5} />
                          Workspace settings
                        </Button>
                      </Link>
                    )}
                  </div>

                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => {
                      onClose();
                      void logout();
                    }}
                    className="gap-1.5"
                  >
                    <LogOut className="h-3.5 w-3.5" strokeWidth={1.5} />
                    Sign out
                  </Button>
                </div>
              </div>
            )}

            {tab === 'workspaces' && canUseWorkspaces && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <p className="text-xs text-muted-foreground">
                    Switching isolates requests, routes, permissions, and notifications per tab.
                  </p>
                  <Button
                    size="sm"
                    onClick={() => setWizardOpen(true)}
                    className="gap-1.5 text-xs"
                  >
                    <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
                    New workspace
                  </Button>
                </div>

                <div className="space-y-2">
                  {workspaces.map((ws) => {
                    const isActive = ws.id === activeWorkspaceId;
                    const label = resolveWorkspaceTypeLabel(ws.type);
                    return (
                      <div
                        key={ws.id}
                        className={cn(
                          'flex items-center justify-between gap-3 rounded-xl border p-3.5',
                          isActive ? 'border-border-strong bg-background' : 'border-border bg-background/60',
                        )}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{ backgroundColor: ws.brandColor || '#4f46e5' }}
                            />
                            <span className="truncate text-sm font-medium text-foreground">{ws.name}</span>
                            <Badge variant="secondary">{label}</Badge>
                            {isActive && <Badge>Current</Badge>}
                          </div>
                          <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                            <span>
                              Role:{' '}
                              {ws.isOwner
                                ? 'Owner'
                                : typeof ws.role === 'string'
                                  ? ws.role
                                  : ws.role?.name || 'Member'}
                            </span>
                            {ws.businessName && <span>· {ws.businessName}</span>}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void toggleFavoriteWorkspace(ws.id)}
                            className="rounded-lg p-1.5 text-muted-foreground hover:bg-surface-hover"
                            title="Toggle favorite"
                            aria-label={`Favorite ${ws.name}`}
                          >
                            <Star
                              className={cn(
                                'h-4 w-4',
                                ws.isFavorite && 'fill-warning text-warning',
                              )}
                              strokeWidth={1.5}
                            />
                          </button>
                          <Button
                            size="sm"
                            variant={isActive ? 'secondary' : 'primary'}
                            disabled={isActive}
                            onClick={() => {
                              onClose();
                              void switchWorkspace(ws.id);
                            }}
                          >
                            {isActive ? 'Active' : 'Switch'}
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {clientWorkspaces.length > 0 && (
                  <div className="rounded-xl border border-border bg-background p-4 flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <FolderKanban className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
                      <div>
                        <div className="text-sm font-medium text-foreground">External client portal</div>
                        <div className="text-xs text-muted-foreground">
                          Access shared deliverables across {clientWorkspaces.length || 1} organization(s)
                        </div>
                      </div>
                    </div>
                    <Link href="/client-portal" onClick={onClose}>
                      <Button size="sm" variant="outline" className="gap-1.5">
                        <span>Open portal</span>
                        <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.5} />
                      </Button>
                    </Link>
                  </div>
                )}
              </div>
            )}

            {tab === 'my-work' && canUseWorkspaces && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-medium text-foreground">
                      Tasks across workspaces
                    </h3>
                    <p className="text-xs text-muted-foreground">
                      Assigned tasks aggregated across your workspaces
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setLoadingWork(true);
                      workspacesApi
                        .getGlobalMyWork()
                        .then((r) => setGlobalWork(r))
                        .finally(() => setLoadingWork(false));
                    }}
                    className="gap-1.5 text-xs"
                  >
                    <RefreshCw className={cn('h-3.5 w-3.5', loadingWork && 'animate-spin')} strokeWidth={1.5} />
                    Refresh
                  </Button>
                </div>

                {loadingWork ? (
                  <div className="py-8 text-center text-xs text-muted-foreground">
                    Loading tasks
                  </div>
                ) : !globalWork || globalWork.items.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-border py-10 text-center text-xs text-muted-foreground">
                    No active assigned tasks across your workspaces
                  </div>
                ) : (
                  <div className="space-y-2">
                    {globalWork.items.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-3 rounded-xl border border-border bg-background p-3 hover:bg-surface-hover transition-colors"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-medium text-foreground">
                              {item.title}
                            </span>
                            {item.status?.name && (
                              <Badge variant="secondary">{item.status.name}</Badge>
                            )}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                            <span className="inline-flex items-center gap-1 font-medium text-foreground">
                              <Shield className="h-3 w-3 text-muted-foreground" strokeWidth={1.5} />
                              {item.workspace?.name || 'Workspace'}
                            </span>
                            {item.project?.name && <span>· {item.project.name}</span>}
                            {item.dueDate && (
                              <span className="tabular-nums">· Due {new Date(item.dueDate).toLocaleDateString()}</span>
                            )}
                          </div>
                        </div>

                        {item.workspace?.id && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              onClose();
                              void switchWorkspace(item.workspace!.id, { redirectTo: '/my-tasks' });
                            }}
                          >
                            Open workspace
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === 'invitations' && (
              <div className="space-y-3">
                {pendingInvitations.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-border py-10 text-center text-xs text-muted-foreground">
                    No pending workspace invitations
                  </div>
                ) : (
                  pendingInvitations.map((inv) => (
                    <div
                      key={inv.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-warning/30 bg-warning/5 p-4"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <CheckCircle2 className="h-4 w-4 text-warning" strokeWidth={1.5} />
                          <span className="text-sm font-medium text-foreground">
                            {inv.workspaceName}
                          </span>
                          <Badge variant="secondary">{inv.roleName}</Badge>
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                          Invited by {inv.inviterName} · Expires{' '}
                          {new Date(inv.expiresAt).toLocaleDateString()}
                        </p>
                      </div>
                      <Link href="/account?tab=invitations" onClick={onClose}>
                        <Button size="sm">Review & accept</Button>
                      </Link>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <CreateWorkspaceWizardModal
        isOpen={wizardOpen}
        onClose={() => setWizardOpen(false)}
        onCreated={() => {
          onClose();
        }}
      />
    </>
  );
}
