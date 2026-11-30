'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Lock } from 'lucide-react';
import { METHOD_LABELS } from '@/components/auth/AuthDialogs';
import { Notice } from '@/components/auth/AuthShell';
import { Checkbox, IdentifierField, TextField, useCountry } from '@/components/auth/fields';
import { Button } from '@/components/ui/Button';
import { AuthProviders, authApi, LoginMethodKey } from '@/lib/api/auth.api';
import { CLIENT_PERMISSION_LABELS, ClientPermissionKey, clientsApi, WorkspaceClient } from '@/lib/api/clients.api';
import type { ApiError } from '@/lib/api/errors';
import {
  AccountType,
  ActivationMethod,
  CreateAccountPayload,
  CreateAccountResult,
  IdentityCheck,
  peopleApi,
} from '@/lib/api/people.api';
import { tasksApi } from '@/lib/api/tasks.api';
import { detectIdentifier } from '@/lib/auth/auth-helpers';
import { deliveryText, Override } from '@/lib/people/helpers';
import { WORKSPACE_MODULE_CATALOG } from '@/lib/workspace/module-visibility';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';
import { CopyLink, Group, MultiPick, Option, Select } from './parts';
import { PermissionMatrix } from './PermissionMatrix';
import { PeopleOptions } from './usePeopleOptions';

const METHODS: LoginMethodKey[] = ['PASSWORD', 'WHATSAPP_OTP', 'EMAIL_OTP', 'GOOGLE'];
const ACTIVATIONS: Array<{ id: ActivationMethod; label: string; detail: string }> = [
  { id: 'DIRECT', label: 'Add now', detail: 'No invitation. They sign in with their mobile number and a one-time code.' },
  { id: 'WHATSAPP', label: 'WhatsApp activation', detail: 'Sends a secure link. They verify the number with a code.' },
  { id: 'EMAIL', label: 'Email activation', detail: 'Sends a secure link. They verify the address with a code.' },
  { id: 'PASSWORD_SETUP', label: 'Activation with password setup', detail: 'They verify their contact, then choose a password.' },
  { id: 'LINK', label: 'Copy the link myself', detail: 'Nothing is sent. You hand over the secure link.' },
  { id: 'NONE', label: 'Save as draft', detail: 'Nothing is sent and no link is created yet.' },
];
export const SCOPED_PERMISSION =
  /^(project\.read|project\.view_reports|task\.(read|create|update|complete|reopen)|task_list\.read|folder\.read|checklist\.(complete|submit_proof)|comment\.(create|read)|attachment\.(create|read)|time_tracking\.(create|read)|calendar\.view|notifications\.view|dashboard\.view)$/;

const newKey = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export interface CreateAccountDefaults {
  accountType?: AccountType;
  departmentId?: string | null;
  projectIds?: string[];
  clientId?: string | null;
}

