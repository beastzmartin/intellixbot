'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowDown,
  ArrowUp,
  Briefcase,
  Building2,
  Check,
  ChevronDown,
  ExternalLink,
  FolderKanban,
  Loader2,
  Lock,
  MailCheck,
  Pin,
  Plus,
  Search,
  Settings,
  Star,
  User,
  UserPlus,
  Users,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Workspace } from '@/lib/api/workspaces.api';
import { notificationsApi } from '@/lib/api/notifications.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { resolveWorkspaceTypeLabel } from '@/lib/workspace/module-visibility';
import { CreateWorkspaceWizardModal } from '@/components/workspaces/CreateWorkspaceWizardModal';

export interface WorkspaceSwitcherProps {
  collapsed?: boolean;
}

function getWorkspaceInitials(name?: string | null): string {
  const words = (name || 'WS').trim().split(/\s+/).filter(Boolean);
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0] || ''}${words[1][0] || ''}`.toUpperCase();
}

function getWorkspaceTypeBadgeClass(type?: string | null): string {
  const label = resolveWorkspaceTypeLabel(type);
  if (label === 'Personal') {
    return 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20';
  }
  if (label === 'Team') {
    return 'bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/20';
  }
  return 'bg-primary/10 text-primary border-primary/20';
}

function getWorkspaceRoleLabel(ws?: Workspace | null): string {
  if (!ws) return 'Member';
  if (ws.isOwner) return 'Owner';
  if (typeof ws.role === 'string') return ws.role;
  return ws.role?.name || ws.role?.key || 'Member';
}

export function WorkspaceSwitcher({ collapsed = false }: WorkspaceSwitcherProps) {
  const router = useRouter();
  const {
    workspaces,
    activeWorkspace,
    activeWorkspaceId,
    personalWorkspace,
    clientPortalAccess,
    pendingInvitations,
    isSwitching,
    canUseWorkspaces,
    hasPermission,
    switchWorkspace,
    toggleFavoriteWorkspace,
    togglePinWorkspace,
    reorderWorkspaces,
  } = useWorkspace();

  const [open, setOpen] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [highlightedIdx, setHighlightedIdx] = useState(0);
  const [unreadByWorkspace, setUnreadByWorkspace] = useState<Record<string, number>>({});

  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    if (open) {
      document.addEventListener('mousedown', handleOutside);
    }
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  useEffect(() => {
    if (open) {
      setHighlightedIdx(0);
      setTimeout(() => searchInputRef.current?.focus(), 20);
      notificationsApi
        .getUnreadByWorkspace()
        .then((res) => setUnreadByWorkspace(res?.byWorkspace || {}))
        .catch(() => null);
    } else {
      setSearch('');
    }
  }, [open]);

  const query = search.trim().toLowerCase();

  const orgWorkspaces = useMemo(
    () => workspaces.filter((ws) => (ws.type || '').toUpperCase() !== 'PERSONAL'),
    [workspaces],
  );

  const favoriteAndPinnedWorkspaces = useMemo(
    () =>
      workspaces.filter((ws) => {
        if (!ws.isFavorite && !ws.isPinned) return false;
        if (!query) return true;
        return (
          ws.name.toLowerCase().includes(query) ||
          (ws.businessName || '').toLowerCase().includes(query) ||
          resolveWorkspaceTypeLabel(ws.type).toLowerCase().includes(query)
        );
      }),
    [workspaces, query],
  );

  const recentWorkspaces = useMemo(() => {
    return [...orgWorkspaces]
      .filter((ws) => Boolean(ws.lastVisitedAt))
      .sort((a, b) => new Date(b.lastVisitedAt || 0).getTime() - new Date(a.lastVisitedAt || 0).getTime())
      .slice(0, 3);
  }, [orgWorkspaces]);

  const filteredOrgWorkspaces = useMemo(() => {
    if (!query) return orgWorkspaces;
    return orgWorkspaces.filter(
      (ws) =>
        ws.name.toLowerCase().includes(query) ||
        (ws.businessName || '').toLowerCase().includes(query) ||
        getWorkspaceRoleLabel(ws).toLowerCase().includes(query) ||
        resolveWorkspaceTypeLabel(ws.type).toLowerCase().includes(query),
    );
  }, [orgWorkspaces, query]);

  const showPersonalInSearch = useMemo(() => {
    if (!personalWorkspace) return false;
    if (!query) return true;
    return (
      personalWorkspace.name.toLowerCase().includes(query) ||
      'personal private'.includes(query)
    );
  }, [personalWorkspace, query]);

  const flatSelectable = useMemo(() => {
    const seen = new Set<string>();
    const list: Workspace[] = [];
    const pushUnique = (ws?: Workspace | null) => {
      if (!ws || seen.has(ws.id)) return;
      seen.add(ws.id);
      list.push(ws);
    };
    if (showPersonalInSearch) pushUnique(personalWorkspace);
    favoriteAndPinnedWorkspaces.forEach(pushUnique);
    filteredOrgWorkspaces.forEach(pushUnique);
    return list;
  }, [showPersonalInSearch, personalWorkspace, favoriteAndPinnedWorkspaces, filteredOrgWorkspaces]);

  const handleSelectWorkspace = useCallback(
    async (ws: Workspace) => {
      setOpen(false);
      if (ws.id === activeWorkspaceId) return;
      await switchWorkspace(ws.id);
    },
    [activeWorkspaceId, switchWorkspace],
  );

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!canOpen) return;
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIdx((idx) => (flatSelectable.length ? (idx + 1) % flatSelectable.length : 0));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIdx((idx) =>
        flatSelectable.length ? (idx - 1 + flatSelectable.length) % flatSelectable.length : 0,
      );
      return;
    }
    if (e.key === 'Enter' && flatSelectable[highlightedIdx]) {
      e.preventDefault();
      void handleSelectWorkspace(flatSelectable[highlightedIdx]);
    }
  };

  const handleMoveWorkspace = async (e: React.MouseEvent, workspaceId: string, direction: -1 | 1) => {
    e.stopPropagation();
    const ids = orgWorkspaces.map((w) => w.id);
    const index = ids.indexOf(workspaceId);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= ids.length) return;
    const nextIds = [...ids];
    const [removed] = nextIds.splice(index, 1);
    nextIds.splice(target, 0, removed);
    const orderedAll = personalWorkspace ? [personalWorkspace.id, ...nextIds] : nextIds;
    await reorderWorkspaces(orderedAll);
  };

  const canInviteInActive =
    Boolean(activeWorkspace) &&
    (activeWorkspace?.type || '').toUpperCase() !== 'PERSONAL' &&
    (activeWorkspace?.isOwner ||
      hasPermission('invitation.create'));

  const canManageSettings =
    Boolean(activeWorkspace) &&
    (activeWorkspace?.isOwner ||
      hasPermission('settings.read') ||
      hasPermission('workspace.update'));

  // Team members see where they work; they only get a list when they were added to more than one company
  const canOpen = canUseWorkspaces || orgWorkspaces.length > 1 || (clientPortalAccess || []).length > 0;

  const activeColor = activeWorkspace?.brandColor || '#4f46e5';
  const activeTypeLabel = resolveWorkspaceTypeLabel(activeWorkspace?.type);
  const clientWorkspaces = Array.isArray(clientPortalAccess) ? clientPortalAccess : [];

  const renderWorkspaceRow = (ws: Workspace, showReorder = false, orgIndex = 0) => {
    const isActive = ws.id === activeWorkspaceId;
    const isPersonal = (ws.type || '').toUpperCase() === 'PERSONAL';
    const typeLabel = resolveWorkspaceTypeLabel(ws.type);
    const color = ws.brandColor || (isPersonal ? '#10b981' : '#4f46e5');
    const isHighlighted = flatSelectable[highlightedIdx]?.id === ws.id;

    return (
      <div
        key={ws.id}
        role="option"
        aria-selected={isActive}
        onClick={() => void handleSelectWorkspace(ws)}
        className={cn(
          'group flex cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 transition-colors',
          isActive
            ? 'bg-primary/10 text-foreground'
            : isHighlighted
              ? 'bg-surface-hover text-foreground'
              : 'hover:bg-surface-hover text-foreground',
        )}
      >
        <div
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-bold text-white shadow-xs"
          style={{ backgroundColor: color }}
        >
          {ws.logoUrl ? (
            <img src={ws.logoUrl} alt={ws.name} className="h-full w-full rounded-lg object-cover" />
          ) : isPersonal ? (
            <Lock className="h-3.5 w-3.5" />
          ) : (
            getWorkspaceInitials(ws.name)
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-xs font-semibold text-foreground">{ws.name}</span>
            {isActive && <Check className="h-3.5 w-3.5 shrink-0 text-primary" />}
            {(unreadByWorkspace[ws.id] || 0) > 0 && (
              <span
                className="ml-auto rounded-full bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-bold text-rose-600 dark:text-rose-400 tabular-nums"
                title={`${unreadByWorkspace[ws.id]} unread notifications`}
              >
                {unreadByWorkspace[ws.id] > 99 ? '99+' : unreadByWorkspace[ws.id]}
              </span>
            )}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
            <span className={cn('rounded border px-1 py-0 font-medium', getWorkspaceTypeBadgeClass(ws.type))}>
              {typeLabel}
            </span>
            <span>{getWorkspaceRoleLabel(ws)}</span>
            {!isPersonal && typeof ws.memberCount === 'number' && ws.memberType !== 'EXTERNAL_CLIENT' && (
              <span>· {ws.memberCount} members</span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5 opacity-80 group-hover:opacity-100">
          {showReorder && !query && orgWorkspaces.length > 1 && (
            <>
              <button
                type="button"
                disabled={orgIndex === 0}
                onClick={(e) => void handleMoveWorkspace(e, ws.id, -1)}
                className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground disabled:opacity-30"
                title="Move up"
                aria-label={`Move ${ws.name} up`}
              >
                <ArrowUp className="h-3 w-3" />
              </button>
              <button
                type="button"
                disabled={orgIndex === orgWorkspaces.length - 1}
                onClick={(e) => void handleMoveWorkspace(e, ws.id, 1)}
                className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground disabled:opacity-30"
                title="Move down"
                aria-label={`Move ${ws.name} down`}
              >
                <ArrowDown className="h-3 w-3" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void toggleFavoriteWorkspace(ws.id);
            }}
            className={cn(
              'rounded p-1 transition-colors hover:bg-background',
              ws.isFavorite ? 'text-amber-500' : 'text-muted-foreground hover:text-amber-500',
            )}
            title={ws.isFavorite ? 'Remove favorite' : 'Favorite workspace'}
            aria-label={`Favorite ${ws.name}`}
          >
            <Star className={cn('h-3.5 w-3.5', ws.isFavorite && 'fill-amber-500')} />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void togglePinWorkspace(ws.id);
            }}
            className={cn(
              'rounded p-1 transition-colors hover:bg-background',
              ws.isPinned ? 'text-primary' : 'text-muted-foreground hover:text-primary',
            )}
            title={ws.isPinned ? 'Unpin workspace' : 'Pin workspace'}
            aria-label={`Pin ${ws.name}`}
          >
            <Pin className={cn('h-3.5 w-3.5', ws.isPinned && 'fill-primary/20')} />
          </button>
        </div>
      </div>
    );
  };

  return (
    <>
      <div ref={containerRef} className="relative w-full" onKeyDown={handleKeyDown}>
        {collapsed ? (
          <button
            type="button"
            onClick={() => canOpen && setOpen((v) => !v)}
            disabled={!canOpen}
            aria-expanded={canOpen ? open : undefined}
            aria-haspopup={canOpen ? 'listbox' : undefined}
            aria-label={canOpen ? 'Switch workspace' : activeWorkspace?.name || 'Workspace'}
            title={activeWorkspace ? `${activeWorkspace.name} (${activeTypeLabel})` : 'Switch Workspace'}
            className="mx-auto flex h-9 w-9 items-center justify-center rounded-xl text-xs font-bold text-white shadow-xs transition-transform hover:scale-105 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary"
            style={{ backgroundColor: activeColor }}
          >
            {isSwitching ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : activeWorkspace?.logoUrl ? (
              <img
                src={activeWorkspace.logoUrl}
                alt={activeWorkspace.name}
                className="h-full w-full rounded-xl object-cover"
              />
            ) : (activeWorkspace?.type || '').toUpperCase() === 'PERSONAL' ? (
              <User className="h-4 w-4" />
            ) : (
              getWorkspaceInitials(activeWorkspace?.name)
            )}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => canOpen && setOpen((v) => !v)}
            disabled={!canOpen}
            aria-expanded={canOpen ? open : undefined}
            aria-haspopup={canOpen ? 'listbox' : undefined}
            className="flex w-full min-w-0 items-center gap-2.5 rounded-xl border border-sidebar-border/70 bg-background/60 px-2.5 py-1.5 text-left transition-colors enabled:hover:bg-surface-hover focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary"
          >
            <div
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-bold text-white shadow-xs"
              style={{ backgroundColor: activeColor }}
            >
              {isSwitching ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : activeWorkspace?.logoUrl ? (
                <img
                  src={activeWorkspace.logoUrl}
                  alt={activeWorkspace.name}
                  className="h-full w-full rounded-lg object-cover"
                />
              ) : (activeWorkspace?.type || '').toUpperCase() === 'PERSONAL' ? (
                <User className="h-4 w-4" />
              ) : (
                getWorkspaceInitials(activeWorkspace?.name)
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-xs font-semibold text-foreground">
                  {activeWorkspace?.name || 'Select Workspace'}
                </span>
                {canUseWorkspaces && pendingInvitations.length > 0 && (
                  <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold text-white">
                    {pendingInvitations.length}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                <span>{activeTypeLabel}</span>
                <span>·</span>
                <span className="truncate">
                  {getWorkspaceRoleLabel(activeWorkspace)}
                </span>
              </div>
            </div>

            {canOpen && (
              <ChevronDown
                className={cn(
                  'h-4 w-4 shrink-0 text-muted-foreground transition-transform',
                  open && 'rotate-180',
                )}
              />
            )}
          </button>
        )}

        {open && canOpen && (
          <div
            role="listbox"
            aria-label="Workspaces"
            className={cn(
              'z-50 overflow-hidden rounded-2xl border border-border bg-surface text-foreground shadow-2xl',
              collapsed ? 'fixed left-16 top-3 w-80' : 'absolute left-0 right-0 top-full mt-2 min-w-[300px]',
            )}
          >
            <div className="border-b border-border p-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setHighlightedIdx(0);
                  }}
                  placeholder="Search workspaces..."
                  className="h-8 w-full rounded-lg border border-border bg-background pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-hidden focus:ring-2 focus:ring-primary/40"
                />
              </div>
            </div>

            <div className="max-h-[360px] space-y-3 overflow-y-auto p-2">
              {showPersonalInSearch && personalWorkspace && (
                <div>
                  <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Personal Workspace (Private)
                  </div>
                  {renderWorkspaceRow(personalWorkspace, false, 0)}
                </div>
              )}

              {favoriteAndPinnedWorkspaces.length > 0 && (
                <div>
                  <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Pinned & Favorites
                  </div>
                  <div className="space-y-0.5">
                    {favoriteAndPinnedWorkspaces.map((ws) => renderWorkspaceRow(ws, false, 0))}
                  </div>
                </div>
              )}

              {!query && recentWorkspaces.length > 0 && (
                <div>
                  <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Recent Workspaces
                  </div>
                  <div className="space-y-0.5">
                    {recentWorkspaces.map((ws) => renderWorkspaceRow(ws, false, 0))}
                  </div>
                </div>
              )}

              <div>
                <div className="flex items-center justify-between px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <span>Workspaces ({filteredOrgWorkspaces.length})</span>
                </div>
                {filteredOrgWorkspaces.length === 0 ? (
                  <p className="px-2 py-3 text-center text-xs text-muted-foreground">
                    No matching business or team workspaces.
                  </p>
                ) : (
                  <div className="space-y-0.5">
                    {filteredOrgWorkspaces.map((ws, idx) => renderWorkspaceRow(ws, true, idx))}
                  </div>
                )}
              </div>

              {clientWorkspaces.length > 0 && (
                <div className="border-t border-border pt-2">
                  <Link
                    href="/client-portal"
                    onClick={() => setOpen(false)}
                    className="flex items-center justify-between rounded-xl px-2.5 py-2 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover"
                  >
                    <span className="flex items-center gap-2">
                      <FolderKanban className="h-4 w-4 text-primary" />
                      <span>Client Portal ({clientWorkspaces.length || 1})</span>
                    </span>
                    <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" />
                  </Link>
                </div>
              )}

              {canUseWorkspaces && pendingInvitations.length > 0 && (
                <div className="border-t border-border pt-2">
                  <Link
                    href="/account?tab=invitations"
                    onClick={() => setOpen(false)}
                    className="flex items-center justify-between rounded-xl bg-amber-500/10 px-2.5 py-2 text-xs font-medium text-amber-700 transition-colors hover:bg-amber-500/15 dark:text-amber-300"
                  >
                    <span className="flex items-center gap-2">
                      <MailCheck className="h-4 w-4" />
                      <span>Pending Invitations</span>
                    </span>
                    <span className="rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
                      {pendingInvitations.length}
                    </span>
                  </Link>
                </div>
              )}
            </div>

            <div className="space-y-1 border-t border-border bg-background/50 p-2">
              {canInviteInActive && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    window.dispatchEvent(new CustomEvent('workspace:open-invite'));
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/10"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  Add Person to {activeWorkspace?.name}
                </button>
              )}

              {canUseWorkspaces && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setWizardOpen(true);
                }}
                className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover"
              >
                <Plus className="h-3.5 w-3.5 text-primary" />
                Create New Workspace
              </button>
              )}

              <div className="grid grid-cols-2 gap-1 pt-0.5">
                {canUseWorkspaces && hasPermission('workspaces.view') && (
                  <Link
                    href="/workspaces"
                    onClick={() => setOpen(false)}
                    className="flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
                  >
                    <Briefcase className="h-3.5 w-3.5" />
                    Manage All
                  </Link>
                )}
                {canManageSettings && (
                  <Link
                    href="/settings"
                    onClick={() => setOpen(false)}
                    className="flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
                  >
                    <Settings className="h-3.5 w-3.5" />
                    Settings
                  </Link>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      <CreateWorkspaceWizardModal
        isOpen={canUseWorkspaces && wizardOpen}
        onClose={() => setWizardOpen(false)}
        onCreated={() => {
          router.push('/dashboard');
        }}
      />
    </>
  );
}
