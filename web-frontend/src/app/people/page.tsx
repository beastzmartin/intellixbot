'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ChevronLeft, ChevronRight, Search, UserPlus } from 'lucide-react';
import { Notice } from '@/components/auth/AuthShell';
import { MemberDetailDrawer } from '@/components/members/MemberDetailDrawer';
import { RolesPermissionsPanel } from '@/components/members/RolesPermissionsPanel';
import { TeamAccessPanel } from '@/components/people/TeamAccessPanel';
import { AddPersonModal } from '@/components/people/AddPersonModal';
import {
  ConfirmKind,
  DrawerTab,
  personActions,
  PersonConfirm,
  PersonMenu,
  usePeopleCapabilities,
} from '@/components/people/PersonActions';
import { Modal } from '@/components/auth/AuthDialogs';
import { Avatar } from '@/components/ui/Avatar';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyStatePanel } from '@/components/ui/EmptyIllustration';
import { Skeleton } from '@/components/ui/Skeleton';
import { peopleApi, PeopleTab, Person } from '@/lib/api/people.api';
import { PermissionItem, rbacApi, WorkspaceRole } from '@/lib/api/rbac.api';
import { workspacesApi, WorkspaceMember } from '@/lib/api/workspaces.api';
import { useAuth } from '@/lib/auth/AuthContext';
import { deliveryText, STATE_META } from '@/lib/people/helpers';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';

type Tab = PeopleTab | 'roles' | 'access';
const TABS: Array<{ id: PeopleTab; label: string; empty: string }> = [
  { id: 'all', label: 'All people', empty: 'Nobody here yet. Add the first person.' },
  { id: 'team', label: 'Team members', empty: 'No active team members.' },
  { id: 'employees', label: 'Employees', empty: 'No employee profiles.' },
  { id: 'managers', label: 'Managers', empty: 'No managers.' },
  { id: 'administrators', label: 'Administrators', empty: 'No administrators.' },
  { id: 'clients', label: 'Clients', empty: 'No client contacts.' },
  { id: 'collaborators', label: 'Project collaborators', empty: 'No project collaborators.' },
  { id: 'guests', label: 'Guests', empty: 'No guests.' },
  { id: 'invitations', label: 'Pending invitations', empty: 'No invitations are waiting.' },
  { id: 'activations', label: 'Pending activations', empty: 'No accounts are waiting for activation.' },
  { id: 'suspended', label: 'Suspended', empty: 'Nobody is suspended.' },
  { id: 'archived', label: 'Archived', empty: 'Nobody has been archived or removed.' },
];
const PAGE = 25;
const SELECT =
  'h-10 rounded-xl border border-border bg-input px-3 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/30';

function typeLabel(p: Person): string {
  if (p.isOwner) return 'Owner';
  if (p.kind === 'CLIENT') return p.client?.companyName || p.client?.name || 'Client';
  return p.role?.name || p.memberType.replace(/_/g, ' ').toLowerCase();
}

