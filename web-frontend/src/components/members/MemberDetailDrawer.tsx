'use client';

import { MemberReporting } from '@/components/hierarchy/Hierarchy';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { CheckSquare, X } from 'lucide-react';
import { METHOD_LABELS } from '@/components/auth/AuthDialogs';
import { Notice } from '@/components/auth/AuthShell';
import { Checkbox, IdentifierField, TextField, useCountry } from '@/components/auth/fields';
import { when } from '@/components/account/shared';
import { MultiPick, Option, Select } from '@/components/people/parts';
import { SCOPED_PERMISSION } from '@/components/people/CreateAccountForm';
import { PermissionMatrix } from '@/components/people/PermissionMatrix';
import { ConfirmKind, DrawerTab, personActions, PersonMenu, usePeopleCapabilities } from '@/components/people/PersonActions';
import { Avatar } from '@/components/ui/Avatar';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import type { LoginMethodKey } from '@/lib/api/auth.api';
import type { ApiError } from '@/lib/api/errors';
import { peopleApi, Person, PersonDetailResponse } from '@/lib/api/people.api';
import { projectsApi } from '@/lib/api/projects.api';
import { PermissionItem, PermissionScope, rbacApi, WorkspaceRole } from '@/lib/api/rbac.api';
import { tasksApi } from '@/lib/api/tasks.api';
import { workspacesApi } from '@/lib/api/workspaces.api';
import { deliveryText, isPending, Override, SCOPE_LABELS, STATE_META } from '@/lib/people/helpers';
import { WORKSPACE_MODULE_CATALOG } from '@/lib/workspace/module-visibility';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';
import dynamic from 'next/dynamic';

// The task form is large; it loads the first time it is opened, not with this page
const AdvancedAddTaskModal = dynamic(() => import('@/components/tasks/AdvancedAddTaskModal').then((m) => m.AdvancedAddTaskModal), { ssr: false });

