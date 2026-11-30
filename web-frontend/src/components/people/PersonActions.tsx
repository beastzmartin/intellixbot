'use client';

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { Modal } from '@/components/auth/AuthDialogs';
import { Notice } from '@/components/auth/AuthShell';
import { Button } from '@/components/ui/Button';
import { clientsApi } from '@/lib/api/clients.api';
import { invitationsApi } from '@/lib/api/invitations.api';
import { peopleApi, Person } from '@/lib/api/people.api';
import { workspacesApi, WorkspaceMember } from '@/lib/api/workspaces.api';
import { deliveryText, isPending } from '@/lib/people/helpers';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';
import { CopyLink, Select } from './parts';

export type DrawerTab =
  | 'overview'
  | 'account'
  | 'permissions'
  | 'departments'
  | 'projects'
  | 'modules'
  | 'tasks'
  | 'attendance'
  | 'status'
  | 'activity';

export type ConfirmKind =
  | 'activate'
  | 'resend'
  | 'password'
  | 'suspend'
  | 'reactivate'
  | 'archive'
  | 'remove'
  | 'inviteResend'
  | 'inviteExtend'
  | 'inviteRevoke'
  | 'clientResend'
  | 'clientSuspend'
  | 'clientRestore';

export function usePeopleCapabilities() {
  const { hasPermission } = useWorkspace();
  return {
    invite: hasPermission('invitation.create'),
    resend: hasPermission('invitation.resend'),
    revoke: hasPermission('invitation.revoke'),
    editInvite: hasPermission('invitation.edit'),
    edit: hasPermission('workspace.members.edit'),
    roles: hasPermission('workspace.members.manage_roles'),
    permissions: hasPermission('permissions.manage'),
    departments: hasPermission('workspace.members.edit') && hasPermission('departments.manage_members'),
    suspend: hasPermission('workspace.members.suspend'),
    archive: hasPermission('workspace.members.deactivate') || hasPermission('workspace.members.edit'),
    remove: hasPermission('workspace.members.remove'),
    clients: hasPermission('project.manage_clients'),
  };
}
export type Capabilities = ReturnType<typeof usePeopleCapabilities>;

type Item = { label: string; danger?: boolean } & ({ tab: DrawerTab } | { confirm: ConfirmKind } | { href: string });

export function personActions(p: Person, can: Capabilities, selfId?: string): Item[] {
  if (p.kind === 'INVITATION')
    return [
      ...(can.resend ? [{ label: 'Resend invitation', confirm: 'inviteResend' as const }] : []),
      ...(can.editInvite || can.resend ? [{ label: 'Extend by 7 days', confirm: 'inviteExtend' as const }] : []),
      ...(can.revoke ? [{ label: 'Revoke invitation', confirm: 'inviteRevoke' as const, danger: true }] : []),
    ];
  if (p.kind === 'CLIENT')
    return [
      { label: 'Open in Clients', href: '/clients' },
      ...(can.clients && p.state === 'PENDING_VERIFICATION' ? [{ label: 'Resend invitation', confirm: 'clientResend' as const }] : []),
      ...(can.clients && p.state === 'ACTIVE' ? [{ label: 'Suspend portal access', confirm: 'clientSuspend' as const, danger: true }] : []),
      ...(can.clients && p.state === 'SUSPENDED' ? [{ label: 'Restore portal access', confirm: 'clientRestore' as const }] : []),
    ];
  const manageable = !p.isOwner && p.userId !== selfId;
  const pending = isPending(p.state);
  const gone = ['REMOVED', 'ARCHIVED'].includes(p.state);
  const restricted = ['GUEST', 'PROJECT_COLLABORATOR'].includes(p.memberType);
  return [
    { label: 'Open profile', tab: 'overview' },
    ...(can.edit && !gone ? [{ label: 'Edit details', tab: 'account' as const }] : []),
    ...(can.roles && manageable && !gone ? [{ label: 'Change role', tab: 'permissions' as const }] : []),
    ...(can.permissions && manageable && !gone && !pending ? [{ label: 'Manage permissions', tab: 'permissions' as const }] : []),
    ...(can.departments && !gone && !restricted ? [{ label: 'Assign departments', tab: 'departments' as const }] : []),
    ...(can.edit && !gone ? [{ label: 'Assign projects', tab: 'projects' as const }] : []),
    ...(can.edit && manageable && !gone ? [{ label: 'Module access', tab: 'modules' as const }] : []),
    ...(pending && can.resend ? [{ label: 'Add now', confirm: 'activate' as const }] : []),
    ...(pending && can.resend ? [{ label: p.state === 'DRAFT' ? 'Send activation' : 'Resend activation', confirm: 'resend' as const }] : []),
    ...(p.state === 'ACTIVE' && can.edit && manageable ? [{ label: 'Send password reset request', confirm: 'password' as const }] : []),
    ...(p.state === 'ACTIVE' && can.suspend && manageable ? [{ label: 'Suspend access', confirm: 'suspend' as const, danger: true }] : []),
    ...(['SUSPENDED', 'ARCHIVED'].includes(p.state) && can.suspend && manageable ? [{ label: 'Reactivate', confirm: 'reactivate' as const }] : []),
    ...(['ACTIVE', 'SUSPENDED', 'EXPIRED'].includes(p.state) && p.employeeId && can.archive && manageable
      ? [{ label: 'Archive employee profile', confirm: 'archive' as const, danger: true }]
      : []),
    ...(p.state !== 'REMOVED' && can.remove && manageable
      ? [{ label: pending ? 'Cancel this account' : 'Remove from workspace', confirm: 'remove' as const, danger: true }]
      : []),
  ];
}

