'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Briefcase,
  Building2,
  CalendarClock,
  Check,
  CheckCircle2,
  Copy,
  FolderKanban,
  Globe,
  Link2,
  Lock,
  Mail,
  MessageSquare,
  Plus,
  Shield,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/lib/utils';
import {
  CreateWorkspaceInvitationPayload,
  InvitationTypePreset,
  invitationsApi,
} from '@/lib/api/invitations.api';
import { workspacesApi } from '@/lib/api/workspaces.api';
import { projectsApi } from '@/lib/api/projects.api';
import { clientsApi, WorkspaceClient } from '@/lib/api/clients.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { WORKSPACE_MODULE_CATALOG } from '@/lib/workspace/module-visibility';

export interface InviteMemberModalProps {
  isOpen: boolean;
  onClose: () => void;
  workspaceId: string;
  roles?: any[];
  departments?: any[];
  members?: any[];
  projects?: Array<{ id: string; name: string }>;
  clients?: WorkspaceClient[];
  onInvited?: () => void;
  defaultInvitationType?: InvitationTypePreset;
  defaultDepartmentId?: string | null;
  defaultProjectIds?: string[];
  defaultClientId?: string | null;
}

interface RecipientRow {
  fullName: string;
  phoneNumber: string;
  email: string;
}

const PRESETS: Array<{
  type: InvitationTypePreset;
  label: string;
  shortDesc: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    type: 'EMPLOYEE',
    label: 'Employee',
    shortDesc: 'Internal team member + attendance/HR eligibility',
    icon: UserCheck,
  },
  {
    type: 'MANAGER',
    label: 'Manager',
    shortDesc: 'Department or operational lead with approvals',
    icon: Shield,
  },
  {
    type: 'ADMIN',
    label: 'Admin',
    shortDesc: 'Full workspace configuration & member management',
    icon: Sparkles,
  },
  {
    type: 'DEPARTMENT_MEMBER',
    label: 'Dept Member',
    shortDesc: 'Assign directly to one or more departments',
    icon: Building2,
  },
  {
    type: 'PROJECT_COLLABORATOR',
    label: 'Project Collab',
    shortDesc: 'Collaborates strictly on selected project(s)',
    icon: FolderKanban,
  },
  {
    type: 'EXTERNAL_CLIENT',
    label: 'External Client',
    shortDesc: 'Isolated Client Portal access (no employee record)',
    icon: Globe,
  },
  {
    type: 'GUEST',
    label: 'Guest',
    shortDesc: 'Temporary limited access with optional expiry',
    icon: CalendarClock,
  },
];

const DEFAULT_CLIENT_PERMISSIONS: Record<string, boolean> = {
  viewOverview: true,
  viewProgress: true,
  viewMilestones: true,
  viewSharedTasks: true,
  submitTaskRequests: true,
  addComments: true,
  uploadFiles: true,
  approveDeliverables: false,
  submitFeedback: true,
};

function findMatchingRoleId(roles: any[], preset: InvitationTypePreset): string {
  const selectable = roles.filter((r) => (r.key || '').toUpperCase() !== 'OWNER');
  if (selectable.length === 0) return '';
  const matchers: Record<InvitationTypePreset, string[]> = {
    EMPLOYEE: ['MEMBER', 'EMPLOYEE', 'STAFF'],
    MANAGER: ['MANAGER', 'TEAM_LEAD', 'LEAD'],
    ADMIN: ['ADMIN', 'WORKSPACE_ADMIN'],
    DEPARTMENT_MEMBER: ['MEMBER', 'EMPLOYEE'],
    PROJECT_COLLABORATOR: ['PROJECT_COLLABORATOR', 'MEMBER'],
    EXTERNAL_CLIENT: ['CLIENT', 'VIEWER'],
    GUEST: ['GUEST', 'VIEWER'],
  };
  const targets = matchers[preset] || [];
  for (const key of targets) {
    const found = selectable.find(
      (r) =>
        (r.key || '').toUpperCase() === key ||
        (r.name || '').toUpperCase().includes(key),
    );
    if (found) return found.id;
  }
  return selectable[0].id;
}

function getDefaultModuleAccessForPreset(preset: InvitationTypePreset): Record<string, boolean> {
  if (preset === 'GUEST') {
    return {
      tasks: true,
      projects: true,
      calendar: false,
      ideas: false,
      employees: false,
      departments: false,
      clients: false,
      attendance: false,
      leave: false,
      approvals: false,
      automation: false,
      reports: false,
      integrations: false,
      billing: false,
    };
  }
  if (preset === 'PROJECT_COLLABORATOR') {
    return {
      tasks: true,
      projects: true,
      ideas: true,
      checklists: true,
      calendar: true,
      time_tracking: true,
      activity: true,
      employees: false,
      departments: false,
      clients: false,
      attendance: false,
      leave: false,
      integrations: false,
      billing: false,
    };
  }
  return {};
}

