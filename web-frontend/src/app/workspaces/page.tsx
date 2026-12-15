'use client';

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import {
  Layers,
  Plus,
  Search,
  Check,
  Archive,
  RotateCcw,
  Trash2,
  UserCheck,
  LogOut,
  Settings,
  Mail,
  Building2,
  Star,
  Pin,
  Copy,
  Users,
  Crown,
  Inbox,
  SearchX,
} from 'lucide-react';
import { EmptyState, PageHero, PremiumPage, SegmentedTabs, StatCard, gradientCta, premiumCard, premiumControl, premiumLift } from '@/components/premium/kit';
import { cn } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { resolveWorkspaceTypeLabel } from '@/lib/workspace/module-visibility';
import { workspacesApi, Workspace, WorkspaceMember } from '@/lib/api/workspaces.api';
import { invitationsApi } from '@/lib/api/invitations.api';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import { Dialog } from '@/components/ui/Dialog';
import { AssetImage } from '@/components/ui/AssetImage';
import { CreateWorkspaceWizardModal } from '@/components/workspaces/CreateWorkspaceWizardModal';

export default function WorkspacesPage() {
  const router = useRouter();
  const {
    workspaces,
    activeWorkspaceId,
    hasPermission,
    pendingInvitations,
    switchWorkspace,
    refreshContext,
    toggleFavoriteWorkspace,
    togglePinWorkspace,
  } = useWorkspace();

  const [tab, setTab] = useState<'all' | 'archived' | 'invitations'>('all');
  const [search, setSearch] = useState('');
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Create Wizard Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Duplicate Modal
  const [duplicateTargetWs, setDuplicateTargetWs] = useState<any | null>(null);
  const [duplicateForm, setDuplicateForm] = useState({
    name: '',
    type: 'BUSINESS' as 'BUSINESS' | 'TEAM',
    copySettings: true,
    copyEnabledModules: true,
    copyRoles: true,
    copyTaskTemplates: true,
    copyProjectTemplates: true,
  });

  // Transfer Ownership Modal
  const [transferTargetWs, setTransferTargetWs] = useState<Workspace | null>(null);
  const [wsMembers, setWsMembers] = useState<WorkspaceMember[]>([]);
  const [newOwnerId, setNewOwnerId] = useState('');

  // Permanent Delete Modal
  const [deleteTargetWs, setDeleteTargetWs] = useState<Workspace | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('tab') === 'invitations') setTab('invitations');
    }
  }, []);

  const notify = (type: 'success' | 'error', text: string) => {
    setStatusMsg({ type, text });
    setTimeout(() => setStatusMsg(null), 5000);
  };

  const handleArchive = async (ws: Workspace) => {
    try {
      await workspacesApi.archiveWorkspace(ws.id);
      await refreshContext();
      notify('success', `Workspace "${ws.name}" archived (read-only).`);
    } catch (err: any) {
      notify('error', err?.message || 'Failed to archive workspace');
    }
  };

  const handleRestore = async (ws: Workspace) => {
    try {
      await workspacesApi.restoreWorkspace(ws.id);
      await refreshContext();
      notify('success', `Workspace "${ws.name}" restored.`);
    } catch (err: any) {
      notify('error', err?.message || 'Failed to restore workspace');
    }
  };

  const [leaveTargetWs, setLeaveTargetWs] = useState<Workspace | null>(null);
  const [leaving, setLeaving] = useState(false);
  const handleLeave = async () => {
    const ws = leaveTargetWs;
    if (!ws || leaving) return;
    setLeaving(true);
    try {
      const res = await workspacesApi.leaveWorkspace(ws.id);
      setLeaveTargetWs(null);
      if (ws.id === activeWorkspaceId && res.nextWorkspaceId) {
        await switchWorkspace(res.nextWorkspaceId).catch(() => undefined);
      }
      await refreshContext();
      notify('success', `You left "${ws.name}".`);
    } catch (err: any) {
      notify('error', err?.message || 'Cannot leave workspace');
    } finally {
      setLeaving(false);
    }
  };

  const openTransferModal = async (ws: Workspace) => {
    setTransferTargetWs(ws);
    setNewOwnerId('');
    try {
      const members = await workspacesApi.getMembers(ws.id, { status: 'ACTIVE' });
      setWsMembers(members.filter((m) => !ws.ownerId || m.userId !== ws.ownerId));
    } catch {
      setWsMembers([]);
    }
  };

  const handleTransferOwnership = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferTargetWs || !newOwnerId) return;
    try {
      setSubmitting(true);
      await workspacesApi.transferOwnership(transferTargetWs.id, newOwnerId);
      await refreshContext();
      setTransferTargetWs(null);
      notify('success', 'Workspace ownership transferred successfully.');
    } catch (err: any) {
      notify('error', err?.message || 'Ownership transfer failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePermanentDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteTargetWs) return;
    try {
      setSubmitting(true);
      await workspacesApi.permanentDeleteWorkspace(deleteTargetWs.id, deleteConfirmText);
      await refreshContext();
      setDeleteTargetWs(null);
      setDeleteConfirmText('');
      notify('success', 'Workspace permanently deleted.');
    } catch (err: any) {
      notify('error', err?.message || 'Permanent deletion failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAcceptInvite = async (invId: string) => {
    try {
      const res = await invitationsApi.acceptInvitation(invId);
      await refreshContext();
      if (res.workspaceId) {
        await switchWorkspace(res.workspaceId);
      }
      notify('success', 'Invitation accepted and workspace activated.');
    } catch (err: any) {
      notify('error', err?.message || 'Failed to accept invitation');
    }
  };

  const handleDeclineInvite = async (invId: string) => {
    try {
      await invitationsApi.declineInvitation(invId);
      await refreshContext();
      notify('success', 'Invitation declined.');
    } catch (err: any) {
      notify('error', err?.message || 'Failed to decline invitation');
    }
  };

  const activeCount = workspaces.filter((w) => w.status !== 'ARCHIVED').length;
  const archivedCount = workspaces.filter((w) => w.status === 'ARCHIVED').length;

  const visibleWorkspaces = workspaces.filter((w) => {
    if (tab === 'archived' && w.status !== 'ARCHIVED') return false;
    if (tab === 'all' && w.status === 'ARCHIVED') return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      w.name.toLowerCase().includes(q) ||
      w.slug?.toLowerCase().includes(q) ||
      w.businessName?.toLowerCase().includes(q)
    );
  });

  return (
    <PremiumPage flush width="max-w-none">
      <PageHero
        icon={Layers}
        crumbs={[{ label: 'Administration' }, { label: 'Workspaces' }]}
        title="Workspaces"
        description="Switch between organizations, create workspaces, transfer ownership, or manage workspace lifecycle."
        actions={
          <Button onClick={() => setCreateOpen(true)} className={cn('gap-1.5', gradientCta)}>
            <Plus className="h-4 w-4" strokeWidth={1.75} />
            <span>Create workspace</span>
          </Button>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Active workspaces" value={activeCount} icon={Layers} tone="primary" hint="You can switch into these" onClick={() => setTab('all')} active={tab === 'all'} />
        <StatCard label="You own" value={workspaces.filter((w) => w.isOwner).length} icon={Crown} tone="info" hint="Including your personal space" />
        <StatCard label="Archived" value={archivedCount} icon={Archive} tone="neutral" hint="Restorable by owners and admins" onClick={() => setTab('archived')} active={tab === 'archived'} />
        <StatCard
          label="Pending invitations"
          value={pendingInvitations.length}
          icon={Mail}
          tone={pendingInvitations.length > 0 ? 'warning' : 'neutral'}
          hint={pendingInvitations.length > 0 ? 'Waiting for your answer' : 'Nothing waiting'}
          onClick={() => setTab('invitations')}
          active={tab === 'invitations'}
        />
      </div>

      {statusMsg && (
        <div
          role={statusMsg.type === 'error' ? 'alert' : 'status'}
          className={cn(
            'rounded-xl border px-3.5 py-2.5 text-[13px] font-medium',
            statusMsg.type === 'success' ? 'border-success/20 bg-success/[0.06] text-success-ink' : 'border-destructive/20 bg-destructive/[0.06] text-destructive-ink',
          )}
        >
          {statusMsg.text}
        </div>
      )}

      {/* Tabs & Search */}
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <SegmentedTabs
          label="Workspace views"
          value={tab}
          onChange={setTab}
          items={[
            { id: 'all', label: 'Active', count: activeCount, icon: Layers },
            { id: 'archived', label: 'Archived', count: archivedCount, icon: Archive },
            { id: 'invitations', label: 'Invitations', count: pendingInvitations.length, icon: Inbox },
          ]}
        />

        {tab !== 'invitations' && (
          <div className="relative w-full sm:w-72">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" strokeWidth={1.75} />
            <input
              type="text"
              aria-label="Search workspaces"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search workspaces"
              className={cn(premiumControl, 'h-10 bg-surface pl-9')}
            />
          </div>
        )}
      </div>

      {tab === 'invitations' ? (
        <div className="space-y-3">
          {pendingInvitations.length === 0 ? (
            <EmptyState icon={Inbox} tone="neutral" title="No pending invitations" description="When someone invites you to their workspace, it appears here to accept or decline." />
          ) : (
            pendingInvitations.map((inv) => (
              <Card key={inv.id} className={cn(premiumCard, 'border-warning/25 bg-warning/[0.03]')}>
                <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 sm:p-5">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-warning/10 text-warning-ink ring-1 ring-inset ring-warning/20">
                      <Mail className="h-[18px] w-[18px]" strokeWidth={1.75} />
                    </div>
                    <div>
                      <div className="font-bold text-sm text-foreground">
                        {inv.workspace?.name || inv.organization?.name || 'Workspace'}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        Invited as <span className="font-semibold text-foreground">{inv.role?.name}</span> by{' '}
                        {inv.inviter?.displayName || 'Admin'} • Expires{' '}
                        {new Date(inv.expiresAt).toLocaleDateString()}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="secondary" onClick={() => handleDeclineInvite(inv.id)}>
                      Decline
                    </Button>
                    <Button size="sm" onClick={() => handleAcceptInvite(inv.id)} className={gradientCta}>
                      Accept & Join
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 2xl:grid-cols-3">
          {visibleWorkspaces.length === 0 ? (
            <EmptyState
              className="md:col-span-2 2xl:col-span-3"
              icon={search.trim() ? SearchX : tab === 'archived' ? Archive : Layers}
              tone="neutral"
              title={search.trim() ? `No workspace matches “${search}”` : tab === 'archived' ? 'No archived workspaces' : 'No workspaces in this view'}
              description={search.trim() ? 'Try a different name or slug.' : 'Workspaces you archive stay here until an owner restores or deletes them.'}
              action={
                search.trim() ? (
                  <Button variant="outline" onClick={() => setSearch('')}>
                    Clear search
                  </Button>
                ) : undefined
              }
            />
          ) : (
            visibleWorkspaces.map((ws) => {
              const isActive = ws.id === activeWorkspaceId;
              const roleKey = ws.isOwner
                ? 'OWNER'
                : typeof ws.role === 'string'
                ? ws.role
                : ws.role?.key || 'MEMBER';
              const color = ws.brandColor || ws.color || '#4f46e5';

              return (
                <Card key={ws.id} className={cn(premiumCard, premiumLift, 'relative overflow-hidden hover:translate-y-0 sm:hover:-translate-y-0.5', isActive && 'border-primary/40 ring-1 ring-primary/25')}>
                  <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-0.5" style={{ background: `linear-gradient(90deg, ${color}, transparent 75%)`, opacity: isActive ? 0.9 : 0.45 }} />
                  <CardHeader className="p-5 pb-3 flex flex-row items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      {ws.logoUrl ? (
                        <AssetImage
                          src={ws.logoUrl}
                          alt={ws.name}
                          className="w-10 h-10 rounded-xl object-cover border border-border shrink-0"
                          fallback={
                            <div
                              className="w-10 h-10 rounded-xl text-white flex items-center justify-center font-bold text-base shrink-0"
                              style={{ backgroundColor: color }}
                            >
                              {ws.icon || ws.name.charAt(0).toUpperCase()}
                            </div>
                          }
                        />
                      ) : (
                        <div
                          className="w-10 h-10 rounded-xl text-white flex items-center justify-center font-bold text-base shrink-0"
                          style={{ backgroundColor: color }}
                        >
                          {ws.icon || ws.name.charAt(0).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0">
                        <CardTitle className="text-base truncate flex items-center gap-2">
                          <span className="truncate">{ws.name}</span>
                          <Badge variant="outline" className="text-[10px]">
                            {resolveWorkspaceTypeLabel(ws.type)}
                          </Badge>
                          {isActive && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-success/10 px-2 py-px text-[10px] font-semibold text-success-ink ring-1 ring-inset ring-success/20">
                              <span className="h-1.5 w-1.5 rounded-full bg-success" aria-hidden />
                              Active
                            </span>
                          )}
                        </CardTitle>
                        <CardDescription className="truncate">
                          {ws.slug}
                          {(ws as any).memberType !== 'EXTERNAL_CLIENT' && (ws.type || '').toUpperCase() !== 'PERSONAL'
                            ? ` • ${ws.memberCount ?? 1} member(s)`
                            : ' • Private'}
                          {(ws as any).lastVisitedAt
                            ? ` • Visited ${new Date((ws as any).lastVisitedAt).toLocaleDateString()}`
                            : ''}
                        </CardDescription>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => void toggleFavoriteWorkspace(ws.id)}
                        className="rounded-lg p-1.5 text-muted-foreground hover:bg-surface-hover"
                        title="Favorite workspace"
                      >
                        <Star className={`w-4 h-4 ${(ws as any).isFavorite ? 'fill-amber-500 text-amber-500' : ''}`} />
                      </button>
                      <button
                        type="button"
                        onClick={() => void togglePinWorkspace(ws.id)}
                        className="rounded-lg p-1.5 text-muted-foreground hover:bg-surface-hover"
                        title="Pin workspace"
                      >
                        <Pin className={`w-4 h-4 ${(ws as any).isPinned ? 'fill-primary/20 text-primary' : ''}`} />
                      </button>
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ring-1 ring-inset',
                          roleKey === 'OWNER' ? 'bg-primary/10 text-primary-ink ring-primary/20' : 'bg-muted text-muted-foreground ring-border',
                        )}
                      >
                        {roleKey === 'OWNER' && <Crown className="h-3 w-3" strokeWidth={1.75} aria-hidden />}
                        {roleKey}
                      </span>
                    </div>
                  </CardHeader>

                  <CardContent className="p-5 pt-0 space-y-4">
                    {ws.description && (
                      <p className="text-xs text-muted-foreground line-clamp-2">{ws.description}</p>
                    )}

                    {Array.isArray((ws as any).enabledModules) && (ws as any).enabledModules.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {((ws as any).enabledModules as string[]).slice(0, 5).map((mod) => (
                          <Badge key={mod} variant="secondary" className="rounded-full bg-primary/[0.06] px-2 text-[10px] capitalize text-primary-ink ring-0 border-primary/15">
                            {mod.replace('_', ' ')}
                          </Badge>
                        ))}
                        {(ws as any).enabledModules.length > 5 && (
                          <Badge variant="secondary" className="text-[10px]">
                            +{(ws as any).enabledModules.length - 5}
                          </Badge>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 border-t border-border/70 pt-3.5">
                      {!isActive && ws.status === 'ACTIVE' && (
                        <Button
                          size="sm"
                          onClick={async () => {
                            await switchWorkspace(ws.id);
                            router.push('/dashboard');
                          }}
                          className={cn('text-xs gap-1', gradientCta)}
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Switch Here</span>
                        </Button>
                      )}

                      {(ws.type || '').toUpperCase() !== 'PERSONAL' && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={async () => {
                            if (!isActive) await switchWorkspace(ws.id);
                            router.push('/people');
                          }}
                          className="text-xs gap-1"
                        >
                          <Users className="w-3.5 h-3.5" />
                          <span>Members</span>
                        </Button>
                      )}

                      {/* Settings only for people who can open them (P2-1) */}
                      {(roleKey === 'OWNER' ||
                        roleKey === 'ADMIN' ||
                        (isActive && hasPermission('settings.read'))) && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={async () => {
                            if (!isActive) await switchWorkspace(ws.id);
                            router.push('/settings?tab=workspace');
                          }}
                          className="text-xs gap-1"
                        >
                          <Settings className="w-3.5 h-3.5" />
                          <span>Settings</span>
                        </Button>
                      )}

                      {(ws.type || '').toUpperCase() !== 'PERSONAL' &&
                        (roleKey === 'OWNER' ||
                          roleKey === 'ADMIN' ||
                          (ws.id === activeWorkspaceId && hasPermission('workspace.create'))) && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setDuplicateTargetWs(ws);
                            setDuplicateForm({
                              name: `${ws.name} Copy`,
                              type: (ws.type || '').toUpperCase() === 'TEAM' ? 'TEAM' : 'BUSINESS',
                              copySettings: true,
                              copyEnabledModules: true,
                              copyRoles: true,
                              copyTaskTemplates: true,
                              copyProjectTemplates: true,
                            });
                          }}
                          className="text-xs gap-1"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>Duplicate</span>
                        </Button>
                      )}

                      {ws.isOwner && ws.type !== 'PERSONAL' && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => openTransferModal(ws)}
                          className="text-xs gap-1"
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                          <span>Transfer</span>
                        </Button>
                      )}

                      {ws.status === 'ACTIVE' &&
                        ws.type !== 'PERSONAL' &&
                        (roleKey === 'OWNER' ||
                          roleKey === 'ADMIN' ||
                          (ws.id === activeWorkspaceId && hasPermission('workspace.archive'))) && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => handleArchive(ws)}
                          className="text-xs gap-1"
                        >
                          <Archive className="w-3.5 h-3.5" />
                          <span>Archive</span>
                        </Button>
                      )}

                      {ws.status === 'ARCHIVED' &&
                        (roleKey === 'OWNER' ||
                          roleKey === 'ADMIN' ||
                          (ws.id === activeWorkspaceId && hasPermission('workspace.archive'))) && (
                        <Button
                          size="sm"
                          onClick={() => handleRestore(ws)}
                          className="text-xs gap-1"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Restore</span>
                        </Button>
                      )}

                      {!ws.isOwner && (ws.type || '').toUpperCase() !== 'PERSONAL' && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => setLeaveTargetWs(ws)}
                          className="text-xs gap-1 text-destructive"
                        >
                          <LogOut className="w-3.5 h-3.5" />
                          <span>Leave</span>
                        </Button>
                      )}

                      {ws.isOwner && ws.type !== 'PERSONAL' && (
                        <Button
                          size="sm"
                          variant="destructive"
                          onClick={() => {
                            setDeleteTargetWs(ws);
                            setDeleteConfirmText('');
                          }}
                          className="text-xs gap-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete</span>
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })
          )}
        </div>
      )}

      {/* Create Workspace Wizard */}
      <CreateWorkspaceWizardModal
        isOpen={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(ws) => {
          setStatusMsg({ type: 'success', text: `Workspace "${ws?.name || 'New Workspace'}" created cleanly.` });
        }}
      />

      {/* Duplicate Workspace Configuration Modal */}
      <Dialog
        isOpen={!!duplicateTargetWs}
        onClose={() => setDuplicateTargetWs(null)}
        title="Duplicate Workspace Configuration"
        description={`Clone settings, roles, modules, and templates from "${duplicateTargetWs?.name}". Operational data (employees, tasks, projects, clients, attendance, secrets) is NEVER copied.`}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!duplicateTargetWs || !duplicateForm.name.trim()) return;
            try {
              setSubmitting(true);
              const cloned = await workspacesApi.duplicateWorkspace(duplicateTargetWs.id, {
                name: duplicateForm.name.trim(),
                type: duplicateForm.type,
                copySettings: duplicateForm.copySettings,
                copyEnabledModules: duplicateForm.copyEnabledModules,
                copyRoles: duplicateForm.copyRoles,
                copyTaskTemplates: duplicateForm.copyTaskTemplates,
                copyProjectTemplates: duplicateForm.copyProjectTemplates,
              });
              await refreshContext();
              setDuplicateTargetWs(null);
              setStatusMsg({ type: 'success', text: `Created clean cloned workspace "${cloned.name}".` });
            } catch (err: any) {
              setStatusMsg({ type: 'error', text: err?.message || 'Failed to duplicate workspace' });
            } finally {
              setSubmitting(false);
            }
          }}
          className="p-6 space-y-4"
        >
          <Input
            label="New Workspace Name"
            value={duplicateForm.name}
            onChange={(e) => setDuplicateForm({ ...duplicateForm, name: e.target.value })}
            required
          />
          <div>
            <label className="block text-xs font-semibold text-foreground mb-1">Workspace Type</label>
            <select
              value={duplicateForm.type}
              onChange={(e) => setDuplicateForm({ ...duplicateForm, type: e.target.value as any })}
              className="w-full h-9 px-3 text-sm bg-input text-foreground border border-border rounded-xl"
            >
              <option value="BUSINESS">Business Workspace</option>
              <option value="TEAM">Team Workspace</option>
            </select>
          </div>
          <div className="space-y-2 rounded-xl border border-border p-3 text-xs">
            {[
              { key: 'copySettings', label: 'Regional, formatting, branding & task settings' },
              { key: 'copyEnabledModules', label: 'Enabled modules configuration' },
              { key: 'copyRoles', label: 'Custom roles & permission matrices' },
              { key: 'copyTaskTemplates', label: 'Task templates' },
              { key: 'copyProjectTemplates', label: 'Project templates' },
            ].map((opt) => (
              <label key={opt.key} className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean((duplicateForm as any)[opt.key])}
                  onChange={(e) =>
                    setDuplicateForm((prev) => ({ ...prev, [opt.key]: e.target.checked }))
                  }
                />
                <span>{opt.label}</span>
              </label>
            ))}
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-border">
            <Button type="button" variant="secondary" size="sm" onClick={() => setDuplicateTargetWs(null)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={submitting}>
              Clone Configuration
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Transfer Ownership Modal */}
      <Dialog
        isOpen={!!transferTargetWs}
        onClose={() => setTransferTargetWs(null)}
        title="Transfer Workspace Ownership"
        description={`Select an eligible active member to become the new owner of "${transferTargetWs?.name}".`}
      >
        <form onSubmit={handleTransferOwnership} className="p-6 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-foreground mb-1">New Owner</label>
            <select
              value={newOwnerId}
              onChange={(e) => setNewOwnerId(e.target.value)}
              className="w-full h-9 px-3 text-sm bg-input text-foreground border border-border rounded-xl"
              required
            >
              <option value="">Select active member...</option>
              {wsMembers.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.user.displayName || m.user.phoneNumber} ({m.user.email || m.user.phoneNumber})
                </option>
              ))}
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-border">
            <Button type="button" variant="secondary" size="sm" onClick={() => setTransferTargetWs(null)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={submitting} disabled={!newOwnerId}>
              Confirm Transfer
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Leave confirmation */}
      <Dialog
        isOpen={!!leaveTargetWs}
        onClose={() => !leaving && setLeaveTargetWs(null)}
        title={`Leave ${leaveTargetWs?.name || 'workspace'}?`}
        description="You lose access right away on every device. Your past tasks, comments and approvals stay in the workspace. An administrator has to invite you again to come back."
      >
        <div className="p-6 flex justify-end gap-2 border-t border-border">
          <Button type="button" variant="secondary" size="sm" disabled={leaving} onClick={() => setLeaveTargetWs(null)}>
            Cancel
          </Button>
          <Button type="button" variant="destructive" size="sm" loading={leaving} onClick={() => void handleLeave()}>
            Leave workspace
          </Button>
        </div>
      </Dialog>

      {/* Permanent Delete Modal */}
      <Dialog
        isOpen={!!deleteTargetWs}
        onClose={() => setDeleteTargetWs(null)}
        title="Permanently Delete Workspace"
        description={`This action is irreversible. Type "${deleteTargetWs?.name}" or "DELETE" to confirm.`}
      >
        <form onSubmit={handlePermanentDelete} className="p-6 space-y-4">
          <Input
            label="Confirmation"
            value={deleteConfirmText}
            onChange={(e) => setDeleteConfirmText(e.target.value)}
            placeholder={deleteTargetWs?.name || 'DELETE'}
            required
          />
          <div className="flex justify-end gap-2 pt-3 border-t border-border">
            <Button type="button" variant="secondary" size="sm" onClick={() => setDeleteTargetWs(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="destructive" size="sm" loading={submitting}>
              Permanently Delete
            </Button>
          </div>
        </form>
      </Dialog>
    </PremiumPage>
  );
}