/** Keyboard-operable menu, positioned against the viewport so tables never clip it. */
export function PersonMenu({
  items,
  label,
  onPick,
}: {
  items: Item[];
  label: string;
  onPick: (item: Item) => void;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open || !button.current || !menu.current) return;
    const b = button.current.getBoundingClientRect();
    const m = menu.current.getBoundingClientRect();
    setPos({
      top: b.bottom + m.height + 8 > window.innerHeight ? Math.max(8, b.top - m.height - 4) : b.bottom + 4,
      left: Math.max(8, b.right - m.width),
    });
    menu.current.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);
  if (!items.length) return null;
  return (
    <>
      <button
        ref={button}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Actions for ${label}`}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className="rounded-lg p-2 text-muted-foreground hover:bg-surface-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={(e) => { e.stopPropagation(); setOpen(false); }} />
          <div
            ref={menu}
            role="menu"
            style={pos}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              const list = Array.from(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') || []);
              const i = list.indexOf(document.activeElement as HTMLElement);
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                list[(i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length]?.focus();
              } else if (e.key === 'Escape' || e.key === 'Tab') {
                e.stopPropagation();
                setOpen(false);
                button.current?.focus();
              }
            }}
            className="fixed z-50 w-56 rounded-xl border border-border bg-surface p-1 shadow-xl"
          >
            {items.map((it) => (
              <button
                key={it.label}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onPick(it);
                }}
                className={cn(
                  'block w-full rounded-lg px-3 py-2 text-left text-sm outline-none hover:bg-surface-hover focus:bg-surface-hover',
                  it.danger && 'text-destructive',
                )}
              >
                {it.label}
              </button>
            ))}
          </div>
        </>
      )}
    </>
  );
}

const COPY: Record<ConfirmKind, { title: (n: string) => string; text: string; action: string; danger?: boolean }> = {
  activate: { title: (n) => `Add ${n} now?`, text: 'No invitation is sent. They sign in with their mobile number and a one-time code.', action: 'Add now' },
  resend: { title: (n) => `Send activation to ${n}?`, text: 'A new secure link is created and any earlier link stops working.', action: 'Send activation' },
  password: { title: (n) => `Ask ${n} to reset their password?`, text: 'They receive a notice and choose a new password themselves after verifying their own contact. You never see it.', action: 'Send request' },
  suspend: { title: (n) => `Suspend ${n}?`, text: 'They lose access to this workspace immediately. Their work, history, and other workspaces are untouched.', action: 'Suspend access', danger: true },
  reactivate: { title: (n) => `Reactivate ${n}?`, text: 'Their previous role, departments, and projects in this workspace apply again.', action: 'Reactivate' },
  archive: { title: (n) => `Archive ${n}’s employee profile?`, text: 'Access ends and the profile moves to Archived. All records and history are kept.', action: 'Archive profile', danger: true },
  remove: { title: (n) => `Remove ${n} from this workspace?`, text: 'Access ends immediately. Their global account, other workspaces, and past records are kept.', action: 'Remove', danger: true },
  inviteResend: { title: (n) => `Resend the invitation to ${n}?`, text: 'A new secure link is created and any earlier link stops working.', action: 'Resend' },
  inviteExtend: { title: (n) => `Extend ${n}’s invitation?`, text: 'The current link stays valid for 7 more days.', action: 'Extend' },
  inviteRevoke: { title: (n) => `Revoke the invitation to ${n}?`, text: 'The link stops working immediately.', action: 'Revoke', danger: true },
  clientResend: { title: (n) => `Resend the portal invitation to ${n}?`, text: 'A new secure link is sent for each project still waiting.', action: 'Resend' },
  clientSuspend: { title: (n) => `Suspend portal access for ${n}?`, text: 'They lose access to every shared project in this workspace until restored.', action: 'Suspend', danger: true },
  clientRestore: { title: (n) => `Restore portal access for ${n}?`, text: 'Every suspended project becomes available to them again.', action: 'Restore' },
};

/** Confirms, performs, and reports one action. Destructive ones show what they affect first. */
export function PersonConfirm({
  workspaceId,
  person,
  kind,
  onClose,
  onDone,
}: {
  workspaceId: string;
  person: Person;
  kind: ConfirmKind;
  onClose: () => void;
  onDone: () => void;
}) {
  const c = COPY[kind];
  const offboarding = person.kind === 'MEMBER' && ['archive', 'remove', 'suspend'].includes(kind) && !isPending(person.state);
  const reassign = offboarding && kind !== 'suspend';
  const [impact, setImpact] = useState<Record<string, number> | null>(null);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [tasksTo, setTasksTo] = useState('');
  const [projectsTo, setProjectsTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ text: string; ok: boolean; url?: string } | null>(null);

  useEffect(() => {
    if (!offboarding) return;
    workspacesApi.getMemberImpact(workspaceId, person.id).then((r) => setImpact(r.impact)).catch(() => undefined);
    if (reassign)
      workspacesApi
        .getMembersAssignable(workspaceId)
        .then((m) => setMembers(m.filter((x) => x.userId !== person.userId && !['GUEST', 'PROJECT_COLLABORATOR', 'VIEWER'].includes(x.memberType || ''))))
        .catch(() => undefined);
  }, [offboarding, reassign, workspaceId, person.id, person.userId]);

  const clientLinks = async () => {
    const out: Array<{ projectId: string; data: Awaited<ReturnType<typeof clientsApi.listProjectClients>> }> = [];
    for (const p of person.projects || []) out.push({ projectId: p.id, data: await clientsApi.listProjectClients(p.id) });
    return out;
  };

  const run = async (): Promise<{ text: string; ok: boolean; url?: string } | null> => {
    switch (kind) {
      case 'activate': {
        await peopleApi.activateNow(workspaceId, person.id);
        return null;
      }
      case 'resend': {
        const r = await peopleApi.resendActivation(workspaceId, person.id);
        return { text: deliveryText(r.delivery.status, r.delivery.error), ok: true, url: r.activationUrl };
      }
      case 'password': {
        const r = await peopleApi.requestPasswordReset(workspaceId, person.id);
        return { text: r.message, ok: r.sent };
      }
      case 'suspend':
        await workspacesApi.suspendMember(workspaceId, person.id);
        return null;
      case 'reactivate':
        await workspacesApi.reactivateMember(workspaceId, person.id);
        return null;
      case 'archive':
      case 'remove': {
        const body = { reassignTasksToUserId: tasksTo || undefined, reassignProjectsToUserId: projectsTo || undefined };
        if (kind === 'archive') await workspacesApi.deactivateMember(workspaceId, person.id, body);
        else await workspacesApi.removeMember(workspaceId, person.id, body);
        return null;
      }
      case 'inviteResend': {
        const r = await invitationsApi.resendInvitation(person.id, {
          sendViaWhatsapp: Boolean(person.phoneNumber),
          sendViaEmail: Boolean(person.email),
        });
        return { text: r.deliveryNote, ok: true, url: r.inviteUrl };
      }
      case 'inviteExtend':
        await invitationsApi.extendInvitation(person.id, 7);
        return null;
      case 'inviteRevoke':
        await invitationsApi.revokeInvitation(person.id);
        return null;
      case 'clientResend': {
        let sent = 0;
        for (const { projectId, data } of await clientLinks())
          for (const inv of data.invitations as Array<{ id: string; contactId?: string; status: string }>)
            if (inv.contactId === person.id && ['PENDING', 'EXPIRED', 'SENT', 'FAILED'].includes(inv.status)) {
              await clientsApi.resendClientInvitation(projectId, inv.id);
              sent++;
            }
        return sent
          ? { text: `${sent} ${sent === 1 ? 'invitation' : 'invitations'} re-created. Delivery status is on the Clients page.`, ok: true }
          : { text: 'No waiting invitation was found. Invite this client again from the project.', ok: false };
      }
      default: {
        const status = kind === 'clientSuspend' ? 'SUSPENDED' : 'ACTIVE';
        const from = kind === 'clientSuspend' ? 'ACTIVE' : 'SUSPENDED';
        for (const { projectId, data } of await clientLinks())
          for (const l of data.clients)
            if (l.contactId === person.id && l.status === from) await clientsApi.updateProjectClient(projectId, l.id, { status });
        return null;
      }
    }
  };

  return (
    <Modal title={done ? (done.ok ? 'Done' : 'Not sent') : c.title(person.name)} description={done ? undefined : c.text} onClose={done ? onDone : onClose}>
      {done ? (
        <div className="space-y-4">
          <Notice tone={done.ok ? 'success' : 'info'}>{done.text}</Notice>
          {done.url && <CopyLink url={done.url} />}
          <div className="flex justify-end"><Button onClick={onDone}>Close</Button></div>
        </div>
      ) : (
        <div className="space-y-4">
          {error && <Notice>{error}</Notice>}
          {impact && (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-xl bg-muted px-4 py-3 text-sm">
              {([
                ['Open tasks', impact.openTasks],
                ['Managed projects', impact.managedProjects],
                ['Departments led', impact.departmentsManaged],
                ['Pending approvals', impact.pendingApprovals],
                ['Recurring tasks', impact.recurringTasks],
                ['Active automations', impact.activeAutomations],
              ] as const).map(([k, v]) => (
                <div key={k} className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd className="font-semibold tabular-nums">{v ?? 0}</dd>
                </div>
              ))}
            </dl>
          )}
          {reassign && (
            <>
              <Select label="Reassign open tasks to" value={tasksTo} onChange={setTasksTo}>
                <option value="">Keep current assignments</option>
                {members.map((m) => <option key={m.userId} value={m.userId}>{m.employee?.fullName || m.user.displayName}</option>)}
              </Select>
              <Select label="Reassign project ownership to" value={projectsTo} onChange={setProjectsTo}>
                <option value="">Keep current ownership</option>
                {members.map((m) => <option key={m.userId} value={m.userId}>{m.employee?.fullName || m.user.displayName}</option>)}
              </Select>
            </>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>Cancel</Button>
            <Button
              variant={c.danger ? 'destructive' : 'primary'}
              loading={busy}
              onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  const r = await run();
                  if (r) setDone(r);
                  else onDone();
                } catch (e) {
                  setError(e instanceof Error ? e.message : 'That did not work.');
                } finally {
                  setBusy(false);
                }
              }}
            >
              {c.action}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