export function InviteMemberModal({
  isOpen,
  onClose,
  workspaceId,
  roles: rolesProp,
  departments: departmentsProp,
  members: membersProp,
  projects: projectsProp,
  clients: clientsProp,
  onInvited,
  defaultInvitationType = 'EMPLOYEE',
  defaultDepartmentId,
  defaultProjectIds,
  defaultClientId,
}: InviteMemberModalProps) {
  const { activeWorkspace } = useWorkspace();

  const [roles, setRoles] = useState<any[]>(rolesProp || []);
  const [departments, setDepartments] = useState<any[]>(departmentsProp || []);
  const [members, setMembers] = useState<any[]>(membersProp || []);
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>(projectsProp || []);
  const [clients, setClients] = useState<WorkspaceClient[]>(clientsProp || []);

  const [preset, setPreset] = useState<InvitationTypePreset>(defaultInvitationType);
  const [mode, setMode] = useState<'single' | 'bulk'>('single');
  const [csvText, setCsvText] = useState('');
  const [showCsvBox, setShowCsvBox] = useState(false);

  const [fullName, setFullName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [email, setEmail] = useState('');
  const [bulkRows, setBulkRows] = useState<RecipientRow[]>([
    { fullName: '', phoneNumber: '', email: '' },
    { fullName: '', phoneNumber: '', email: '' },
  ]);

  const [roleId, setRoleId] = useState('');
  const [designation, setDesignation] = useState('');
  const [reportingManagerId, setReportingManagerId] = useState('');
  const [selectedDeptIds, setSelectedDeptIds] = useState<string[]>([]);
  const [departmentRole, setDepartmentRole] = useState<'HEAD' | 'MANAGER' | 'MEMBER'>('MEMBER');
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);
  const [projectRole, setProjectRole] = useState<'MANAGER' | 'MEMBER' | 'VIEWER'>('MEMBER');

  const [customizeModules, setCustomizeModules] = useState(false);
  const [moduleAccess, setModuleAccess] = useState<Record<string, boolean>>({});
  const [taskAssignmentEligible, setTaskAssignmentEligible] = useState(true);
  const [assignDirectlyIfExisting, setAssignDirectlyIfExisting] = useState(true);

  const [guestExpiresDays, setGuestExpiresDays] = useState('14');
  const [guestCanViewTasks, setGuestCanViewTasks] = useState(true);
  const [guestCanComment, setGuestCanComment] = useState(true);
  const [guestCanEdit, setGuestCanEdit] = useState(false);

  const [selectedClientId, setSelectedClientId] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [clientRole, setClientRole] = useState<'EXTERNAL_CLIENT' | 'CLIENT_APPROVER' | 'CLIENT_VIEWER'>('EXTERNAL_CLIENT');
  const [clientPermissions, setClientPermissions] = useState<Record<string, boolean>>({
    ...DEFAULT_CLIENT_PERMISSIONS,
  });

  const [deliveryChannel, setDeliveryChannel] = useState<'WHATSAPP' | 'EMAIL' | 'BOTH' | 'LINK' | 'REUSABLE'>('WHATSAPP');
  const [maxUses, setMaxUses] = useState('10');
  const [expiresInDays, setExpiresInDays] = useState('7');
  const [personalMessage, setPersonalMessage] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [resultInfo, setResultInfo] = useState<{
    summary: string;
    inviteUrls: string[];
    deliveryNote?: string;
    directAssignment?: boolean;
  } | null>(null);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !workspaceId) return;
    setError('');
    setResultInfo(null);
    setPreset(defaultInvitationType);
    setMode('single');
    setShowCsvBox(false);
    setCsvText('');
    setFullName('');
    setPhoneNumber('');
    setEmail('');
    setBulkRows([
      { fullName: '', phoneNumber: '', email: '' },
      { fullName: '', phoneNumber: '', email: '' },
    ]);
    setDesignation('');
    setReportingManagerId('');
    setSelectedDeptIds(defaultDepartmentId ? [defaultDepartmentId] : []);
    setDepartmentRole('MEMBER');
    setSelectedProjectIds(defaultProjectIds?.length ? [...defaultProjectIds] : []);
    setProjectRole('MEMBER');
    setSelectedClientId(defaultClientId || '');
    setCompanyName('');
    setDeliveryChannel('WHATSAPP');
    setPersonalMessage('');
    setCustomizeModules(false);
    setModuleAccess(getDefaultModuleAccessForPreset(defaultInvitationType));
    setTaskAssignmentEligible(defaultInvitationType !== 'EXTERNAL_CLIENT');
    setAssignDirectlyIfExisting(true);

    if (rolesProp?.length) {
      setRoles(rolesProp);
      setRoleId(findMatchingRoleId(rolesProp, defaultInvitationType));
    } else {
      workspacesApi
        .getRoles(workspaceId)
        .then((r) => {
          setRoles(r || []);
          setRoleId(findMatchingRoleId(r || [], defaultInvitationType));
        })
        .catch(() => null);
    }

    if (departmentsProp?.length) {
      setDepartments(departmentsProp);
    } else {
      workspacesApi
        .getDepartments(workspaceId)
        .then((d) => setDepartments(d || []))
        .catch(() => null);
    }

    if (membersProp?.length) {
      setMembers(membersProp);
    } else {
      workspacesApi
        .getMembersAssignable(workspaceId)
        .then((m) => setMembers(m || []))
        .catch(() => null);
    }

    if (projectsProp?.length) {
      setProjects(projectsProp);
    } else {
      projectsApi
        .getProjects(workspaceId)
        .then((p) => setProjects((p || []).map((it) => ({ id: it.id, name: it.name }))))
        .catch(() => null);
    }

    if (clientsProp?.length) {
      setClients(clientsProp);
    } else {
      clientsApi
        .listWorkspaceClients(workspaceId)
        .then((c) => setClients(c || []))
        .catch(() => null);
    }
  }, [
    isOpen,
    workspaceId,
    defaultInvitationType,
    defaultDepartmentId,
    defaultProjectIds,
    defaultClientId,
    rolesProp,
    departmentsProp,
    membersProp,
    projectsProp,
    clientsProp,
  ]);

  const handlePresetChange = (nextPreset: InvitationTypePreset) => {
    setPreset(nextPreset);
    setModuleAccess(getDefaultModuleAccessForPreset(nextPreset));
    setTaskAssignmentEligible(nextPreset !== 'EXTERNAL_CLIENT');
    const matchedRole = findMatchingRoleId(roles, nextPreset);
    if (matchedRole) setRoleId(matchedRole);
    if (nextPreset === 'GUEST' || nextPreset === 'PROJECT_COLLABORATOR') {
      setCustomizeModules(true);
    }
    if (nextPreset === 'EXTERNAL_CLIENT' && deliveryChannel === 'REUSABLE') {
      setDeliveryChannel('WHATSAPP');
    }
  };

  const selectableRoles = useMemo(() => {
    return roles.filter((r) => {
      const key = (r.key || '').toUpperCase();
      if (key === 'OWNER') return false;
      if (deliveryChannel === 'REUSABLE' && key === 'ADMIN') return false;
      return true;
    });
  }, [roles, deliveryChannel]);

  const activePresetMeta = PRESETS.find((p) => p.type === preset) || PRESETS[0];
  const selectedRoleObj = roles.find((r) => r.id === roleId);
  const isPersonalWorkspace = (activeWorkspace?.type || '').toUpperCase() === 'PERSONAL';

  const handleParseCsv = () => {
    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const parsed: RecipientRow[] = [];
    for (const line of lines) {
      const parts = line.split(/[,\t;]+/).map((p) => p.trim());
      if (parts.length === 1) {
        const val = parts[0];
        parsed.push({
          fullName: '',
          phoneNumber: val.includes('@') ? '' : val,
          email: val.includes('@') ? val : '',
        });
      } else {
        const emailPart = parts.find((p) => p.includes('@')) || '';
        const phonePart = parts.find((p) => !p.includes('@') && /[\d+]{6,}/.test(p)) || '';
        const namePart = parts.find((p) => p !== emailPart && p !== phonePart) || '';
        if (phonePart || emailPart) {
          parsed.push({ fullName: namePart, phoneNumber: phonePart, email: emailPart });
        }
      }
    }
    if (parsed.length > 0) {
      setBulkRows(parsed);
      setShowCsvBox(false);
    }
  };

  const buildPayloadForRecipient = (rec?: RecipientRow): CreateWorkspaceInvitationPayload => {
    const daysNum = Math.max(
      1,
      Number(preset === 'GUEST' ? guestExpiresDays : expiresInDays) || 7,
    );
    const expiresAt = new Date(Date.now() + daysNum * 86400 * 1000).toISOString();

    const cleanedModuleAccess: Record<string, boolean> = {};
    Object.entries(moduleAccess).forEach(([k, v]) => {
      if (typeof v === 'boolean') cleanedModuleAccess[k] = v;
    });

    const isReusable = deliveryChannel === 'REUSABLE' && mode === 'single';
    const sendViaWhatsapp = deliveryChannel === 'WHATSAPP' || deliveryChannel === 'BOTH';
    const sendViaEmail = deliveryChannel === 'EMAIL' || deliveryChannel === 'BOTH';
    const allowLinkOnly = deliveryChannel === 'LINK' || isReusable;

    return {
      invitationType: preset,
      fullName: rec?.fullName.trim() || undefined,
      recipientPhoneNumber: isReusable ? undefined : rec?.phoneNumber.trim() || undefined,
      recipientEmail: isReusable ? undefined : rec?.email.trim() || undefined,
      roleId: roleId || undefined,
      departmentId: selectedDeptIds[0] || undefined,
      departmentIds: selectedDeptIds.length ? selectedDeptIds : undefined,
      departmentRole: selectedDeptIds.length ? departmentRole : undefined,
      projectIds: selectedProjectIds.length ? selectedProjectIds : undefined,
      projectRole: selectedProjectIds.length ? projectRole : undefined,
      designation: designation.trim() || undefined,
      reportingManagerId: reportingManagerId || undefined,
      personalMessage: personalMessage.trim() || undefined,
      expiresAt,
      sendViaWhatsapp,
      sendViaEmail,
      allowLinkOnly,
      isReusableLink: isReusable,
      maxUses: isReusable ? Math.max(1, Number(maxUses) || 10) : undefined,
      assignDirectlyIfExisting,
      moduleAccess: Object.keys(cleanedModuleAccess).length > 0 ? cleanedModuleAccess : undefined,
      guestPermissions:
        preset === 'GUEST'
          ? {
              canViewTasks: guestCanViewTasks,
              canComment: guestCanComment,
              canEdit: guestCanEdit,
            }
          : undefined,
      // Real permissions, so what the guest may do is enforced by the server
      customPermissions:
        preset === 'GUEST'
          ? [
              ...(guestCanViewTasks ? [] : [{ permissionKey: 'task.read', effect: 'DENY' as const }]),
              ...(guestCanComment
                ? [{ permissionKey: 'comment.create', effect: 'ALLOW' as const, scope: 'SELECTED_PROJECTS' }]
                : []),
              ...(guestCanEdit
                ? [{ permissionKey: 'task.update', effect: 'ALLOW' as const, scope: 'SELECTED_PROJECTS' }]
                : []),
            ]
          : undefined,
      taskAssignmentEligible: preset === 'EXTERNAL_CLIENT' ? false : taskAssignmentEligible,
      clientId: preset === 'EXTERNAL_CLIENT' && selectedClientId ? selectedClientId : undefined,
      clientName: preset === 'EXTERNAL_CLIENT' ? rec?.fullName.trim() || undefined : undefined,
      companyName: preset === 'EXTERNAL_CLIENT' ? companyName.trim() || undefined : undefined,
      clientRole: preset === 'EXTERNAL_CLIENT' ? clientRole : undefined,
      clientPermissions: preset === 'EXTERNAL_CLIENT' ? clientPermissions : undefined,
    };
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspaceId || isPersonalWorkspace) return;
    setError('');

    if (preset === 'EXTERNAL_CLIENT' && selectedProjectIds.length === 0) {
      setError('Select at least one project to grant isolated External Client Portal access.');
      return;
    }

    setSubmitting(true);
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      if (mode === 'bulk') {
        const validRows = bulkRows.filter((r) => r.phoneNumber.trim() || r.email.trim());
        if (validRows.length === 0) {
          setError('Provide at least one phone number or email address for bulk invitation.');
          setSubmitting(false);
          return;
        }
        const res = await invitationsApi.bulkCreateInvitations(
          workspaceId,
          validRows.map((r) => buildPayloadForRecipient(r)),
        );
        const urls = (res.results || [])
          .filter((r: any) => r.shareToken || r.inviteUrl)
          .map((r: any) => r.inviteUrl || `${origin}/invitations/accept?token=${r.shareToken}`);
        setResultInfo({
          summary: `Processed ${res.total} invitation(s): ${res.succeeded} succeeded${res.failed ? `, ${res.failed} failed` : ''}.`,
          inviteUrls: urls,
        });
        onInvited?.();
        return;
      }

      if (deliveryChannel !== 'REUSABLE' && !phoneNumber.trim() && !email.trim()) {
        setError('Enter a WhatsApp mobile number or email address (or switch to Reusable Invite Link).');
        setSubmitting(false);
        return;
      }

      const payload = buildPayloadForRecipient({ fullName, phoneNumber, email });
      const res = await invitationsApi.createWorkspaceInvitation(workspaceId, payload);
      const url =
        res.inviteUrl ||
        (res.shareToken ? `${origin}/invitations/accept?token=${res.shareToken}` : '');
      setResultInfo({
        summary: res.directAssignment
          ? res.message || 'Existing workspace member assigned directly to selected scope.'
          : `${activePresetMeta.label} invitation generated cleanly.`,
        inviteUrls: url ? [url] : [],
        deliveryNote: res.deliveryNote,
        directAssignment: res.directAssignment,
      });
      onInvited?.();
    } catch (err: any) {
      setError(err?.message || 'Unable to send invitation. Please review permissions and details.');
    } finally {
      setSubmitting(false);
    }
  };

  const copyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(url);
      setTimeout(() => setCopiedUrl(null), 2000);
    } catch {
      // Soft fail
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Invite People to Workspace"
        className="w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden rounded-2xl border border-border bg-surface text-foreground shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4 border-b border-border px-6 py-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-primary">
              <UserPlus className="h-3.5 w-3.5" />
              Unified Invitation Engine
            </div>
            <h2 className="mt-1 text-lg font-bold text-foreground">
              Invite People to {activeWorkspace?.name || 'Workspace'}
            </h2>
            <p className="text-xs text-muted-foreground">
              Configure role, department/project scope, module visibility, and delivery in one place.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-surface-hover hover:text-foreground"
            aria-label="Close invitation modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {isPersonalWorkspace ? (
          <div className="p-8 text-center space-y-3">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-600">
              <Lock className="h-6 w-6" />
            </div>
            <h3 className="text-base font-bold">Personal Workspaces Are Strictly Private</h3>
            <p className="mx-auto max-w-md text-xs text-muted-foreground">
              External members and collaborators cannot be invited into a Personal Workspace. Switch to or create a Business or Team workspace to collaborate with a team.
            </p>
            <Button size="sm" onClick={onClose}>
              Got it
            </Button>
          </div>
        ) : resultInfo ? (
          <div className="p-6 space-y-5 overflow-y-auto">
            <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-5 space-y-3">
              <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-bold text-sm">
                <CheckCircle2 className="h-5 w-5 shrink-0" />
                <span>{resultInfo.summary}</span>
              </div>
              {resultInfo.deliveryNote && (
                <p className="text-xs text-muted-foreground">{resultInfo.deliveryNote}</p>
              )}
              {resultInfo.inviteUrls.length > 0 && (
                <div className="space-y-2 pt-1">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Shareable Invitation Link{resultInfo.inviteUrls.length > 1 ? 's' : ''}
                  </div>
                  {resultInfo.inviteUrls.map((url, idx) => (
                    <div
                      key={`${url}-${idx}`}
                      className="flex items-center justify-between gap-2 rounded-xl border border-border bg-background px-3 py-2"
                    >
                      <code className="truncate text-xs text-foreground">{url}</code>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void copyLink(url)}
                        className="shrink-0 gap-1"
                      >
                        {copiedUrl === url ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                        <span>{copiedUrl === url ? 'Copied' : 'Copy'}</span>
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setResultInfo(null);
                  setFullName('');
                  setPhoneNumber('');
                  setEmail('');
                }}
              >
                Invite Another Person
              </Button>
              <Button type="button" onClick={onClose}>
                Done
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-6">
            {error && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs font-medium text-rose-600 dark:text-rose-400">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {/* 1. Preset Access Type Cards */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  1. Access Type Preset
                </label>
                {preset !== 'EXTERNAL_CLIENT' && (
                  <div className="inline-flex rounded-lg border border-border bg-background p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setMode('single')}
                      className={cn(
                        'rounded-md px-2.5 py-1 font-semibold',
                        mode === 'single' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground',
                      )}
                    >
                      Single / Link
                    </button>
                    <button
                      type="button"
                      onClick={() => setMode('bulk')}
                      className={cn(
                        'rounded-md px-2.5 py-1 font-semibold',
                        mode === 'bulk' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground',
                      )}
                    >
                      Multi-Recipient / CSV
                    </button>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
                {PRESETS.map((item) => {
                  const Icon = item.icon;
                  const active = preset === item.type;
                  return (
                    <button
                      key={item.type}
                      type="button"
                      onClick={() => handlePresetChange(item.type)}
                      className={cn(
                        'flex flex-col items-start rounded-xl border p-2.5 text-left transition-all',
                        active
                          ? 'border-primary bg-primary/10 ring-1 ring-primary/40'
                          : 'border-border bg-background hover:bg-surface-hover',
                      )}
                    >
                      <Icon className={cn('h-4 w-4', active ? 'text-primary' : 'text-muted-foreground')} />
                      <div className="mt-2 text-xs font-bold leading-tight text-foreground">{item.label}</div>
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-muted-foreground">{activePresetMeta.shortDesc}</p>
            </div>

            {/* 2. Recipient(s) & Delivery */}
            <div className="grid grid-cols-1 gap-4 rounded-2xl border border-border bg-background/60 p-4 lg:grid-cols-2">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    2. Recipient Details
                  </span>
                  {mode === 'bulk' && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowCsvBox((v) => !v)}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline"
                      >
                        <Upload className="h-3 w-3" /> Paste CSV
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setBulkRows((prev) => [...prev, { fullName: '', phoneNumber: '', email: '' }])
                        }
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline"
                      >
                        <Plus className="h-3 w-3" /> Add Row
                      </button>
                    </div>
                  )}
                </div>

                {mode === 'single' ? (
                  deliveryChannel === 'REUSABLE' ? (
                    <div className="rounded-xl border border-dashed border-primary/40 bg-primary/5 p-3.5 text-xs space-y-2">
                      <div className="font-semibold text-primary flex items-center gap-1.5">
                        <Link2 className="h-4 w-4" />
                        Reusable Workspace Invite Link Active
                      </div>
                      <p className="text-muted-foreground">
                        Anyone with this link can join as <strong>{selectedRoleObj?.name || activePresetMeta.label}</strong> until max uses or expiration. Admin/Owner roles are disabled for reusable links.
                      </p>
                      <div className="flex items-center gap-3 pt-1">
                        <label className="text-[11px] font-medium">Max Uses:</label>
                        <Input
                          type="number"
                          min={1}
                          max={250}
                          value={maxUses}
                          onChange={(e) => setMaxUses(e.target.value)}
                          className="h-8 w-24 text-xs"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <Input
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder={preset === 'EXTERNAL_CLIENT' ? 'Contact Full Name *' : 'Full Name (optional)'}
                        required={preset === 'EXTERNAL_CLIENT'}
                      />
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <Input
                          value={phoneNumber}
                          onChange={(e) => setPhoneNumber(e.target.value)}
                          placeholder="WhatsApp Phone (+91...)"
                        />
                        <Input
                          type="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="Email address"
                        />
                      </div>
                      {preset === 'EXTERNAL_CLIENT' && (
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                          <select
                            value={selectedClientId}
                            onChange={(e) => setSelectedClientId(e.target.value)}
                            className="h-10 rounded-xl border border-border bg-surface px-3 text-xs text-foreground"
                          >
                            <option value="">Create / Match Client Record</option>
                            {clients.map((c) => (
                              <option key={c.id} value={c.id}>
                                Attach: {c.name}{c.companyName ? ` (${c.companyName})` : ''}
                              </option>
                            ))}
                          </select>
                          <Input
                            value={companyName}
                            onChange={(e) => setCompanyName(e.target.value)}
                            placeholder="Client Company Name (if new)"
                          />
                        </div>
                      )}
                    </div>
                  )
                ) : (
                  <div className="space-y-2">
                    {showCsvBox && (
                      <div className="space-y-1.5 rounded-xl border border-border bg-surface p-2.5">
                        <textarea
                          rows={3}
                          value={csvText}
                          onChange={(e) => setCsvText(e.target.value)}
                          placeholder={'Riya Sharma, +919876543210, riya@acme.io\nAman Verma, +919811112222'}
                          className="w-full rounded-lg border border-border bg-background p-2 text-xs"
                        />
                        <Button type="button" size="sm" onClick={handleParseCsv}>
                          Parse Rows
                        </Button>
                      </div>
                    )}
                    <div className="max-h-40 space-y-2 overflow-y-auto pr-1">
                      {bulkRows.map((row, idx) => (
                        <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                          <Input
                            className="col-span-4 h-8 text-xs"
                            placeholder="Name"
                            value={row.fullName}
                            onChange={(e) => {
                              const next = [...bulkRows];
                              next[idx] = { ...next[idx], fullName: e.target.value };
                              setBulkRows(next);
                            }}
                          />
                          <Input
                            className="col-span-4 h-8 text-xs"
                            placeholder="+91 Phone"
                            value={row.phoneNumber}
                            onChange={(e) => {
                              const next = [...bulkRows];
                              next[idx] = { ...next[idx], phoneNumber: e.target.value };
                              setBulkRows(next);
                            }}
                          />
                          <Input
                            className="col-span-3 h-8 text-xs"
                            placeholder="Email"
                            value={row.email}
                            onChange={(e) => {
                              const next = [...bulkRows];
                              next[idx] = { ...next[idx], email: e.target.value };
                              setBulkRows(next);
                            }}
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setBulkRows((prev) => prev.filter((_, i) => i !== idx))
                            }
                            disabled={bulkRows.length <= 1}
                            className="col-span-1 flex justify-center text-muted-foreground hover:text-rose-500 disabled:opacity-30"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Delivery Channel & Expiry */}
              <div className="space-y-3">
                <span className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  3. Delivery Method & Expiration
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {[
                    { id: 'WHATSAPP', label: 'WhatsApp', icon: MessageSquare },
                    { id: 'EMAIL', label: 'Email', icon: Mail },
                    { id: 'BOTH', label: 'WA + Email', icon: Users },
                    { id: 'LINK', label: 'Link Only', icon: Copy },
                    ...(mode === 'single' && preset !== 'EXTERNAL_CLIENT' && preset !== 'ADMIN'
                      ? [{ id: 'REUSABLE', label: 'Reusable Link', icon: Link2 }]
                      : []),
                  ].map((ch) => {
                    const Icon = ch.icon;
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => setDeliveryChannel(ch.id as any)}
                        className={cn(
                          'flex items-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-medium transition-colors',
                          deliveryChannel === ch.id
                            ? 'border-primary bg-primary/10 text-primary'
                            : 'border-border bg-surface text-muted-foreground hover:text-foreground',
                        )}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{ch.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                      Invite Valid (Days)
                    </label>
                    <Input
                      type="number"
                      min={1}
                      max={preset === 'GUEST' ? 90 : 30}
                      value={preset === 'GUEST' ? guestExpiresDays : expiresInDays}
                      onChange={(e) =>
                        preset === 'GUEST'
                          ? setGuestExpiresDays(e.target.value)
                          : setExpiresInDays(e.target.value)
                      }
                      className="h-9 text-xs"
                    />
                  </div>
                  {preset !== 'EXTERNAL_CLIENT' && (
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                        Workspace Role
                      </label>
                      <select
                        value={roleId}
                        onChange={(e) => setRoleId(e.target.value)}
                        className="h-9 w-full rounded-xl border border-border bg-surface px-2.5 text-xs text-foreground"
                      >
                        {selectableRoles.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                <Input
                  value={personalMessage}
                  onChange={(e) => setPersonalMessage(e.target.value)}
                  placeholder="Optional personal note included in invite..."
                  className="h-9 text-xs"
                />
              </div>
            </div>

            {/* 3. Contextual Scope (Departments / Projects / Client Portal / Guest / Module Access) */}
            {preset === 'EXTERNAL_CLIENT' ? (
              <div className="space-y-4 rounded-2xl border border-indigo-500/25 bg-indigo-500/5 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-foreground flex items-center gap-1.5">
                      <Globe className="h-4 w-4 text-primary" />
                      External Client Portal Isolation Scope
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      No employee profile will be created. Client sees ONLY selected projects & portal deliverables.
                    </p>
                  </div>
                  <select
                    value={clientRole}
                    onChange={(e) => setClientRole(e.target.value as any)}
                    className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs font-semibold"
                  >
                    <option value="EXTERNAL_CLIENT">Client Collaborator</option>
                    <option value="CLIENT_APPROVER">Client Approver</option>
                    <option value="CLIENT_VIEWER">Client Viewer (Read-Only)</option>
                  </select>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Select Project(s) *
                    </label>
                    <div className="max-h-36 space-y-1 overflow-y-auto rounded-xl border border-border bg-surface p-2">
                      {projects.length === 0 ? (
                        <p className="p-2 text-xs text-muted-foreground">No projects created yet.</p>
                      ) : (
                        projects.map((p) => {
                          const checked = selectedProjectIds.includes(p.id);
                          return (
                            <label
                              key={p.id}
                              className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-xs hover:bg-surface-hover"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setSelectedProjectIds((prev) =>
                                    prev.includes(p.id)
                                      ? prev.filter((id) => id !== p.id)
                                      : [...prev, p.id],
                                  )
                                }
                              />
                              <span className="truncate">{p.name}</span>
                            </label>
                          );
                        })
                      )}
                    </div>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Client Portal Capabilities
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {Object.keys(DEFAULT_CLIENT_PERMISSIONS).map((permKey) => (
                        <label
                          key={permKey}
                          className="flex cursor-pointer items-center gap-2 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-[11px]"
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(clientPermissions[permKey])}
                            onChange={(e) =>
                              setClientPermissions((prev) => ({
                                ...prev,
                                [permKey]: e.target.checked,
                              }))
                            }
                          />
                          <span className="capitalize">
                            {permKey.replace(/([A-Z])/g, ' $1').trim()}
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {(preset === 'EMPLOYEE' || preset === 'MANAGER' || preset === 'ADMIN' || preset === 'DEPARTMENT_MEMBER') && (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <Input
                      value={designation}
                      onChange={(e) => setDesignation(e.target.value)}
                      placeholder="Designation (e.g. Senior Engineer)"
                    />
                    <select
                      value={reportingManagerId}
                      onChange={(e) => setReportingManagerId(e.target.value)}
                      className="h-10 rounded-xl border border-border bg-background px-3 text-xs text-foreground"
                    >
                      <option value="">Reporting Manager (Optional)</option>
                      {members.map((m) => (
                        <option key={m.userId || m.id} value={m.userId || m.id}>
                          {m.user?.displayName || m.user?.phoneNumber || m.userId}
                        </option>
                      ))}
                    </select>
                    <select
                      value={departmentRole}
                      onChange={(e) => setDepartmentRole(e.target.value as any)}
                      className="h-10 rounded-xl border border-border bg-background px-3 text-xs text-foreground"
                    >
                      <option value="MEMBER">Dept Role: Member</option>
                      <option value="MANAGER">Dept Role: Manager</option>
                      <option value="HEAD">Dept Role: Department Head</option>
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {/* Departments selector */}
                  {preset !== 'PROJECT_COLLABORATOR' && preset !== 'GUEST' && (
                    <div>
                      <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Departments ({selectedDeptIds.length} selected)
                      </label>
                      <div className="max-h-32 space-y-1 overflow-y-auto rounded-xl border border-border bg-background p-2">
                        {departments.length === 0 ? (
                          <p className="p-2 text-xs text-muted-foreground">No departments yet.</p>
                        ) : (
                          departments.map((d) => (
                            <label
                              key={d.id}
                              className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-xs hover:bg-surface-hover"
                            >
                              <input
                                type="checkbox"
                                checked={selectedDeptIds.includes(d.id)}
                                onChange={() =>
                                  setSelectedDeptIds((prev) =>
                                    prev.includes(d.id)
                                      ? prev.filter((id) => id !== d.id)
                                      : [...prev, d.id],
                                  )
                                }
                              />
                              <span className="truncate">{d.name}</span>
                            </label>
                          ))
                        )}
                      </div>
                    </div>
                  )}

                  {/* Projects selector */}
                  <div className={cn(preset === 'PROJECT_COLLABORATOR' || preset === 'GUEST' ? 'md:col-span-2' : '')}>
                    <div className="mb-1.5 flex items-center justify-between">
                      <label className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Assigned Projects ({selectedProjectIds.length})
                      </label>
                      {selectedProjectIds.length > 0 && (
                        <select
                          value={projectRole}
                          onChange={(e) => setProjectRole(e.target.value as any)}
                          className="rounded-lg border border-border bg-background px-2 py-0.5 text-[11px]"
                        >
                          <option value="MEMBER">Project Member</option>
                          <option value="MANAGER">Project Manager</option>
                          <option value="VIEWER">Project Viewer</option>
                        </select>
                      )}
                    </div>
                    <div className="max-h-32 space-y-1 overflow-y-auto rounded-xl border border-border bg-background p-2">
                      {projects.length === 0 ? (
                        <p className="p-2 text-xs text-muted-foreground">No workspace projects yet.</p>
                      ) : (
                        projects.map((p) => (
                          <label
                            key={p.id}
                            className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-xs hover:bg-surface-hover"
                          >
                            <input
                              type="checkbox"
                              checked={selectedProjectIds.includes(p.id)}
                              onChange={() =>
                                setSelectedProjectIds((prev) =>
                                  prev.includes(p.id)
                                    ? prev.filter((id) => id !== p.id)
                                    : [...prev, p.id],
                                )
                              }
                            />
                            <span className="truncate">{p.name}</span>
                          </label>
                        ))
                      )}
                    </div>
                  </div>
                </div>

                {preset === 'GUEST' && (
                  <div className="flex flex-wrap items-center gap-4 rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-xs">
                    <span className="font-semibold text-amber-700 dark:text-amber-300">
                      Guest Scope:
                    </span>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={guestCanViewTasks}
                        onChange={(e) => setGuestCanViewTasks(e.target.checked)}
                      />
                      View Scoped Tasks
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={guestCanComment}
                        onChange={(e) => setGuestCanComment(e.target.checked)}
                      />
                      Comment
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={guestCanEdit}
                        onChange={(e) => setGuestCanEdit(e.target.checked)}
                      />
                      Edit Tasks
                    </label>
                  </div>
                )}

                {/* Per-Member Module Access */}
                <div className="space-y-2 rounded-xl border border-border bg-background/50 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={customizeModules}
                        onChange={(e) => setCustomizeModules(e.target.checked)}
                      />
                      <span>Customize per-member module visibility</span>
                    </label>

                    <div className="flex flex-wrap items-center gap-4 text-xs">
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={taskAssignmentEligible}
                          onChange={(e) => setTaskAssignmentEligible(e.target.checked)}
                        />
                        <span>Eligible for task assignment</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={assignDirectlyIfExisting}
                          onChange={(e) => setAssignDirectlyIfExisting(e.target.checked)}
                        />
                        <span>Auto-assign active existing users directly</span>
                      </label>
                    </div>
                  </div>

                  {customizeModules && (
                    <div className="grid grid-cols-2 gap-1.5 pt-2 sm:grid-cols-4">
                      {WORKSPACE_MODULE_CATALOG.map((mod) => {
                        const enabled = moduleAccess[mod.key] !== false;
                        return (
                          <label
                            key={mod.key}
                            className={cn(
                              'flex cursor-pointer items-center justify-between rounded-lg border px-2.5 py-1.5 text-[11px]',
                              enabled
                                ? 'border-primary/40 bg-primary/5 text-foreground'
                                : 'border-border bg-surface text-muted-foreground opacity-70',
                            )}
                          >
                            <span className="truncate">{mod.label}</span>
                            <input
                              type="checkbox"
                              checked={enabled}
                              onChange={(e) =>
                                setModuleAccess((prev) => ({
                                  ...prev,
                                  [mod.key]: e.target.checked,
                                }))
                              }
                            />
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 4. Pre-Send Summary */}
            <div className="rounded-xl border border-border bg-background px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
                <Badge variant="secondary">{activePresetMeta.label}</Badge>
                {selectedRoleObj && <span>Role: <strong className="text-foreground">{selectedRoleObj.name}</strong></span>}
                {selectedDeptIds.length > 0 && <span>· {selectedDeptIds.length} Dept(s)</span>}
                {selectedProjectIds.length > 0 && <span>· {selectedProjectIds.length} Project(s)</span>}
                <span>
                  ·{' '}
                  {preset === 'EXTERNAL_CLIENT'
                    ? 'External Client Portal Only (No HR/Employee Profile)'
                    : preset === 'GUEST' || preset === 'PROJECT_COLLABORATOR'
                      ? 'No HR Employee Profile Created'
                      : 'Internal Workspace + Employee Roster Eligible'}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
              <Button type="button" variant="ghost" onClick={onClose} disabled={submitting}>
                Cancel
              </Button>
              <Button type="submit" loading={submitting} className="gap-1.5">
                <Briefcase className="h-4 w-4" />
                {deliveryChannel === 'REUSABLE'
                  ? 'Generate Reusable Invite Link'
                  : mode === 'bulk'
                    ? 'Send Bulk Invitations'
                    : 'Send Invitation'}
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