const TABS: Array<{ id: DrawerTab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'account', label: 'Account' },
  { id: 'permissions', label: 'Roles & permissions' },
  { id: 'departments', label: 'Departments' },
  { id: 'projects', label: 'Projects' },
  { id: 'modules', label: 'Module access' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'attendance', label: 'Attendance' },
  { id: 'status', label: 'Account status' },
  { id: 'activity', label: 'Activity' },
];
const METHODS: LoginMethodKey[] = ['PASSWORD', 'WHATSAPP_OTP', 'EMAIL_OTP', 'GOOGLE'];
const day = (d: string | null | undefined) => (d ? new Date(d).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '—');
const time = (d: unknown) => (d ? new Date(String(d)).toLocaleTimeString(undefined, { timeStyle: 'short' }) : '—');
const readable = (a: string) => {
  const t = a.replace(/[._]/g, ' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
};

function Facts({ rows }: { rows: Array<[string, React.ReactNode]> }) {
  return (
    <dl className="divide-y divide-border">
      {rows.map(([k, v]) => (
        <div key={k} className="flex flex-wrap justify-between gap-x-6 gap-y-0.5 py-2.5 text-sm">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="min-w-0 break-words text-right font-medium">{v || '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

const Empty = ({ children }: { children: React.ReactNode }) => (
  <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{children}</p>
);

interface Props {
  workspaceId: string;
  memberId: string;
  initialTab?: DrawerTab;
  selfId?: string;
  roles: WorkspaceRole[];
  departments: Array<{ id: string; name: string }>;
  permissionsCatalog: PermissionItem[];
  /** Changes when something outside the drawer altered this person. */
  refreshKey: number;
  onConfirm: (person: Person, kind: ConfirmKind) => void;
  onClose: () => void;
  onUpdated: () => void;
}

export function MemberDetailDrawer(props: Props) {
  const { workspaceId, memberId, refreshKey, onClose, onUpdated } = props;
  const can = usePeopleCapabilities();
  const { workspaceEpoch } = useWorkspace();
  const [tab, setTab] = useState<DrawerTab>(props.initialTab || 'overview');
  const [d, setD] = useState<PersonDetailResponse | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      setD(await peopleApi.detail(workspaceId, memberId));
    } catch (e) {
      // A read cancelled by a permission refresh is repeated by the effect below
      if ((e as ApiError).status === 408) return;
      setFatal(e instanceof Error ? e.message : 'Could not load this person.');
    }
  }, [workspaceId, memberId]);
  useEffect(() => {
    void load();
  }, [load, refreshKey, workspaceEpoch]);
  useEffect(() => {
    panel.current?.focus();
    const esc = (e: KeyboardEvent) => {
      // Dialogs above the drawer handle Escape first
      if (e.key === 'Escape' && !document.querySelector('dialog[open]') && !assignOpen) onClose();
    };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose, assignOpen]);

  const save = async (fn: () => Promise<unknown>, text: string) => {
    setBusy(true);
    setNotice(null);
    try {
      await fn();
      await load();
      onUpdated();
      setNotice({ ok: true, text });
    } catch (e) {
      setNotice({ ok: false, text: e instanceof Error ? e.message : 'That change was not saved.' });
    } finally {
      setBusy(false);
    }
  };

  const person = d as unknown as Person | null;
  const self = Boolean(d && d.userId === props.selfId);
  const manageable = Boolean(d && !d.isOwner && !self && !['REMOVED', 'ARCHIVED'].includes(d.state));
  const tabs = TABS.filter(
    (t) =>
      !(t.id === 'attendance' && d && !d.attendance) &&
      !(t.id === 'activity' && d && !d.activity) &&
      !(t.id === 'departments' && d && ['GUEST', 'PROJECT_COLLABORATOR'].includes(d.memberType)),
  );
  const current = tabs.some((t) => t.id === tab) ? tab : 'overview';
  const shared = { ...props, d: d as PersonDetailResponse, can, manageable, save, busy };

  return (
    <div className="fixed inset-0 z-50 !m-0 flex justify-end bg-black/40" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={d ? d.name : 'Member details'}
        className="flex h-full w-full max-w-2xl flex-col border-l border-border bg-surface shadow-2xl outline-none"
      >
        <header className="flex items-center gap-3 px-5 pb-3 pt-5">
          {d ? (
            <>
              <Avatar name={d.name} src={d.avatarUrl} size="lg" />
              <div className="min-w-0 flex-1">
                <h2 className="flex flex-wrap items-center gap-2 text-lg font-bold leading-tight">
                  <span className="truncate">{d.name}</span>
                  <Badge variant={STATE_META[d.state].variant}>{STATE_META[d.state].label}</Badge>
                </h2>
                <p className="truncate text-sm text-muted-foreground">
                  {[d.isOwner ? 'Owner' : d.role?.name, d.designation, d.employeeCode].filter(Boolean).join(', ')}
                </p>
              </div>
              {d.state === 'ACTIVE' && d.taskAssignmentEligible !== false && (
                <Button size="sm" variant="outline" onClick={() => setAssignOpen(true)} className="hidden sm:inline-flex">
                  <CheckSquare className="h-3.5 w-3.5" /> Assign task
                </Button>
              )}
              <PersonMenu
                label={d.name}
                items={personActions(person as Person, can, props.selfId).filter((i) => 'confirm' in i)}
                onPick={(i) => 'confirm' in i && props.onConfirm(person as Person, i.confirm)}
              />
            </>
          ) : (
            <Skeleton className="h-12 flex-1 rounded-xl" />
          )}
          <button type="button" aria-label="Close" onClick={onClose} className="rounded-lg p-2 text-muted-foreground hover:bg-surface-hover hover:text-foreground">
            <X className="h-5 w-5" />
          </button>
        </header>
        <div role="tablist" aria-label="Member details" className="flex gap-5 overflow-x-auto border-b border-border [scrollbar-width:none] px-5">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={current === t.id}
              onClick={() => {
                setTab(t.id);
                setNotice(null);
              }}
              className={cn(
                'shrink-0 border-b-2 py-2.5 text-sm font-medium',
                current === t.id ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
          {fatal && <Notice>{fatal}</Notice>}
          {notice && <Notice tone={notice.ok ? 'success' : 'error'}>{notice.text}</Notice>}
          {!d && !fatal && [1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-12 rounded-xl" />)}
          {d && (
            <React.Fragment key={`${d.id}:${current}`}>
              {current === 'overview' && <Overview {...shared} />}
              {current === 'overview' && d && !d.pending && d.userId && <MemberReporting workspaceId={workspaceId} userId={d.userId} />}
              {current === 'account' && <Account {...shared} />}
              {current === 'permissions' && <Permissions {...shared} />}
              {current === 'departments' && <Departments {...shared} />}
              {current === 'projects' && <Projects {...shared} />}
              {current === 'modules' && <Modules {...shared} />}
              {current === 'tasks' && <Tasks {...shared} />}
              {current === 'attendance' && <Attendance {...shared} />}
              {current === 'status' && <Status {...shared} />}
              {current === 'activity' && <Activity {...shared} />}
            </React.Fragment>
          )}
        </div>
      </div>
      {d && (
        <AdvancedAddTaskModal
          isOpen={assignOpen}
          onClose={() => setAssignOpen(false)}
          workspaceId={workspaceId}
          defaultEmployeeId={d.userId || undefined}
          sourceModule="EMPLOYEE"
          sourceRecordId={d.userId || undefined}
          onTaskCreated={() => {
            void load();
            onUpdated();
            setNotice({ ok: true, text: 'Task assigned.' });
          }}
        />
      )}
    </div>
  );
}

type TabProps = Props & {
  d: PersonDetailResponse;
  can: ReturnType<typeof usePeopleCapabilities>;
  manageable: boolean;
  save: (fn: () => Promise<unknown>, text: string) => Promise<void>;
  busy: boolean;
};

function Overview({ d, can, onConfirm }: TabProps) {
  return (
    <>
      {d.pending && (
        <Notice tone="info">
          {d.state === 'DRAFT'
            ? 'This account is a draft. Nothing has been sent.'
            : d.state === 'ACTIVATION_EXPIRED'
              ? 'The activation link expired. Send a new one.'
              : `Waiting for them to verify their contact. The link works until ${when(d.pending.expiresAt)}.`}{' '}
          {d.state !== 'DRAFT' && deliveryText(d.pending.deliveryStatus, d.pending.deliveryError)}
          {d.state !== 'DRAFT' && '.'}
          {can.resend && (
            <button type="button" className="ml-1.5 font-medium text-primary hover:underline" onClick={() => onConfirm(d as unknown as Person, 'resend')}>
              {d.state === 'DRAFT' ? 'Send activation' : 'Resend'}
            </button>
          )}
        </Notice>
      )}
      <Facts
        rows={[
          ['Email', d.email && <>{d.email} {!d.pending && (d.emailVerified ? <Badge variant="success">Verified</Badge> : <Badge variant="secondary">Not verified</Badge>)}</>],
          ['WhatsApp', d.phoneNumber && <>{d.phoneNumber} {!d.pending && (d.phoneVerified ? <Badge variant="success">Verified</Badge> : <Badge variant="secondary">Not verified</Badge>)}</>],
          ['Alternate contact', d.alternatePhone],
          ['Role', d.isOwner ? 'Owner' : d.role?.name],
          ['Department', d.department?.name],
          ['Reporting manager', d.reportingManager?.displayName],
          ['Employee ID', d.employeeCode],
          ['Employment', d.employmentType?.replace(/_/g, ' ').toLowerCase()],
          ['Joining date', day(d.joiningDate)],
          ['Joined workspace', d.pending ? 'Not yet' : day(d.joinedAt)],
          ['Last active', d.lastActiveAt ? when(d.lastActiveAt) : 'Never'],
          ['Access expires', d.expiresAt ? day(d.expiresAt) : 'No end date'],
          ['Open tasks', d.tasks.open.length],
        ]}
      />
    </>
  );
}

function Account({ d, can, save, busy, workspaceId, manageable }: TabProps) {
  const { country, setIso, format } = useCountry();
  const [f, setF] = useState({
    fullName: d.name,
    email: d.email || '',
    designation: d.designation || '',
    employeeCode: d.employeeCode || '',
    employmentType: d.employmentType || 'FULL_TIME',
    reportingManagerId: d.reportingManagerId || '',
    eligible: d.taskAssignmentEligible !== false,
  });
  const [contact, setContact] = useState({ email: d.pending?.email || '', phone: d.pending?.phone || '' });
  const [limit, setLimit] = useState(Boolean(d.allowedLoginMethods));
  const [methods, setMethods] = useState<LoginMethodKey[]>(d.allowedLoginMethods || METHODS);
  const [expires, setExpires] = useState(d.expiresAt ? d.expiresAt.slice(0, 10) : '');
  const [people, setPeople] = useState<Option[]>([]);
  useEffect(() => {
    workspacesApi
      .getMembersAssignable(workspaceId)
      .then((m) =>
        setPeople(
          m
            .filter((x) => x.userId !== d.userId && !['GUEST', 'PROJECT_COLLABORATOR'].includes(x.memberType || ''))
            .map((x) => ({ id: x.userId, label: x.employee?.fullName || x.user.displayName || 'Member' })),
        ),
      )
      .catch(() => undefined);
  }, [workspaceId, d.userId]);
  const editable = can.edit && !['REMOVED', 'ARCHIVED'].includes(d.state);
  return (
    <>
      {isPending(d.state) && d.pending && can.edit && (
        <form
          className="space-y-4 rounded-xl border border-border p-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save(
              () =>
                peopleApi.updateContact(workspaceId, d.id, {
                  email: contact.email.trim() || undefined,
                  phoneNumber: contact.phone.trim() ? format(contact.phone) : undefined,
                }),
              'Contact corrected. Send the activation again so the new contact receives it.',
            );
          }}
        >
          <h3 className="text-sm font-semibold">Activation contact</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <IdentifierField mode="phone" value={contact.phone} onChange={(v) => setContact({ ...contact, phone: v })} country={country.iso} onCountry={setIso} />
            <IdentifierField mode="email" value={contact.email} onChange={(v) => setContact({ ...contact, email: v })} country={country.iso} onCountry={setIso} />
          </div>
          <Button type="submit" size="sm" loading={busy} disabled={!contact.email.trim() && !contact.phone.trim()}>Save contact</Button>
        </form>
      )}
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save(
            () =>
              workspacesApi.updateMemberProfile(workspaceId, d.id, {
                fullName: f.fullName.trim() || undefined,
                ...(!d.pending && d.employeeId && f.email.trim() !== (d.email || '') ? { email: f.email.trim() || undefined } : {}),
                designation: f.designation.trim() || null,
                reportingManagerId: f.reportingManagerId || null,
                ...(d.employeeId ? { employmentType: f.employmentType, employeeCode: f.employeeCode.trim() || undefined } : {}),
                taskAssignmentEligible: f.eligible,
              }),
            'Details saved.',
          );
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Full name" value={f.fullName} disabled={!editable} onChange={(e) => setF({ ...f, fullName: e.target.value })} />
          <TextField label="Designation" value={f.designation} disabled={!editable} onChange={(e) => setF({ ...f, designation: e.target.value })} />
          {!d.pending && d.employeeId && (
            <TextField label="Work email" type="email" value={f.email} disabled={!editable || d.emailVerified} onChange={(e) => setF({ ...f, email: e.target.value })} hint={d.emailVerified ? 'Verified by its owner; only they can change it.' : 'For the employee profile. Not a login until they verify it.'} />
          )}
          {d.employeeId && (
            <>
              <TextField label="Employee ID" value={f.employeeCode} disabled={!editable} onChange={(e) => setF({ ...f, employeeCode: e.target.value })} />
              <Select label="Employment type" value={f.employmentType} disabled={!editable} onChange={(v) => setF({ ...f, employmentType: v })}>
                {['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN', 'FREELANCE'].map((x) => (
                  <option key={x} value={x}>{x.charAt(0) + x.slice(1).toLowerCase().replace('_', ' ')}</option>
                ))}
              </Select>
            </>
          )}
          <Select label="Reporting manager" value={f.reportingManagerId} disabled={!editable} onChange={(v) => setF({ ...f, reportingManagerId: v })}>
            <option value="">None</option>
            {people.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </Select>
        </div>
        {editable && (
          <>
            <Checkbox checked={f.eligible} onChange={(v) => setF({ ...f, eligible: v })}>Can be assigned tasks</Checkbox>
            <Button type="submit" size="sm" loading={busy}>Save details</Button>
          </>
        )}
      </form>
      {editable && manageable && (
        <form
          className="space-y-4 border-t border-border pt-5"
          onSubmit={(e) => {
            e.preventDefault();
            void save(
              () =>
                peopleApi.updateAccess(workspaceId, d.id, {
                  accessExpiresAt: expires ? new Date(`${expires}T23:59:59`).toISOString() : null,
                  allowedLoginMethods: limit ? methods : null,
                }),
              'Sign-in and expiry saved.',
            );
          }}
        >
          <h3 className="text-sm font-semibold">Sign-in and expiry</h3>
          <TextField label="Access expires" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} hint="Leave empty for no end date." />
          <Checkbox checked={limit} onChange={setLimit}>Limit which login methods open this workspace</Checkbox>
          {limit && (
            <div className="space-y-2 pl-6">
              {METHODS.map((m) => (
                <Checkbox key={m} checked={methods.includes(m)} onChange={(v) => setMethods(v ? [...methods, m] : methods.filter((x) => x !== m))}>
                  {METHOD_LABELS[m]}
                </Checkbox>
              ))}
            </div>
          )}
          <Button type="submit" size="sm" loading={busy} disabled={limit && !methods.length}>Save access</Button>
        </form>
      )}
    </>
  );
}

function Permissions({ d, can, manageable, save, busy, workspaceId, roles, permissionsCatalog }: TabProps) {
  const { hasPermission } = useWorkspace();
  const restricted = ['GUEST', 'PROJECT_COLLABORATOR'].includes(d.memberType);
  const pending = isPending(d.state);
  const [roleId, setRoleId] = useState(d.role?.id || '');
  const [convertRole, setConvertRole] = useState('');
  const [convertType, setConvertType] = useState<'EMPLOYEE' | 'MANAGER'>('EMPLOYEE');
  const [overrides, setOverrides] = useState<Override[] | null>(null);
  const [effective, setEffective] = useState<Record<string, { granted: boolean; scope: string; source: string }>>({});
  const [error, setError] = useState<string | null>(null);
  const loadPerms = useCallback(
    () =>
      rbacApi
        .getMemberEffectivePermissions(workspaceId, d.id)
        .then((r) => {
          setOverrides(r.overrides.map((o) => ({ permissionKey: o.permission.key, effect: o.effect, scope: o.scope })));
          setEffective(r.effective.permissions || {});
        })
        .catch((e) => setError(e instanceof Error ? e.message : 'Permissions could not be loaded.')),
    [workspaceId, d.id],
  );
  useEffect(() => {
    void loadPerms();
  }, [loadPerms, d]);
  const role = roles.find((r) => r.id === d.role?.id);
  const rolePermissions = (role?.permissions || [])
    .filter((p) => p.granted !== false && p.scope !== 'NO_ACCESS')
    .map((p) => ({ key: p.permission.key, scope: p.scope as string }));
  const choices = roles.filter((r) => !['OWNER', 'GUEST', 'PROJECT_COLLABORATOR', 'EXTERNAL_CLIENT'].includes((r.key || '').toUpperCase()));
  const granted = Object.entries(effective).filter(([, v]) => v.granted);
  return (
    <>
      {d.isOwner && <Notice tone="info">The owner always has full access. Transfer ownership to change this.</Notice>}
      {can.roles && manageable && !restricted && (
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[220px] flex-1">
            <Select label="Role" value={roleId} onChange={setRoleId}>
              {!choices.some((r) => r.id === roleId) && <option value={roleId}>{d.role?.name || 'None'}</option>}
              {choices.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </Select>
          </div>
          <Button className="h-11" loading={busy} disabled={!roleId || roleId === d.role?.id} onClick={() => save(() => workspacesApi.updateMemberRole(workspaceId, d.id, roleId), 'Role changed. It applies immediately.')}>
            Change role
          </Button>
        </div>
      )}
      {restricted && can.roles && manageable && d.state === 'ACTIVE' && (
        <div className="space-y-4 rounded-xl border border-border p-4">
          <h3 className="text-sm font-semibold">Convert to a permanent member</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <Select label="Becomes" value={convertType} onChange={(v) => setConvertType(v as 'EMPLOYEE' | 'MANAGER')}>
              <option value="EMPLOYEE">Employee</option>
              <option value="MANAGER">Manager</option>
            </Select>
            <Select label="Role" value={convertRole} onChange={setConvertRole}>
              <option value="">Default</option>
              {choices.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </Select>
          </div>
          <Button size="sm" loading={busy} onClick={() => save(() => workspacesApi.convertGuestToMember(workspaceId, d.id, { memberType: convertType, roleId: convertRole || undefined }), 'Converted to a permanent member.')}>
            Convert
          </Button>
        </div>
      )}
      {error && <Notice>{error}</Notice>}
      {!error && !overrides && <Skeleton className="h-64 rounded-xl" />}
      {overrides && can.permissions && manageable && !pending && (
        <div className="space-y-3">
          <PermissionMatrix
            keys={permissionsCatalog.map((p) => p.key).filter((k) => !restricted || SCOPED_PERMISSION.test(k))}
            role={rolePermissions}
            value={overrides}
            onChange={setOverrides}
            canGrant={hasPermission}
          />
          <Button
            size="sm"
            loading={busy}
            onClick={() =>
              save(
                () =>
                  rbacApi.setMemberPermissionOverrides(
                    workspaceId,
                    d.id,
                    overrides.map((o) => ({ ...o, scope: o.scope as PermissionScope })),
                  ),
                'Permissions saved and enforced immediately.',
              )
            }
          >
            Save permissions
          </Button>
        </div>
      )}
      {pending && <Notice tone="info">Individual permissions set at creation apply when the account is activated. They can be changed after that.</Notice>}
      {granted.length > 0 && (
        <details className="rounded-xl border border-border">
          <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Everything they can do now ({granted.length})</summary>
          <ul className="max-h-72 divide-y divide-border overflow-y-auto border-t border-border text-sm">
            {granted.map(([k, v]) => (
              <li key={k} className="flex justify-between gap-4 px-4 py-2">
                <span>{readable(k)}</span>
                <span className="shrink-0 text-muted-foreground">{SCOPE_LABELS[v.scope] || v.scope}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

function Departments({ d, can, save, busy, workspaceId, departments }: TabProps) {
  const pending = isPending(d.state);
  const [links, setLinks] = useState<Record<string, string>>(() =>
    pending
      ? Object.fromEntries((d.planned?.departmentIds || []).map((x) => [x, 'MEMBER']))
      : Object.fromEntries(d.departments.map((x) => [x.id, x.role])),
  );
  const [primary, setPrimary] = useState(d.departmentId || '');
  if (!departments.length) return <Empty>No departments yet.</Empty>;
  const editable = can.departments && !['REMOVED', 'ARCHIVED'].includes(d.state);
  return (
    <>
      {pending && <Notice tone="info">Applied when the account is activated.</Notice>}
      <ul className="divide-y divide-border">
        {departments.map((x) => (
          <li key={x.id} className="flex flex-wrap items-center gap-3 py-2.5">
            <label className="flex min-w-0 flex-1 items-center gap-2.5 text-sm">
              <input type="checkbox" className="h-4 w-4 accent-[var(--primary)]" disabled={!editable} checked={x.id in links} onChange={(e) => {
                setLinks((p) => {
                  const n = { ...p };
                  if (e.target.checked) n[x.id] = 'MEMBER';
                  else delete n[x.id];
                  return n;
                });
                if (!e.target.checked && primary === x.id) setPrimary('');
              }} />
              <span className="truncate">{x.name}</span>
            </label>
            {x.id in links && (
              <>
                <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <input type="radio" name="primary" disabled={!editable} checked={primary === x.id} onChange={() => setPrimary(x.id)} className="accent-[var(--primary)]" /> Primary
                </label>
                {!pending && (
                  <select aria-label={`Role in ${x.name}`} disabled={!editable} value={links[x.id]} onChange={(e) => setLinks({ ...links, [x.id]: e.target.value })} className="h-8 rounded-lg border border-border bg-input px-2 text-xs">
                    <option value="MEMBER">Member</option>
                    <option value="MANAGER">Manager</option>
                    <option value="HEAD">Head</option>
                  </select>
                )}
              </>
            )}
          </li>
        ))}
      </ul>
      {editable && (
        <Button size="sm" loading={busy} onClick={() => save(() => peopleApi.setDepartments(workspaceId, d.id, { primaryDepartmentId: primary || null, departments: Object.entries(links).map(([departmentId, role]) => ({ departmentId, role })) }), 'Departments saved.')}>
          Save departments
        </Button>
      )}
    </>
  );
}

function Projects({ d, can, save, busy, workspaceId }: TabProps) {
  const restricted = ['GUEST', 'PROJECT_COLLABORATOR'].includes(d.memberType);
  const pending = isPending(d.state);
  const [all, setAll] = useState<Array<{ id: string; name: string }> | null>(null);
  const [tasks, setTasks] = useState<Option[]>([]);
  const [taskIds, setTaskIds] = useState<string[]>(d.scopedTaskIds);
  const [links, setLinks] = useState<Record<string, string>>(() =>
    pending
      ? Object.fromEntries((d.planned?.projectIds || []).map((x) => [x, restricted ? 'VIEWER' : 'MEMBER']))
      : {
          ...Object.fromEntries(restricted ? d.scopedProjectIds.map((x) => [x, 'VIEWER']) : []),
          ...Object.fromEntries(d.projects.filter((p) => !p.inherited).map((p) => [p.id, p.role])),
        },
  );
  useEffect(() => {
    projectsApi.getProjects(workspaceId, { limit: 200 }).then(setAll).catch(() => setAll([]));
    if (restricted)
      tasksApi.queryTasks({ workspaceId, limit: 100 }).then((r) => setTasks(r.data.map((t) => ({ id: t.id, label: t.title })))).catch(() => undefined);
  }, [workspaceId, restricted]);
  const inherited = d.projects.filter((p) => p.inherited);
  const editable = can.edit && !['REMOVED', 'ARCHIVED'].includes(d.state);
  if (!all) return <Skeleton className="h-40 rounded-xl" />;
  if (!all.length && !d.projects.length) return <Empty>No projects yet.</Empty>;
  return (
    <>
      {pending && <Notice tone="info">Applied when the account is activated.</Notice>}
      {restricted && <Notice tone="info">This account sees only what is selected here.</Notice>}
      <ul className="divide-y divide-border">
        {all.map((x) => {
          const owner = links[x.id] === 'OWNER';
          return (
            <li key={x.id} className="flex flex-wrap items-center gap-3 py-2.5">
              <label className="flex min-w-0 flex-1 items-center gap-2.5 text-sm">
                <input type="checkbox" className="h-4 w-4 accent-[var(--primary)]" disabled={!editable || owner} checked={x.id in links} onChange={(e) => setLinks((p) => {
                  const n = { ...p };
                  if (e.target.checked) n[x.id] = restricted ? 'VIEWER' : 'MEMBER';
                  else delete n[x.id];
                  return n;
                })} />
                <span className="truncate">{x.name}</span>
                {inherited.some((i) => i.id === x.id) && <span className="text-xs text-muted-foreground">via department</span>}
              </label>
              {x.id in links && !pending && (owner ? <span className="text-xs text-muted-foreground">Owner</span> : (
                <select aria-label={`Role in ${x.name}`} disabled={!editable} value={links[x.id]} onChange={(e) => setLinks({ ...links, [x.id]: e.target.value })} className="h-8 rounded-lg border border-border bg-input px-2 text-xs">
                  {(restricted ? ['MEMBER', 'VIEWER'] : ['MANAGER', 'TEAM_LEAD', 'MEMBER', 'VIEWER']).map((r) => (
                    <option key={r} value={r}>{r.charAt(0) + r.slice(1).toLowerCase().replace('_', ' ')}</option>
                  ))}
                </select>
              ))}
            </li>
          );
        })}
      </ul>
      {restricted && <MultiPick label="Individual tasks" options={tasks} value={taskIds} onChange={setTaskIds} empty="No tasks yet." disabled={!editable} />}
      {editable && (
        <Button
          size="sm"
          loading={busy}
          onClick={() =>
            save(async () => {
              await peopleApi.setProjects(workspaceId, d.id, Object.entries(links).filter(([, r]) => r !== 'OWNER').map(([projectId, role]) => ({ projectId, role })));
              if (restricted) await peopleApi.updateAccess(workspaceId, d.id, { taskIds });
            }, 'Projects saved.')
          }
        >
          Save projects
        </Button>
      )}
    </>
  );
}

function Modules({ d, can, manageable, save, busy, workspaceId }: TabProps) {
  const { activeWorkspace } = useWorkspace();
  const [map, setMap] = useState<Record<string, boolean>>(d.moduleAccess || {});
  const enabled = activeWorkspace?.enabledModules;
  const editable = can.edit && manageable;
  return (
    <>
      <p className="text-sm text-muted-foreground">Hidden modules disappear from their navigation and are refused by the server. Permissions still apply to visible ones.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {WORKSPACE_MODULE_CATALOG.filter((m) => !enabled?.length || enabled.includes(m.key)).map((m) => (
          <label key={m.key} className="flex items-center justify-between gap-3 text-sm">
            <span>{m.label}</span>
            <input type="checkbox" disabled={!editable} checked={map[m.key] !== false} onChange={(e) => setMap({ ...map, [m.key]: e.target.checked })} className="h-4 w-4 accent-[var(--primary)]" />
          </label>
        ))}
      </div>
      {editable && <Button size="sm" loading={busy} onClick={() => save(() => workspacesApi.updateMemberModuleAccess(workspaceId, d.id, map), 'Module access saved.')}>Save modules</Button>}
    </>
  );
}

function Tasks({ d }: TabProps) {
  if (!d.tasks.open.length) return <Empty>No open tasks. {d.tasks.total} assigned in total.</Empty>;
  return (
    <>
      <p className="text-sm text-muted-foreground">{d.tasks.open.length} open, {d.tasks.total} assigned in total.</p>
      <ul className="divide-y divide-border">
        {d.tasks.open.map((t) => (
          <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
            <span className="min-w-0">
              <span className="block truncate font-medium">{t.title}</span>
              <span className="text-xs text-muted-foreground">{[t.taskKey, t.dueDate && `due ${day(t.dueDate)}`].filter(Boolean).join(', ')}</span>
            </span>
            {t.status && <Badge variant="secondary">{t.status.name}</Badge>}
          </li>
        ))}
      </ul>
    </>
  );
}

function Attendance({ d }: TabProps) {
  if (!d.attendance?.length) return <Empty>No attendance recorded.</Empty>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr>{['Date', 'Status', 'In', 'Out', 'Worked'].map((h) => <th key={h} className="pb-2 font-medium">{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-border">
          {d.attendance.map((a) => (
            <tr key={a.id}>
              <td className="py-2">{day(String(a.date))}</td>
              <td className="py-2">{readable(String(a.status).toLowerCase())}</td>
              <td className="py-2 tabular-nums">{time(a.checkInAt)}</td>
              <td className="py-2 tabular-nums">{time(a.checkOutAt)}</td>
              <td className="py-2 tabular-nums">{Math.floor(Number(a.workMinutes) / 60)}h {Number(a.workMinutes) % 60}m</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Status({ d, can, onConfirm, selfId }: TabProps) {
  const person = d as unknown as Person;
  const items = personActions(person, can, selfId).filter((i) => 'confirm' in i);
  return (
    <>
      <Facts
        rows={[
          ['Status', <Badge key="s" variant={STATE_META[d.state].variant}>{STATE_META[d.state].label}</Badge>],
          ['Access expires', d.expiresAt ? day(d.expiresAt) : 'No end date'],
          ['Login methods', d.allowedLoginMethods ? d.allowedLoginMethods.map((m) => METHOD_LABELS[m]).join(', ') : 'Any they have set up'],
        ]}
      />
      {d.isOwner ? (
        <Notice tone="info">
          The owner cannot be suspended or removed. <Link href="/settings" className="font-medium text-primary hover:underline">Transfer ownership</Link> first.
        </Notice>
      ) : d.userId === selfId ? (
        <Notice tone="info">You cannot change your own access. Ask another administrator.</Notice>
      ) : items.length ? (
        <div className="flex flex-wrap gap-2">
          {items.map((i) => (
            <Button key={i.label} size="sm" variant={i.danger ? 'destructive' : 'secondary'} onClick={() => 'confirm' in i && onConfirm(person, i.confirm)}>
              {i.label}
            </Button>
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">You have no actions available for this person.</p>
      )}
    </>
  );
}

function Activity({ d }: TabProps) {
  if (!d.activity?.length) return <Empty>No recorded activity in this workspace.</Empty>;
  return (
    <ul className="divide-y divide-border">
      {d.activity.map((a) => (
        <li key={a.id} className="flex flex-wrap justify-between gap-3 py-2.5 text-sm">
          <span>
            {readable(a.action)}
            {a.result && a.result !== 'SUCCESS' && <Badge variant="destructive" className="ml-2">{readable(a.result.toLowerCase())}</Badge>}
          </span>
          <span className="text-muted-foreground">{when(a.createdAt)}</span>
        </li>
      ))}
    </ul>
  );
}