export function CreateAccountForm({
  workspaceId,
  options,
  defaults,
  mode,
  onCreated,
  onClose,
  onOpenMember,
  onSwitchMode,
}: {
  workspaceId: string;
  options: PeopleOptions;
  defaults: CreateAccountDefaults;
  /** 'existing' adds a person who already has an account; it only ever sends an invitation. */
  mode: 'create' | 'existing';
  onCreated: () => void;
  onClose: () => void;
  onOpenMember?: (memberId: string) => void;
  onSwitchMode: (mode: 'create' | 'existing') => void;
}) {
  const { hasPermission, activeWorkspace } = useWorkspace();
  const { country, setIso, format } = useCountry();
  const body = useRef<HTMLDivElement>(null);
  const [type, setType] = useState<AccountType>(defaults.accountType || 'EMPLOYEE');
  const [f, setF] = useState({
    fullName: '',
    email: '',
    phone: '',
    altPhone: '',
    avatarUrl: '',
    employeeCode: '',
    designation: '',
    departmentId: defaults.departmentId || '',
    reportingManagerId: '',
    employmentType: 'FULL_TIME',
    joiningDate: '',
    roleId: '',
    accessExpiresAt: '',
    personalMessage: '',
    companyName: '',
    clientId: defaults.clientId || '',
    clientRole: 'EXTERNAL_CLIENT',
  });
  const set = (patch: Partial<typeof f>) => setF((p) => ({ ...p, ...patch }));
  const [extraDepartments, setExtraDepartments] = useState<string[]>([]);
  const [managedDepartments, setManagedDepartments] = useState<string[]>([]);
  const [managedProjects, setManagedProjects] = useState<string[]>([]);
  const [reports, setReports] = useState<string[]>([]);
  const [projectIds, setProjectIds] = useState<string[]>(defaults.projectIds || []);
  const [taskIds, setTaskIds] = useState<string[]>([]);
  const [tasks, setTasks] = useState<Option[]>([]);
  const [clients, setClients] = useState<WorkspaceClient[]>([]);
  const [clientPerms, setClientPerms] = useState<Record<string, boolean> | null>(null);
  const [limitMethods, setLimitMethods] = useState(false);
  const [methods, setMethods] = useState<LoginMethodKey[]>(METHODS);
  const [providers, setProviders] = useState<AuthProviders | null>(null);
  const [activation, setActivation] = useState<ActivationMethod>('DIRECT');
  const [touchedActivation, setTouchedActivation] = useState(false);
  const [notifyManager, setNotifyManager] = useState(false);
  const [assignable, setAssignable] = useState(true);
  const [customPerms, setCustomPerms] = useState(false);
  const [overrides, setOverrides] = useState<Override[]>([]);
  const [customModules, setCustomModules] = useState(false);
  const [modules, setModules] = useState<Record<string, boolean>>({});
  const [identity, setIdentity] = useState<IdentityCheck | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState(newKey);
  const [result, setResult] = useState<CreateAccountResult | null>(null);

  const preset = options.presets.find((p) => p.type === type) || options.presets[0];
  const isClient = type === 'EXTERNAL_CLIENT';
  const scoped = Boolean(preset?.scoped) && !isClient;
  const internal = !scoped && !isClient;
  const manager = ['MANAGER', 'DEPARTMENT_HEAD', 'PROJECT_MANAGER', 'ADMINISTRATOR'].includes(type);
  const phone = f.phone.trim() ? format(f.phone) : '';
  const email = f.email.trim();

  useEffect(() => {
    authApi.providers().then(setProviders).catch(() => undefined);
  }, []);
  useEffect(() => {
    // Restricted and internal accounts have different permission ceilings
    setOverrides([]);
    setCustomPerms(false);
    setErrors({});
  }, [type]);
  useEffect(() => {
    if (isClient && clients.length === 0)
      clientsApi.listWorkspaceClients(workspaceId).then(setClients).catch(() => undefined);
  }, [isClient, workspaceId, clients.length]);
  useEffect(() => {
    if (!scoped) return;
    tasksApi
      .queryTasks({ workspaceId, limit: 100 })
      .then((r) => setTasks(r.data.map((t) => ({ id: t.id, label: t.title }))))
      .catch(() => setTasks([]));
  }, [scoped, workspaceId]);
  // The channel follows whichever contact was entered until the person chooses for themselves
  useEffect(() => {
    if (!touchedActivation) setActivation(isClient ? (phone || !email ? 'WHATSAPP' : 'EMAIL') : 'DIRECT');
  }, [phone, email, touchedActivation, isClient]);

  const checkSeq = useRef(0);
  const check = useCallback(async () => {
    const n = ++checkSeq.current;
    setIdentity(null);
    const ready = detectIdentifier(email) === 'EMAIL' || phone.replace(/\D/g, '').length >= 8;
    if (!ready) return;
    try {
      const res = await peopleApi.checkIdentity(workspaceId, {
        ...(phone ? { phoneNumber: phone } : {}),
        ...(email ? { email } : {}),
      });
      if (n !== checkSeq.current) return;
      setIdentity(res);
      setErrors((e) => ({ ...e, contact: '' }));
    } catch (e) {
      if (n === checkSeq.current) setErrors((p) => ({ ...p, contact: e instanceof Error ? e.message : '' }));
    }
  }, [workspaceId, phone, email]);
  useEffect(() => {
    const t = setTimeout(() => void check(), 700);
    return () => clearTimeout(t);
  }, [check]);

  const roles = options.roles.filter(
    (r) =>
      !['OWNER', 'GUEST', 'PROJECT_COLLABORATOR', 'EXTERNAL_CLIENT'].includes((r.key || '').toUpperCase()) &&
      (type !== 'CUSTOM' || !r.isSystemRole),
  );
  const selectedRole = options.roles.find((r) => r.id === f.roleId);
  const rolePermissions = selectedRole
    ? selectedRole.permissions
        .filter((p) => p.granted !== false && p.scope !== 'NO_ACCESS')
        .map((p) => ({ key: p.permission.key, scope: p.scope }))
    : preset?.rolePermissions || [];
  const permissionKeys = useMemo(
    () => options.permissions.map((p) => p.key).filter((k) => !scoped || SCOPED_PERMISSION.test(k)),
    [options.permissions, scoped],
  );
  const enabled = activeWorkspace?.enabledModules;
  const moduleList = WORKSPACE_MODULE_CATALOG.filter((m) => !enabled?.length || enabled.includes(m.key));
  const methodReady = (m: LoginMethodKey) =>
    !providers ||
    { PASSWORD: providers.password, WHATSAPP_OTP: providers.whatsappOtp, EMAIL_OTP: providers.emailOtp, GOOGLE: providers.google }[m];

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (f.fullName.trim().length < 2) errs.fullName = 'Enter the person’s full name.';
    if (!phone && !email) errs.contact = 'Enter an email address or a WhatsApp number. One is enough.';
    if (type === 'CUSTOM' && !f.roleId) errs.roleId = 'Choose a role.';
    if (isClient && !projectIds.length) errs.projects = 'Select at least one project to share.';
    if (scoped && !projectIds.length && !taskIds.length) errs.projects = 'Select at least one project or task.';
    if (limitMethods && !methods.length) errs.methods = 'Allow at least one login method.';
    if (activation === 'DIRECT' && !phone && !errs.contact) errs.contact = 'Enter a mobile number. They sign in with it.';
    if (activation === 'WHATSAPP' && !phone && !errs.contact) errs.activation = 'Enter a WhatsApp number to use this method.';
    if (activation === 'EMAIL' && !email && !errs.contact) errs.activation = 'Enter an email address to use this method.';
    setErrors(errs);
    if (Object.keys(errs).length) {
      requestAnimationFrame(() =>
        body.current?.querySelector('[data-error="true"],[aria-invalid="true"]')?.scrollIntoView({ block: 'center' }),
      );
      return;
    }
    const opt = (v: string) => v.trim() || undefined;
    const payload: CreateAccountPayload = {
      accountType: type,
      fullName: f.fullName.trim(),
      email: email || undefined,
      phoneNumber: phone || undefined,
      designation: opt(f.designation),
      projectIds: projectIds.length ? projectIds : undefined,
      personalMessage: opt(f.personalMessage),
      activationMethod: activation,
      idempotencyKey: key,
      ...(isClient
        ? {
            companyName: opt(f.companyName),
            clientId: f.clientId || undefined,
            clientRole: f.clientRole,
            clientPermissions: clientPerms || undefined,
          }
        : {
            alternatePhone: f.altPhone.trim() ? format(f.altPhone) : undefined,
            avatarUrl: opt(f.avatarUrl),
            accessExpiresAt: f.accessExpiresAt ? new Date(`${f.accessExpiresAt}T23:59:59`).toISOString() : undefined,
            allowedLoginMethods: limitMethods ? methods : undefined,
            customPermissions: overrides.length ? overrides : undefined,
            moduleAccess: customModules ? modules : undefined,
          }),
      ...(internal
        ? {
            roleId: f.roleId || undefined,
            departmentId: f.departmentId || undefined,
            additionalDepartmentIds: extraDepartments.filter((d) => d !== f.departmentId),
            reportingManagerId: f.reportingManagerId || undefined,
            notifyReportingManager: notifyManager && Boolean(f.reportingManagerId),
            taskAssignmentEligible: assignable,
            ...(preset.employee
              ? {
                  employeeCode: opt(f.employeeCode),
                  employmentType: f.employmentType,
                  joiningDate: f.joiningDate ? new Date(f.joiningDate).toISOString() : undefined,
                }
              : {}),
            ...(manager
              ? { managedDepartmentIds: managedDepartments, managedProjectIds: managedProjects, reportingUserIds: reports }
              : {}),
          }
        : {}),
      ...(scoped ? { taskIds: taskIds.length ? taskIds : undefined } : {}),
    };
    setBusy(true);
    try {
      const res = await peopleApi.createAccount(workspaceId, payload);
      setResult(res);
      onCreated();
    } catch (err) {
      const code = (err as ApiError).code;
      const message = err instanceof Error ? err.message : 'The account could not be created.';
      const field = { EMPLOYEE_ID_TAKEN: 'employeeCode', IDENTITY_CONFLICT: 'contact', ROLE_REQUIRED: 'roleId' }[code];
      setErrors({ [field || 'form']: message });
      if (['ALREADY_MEMBER', 'ACCOUNT_ALREADY_PENDING'].includes(code)) void check();
      body.current?.scrollTo({ top: field ? body.current.scrollTop : 0 });
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    const again = () => {
      setResult(null);
      setKey(newKey());
      setIdentity(null);
      setF((p) => ({ ...p, fullName: '', email: '', phone: '', altPhone: '', avatarUrl: '', employeeCode: '', personalMessage: '' }));
    };
    return (
      <div className="space-y-4 overflow-y-auto p-6">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-success" aria-hidden />
          <div>
            <h3 className="text-base font-semibold">
              {{
                ADDED: `${result.fullName} has been added`,
                CREATED: `${result.fullName}’s account is ready to activate`,
                DRAFT_SAVED: `Draft saved for ${result.fullName}`,
                EXISTING_USER_INVITED: `${result.fullName} was invited`,
                CLIENT_INVITED: `${result.fullName} was invited to the client portal`,
                ALREADY_PROCESSED: 'This account was already created',
              }[result.outcome]}
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              {result.outcome === 'DRAFT_SAVED'
                ? 'Send the activation from their profile whenever you are ready.'
                : result.outcome === 'ADDED'
                  ? 'They can sign in now with their mobile number and a one-time code. Nothing was sent.'
                : 'They get access only after proving the contact belongs to them. Only they ever choose or see a password.'}
            </p>
          </div>
        </div>
        {result.delivery && result.outcome !== 'DRAFT_SAVED' && (
          <p className="text-sm">
            <span className="font-medium">Message: </span>
            <span className="text-muted-foreground">{deliveryText(result.delivery.status, result.delivery.error)}</span>
          </p>
        )}
        {result.warnings.map((w) => (
          <Notice key={w} tone="info">{w}</Notice>
        ))}
        {result.activationUrl && (
          <div>
            <p className="mb-1.5 text-sm font-medium">Secure link</p>
            <CopyLink url={result.activationUrl} />
            <p className="mt-1.5 text-xs text-muted-foreground">Shown once. Resending creates a new link and cancels this one.</p>
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={again}>Add another</Button>
          {result.memberId && onOpenMember && (
            <Button variant="secondary" onClick={() => onOpenMember(result.memberId as string)}>Open profile</Button>
          )}
          <Button onClick={onClose}>Done</Button>
        </div>
      </div>
    );
  }

  const blocked = identity?.result === 'ALREADY_MEMBER' || identity?.result === 'ALREADY_PENDING';
  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col" noValidate>
      <div ref={body} className="min-h-0 flex-1 space-y-6 overflow-y-auto p-6">
        {errors.form && <Notice>{errors.form}</Notice>}

        <Group title="Account type">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3" role="radiogroup" aria-label="Account type">
            {options.presets.map((p) => (
              <button
                key={p.type}
                type="button"
                role="radio"
                aria-checked={type === p.type}
                disabled={!p.allowed}
                onClick={() => setType(p.type)}
                className={cn(
                  'rounded-xl border px-3.5 py-2.5 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60',
                  type === p.type ? 'border-primary bg-primary/10' : 'border-border hover:bg-surface-hover',
                )}
              >
                <span className="flex items-center gap-1.5 text-sm font-semibold">
                  {p.label}
                  {!p.allowed && <Lock className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />}
                </span>
                <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
                  {p.allowed ? p.description : 'Above what you may grant.'}
                </span>
              </button>
            ))}
          </div>
        </Group>

        <Group title="Basic information" hint={activation === 'DIRECT' ? 'Only a name and mobile number are needed.' : 'An email address or a WhatsApp number is enough.'}>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Full name" value={f.fullName} error={errors.fullName} onChange={(e) => set({ fullName: e.target.value })} autoComplete="off" maxLength={80} />
            {isClient ? (
              <TextField label="Company (optional)" value={f.companyName} disabled={Boolean(f.clientId)} onChange={(e) => set({ companyName: e.target.value })} autoComplete="off" />
            ) : (
              <TextField label="Designation (optional)" value={f.designation} onChange={(e) => set({ designation: e.target.value })} autoComplete="off" />
            )}
            <div data-error={Boolean(errors.contact)}>
              <IdentifierField mode="phone" label="WhatsApp number" value={f.phone} onChange={(v) => { set({ phone: v }); setIdentity(null); }} country={country.iso} onCountry={setIso} error={errors.contact || null} />
            </div>
            <div>
              <IdentifierField mode="email" value={f.email} onChange={(v) => { set({ email: v }); setIdentity(null); }} country={country.iso} onCountry={setIso} />
            </div>
          </div>
          {identity?.result === 'EXISTING_ACCOUNT' && mode === 'create' && (
            <Notice tone="info">This contact already has an account. They will be invited to join with it, so no second account is created.</Notice>
          )}
          {identity?.result === 'EXISTING_ACCOUNT' && mode === 'existing' && (
            <Notice tone="success">Account found. They will be invited and choose whether to join.</Notice>
          )}
          {identity?.result === 'AVAILABLE' && mode === 'existing' && (
            <Notice tone="info">
              No account uses this contact.{' '}
              <button type="button" className="font-medium text-primary hover:underline" onClick={() => onSwitchMode('create')}>
                Create a new account instead
              </button>
            </Notice>
          )}
          {blocked && identity && (
            <Notice>
              {identity.result === 'ALREADY_MEMBER'
                ? 'This person is already in this workspace.'
                : 'An account for this contact is already waiting for activation.'}{' '}
              {'memberId' in identity && identity.memberId && onOpenMember && (
                <button type="button" className="font-medium underline" onClick={() => onOpenMember(identity.memberId as string)}>
                  Open profile
                </button>
              )}
            </Notice>
          )}
          {!isClient && mode === 'create' && (
            <div className="grid gap-4 sm:grid-cols-2">
              <IdentifierField mode="phone" label="Alternate contact (optional)" value={f.altPhone} onChange={(v) => set({ altPhone: v })} country={country.iso} onCountry={setIso} />
              <TextField label="Photo URL (optional)" type="url" value={f.avatarUrl} onChange={(e) => set({ avatarUrl: e.target.value })} autoComplete="off" />
            </div>
          )}
        </Group>

        {isClient && (
          <Group title="Client access" hint="Clients use the client portal only. They never appear as employees.">
            <div className="grid gap-4 sm:grid-cols-2">
              <Select label="Client organization" value={f.clientId} onChange={(v) => set({ clientId: v })}>
                <option value="">New client</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>{c.companyName || c.name}</option>
                ))}
              </Select>
              <Select label="Portal role" value={f.clientRole} onChange={(v) => { set({ clientRole: v }); setClientPerms(null); }}>
                <option value="EXTERNAL_CLIENT">Client</option>
                <option value="CLIENT_APPROVER">Client approver</option>
                <option value="CLIENT_VIEWER">Client viewer</option>
              </Select>
            </div>
            <div data-error={Boolean(errors.projects)}>
              <MultiPick label="Shared projects" options={options.projects} value={projectIds} onChange={setProjectIds} empty="Create a project first." hint={errors.projects && <span className="text-destructive">{errors.projects}</span>} />
            </div>
            <Checkbox checked={clientPerms !== null} onChange={(v) => setClientPerms(v ? Object.fromEntries(Object.keys(CLIENT_PERMISSION_LABELS).map((k) => [k, !['approveDeliverables', 'uploadFiles'].includes(k)])) : null)}>
              Choose what this client can do
            </Checkbox>
            {clientPerms && (
              <div className="grid gap-2 sm:grid-cols-2">
                {(Object.keys(CLIENT_PERMISSION_LABELS) as ClientPermissionKey[]).map((k) => (
                  <Checkbox key={k} checked={Boolean(clientPerms[k])} onChange={(v) => setClientPerms({ ...clientPerms, [k]: v })}>
                    {CLIENT_PERMISSION_LABELS[k].label}
                  </Checkbox>
                ))}
              </div>
            )}
          </Group>
        )}

        {scoped && (
          <Group title="Restricted access" hint="Nothing outside this selection is visible, including public projects.">
            <div data-error={Boolean(errors.projects)}>
              <MultiPick label="Projects" options={options.projects} value={projectIds} onChange={setProjectIds} empty="No projects yet." hint={errors.projects && <span className="text-destructive">{errors.projects}</span>} />
            </div>
            <MultiPick label="Individual tasks" options={tasks} value={taskIds} onChange={setTaskIds} empty="No tasks yet." />
          </Group>
        )}

        {internal && (
          <Group title="Organization">
            <div className="grid gap-4 sm:grid-cols-2">
              <Select label="Primary department" value={f.departmentId} onChange={(v) => set({ departmentId: v })}>
                <option value="">None</option>
                {options.departments.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
              </Select>
              <Select label="Reporting manager" value={f.reportingManagerId} onChange={(v) => set({ reportingManagerId: v })}>
                <option value="">None</option>
                {options.members.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </Select>
              {preset.employee && mode === 'create' && (
                <>
                  <TextField label="Employee ID" value={f.employeeCode} error={errors.employeeCode} placeholder="Generated if empty" onChange={(e) => set({ employeeCode: e.target.value })} autoComplete="off" />
                  <Select label="Employment type" value={f.employmentType} onChange={(v) => set({ employmentType: v })}>
                    <option value="FULL_TIME">Full time</option>
                    <option value="PART_TIME">Part time</option>
                    <option value="CONTRACT">Contract</option>
                    <option value="INTERN">Intern</option>
                    <option value="FREELANCE">Freelance</option>
                  </Select>
                  <TextField label="Joining date (optional)" type="date" value={f.joiningDate} onChange={(e) => set({ joiningDate: e.target.value })} />
                </>
              )}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <MultiPick label="Additional departments" options={options.departments.filter((d) => d.id !== f.departmentId)} value={extraDepartments} onChange={setExtraDepartments} empty="No other departments." />
              <MultiPick label="Projects" options={options.projects} value={projectIds} onChange={setProjectIds} empty="No projects yet." />
            </div>
            {manager && (
              <div className="grid gap-4 sm:grid-cols-2">
                <MultiPick label="Manages departments" options={options.departments} value={managedDepartments} onChange={setManagedDepartments} empty="No departments yet." />
                <MultiPick label="Manages projects" options={options.projects} value={managedProjects} onChange={setManagedProjects} empty="No projects yet." />
                <MultiPick label="Direct reports" options={options.members} value={reports} onChange={setReports} empty="No team members yet." hint="They will report to this person after activation." />
              </div>
            )}
            <Checkbox checked={assignable} onChange={setAssignable}>Can be assigned tasks</Checkbox>
          </Group>
        )}

        {!isClient && (
          <Group title="Account and access">
            {internal && type !== 'VIEWER' && (
              <Select label="Role" value={f.roleId} onChange={(v) => set({ roleId: v })} hint={errors.roleId ? <span className="text-destructive">{errors.roleId}</span> : type === 'CUSTOM' && !roles.length ? 'No custom roles exist yet. Create one under Roles & Permissions.' : undefined}>
                <option value="">{type === 'CUSTOM' ? 'Choose a role' : `Default for ${preset.label} (${preset.roleName || 'Member'})`}</option>
                {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </Select>
            )}
            <TextField label={scoped ? 'Access expires' : 'Access expires (optional)'} type="date" min={new Date(Date.now() + 86400000).toISOString().slice(0, 10)} value={f.accessExpiresAt} onChange={(e) => set({ accessExpiresAt: e.target.value })} hint={scoped ? 'Access stops automatically at the end of this day. Leave empty for no end date.' : undefined} />
            <Checkbox checked={limitMethods} onChange={setLimitMethods}>Limit which login methods open this workspace</Checkbox>
            {limitMethods && (
              <div className="space-y-2 pl-6.5" data-error={Boolean(errors.methods)}>
                {METHODS.map((m) => (
                  <Checkbox key={m} checked={methods.includes(m)} onChange={(v) => setMethods(v ? [...methods, m] : methods.filter((x) => x !== m))}>
                    {METHOD_LABELS[m]}
                    {!methodReady(m) && <span className="text-muted-foreground"> — not configured on this server</span>}
                  </Checkbox>
                ))}
                {errors.methods && <p className="text-xs text-destructive">{errors.methods}</p>}
                <p className="text-xs text-muted-foreground">Their own account is not changed; they can still sign in elsewhere their usual way.</p>
              </div>
            )}
            <Checkbox checked={customPerms} onChange={(v) => { setCustomPerms(v); if (!v) setOverrides([]); }}>Customise permissions</Checkbox>
            {customPerms && (
              <PermissionMatrix keys={permissionKeys} role={rolePermissions} value={overrides} onChange={setOverrides} canGrant={hasPermission} />
            )}
            <Checkbox checked={customModules} onChange={setCustomModules}>Choose visible modules</Checkbox>
            {customModules && (
              <div className="grid gap-2 sm:grid-cols-2">
                {moduleList.map((m) => (
                  <Checkbox key={m.key} checked={modules[m.key] !== false} onChange={(v) => setModules({ ...modules, [m.key]: v })}>{m.label}</Checkbox>
                ))}
              </div>
            )}
          </Group>
        )}

        <Group title="Notification and welcome">
          <fieldset data-error={Boolean(errors.activation)}>
            <legend className="mb-1.5 text-sm font-medium">{isClient ? 'How to send the invitation' : 'How to add them'}</legend>
            <div className="space-y-2">
              {ACTIVATIONS.filter((a) => (isClient ? !['DIRECT', 'PASSWORD_SETUP', 'NONE'].includes(a.id) : mode === 'create' || !['PASSWORD_SETUP', 'NONE'].includes(a.id))).map((a) => (
                <label key={a.id} className={cn('flex cursor-pointer items-start gap-3 rounded-xl border px-3.5 py-2.5', activation === a.id ? 'border-primary bg-primary/10' : 'border-border hover:bg-surface-hover')}>
                  <input type="radio" name="activation" checked={activation === a.id} onChange={() => { setActivation(a.id); setTouchedActivation(true); }} className="mt-1 accent-[var(--primary)]" />
                  <span>
                    <span className="block text-sm font-medium">{a.id !== 'DIRECT' && (mode === 'existing' || isClient) ? a.label.replace('activation', 'invitation') : a.label}</span>
                    <span className="block text-xs text-muted-foreground">{a.id !== 'DIRECT' && (mode === 'existing' || isClient) ? (a.id === 'LINK' ? a.detail : 'Sends a secure invitation link.') : a.detail}</span>
                  </span>
                </label>
              ))}
            </div>
            {errors.activation && <p className="mt-1.5 text-xs text-destructive">{errors.activation}</p>}
          </fieldset>
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium">Personal message (optional)</span>
            <textarea value={f.personalMessage} maxLength={500} rows={2} onChange={(e) => set({ personalMessage: e.target.value })} className="w-full rounded-xl border border-border bg-input px-3.5 py-2.5 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/30" />
          </label>
          {internal && f.reportingManagerId && (
            <Checkbox checked={notifyManager} onChange={setNotifyManager}>Notify the reporting manager</Checkbox>
          )}
          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
            Passwords are never created for, sent to, or shown to anyone but the account’s owner.
          </p>
        </Group>
      </div>
      <footer className="flex items-center justify-end gap-2 border-t border-border px-6 py-3.5">
        <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" loading={busy} disabled={blocked || (mode === 'existing' && identity?.result === 'AVAILABLE')}>
          {activation === 'DIRECT' ? 'Add now' : mode === 'existing' || isClient ? 'Send invitation' : activation === 'NONE' ? 'Save draft' : 'Create account'}
        </Button>
      </footer>
    </form>
  );
}