function People() {
  const { activeWorkspaceId, activeWorkspace, workspaceEpoch, hasPermission, refreshContext } = useWorkspace();
  const { user } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const can = usePeopleCapabilities();
  const canManageAccess = hasPermission('settings.security') && activeWorkspace?.type !== 'PERSONAL';
  const canViewRoles = hasPermission('workspace.roles.read');
  const canManageRoles = hasPermission('workspace.roles.update') || hasPermission('workspace.roles.create');

  const asTab = (v: string | null): Tab =>
    v === 'roles' || v === 'access' || TABS.some((t) => t.id === v) ? (v as Tab) : 'all';
  const [tab, setTab] = useState<Tab>(() => asTab(params.get('tab')));
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const [roleId, setRoleId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Awaited<ReturnType<typeof peopleApi.list>> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [roles, setRoles] = useState<WorkspaceRole[]>([]);
  const [catalog, setCatalog] = useState<PermissionItem[]>([]);
  const [departments, setDepartments] = useState<Array<{ id: string; name: string }>>([]);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [addOpen, setAddOpen] = useState(false);
  const [drawer, setDrawer] = useState<{ id: string; tab: DrawerTab } | null>(null);
  const [confirm, setConfirm] = useState<{ person: Person; kind: ConfirmKind } | null>(null);
  const [bulk, setBulk] = useState<{ action: 'SUSPEND' | 'REACTIVATE' | 'CHANGE_ROLE' | 'CHANGE_DEPARTMENT'; value: string } | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [nonce, setNonce] = useState(0);
  const seq = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(input.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [input]);

  const load = useCallback(async () => {
    if (!activeWorkspaceId || tab === 'roles' || tab === 'access') return;
    const n = ++seq.current;
    setLoading(true);
    try {
      const res = await peopleApi.list(activeWorkspaceId, { tab, search, roleId, departmentId, page, limit: PAGE });
      if (n !== seq.current) return;
      setData(res);
      setError(null);
      if (page > 1 && !res.items.length) setPage(1);
    } catch (e) {
      if (n === seq.current) setError(e instanceof Error ? e.message : 'People could not be loaded.');
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [activeWorkspaceId, workspaceEpoch, tab, search, roleId, departmentId, page]);
  useEffect(() => {
    setSelected([]);
    void load();
  }, [load, nonce]);

  const loadSetup = useCallback(async () => {
    if (!activeWorkspaceId) return;
    const [r, c, d, m] = await Promise.all([
      rbacApi.listWorkspaceRoles(activeWorkspaceId).catch(() => []),
      rbacApi.listPermissions().catch(() => []),
      workspacesApi.getDepartments(activeWorkspaceId).catch(() => []),
      canViewRoles ? workspacesApi.getMembers(activeWorkspaceId, { status: 'ALL' }).catch(() => []) : [],
    ]);
    setRoles(r);
    setCatalog(c);
    setDepartments(d);
    setMembers(m);
  }, [activeWorkspaceId, workspaceEpoch, canViewRoles]);
  useEffect(() => {
    void loadSetup();
  }, [loadSetup]);

  // "Open profile" from another module
  const linked = params.get('member');
  useEffect(() => {
    if (linked) setDrawer({ id: linked, tab: 'overview' });
  }, [linked]);
  const closeDrawer = useCallback(() => {
    setDrawer(null);
    if (linked) router.replace('/people');
  }, [linked, router]);

  const changed = () => setNonce((n) => n + 1);
  const pick = (p: Person, i: ReturnType<typeof personActions>[number]) => {
    if ('tab' in i) setDrawer({ id: p.id, tab: i.tab });
    else if ('confirm' in i) setConfirm({ person: p, kind: i.confirm });
    else router.push(i.href);
  };
  const open = (p: Person) => p.kind === 'MEMBER' && setDrawer({ id: p.id, tab: 'overview' });

  const items = data?.items || [];
  const selectable = useMemo(
    () => items.filter((p) => p.kind === 'MEMBER' && !p.isOwner && p.userId !== user?.id),
    [items, user?.id],
  );
  const runBulk = async () => {
    if (!bulk || !activeWorkspaceId) return;
    setBulkBusy(true);
    try {
      const res = (await workspacesApi.bulkMemberAction(activeWorkspaceId, {
        memberIds: selected,
        action: bulk.action,
        roleId: bulk.action === 'CHANGE_ROLE' ? bulk.value : undefined,
        departmentId: bulk.action === 'CHANGE_DEPARTMENT' ? bulk.value || null : undefined,
      })) as { affectedCount: number; failures?: Array<{ memberId: string; message: string }> };
      const failures = res.failures || [];
      const name = (id: string) => items.find((p) => p.id === id)?.name || 'A member';
      setNotice({
        ok: failures.length === 0,
        text: [
          `${res.affectedCount} updated.`,
          ...failures.slice(0, 5).map((x) => `${name(x.memberId)}: ${x.message}`),
          failures.length > 5 ? `${failures.length - 5} more failed.` : '',
        ].filter(Boolean).join(' '),
      });
      changed();
    } catch (e) {
      setNotice({ ok: false, text: e instanceof Error ? e.message : 'The change was not applied.' });
    } finally {
      setBulkBusy(false);
      setBulk(null);
    }
  };

  const visibleTabs = TABS.filter((t) => !(t.id === 'invitations' || t.id === 'activations') || hasPermission('invitation.read'));
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE)) : 1;
  const filtered = Boolean(search || roleId || departmentId);
  const canBulk = can.suspend || can.roles || can.edit;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-medium tracking-tight">People &amp; accounts</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Everyone who can work in {activeWorkspace?.name || 'this workspace'}, and what they can reach.
          </p>
        </div>
        {can.invite && activeWorkspace?.type !== 'PERSONAL' && (
          <Button onClick={() => setAddOpen(true)}>
            <UserPlus className="h-4 w-4" /> Add Person
          </Button>
        )}
      </div>

      {notice && <Notice tone={notice.ok ? 'success' : 'error'}>{notice.text}</Notice>}

      <div role="tablist" aria-label="People" className="flex gap-5 overflow-x-auto border-b border-border [scrollbar-width:none]">
        {[
          ...visibleTabs.slice(0, 1),
          ...(canManageAccess ? [{ id: 'access' as const, label: 'Team access' }] : []),
          ...(canViewRoles ? [{ id: 'roles' as const, label: 'Roles & permissions' }] : []),
          ...visibleTabs.slice(1),
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => {
              setTab(t.id);
              setPage(1);
              setNotice(null);
            }}
            className={cn(
              'shrink-0 border-b-2 py-2.5 text-sm font-medium',
              tab === t.id ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {t.label}
            {t.id !== 'roles' && t.id !== 'access' && data && <span className="ml-1.5 tabular-nums opacity-70">{data.counts[t.id]}</span>}
          </button>
        ))}
      </div>

      {tab === 'access' ? (
        activeWorkspaceId && canManageAccess && <TeamAccessPanel workspaceId={activeWorkspaceId} members={members} />
      ) : tab === 'roles' ? (
        activeWorkspaceId && (
          <RolesPermissionsPanel
            workspaceId={activeWorkspaceId}
            roles={roles}
            permissions={catalog}
            members={members}
            canManageRoles={canManageRoles}
            onRefresh={loadSetup}
          />
        )
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex h-10 min-w-[220px] flex-1 items-center gap-2 rounded-xl border border-border bg-input px-3 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/30 sm:max-w-sm">
              <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
              <input
                type="search"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Name, contact, employee ID, or company"
                aria-label="Search people"
                className="w-full min-w-0 bg-transparent text-sm outline-none"
              />
            </div>
            <select aria-label="Role" value={roleId} onChange={(e) => { setRoleId(e.target.value); setPage(1); }} className={SELECT}>
              <option value="">All roles</option>
              {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
            <select aria-label="Department" value={departmentId} onChange={(e) => { setDepartmentId(e.target.value); setPage(1); }} className={SELECT}>
              <option value="">All departments</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </div>

          {selected.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-primary/30 bg-primary/5 px-4 py-2.5">
              <span className="mr-1 text-sm font-semibold">{selected.length} selected</span>
              {can.roles && <Button size="sm" variant="secondary" onClick={() => setBulk({ action: 'CHANGE_ROLE', value: '' })}>Change role</Button>}
              {can.edit && <Button size="sm" variant="secondary" onClick={() => setBulk({ action: 'CHANGE_DEPARTMENT', value: '' })}>Set department</Button>}
              {can.suspend && <Button size="sm" variant="secondary" onClick={() => setBulk({ action: 'REACTIVATE', value: '' })}>Reactivate</Button>}
              {can.suspend && <Button size="sm" variant="destructive" onClick={() => setBulk({ action: 'SUSPEND', value: '' })}>Suspend</Button>}
              <Button size="sm" variant="ghost" onClick={() => setSelected([])}>Clear</Button>
            </div>
          )}

          {error && !data ? (
            <Notice>
              {error}{' '}
              <button type="button" className="font-medium underline" onClick={changed}>Try again</button>
            </Notice>
          ) : loading && !data ? (
            <div className="space-y-2" aria-busy="true" aria-label="Loading people">
              {[1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-16 rounded-xl" />)}
            </div>
          ) : items.length === 0 ? (
            <EmptyStatePanel
              variant="people"
              title={filtered ? 'No people match these filters' : TABS.find((t) => t.id === tab)?.label || 'People directory'}
              description={filtered ? 'Adjust your search term, role filter, or department filter to see matching accounts.' : (TABS.find((t) => t.id === tab)?.empty || 'No entries found in this view.')}
              action={
                filtered ? (
                  <Button variant="secondary" size="sm" onClick={() => { setInput(''); setSearch(''); setRoleId(''); setDepartmentId(''); }}>
                    Clear filters
                  </Button>
                ) : (
                  can.invite && !['suspended', 'archived', 'invitations', 'activations'].includes(tab) ? (
                    <Button size="sm" onClick={() => setAddOpen(true)}>
                      <UserPlus className="h-4 w-4" aria-hidden="true" /> Add Person
                    </Button>
                  ) : undefined
                )
              }
            />
          ) : (
            <div
              role="region"
              tabIndex={0}
              aria-label="People directory"
              className={cn(
                'overflow-x-auto rounded-xl border border-border bg-surface transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                loading && 'opacity-60',
              )}
              aria-busy={loading}
            >
              <table className="w-full text-left text-sm">
                <thead className="hidden border-b border-border text-xs text-muted-foreground md:table-header-group">
                  <tr>
                    <th className="w-10 py-2.5 pl-4">
                      {canBulk && selectable.length > 0 && (
                        <input
                          type="checkbox"
                          aria-label="Select everyone on this page"
                          className="h-4 w-4 accent-[var(--primary)]"
                          checked={selectable.every((p) => selected.includes(p.id))}
                          onChange={(e) => setSelected(e.target.checked ? selectable.map((p) => p.id) : [])}
                        />
                      )}
                    </th>
                    <th className="px-3 py-2.5 font-medium">Person</th>
                    <th className="px-3 py-2.5 font-medium">Role</th>
                    <th className="px-3 py-2.5 font-medium">Department</th>
                    <th className="px-3 py-2.5 font-medium">Status</th>
                    <th className="px-3 py-2.5 font-medium">Last active</th>
                    <th className="w-14" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {items.map((p) => {
                    const meta = STATE_META[p.state];
                    const contact = [p.email, p.phoneNumber].filter(Boolean).join(', ');
                    const delivery = p.kind === 'INVITATION' ? p : p.pending;
                    const actions = personActions(p, can, user?.id);
                    return (
                      <tr key={`${p.kind}:${p.id}`} className="flex flex-wrap items-center gap-x-2 px-2 py-2 hover:bg-surface-hover md:table-row">
                        <td className="w-8 py-3 pl-2 align-middle md:w-10 md:pl-4">
                          {canBulk && selectable.includes(p) && (
                            <input
                              type="checkbox"
                              aria-label={`Select ${p.name}`}
                              className="h-4 w-4 accent-[var(--primary)]"
                              checked={selected.includes(p.id)}
                              onChange={(e) => setSelected(e.target.checked ? [...selected, p.id] : selected.filter((x) => x !== p.id))}
                            />
                          )}
                        </td>
                        <td className="min-w-0 flex-1 px-1 py-2.5 md:px-3">
                          <button type="button" onClick={() => open(p)} disabled={p.kind !== 'MEMBER'} className="flex w-full min-w-0 items-center gap-3 text-left disabled:cursor-default">
                            <Avatar name={p.name} src={p.avatarUrl} size="md" />
                            <span className="min-w-0">
                              <span className="block truncate font-semibold">{p.name}</span>
                              <span className="block max-w-[260px] truncate text-xs text-muted-foreground">{contact || 'No contact shown'}</span>
                            </span>
                          </button>
                        </td>
                        <td className="order-last w-full px-12 pb-1 text-muted-foreground md:order-none md:w-auto md:px-3 md:py-2.5 md:text-foreground">
                          <span className="block">{typeLabel(p)}</span>
                          {p.designation && <span className="block text-xs text-muted-foreground">{p.designation}</span>}
                        </td>
                        <td className="hidden px-3 py-2.5 md:table-cell">
                          {p.kind === 'CLIENT' ? (
                            <span className="text-muted-foreground">{p.projects?.length || 0} {p.projects?.length === 1 ? 'project' : 'projects'}</span>
                          ) : (
                            p.department?.name || <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="px-1 py-2.5 md:px-3">
                          <Badge variant={meta.variant}>{meta.label}</Badge>
                          {delivery && p.state !== 'DRAFT' && (
                            <span className="mt-1 hidden max-w-[220px] text-xs text-muted-foreground md:block">
                              {deliveryText(delivery.deliveryStatus, delivery.deliveryError)}
                            </span>
                          )}
                        </td>
                        <td className="hidden px-3 py-2.5 text-muted-foreground md:table-cell">
                          {p.kind === 'INVITATION' && p.expiresAt
                            ? `Expires ${new Date(p.expiresAt).toLocaleDateString()}`
                            : p.lastActiveAt
                              ? new Date(p.lastActiveAt).toLocaleDateString()
                              : '—'}
                        </td>
                        <td className="py-2.5 pr-2 text-right">
                          <PersonMenu items={actions} label={p.name} onPick={(i) => pick(p, i)} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {pages > 1 && (
                <div className="flex items-center justify-between border-t border-border px-4 py-3 text-sm text-muted-foreground">
                  <span>Page {page} of {pages}, {data?.total} people</span>
                  <span className="flex gap-1">
                    <Button size="icon" variant="secondary" aria-label="Previous page" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft className="h-4 w-4" /></Button>
                    <Button size="icon" variant="secondary" aria-label="Next page" disabled={page >= pages} onClick={() => setPage(page + 1)}><ChevronRight className="h-4 w-4" /></Button>
                  </span>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {activeWorkspaceId && (
        <AddPersonModal
          isOpen={addOpen}
          onClose={() => setAddOpen(false)}
          workspaceId={activeWorkspaceId}
          defaultInvitationType={tab === 'clients' ? 'EXTERNAL_CLIENT' : tab === 'guests' ? 'GUEST' : tab === 'collaborators' ? 'PROJECT_COLLABORATOR' : undefined}
          onInvited={() => {
            changed();
            void refreshContext();
          }}
          onOpenMember={(id) => setDrawer({ id, tab: 'overview' })}
        />
      )}
      {activeWorkspaceId && drawer && (
        <MemberDetailDrawer
          key={drawer.id}
          workspaceId={activeWorkspaceId}
          memberId={drawer.id}
          initialTab={drawer.tab}
          selfId={user?.id}
          roles={roles}
          departments={departments}
          permissionsCatalog={catalog}
          refreshKey={nonce}
          onConfirm={(person, kind) => setConfirm({ person, kind })}
          onClose={closeDrawer}
          onUpdated={changed}
        />
      )}
      {activeWorkspaceId && confirm && (
        <PersonConfirm
          workspaceId={activeWorkspaceId}
          person={confirm.person}
          kind={confirm.kind}
          onClose={() => setConfirm(null)}
          onDone={() => {
            // A removed person no longer has a profile to show
            if (confirm.kind === 'remove') closeDrawer();
            setConfirm(null);
            changed();
          }}
        />
      )}
      {bulk && (
        <Modal
          title={{ SUSPEND: 'Suspend access?', REACTIVATE: 'Reactivate?', CHANGE_ROLE: 'Change role', CHANGE_DEPARTMENT: 'Set department' }[bulk.action]}
          description={`Applies to ${selected.length} ${selected.length === 1 ? 'person' : 'people'}. Anyone you may not manage is skipped and reported.`}
          onClose={() => setBulk(null)}
        >
          <div className="space-y-4">
            {(bulk.action === 'CHANGE_ROLE' || bulk.action === 'CHANGE_DEPARTMENT') && (
              <select aria-label={bulk.action === 'CHANGE_ROLE' ? 'Role' : 'Department'} value={bulk.value} onChange={(e) => setBulk({ ...bulk, value: e.target.value })} className={cn(SELECT, 'w-full')}>
                <option value="">{bulk.action === 'CHANGE_ROLE' ? 'Choose a role' : 'No department'}</option>
                {(bulk.action === 'CHANGE_ROLE'
                  ? roles.filter((r) => !['OWNER', 'GUEST', 'PROJECT_COLLABORATOR'].includes(r.key))
                  : departments
                ).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setBulk(null)}>Cancel</Button>
              <Button variant={bulk.action === 'SUSPEND' ? 'destructive' : 'primary'} loading={bulkBusy} disabled={bulk.action === 'CHANGE_ROLE' && !bulk.value} onClick={runBulk}>
                Apply
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

export default function PeoplePage() {
  return (
    <Suspense fallback={null}>
      <People />
    </Suspense>
  );
}
