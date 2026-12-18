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
  ChevronsUpDown,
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
} from 'lucide-react';
import { AssetImage } from '@/components/ui/AssetImage';
import { cn } from '@/lib/utils';
import { Workspace } from '@/lib/api/workspaces.api';
import { canUserAdministerAnyOrganization } from '@/lib/api/organizations.api';
import { notificationsApi } from '@/lib/api/notifications.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { resolveWorkspaceTypeLabel } from '@/lib/workspace/module-visibility';
import { CreateWorkspaceWizardModal } from '@/components/workspaces/CreateWorkspaceWizardModal';
import { Tooltip } from '@/components/ui/Tooltip';

export interface WorkspaceSwitcherProps {
  collapsed?: boolean;
}

function getWorkspaceInitials(name?: string | null): string {
  const words = (name || 'WS').trim().split(/\s+/).filter(Boolean);
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0] || ''}${words[1][0] || ''}`.toUpperCase();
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
    organizations,
    activeWorkspace,
    activeWorkspaceId,
    personalWorkspace,
    clientPortalAccess,
    pendingInvitations,
    isExternalClientOnly,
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

  const canInviteInActive =
    Boolean(activeWorkspace) &&
    (activeWorkspace?.type || '').toUpperCase() !== 'PERSONAL' &&
    (activeWorkspace?.isOwner || hasPermission('invitation.create'));

  const canManageSettings =
    Boolean(activeWorkspace) &&
    (activeWorkspace?.isOwner ||
      hasPermission('settings.read') ||
      hasPermission('workspace.update'));

  const canAdminOrganizations = canUserAdministerAnyOrganization({
    organizations,
    isExternalClientOnly,
    hasPermission,
  });

  const canOpen = canUseWorkspaces || orgWorkspaces.length > 1 || (clientPortalAccess || []).length > 0;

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

  const activeColor = activeWorkspace?.brandColor || '#4f46e5';
  // Workspaces on the default brand colour get the indigo-purple tile; a colour they chose is kept
  const activeTile: React.CSSProperties =
    activeColor.toLowerCase() === '#4f46e5'
      ? { backgroundImage: 'linear-gradient(135deg, #4F46E5, #7C3AED)' }
      : { backgroundColor: activeColor };
  const activeTypeLabel = resolveWorkspaceTypeLabel(activeWorkspace?.type);
  const clientWorkspaces = Array.isArray(clientPortalAccess) ? clientPortalAccess : [];

  const renderWorkspaceRow = (ws: Workspace, showReorder = false, orgIndex = 0) => {
    const isActive = ws.id === activeWorkspaceId;
    const isPersonal = (ws.type || '').toUpperCase() === 'PERSONAL';
    const typeLabel = resolveWorkspaceTypeLabel(ws.type);
    const color = ws.brandColor || (isPersonal ? '#16a34a' : '#4f46e5');
    const isHighlighted = flatSelectable[highlightedIdx]?.id === ws.id;
    const unread = unreadByWorkspace[ws.id] || 0;

    return (
      <div
        key={ws.id}
        role="option"
        aria-selected={isActive}
        onClick={() => void handleSelectWorkspace(ws)}
        className={cn(
          'group flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-2 transition-colors duration-150',
          isActive
            ? 'bg-surface-active text-foreground border border-border'
            : isHighlighted
              ? 'bg-surface-hover text-foreground border border-transparent'
              : 'hover:bg-surface-hover text-foreground border border-transparent',
        )}
      >
        <div
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[11px] font-medium text-white"
          style={{ backgroundColor: color }}
        >
          {ws.logoUrl ? (
            <AssetImage
              src={ws.logoUrl}
              alt={ws.name}
              className="h-full w-full rounded-md object-cover"
              fallback={getWorkspaceInitials(ws.name)}
            />
          ) : isPersonal ? (
            <Lock className="h-3.5 w-3.5" strokeWidth={1.5} />
          ) : (
            getWorkspaceInitials(ws.name)
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[13px] font-medium text-foreground">{ws.name}</span>
            {isActive && <Check className="h-3.5 w-3.5 shrink-0 text-primary-ink" strokeWidth={1.5} />}
            {unread > 0 && (
              <span
                className="ml-auto font-mono text-[11px] tabular-nums text-muted-foreground"
                title={`${unread} unread notifications`}
              >
                {unread > 99 ? '99+' : unread}
              </span>
            )}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
            <span>{typeLabel}</span>
            <span>·</span>
            <span>{getWorkspaceRoleLabel(ws)}</span>
            {!isPersonal && typeof ws.memberCount === 'number' && ws.memberType !== 'EXTERNAL_CLIENT' && (
              <span className="tabular-nums">· {ws.memberCount} members</span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5 opacity-75 group-hover:opacity-100">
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
                <ArrowUp className="h-3 w-3" strokeWidth={1.5} />
              </button>
              <button
                type="button"
                disabled={orgIndex === orgWorkspaces.length - 1}
                onClick={(e) => void handleMoveWorkspace(e, ws.id, 1)}
                className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground disabled:opacity-30"
                title="Move down"
                aria-label={`Move ${ws.name} down`}
              >
                <ArrowDown className="h-3 w-3" strokeWidth={1.5} />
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
              ws.isFavorite ? 'text-warning' : 'text-muted-foreground hover:text-foreground',
            )}
            title={ws.isFavorite ? 'Remove favorite' : 'Favorite workspace'}
            aria-label={`Favorite ${ws.name}`}
          >
            <Star className={cn('h-3.5 w-3.5', ws.isFavorite && 'fill-current')} strokeWidth={1.5} />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void togglePinWorkspace(ws.id);
            }}
            className={cn(
              'rounded p-1 transition-colors hover:bg-background',
              ws.isPinned ? 'text-primary-ink' : 'text-muted-foreground hover:text-foreground',
            )}
            title={ws.isPinned ? 'Unpin workspace' : 'Pin workspace'}
            aria-label={`Pin ${ws.name}`}
          >
            <Pin className={cn('h-3.5 w-3.5', ws.isPinned && 'fill-current/20')} strokeWidth={1.5} />
          </button>
        </div>
      </div>
    );
  };

  return (
    <>
      <div ref={containerRef} className="relative w-full" onKeyDown={handleKeyDown}>
        {collapsed ? (
          <Tooltip
            label={activeWorkspace?.name || 'Workspace'}
            meta={activeTypeLabel}
            side="right"
            disabled={open}
          >
            <button
              type="button"
              onClick={() => canOpen && setOpen((v) => !v)}
              disabled={!canOpen}
              aria-expanded={canOpen ? open : undefined}
              aria-haspopup={canOpen ? 'listbox' : undefined}
              aria-label={canOpen ? 'Switch workspace' : activeWorkspace?.name || 'Workspace'}
              className="mx-auto flex h-9 w-9 items-center justify-center rounded-lg text-xs font-medium text-white transition-opacity duration-150 hover:opacity-90 disabled:cursor-default cursor-pointer"
              style={activeTile}
            >
              {isSwitching ? (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />
              ) : activeWorkspace?.logoUrl ? (
                <AssetImage
                  src={activeWorkspace.logoUrl}
                  alt={activeWorkspace.name}
                  className="h-full w-full rounded-lg object-cover" fallback={getWorkspaceInitials(activeWorkspace.name)} />
              ) : (activeWorkspace?.type || '').toUpperCase() === 'PERSONAL' ? (
                <User className="h-4 w-4" strokeWidth={1.5} />
              ) : (
                getWorkspaceInitials(activeWorkspace?.name)
              )}
            </button>
          </Tooltip>
        ) : (
          <button
            type="button"
            onClick={() => canOpen && setOpen((v) => !v)}
            disabled={!canOpen}
            aria-expanded={canOpen ? open : undefined}
            aria-haspopup={canOpen ? 'listbox' : undefined}
            className="flex w-full min-w-0 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors duration-150 enabled:hover:bg-sidebar-hover enabled:cursor-pointer"
          >
            <div
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-semibold text-white"
              style={activeTile}
            >
              {isSwitching ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.5} />
              ) : activeWorkspace?.logoUrl ? (
                <AssetImage
                  src={activeWorkspace.logoUrl}
                  alt={activeWorkspace.name}
                  className="h-full w-full rounded-md object-cover" fallback={getWorkspaceInitials(activeWorkspace.name)} />
              ) : (activeWorkspace?.type || '').toUpperCase() === 'PERSONAL' ? (
                <User className="h-3.5 w-3.5" strokeWidth={1.5} />
              ) : (
                getWorkspaceInitials(activeWorkspace?.name)
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-[13px] font-semibold text-foreground leading-tight">
                  {activeWorkspace?.name || 'Select workspace'}
                </span>
                {canUseWorkspaces && pendingInvitations.length > 0 && (
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-warning"
                    aria-label={`${pendingInvitations.length} pending invitations`}
                  />
                )}
              </div>
              <div className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground leading-none">
                <span>{activeTypeLabel}</span>
                <span>·</span>
                <span className="truncate">{getWorkspaceRoleLabel(activeWorkspace)}</span>
              </div>
            </div>

            {canOpen && (
              <ChevronsUpDown
                className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                strokeWidth={1.5}
              />
            )}
          </button>
        )}

        {open && canOpen && (
          <div
            role="listbox"
            aria-label="Workspaces"
            className={cn(
              'z-50 overflow-hidden rounded-xl border border-border bg-surface-elevated text-foreground shadow-popover',
              collapsed
                ? 'fixed left-[72px] top-3 w-80'
                : 'absolute left-0 right-0 top-full mt-1.5 min-w-[300px]',
            )}
          >
            <div className="border-b border-border p-2">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground"
                  strokeWidth={1.5}
                />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setHighlightedIdx(0);
                  }}
                  placeholder="Search workspaces"
                  aria-label="Search workspaces"
                  className="h-8 w-full rounded-lg border border-border bg-input pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>
            </div>

            <div className="max-h-[360px] space-y-4 overflow-y-auto p-2">
              {showPersonalInSearch && personalWorkspace && (
                <div>
                  <div className="px-2 pb-1 text-xs font-medium text-muted-foreground">
                    Personal workspace
                  </div>
                  {renderWorkspaceRow(personalWorkspace, false, 0)}
                </div>
              )}

              {favoriteAndPinnedWorkspaces.length > 0 && (
                <div>
                  <div className="px-2 pb-1 text-xs font-medium text-muted-foreground">
                    Pinned & favorites
                  </div>
                  <div className="space-y-0.5">
                    {favoriteAndPinnedWorkspaces.map((ws) => renderWorkspaceRow(ws, false, 0))}
                  </div>
                </div>
              )}

              {!query && recentWorkspaces.length > 0 && (
                <div>
                  <div className="px-2 pb-1 text-xs font-medium text-muted-foreground">
                    Recent
                  </div>
                  <div className="space-y-0.5">
                    {recentWorkspaces.map((ws) => renderWorkspaceRow(ws, false, 0))}
                  </div>
                </div>
              )}

              <div>
                <div className="flex items-center justify-between px-2 pb-1 text-xs font-medium text-muted-foreground">
                  <span>Workspaces</span>
                  <span className="font-mono text-[11px] tabular-nums">{filteredOrgWorkspaces.length}</span>
                </div>
                {filteredOrgWorkspaces.length === 0 ? (
                  <p className="px-2 py-3 text-center text-xs text-muted-foreground">
                    No matching workspaces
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
                    className="flex items-center justify-between rounded-lg px-2 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover"
                  >
                    <span className="flex items-center gap-2">
                      <FolderKanban className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
                      <span>Client portal</span>
                      <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                        {clientWorkspaces.length || 1}
                      </span>
                    </span>
                    <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.5} />
                  </Link>
                </div>
              )}

              {canUseWorkspaces && pendingInvitations.length > 0 && (
                <div className="border-t border-border pt-2">
                  <Link
                    href="/account?tab=invitations"
                    onClick={() => setOpen(false)}
                    className="flex items-center justify-between rounded-lg border border-warning/25 bg-warning/10 px-2.5 py-2 text-xs font-medium text-foreground transition-colors hover:bg-warning/15"
                  >
                    <span className="flex items-center gap-2">
                      <MailCheck className="h-4 w-4 text-warning" strokeWidth={1.5} />
                      <span>Pending invitations</span>
                    </span>
                    <span className="font-mono text-xs font-medium tabular-nums text-warning">
                      {pendingInvitations.length}
                    </span>
                  </Link>
                </div>
              )}
            </div>

            <div className="space-y-0.5 border-t border-border bg-muted/40 p-2">
              {canInviteInActive && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    window.dispatchEvent(new CustomEvent('workspace:open-invite'));
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover"
                >
                  <UserPlus className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.5} />
                  <span className="truncate">Add person to {activeWorkspace?.name}</span>
                </button>
              )}

              {canUseWorkspaces && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    setWizardOpen(true);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover"
                >
                  <Plus className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.5} />
                  <span>New workspace</span>
                </button>
              )}

              <div className="grid grid-cols-2 gap-1 pt-0.5">
                {canUseWorkspaces && hasPermission('workspaces.view') && (
                  <Link
                    href="/workspaces"
                    onClick={() => setOpen(false)}
                    className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
                  >
                    <Briefcase className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>All workspaces</span>
                  </Link>
                )}
                {canAdminOrganizations && (
                  <Link
                    href="/organizations"
                    onClick={() => setOpen(false)}
                    className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
                  >
                    <Building2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>Organizations</span>
                  </Link>
                )}
                {canManageSettings && (
                  <Link
                    href="/settings"
                    onClick={() => setOpen(false)}
                    className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
                  >
                    <Settings className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>Settings</span>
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
