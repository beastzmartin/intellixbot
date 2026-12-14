'use client';

import React, { useEffect, useState, useCallback } from 'react';
import {
  Users,
  Briefcase,
  Building2,
  UserPlus,
  Search,
  Shield,
  History,
  Trash2,
  CheckCircle2,
  XCircle,
  Send,
  RefreshCw,
  Copy,
  Check,
  AlertTriangle,
  Sliders,
  FileCheck,
  Mail,
  MessageSquare,
} from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Avatar } from '@/components/ui/Avatar';
import { Input } from '@/components/ui/Input';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/Dialog';
import { AddPersonModal } from '@/components/people/AddPersonModal';
import {
  projectsApi,
  Project,
  ProjectMember,
  ProjectDepartmentLink,
  ProjectRole,
  TaskAssignmentPolicy,
} from '@/lib/api/projects.api';
import {
  clientsApi,
  WorkspaceClient,
  ProjectClientLink,
  ClientApprovalRecord,
  CLIENT_PERMISSION_LABELS,
  ClientPermissionKey,
  ClientPermissionsMap,
} from '@/lib/api/clients.api';
import { workspacesApi, WorkspaceMember } from '@/lib/api/workspaces.api';
import { tasksApi, TaskItem } from '@/lib/api/tasks.api';

interface ProjectPeopleTabProps {
  project: Project;
  workspaceId: string;
  canManageMembers: boolean;
  canManageClients: boolean;
  initialSubTab?: 'team' | 'clients';
  externalModalTrigger?: 'add-member' | 'add-department' | 'add-client' | null;
  onModalTriggerHandled?: () => void;
  onRefresh: () => void;
}

const DEFAULT_CLIENT_PERMS: ClientPermissionsMap = {
  viewOverview: true,
  viewProgress: true,
  viewSharedTasks: true,
  viewMilestones: true,
  viewDeadlines: true,
  viewSharedFiles: true,
  downloadFiles: true,
  uploadFiles: true,
  addComments: true,
  submitTaskRequests: false,
  submitFeedback: true,
  approveDeliverables: true,
  receiveWhatsappUpdates: false,
  receiveEmailUpdates: true,
};

const MEMBER_CUSTOM_PERMISSIONS = [
  { key: 'view_project', label: 'View Project' },
  { key: 'edit_project', label: 'Edit Project Details' },
  { key: 'manage_members', label: 'Manage Members' },
  { key: 'manage_clients', label: 'Manage Clients' },
  { key: 'request_client_approval', label: 'Request Client Approval' },
  { key: 'create_edit_tasks', label: 'Create / Edit Tasks' },
  { key: 'assign_tasks', label: 'Assign Tasks' },
  { key: 'complete_tasks', label: 'Complete Tasks' },
  { key: 'manage_groups', label: 'Manage Task Sections' },
  { key: 'manage_milestones', label: 'Manage Milestones' },
  { key: 'manage_files', label: 'Manage Files' },
  { key: 'manage_settings', label: 'Manage Project Settings' },
];

export function ProjectPeopleTab({
  project,
  workspaceId,
  canManageMembers,
  canManageClients,
  initialSubTab = 'team',
  externalModalTrigger,
  onModalTriggerHandled,
  onRefresh,
}: ProjectPeopleTabProps) {
  const [primaryTab, setPrimaryTab] = useState<'team' | 'clients'>(initialSubTab);
  const [teamSubView, setTeamSubView] = useState<'members' | 'departments' | 'assignment' | 'history' | 'matrix'>('members');

  // Team state
  const [members, setMembers] = useState<ProjectMember[]>([]);
  const [departments, setDepartments] = useState<ProjectDepartmentLink[]>([]);
  const [history, setHistory] = useState<any[]>([]);
  const [matrix, setMatrix] = useState<Record<string, Record<string, boolean>>>({});
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');

  // Workspace references
  const [wsMembers, setWsMembers] = useState<WorkspaceMember[]>([]);
  const [wsDepartments, setWsDepartments] = useState<any[]>([]);
  const [wsClients, setWsClients] = useState<WorkspaceClient[]>([]);
  const [projectTasks, setProjectTasks] = useState<TaskItem[]>([]);

  // Clients & Approvals state
  const [projectClients, setProjectClients] = useState<ProjectClientLink[]>([]);
  const [clientInvitations, setClientInvitations] = useState<any[]>([]);
  const [clientApprovals, setClientApprovals] = useState<ClientApprovalRecord[]>([]);

  const [loading, setLoading] = useState(true);
  const [feedbackBanner, setFeedbackBanner] = useState<{ type: 'success' | 'error'; msg: string; copyUrl?: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Add Team Members Modal
  const [addMembersOpen, setAddMembersOpen] = useState(false);
  const [unifiedInviteOpen, setUnifiedInviteOpen] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [addRole, setAddRole] = useState<ProjectRole>('MEMBER');

  // Customize Member Permissions Modal
  const [permModalMember, setPermModalMember] = useState<ProjectMember | null>(null);
  const [memberPermDraft, setMemberPermDraft] = useState<Record<string, boolean>>({});

  // Assign Departments Modal
  const [assignDeptsOpen, setAssignDeptsOpen] = useState(false);
  const [selectedDeptIds, setSelectedDeptIds] = useState<string[]>([]);
  const [deptDefaultRole, setDeptDefaultRole] = useState<'MANAGER' | 'TEAM_LEAD' | 'MEMBER' | 'VIEWER'>('MEMBER');
  const [deptMembershipMode, setDeptMembershipMode] = useState<'DYNAMIC' | 'SELECTED_ONLY'>('DYNAMIC');
  const [deptSelectedUserIds, setDeptSelectedUserIds] = useState<string[]>([]);
  const [deptResponsibilities, setDeptResponsibilities] = useState('');

  // Task Assignment Rules state
  const [assignmentPolicy, setAssignmentPolicy] = useState<TaskAssignmentPolicy>(
    project.taskAssignmentPolicy || 'ANY_WORKSPACE_MEMBER',
  );
  const [allowedUserIds, setAllowedUserIds] = useState<string[]>([]);
  const [allowedDeptIds, setAllowedDeptIds] = useState<string[]>([]);
  const [savingPolicy, setSavingPolicy] = useState(false);

  // Remove Member Modal
  const [removingMember, setRemovingMember] = useState<ProjectMember | null>(null);
  const [transferToUserId, setTransferToUserId] = useState('');

  // Add / Invite Client Modal
  const [clientModalMode, setClientModalMode] = useState<'attach' | 'invite' | null>(null);
  const [attachClientId, setAttachClientId] = useState('');
  const [attachContactId, setAttachContactId] = useState('');
  const [inviteClientType, setInviteClientType] = useState<'COMPANY' | 'INDIVIDUAL'>('COMPANY');
  const [inviteName, setInviteName] = useState('');
  const [inviteCompanyName, setInviteCompanyName] = useState('');
  const [inviteContactPerson, setInviteContactPerson] = useState('');
  const [inviteDesignation, setInviteDesignation] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [invitePhone, setInvitePhone] = useState('');
  const [clientRole, setClientRole] = useState<'EXTERNAL_CLIENT' | 'CLIENT_APPROVER' | 'CLIENT_VIEWER'>('CLIENT_APPROVER');
  const [clientPermsDraft, setClientPermsDraft] = useState<ClientPermissionsMap>({ ...DEFAULT_CLIENT_PERMS });
  const [clientNotifFreq, setClientNotifFreq] = useState('INSTANT');
  const [sendWhatsapp, setSendWhatsapp] = useState(false);
  const [sendEmail, setSendEmail] = useState(true);
  const [personalMessage, setPersonalMessage] = useState('');
  const [submittingClient, setSubmittingClient] = useState(false);

  // Edit Existing Project Client Modal
  const [editingClientLink, setEditingClientLink] = useState<ProjectClientLink | null>(null);
  const [editClientPerms, setEditClientPerms] = useState<ClientPermissionsMap>({ ...DEFAULT_CLIENT_PERMS });
  const [editClientRole, setEditClientRole] = useState('EXTERNAL_CLIENT');
  const [editClientStatus, setEditClientStatus] = useState<'ACTIVE' | 'SUSPENDED' | 'REVOKED' | 'INVITED'>('ACTIVE');

  // Request Client Approval Modal
  const [approvalModalOpen, setApprovalModalOpen] = useState(false);
  const [approvalEntityType, setApprovalEntityType] = useState<'TASK' | 'MILESTONE' | 'DELIVERABLE'>('TASK');
  const [approvalEntityId, setApprovalEntityId] = useState('');
  const [approvalClientId, setApprovalClientId] = useState('');
  const [approvalTitle, setApprovalTitle] = useState('');
  const [approvalDesc, setApprovalDesc] = useState('');

  useEffect(() => {
    setPrimaryTab(initialSubTab);
  }, [initialSubTab]);

  useEffect(() => {
    if (!externalModalTrigger) return;
    if (externalModalTrigger === 'add-member') {
      setPrimaryTab('team');
      setAddMembersOpen(true);
    } else if (externalModalTrigger === 'add-department') {
      setPrimaryTab('team');
      setTeamSubView('departments');
      setAssignDeptsOpen(true);
    } else if (externalModalTrigger === 'add-client') {
      setPrimaryTab('clients');
      setClientModalMode('invite');
    }
    onModalTriggerHandled?.();
  }, [externalModalTrigger, onModalTriggerHandled]);

  useEffect(() => {
    setAssignmentPolicy(project.taskAssignmentPolicy || 'ANY_WORKSPACE_MEMBER');
    try {
      setAllowedUserIds(project.allowedAssigneeUserIds ? JSON.parse(project.allowedAssigneeUserIds) : []);
    } catch {
      setAllowedUserIds([]);
    }
    try {
      setAllowedDeptIds(project.allowedAssigneeDeptIds ? JSON.parse(project.allowedAssigneeDeptIds) : []);
    } catch {
      setAllowedDeptIds([]);
    }
  }, [project.taskAssignmentPolicy, project.allowedAssigneeUserIds, project.allowedAssigneeDeptIds]);

  const loadAll = useCallback(async () => {
    try {
      setLoading(true);
      const [mList, dList, hist, mat, wMems, wDepts, clientData, wClients, tasksRes] = await Promise.all([
        projectsApi.getMembers(project.id, {
          search: search || undefined,
          role: roleFilter || undefined,
          source: sourceFilter || undefined,
        }),
        projectsApi.getDepartments(project.id).catch(() => []),
        projectsApi.getMemberHistory(project.id).catch(() => []),
        projectsApi.getPermissionMatrix().catch(() => ({})),
        workspacesApi.getMembers(workspaceId).catch(() => []),
        workspacesApi.getDepartments(workspaceId).catch(() => []),
        clientsApi.listProjectClients(project.id).catch(() => ({ clients: [], invitations: [], approvals: [] })),
        canManageClients ? clientsApi.listWorkspaceClients(workspaceId).catch(() => []) : Promise.resolve([]),
        tasksApi.queryTasks({ projectId: project.id, limit: 100 }).catch(() => ({ data: [] })),
      ]);

      setMembers(mList || []);
      setDepartments(dList || []);
      setHistory(hist || []);
      setMatrix(mat || {});
      setWsMembers(wMems || []);
      setWsDepartments(wDepts || []);
      setProjectClients(clientData.clients || []);
      setClientInvitations(clientData.invitations || []);
      setClientApprovals(clientData.approvals || []);
      setWsClients(wClients || []);
      setProjectTasks(tasksRes.data || []);
    } finally {
      setLoading(false);
    }
  }, [project.id, workspaceId, search, roleFilter, sourceFilter, canManageClients]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const applyClientRolePreset = (role: 'EXTERNAL_CLIENT' | 'CLIENT_APPROVER' | 'CLIENT_VIEWER') => {
    setClientRole(role);
    if (role === 'CLIENT_VIEWER') {
      setClientPermsDraft({
        ...DEFAULT_CLIENT_PERMS,
        uploadFiles: false,
        addComments: false,
        submitTaskRequests: false,
        submitFeedback: false,
        approveDeliverables: false,
      });
    } else if (role === 'CLIENT_APPROVER') {
      setClientPermsDraft({
        ...DEFAULT_CLIENT_PERMS,
        submitFeedback: true,
        approveDeliverables: true,
      });
    } else {
      setClientPermsDraft({ ...DEFAULT_CLIENT_PERMS });
    }
  };

  const handleAddMembers = async () => {
    if (selectedUserIds.length === 0) return;
    await projectsApi.addMembers(
      project.id,
      selectedUserIds.map((uid) => ({ userId: uid, role: addRole })),
    );
    setAddMembersOpen(false);
    setSelectedUserIds([]);
    await loadAll();
    onRefresh();
  };

  const handleSaveMemberPermissions = async () => {
    if (!permModalMember) return;
    await projectsApi.updateMemberPermissions(project.id, permModalMember.userId, memberPermDraft);
    setPermModalMember(null);
    await loadAll();
    onRefresh();
  };

  const handleAssignDepartments = async () => {
    if (selectedDeptIds.length === 0) return;
    await projectsApi.assignDepartments(project.id, selectedDeptIds, deptDefaultRole, {
      membershipMode: deptMembershipMode,
      selectedUserIds: deptMembershipMode === 'SELECTED_ONLY' ? deptSelectedUserIds : undefined,
      responsibilities: deptResponsibilities.trim() || undefined,
    });
    setAssignDeptsOpen(false);
    setSelectedDeptIds([]);
    setDeptSelectedUserIds([]);
    setDeptResponsibilities('');
    await loadAll();
    onRefresh();
  };

  const handleSaveAssignmentPolicy = async () => {
    try {
      setSavingPolicy(true);
      await projectsApi.updateAccess(project.id, {
        taskAssignmentPolicy: assignmentPolicy,
        allowedAssigneeUserIds: allowedUserIds,
        allowedAssigneeDeptIds: allowedDeptIds,
      });
      setFeedbackBanner({ type: 'success', msg: 'Task assignment rules updated.' });
      onRefresh();
    } catch (err: any) {
      setFeedbackBanner({ type: 'error', msg: err?.message || 'Failed to save assignment rules.' });
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleAttachOrInviteClient = async () => {
    try {
      setSubmittingClient(true);
      setFeedbackBanner(null);

      if (clientModalMode === 'attach') {
        if (!attachClientId) return;
        const res = await clientsApi.attachClient(project.id, {
          clientId: attachClientId,
          contactId: attachContactId || undefined,
          projectRole: clientRole,
          permissions: clientPermsDraft,
          notificationFrequency: clientNotifFreq,
          receiveWhatsappUpdates: clientPermsDraft.receiveWhatsappUpdates,
          receiveEmailUpdates: clientPermsDraft.receiveEmailUpdates,
          sendInviteNotification: sendWhatsapp || sendEmail,
          sendViaWhatsapp: sendWhatsapp,
          sendViaEmail: sendEmail,
          personalMessage: personalMessage.trim() || undefined,
        });
        setFeedbackBanner({
          type: 'success',
          msg:
            res.invitation?.deliveryStatus === 'CONFIGURATION_ERROR'
              ? `Client attached! ${res.invitation.deliveryError} You can copy the direct Client Portal invite link.`
              : 'Existing workspace client attached to project.',
          copyUrl: res.invitation?.acceptUrl,
        });
      } else if (clientModalMode === 'invite') {
        if (!inviteName.trim()) {
          setFeedbackBanner({ type: 'error', msg: 'Client name is required.' });
          return;
        }
        const res = await clientsApi.inviteNewClient(project.id, {
          clientType: inviteClientType,
          name: inviteName.trim(),
          companyName: inviteCompanyName.trim() || undefined,
          contactPerson: inviteContactPerson.trim() || inviteName.trim(),
          designation: inviteDesignation.trim() || undefined,
          email: inviteEmail.trim() || undefined,
          phoneNumber: invitePhone.trim() || undefined,
          projectRole: clientRole,
          permissions: clientPermsDraft,
          notificationFrequency: clientNotifFreq,
          receiveWhatsappUpdates: clientPermsDraft.receiveWhatsappUpdates,
          receiveEmailUpdates: clientPermsDraft.receiveEmailUpdates,
          sendViaWhatsapp: sendWhatsapp,
          sendViaEmail: sendEmail,
          personalMessage: personalMessage.trim() || undefined,
        });
        setFeedbackBanner({
          type: 'success',
          msg:
            res.invitation?.deliveryStatus === 'CONFIGURATION_ERROR'
              ? `Client created & invite ready! Note: ${res.invitation.deliveryError}`
              : 'New client invitation created successfully.',
          copyUrl: res.invitation?.acceptUrl,
        });
      }

      setClientModalMode(null);
      setInviteName('');
      setInviteCompanyName('');
      setInviteContactPerson('');
      setInviteDesignation('');
      setInviteEmail('');
      setInvitePhone('');
      setPersonalMessage('');
      await loadAll();
      onRefresh();
    } catch (err: any) {
      setFeedbackBanner({ type: 'error', msg: err?.message || 'Failed to add client.' });
    } finally {
      setSubmittingClient(false);
    }
  };

  const handleSaveEditProjectClient = async () => {
    if (!editingClientLink) return;
    await clientsApi.updateProjectClient(project.id, editingClientLink.id, {
      projectRole: editClientRole,
      status: editClientStatus,
      permissions: editClientPerms,
      receiveWhatsappUpdates: editClientPerms.receiveWhatsappUpdates,
      receiveEmailUpdates: editClientPerms.receiveEmailUpdates,
    });
    setEditingClientLink(null);
    await loadAll();
    onRefresh();
  };

  const handleCreateApprovalRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!approvalTitle.trim() || !approvalEntityId.trim()) return;
    try {
      await clientsApi.requestClientApproval(project.id, {
        entityType: approvalEntityType,
        entityId: approvalEntityId.trim(),
        clientId: approvalClientId || undefined,
        title: approvalTitle.trim(),
        description: approvalDesc.trim() || undefined,
      });
      setApprovalModalOpen(false);
      setApprovalTitle('');
      setApprovalDesc('');
      setApprovalEntityId('');
      setFeedbackBanner({ type: 'success', msg: 'Client approval request submitted to the Client Portal.' });
      await loadAll();
      onRefresh();
    } catch (err: any) {
      setFeedbackBanner({ type: 'error', msg: err?.message || 'Failed to request approval.' });
    }
  };

  const existingMemberIds = new Set(members.map((m) => m.userId));
  const selectedAttachClient = wsClients.find((c) => c.id === attachClientId);
  const filteredDeptMembersForSelectedMode = wsMembers.filter(
    (m) => m.departmentId && selectedDeptIds.includes(m.departmentId),
  );

  return (
    <div className="space-y-4">
      {/* Feedback Banner */}
      {feedbackBanner && (
        <div
          className={`rounded-xl border p-3 text-xs flex flex-wrap items-center justify-between gap-2 ${
            feedbackBanner.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-300'
              : 'bg-destructive/10 border-destructive/20 text-destructive'
          }`}
        >
          <span>{feedbackBanner.msg}</span>
          {feedbackBanner.copyUrl && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                navigator.clipboard.writeText(feedbackBanner.copyUrl!);
                setCopiedId('banner');
                setTimeout(() => setCopiedId(null), 1500);
              }}
              className="h-7 text-[11px] gap-1"
            >
              {copiedId === 'banner' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              <span>{copiedId === 'banner' ? 'Copied Link' : 'Copy Invite Link'}</span>
            </Button>
          )}
        </div>
      )}

      {/* Primary Two Tabs: Team (N) | Clients (M) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border pb-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPrimaryTab('team')}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-colors ${
              primaryTab === 'team'
                ? 'bg-primary text-primary-foreground shadow-xs'
                : 'bg-muted/60 text-muted-foreground hover:text-foreground'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>Team</span>
            <span className="px-1.5 py-0.5 rounded-full bg-black/15 text-[10px]">{members.length}</span>
          </button>
          <button
            type="button"
            onClick={() => setPrimaryTab('clients')}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-colors ${
              primaryTab === 'clients'
                ? 'bg-primary text-primary-foreground shadow-xs'
                : 'bg-muted/60 text-muted-foreground hover:text-foreground'
            }`}
          >
            <Briefcase className="w-4 h-4" />
            <span>Clients</span>
            <span className="px-1.5 py-0.5 rounded-full bg-black/15 text-[10px]">
              {projectClients.filter((c) => c.status !== 'REVOKED').length}
            </span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {primaryTab === 'team' && canManageMembers && (
            <>
              <Button size="sm" variant="outline" onClick={() => setUnifiedInviteOpen(true)} className="h-8 text-xs gap-1.5">
                <Send className="w-3.5 h-3.5" />
                <span>Add Person</span>
              </Button>
              <Button size="sm" variant="outline" onClick={() => setAssignDeptsOpen(true)} className="h-8 text-xs gap-1.5">
                <Building2 className="w-3.5 h-3.5" />
                <span>Add Department</span>
              </Button>
              <Button size="sm" onClick={() => setAddMembersOpen(true)} className="h-8 text-xs gap-1.5">
                <UserPlus className="w-3.5 h-3.5" />
                <span>Add Members</span>
              </Button>
            </>
          )}
          {primaryTab === 'clients' && canManageClients && (
            <>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setClientModalMode('attach');
                  setAttachClientId(wsClients[0]?.id || '');
                }}
                className="h-8 text-xs gap-1.5"
              >
                <Briefcase className="w-3.5 h-3.5" />
                <span>Attach Existing Client</span>
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  applyClientRolePreset('CLIENT_APPROVER');
                  setClientModalMode('invite');
                }}
                className="h-8 text-xs gap-1.5"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Invite New Client</span>
              </Button>
            </>
          )}
        </div>
      </div>

      {/* ==================== TEAM TAB ==================== */}
      {primaryTab === 'team' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'members', label: `Members (${members.length})`, icon: Users },
                { id: 'departments', label: `Departments (${departments.length})`, icon: Building2 },
                { id: 'assignment', label: 'Task Assignment Rules', icon: Sliders },
                { id: 'history', label: 'Membership History', icon: History },
                { id: 'matrix', label: 'Role Matrix', icon: Shield },
              ] as const
            ).map((sv) => {
              const Icon = sv.icon;
              return (
                <button
                  key={sv.id}
                  type="button"
                  onClick={() => setTeamSubView(sv.id)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                    teamSubView === sv.id
                      ? 'bg-primary/10 text-primary border border-primary/20'
                      : 'text-muted-foreground hover:text-foreground hover:bg-muted'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{sv.label}</span>
                </button>
              );
            })}
          </div>

          {teamSubView === 'members' && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-muted-foreground" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter internal team members..."
                    className="w-full h-8 rounded-lg border border-border bg-input pl-8 pr-3 text-xs"
                  />
                </div>
                <select
                  value={roleFilter}
                  onChange={(e) => setRoleFilter(e.target.value)}
                  className="h-8 rounded-lg border border-border bg-input px-2 text-xs"
                >
                  <option value="">All Roles</option>
                  <option value="OWNER">Owner</option>
                  <option value="MANAGER">Manager</option>
                  <option value="TEAM_LEAD">Team Lead</option>
                  <option value="MEMBER">Member</option>
                  <option value="VIEWER">Viewer</option>
                </select>
                <select
                  value={sourceFilter}
                  onChange={(e) => setSourceFilter(e.target.value)}
                  className="h-8 rounded-lg border border-border bg-input px-2 text-xs"
                >
                  <option value="">All Sources</option>
                  <option value="DIRECT">Direct Only</option>
                  <option value="DEPARTMENT">Department Inherited</option>
                </select>
              </div>

              <div className="rounded-xl border border-border bg-surface overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-muted/35 border-b border-border text-muted-foreground font-medium">
                    <tr>
                      <th className="p-3">Employee / Member</th>
                      <th className="p-3">Department</th>
                      <th className="p-3">Source</th>
                      <th className="p-3">Project Role</th>
                      <th className="p-3">Workload</th>
                      <th className="p-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {loading ? (
                      <tr>
                        <td colSpan={6} className="p-6 text-center text-muted-foreground">
                          Loading team members...
                        </td>
                      </tr>
                    ) : members.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="p-8 text-center text-muted-foreground">
                          No project team members yet. Use &quot;Add Members&quot; or &quot;Add Department&quot; to build the team.
                        </td>
                      </tr>
                    ) : (
                      members.map((m) => (
                        <tr key={m.id} className="hover:bg-muted/20">
                          <td className="p-3">
                            <div className="flex items-center gap-2.5">
                              <Avatar name={m.user.displayName || 'User'} src={m.user.avatarUrl || undefined} size="sm" />
                              <div>
                                <p className="font-semibold text-foreground">{m.user.displayName || 'Workspace User'}</p>
                                <p className="text-[10px] text-muted-foreground">{m.user.phoneNumber}</p>
                              </div>
                            </div>
                          </td>
                          <td className="p-3">
                            <div className="flex flex-wrap gap-1">
                              {(m.user.departmentMemberships || []).map((dm) => (
                                <Badge key={dm.department.id} variant="outline" className="text-[10px]">
                                  {dm.department.name}
                                </Badge>
                              ))}
                            </div>
                          </td>
                          <td className="p-3">
                            <Badge variant="secondary" className="text-[10px]">
                              {m.membershipSource || (m.isDirect ? 'DIRECT' : 'DEPARTMENT')}
                            </Badge>
                          </td>
                          <td className="p-3">
                            {canManageMembers && m.userId !== project.ownerId ? (
                              <select
                                value={m.role}
                                onChange={async (e) => {
                                  await projectsApi.updateMemberRole(project.id, m.userId, e.target.value);
                                  await loadAll();
                                  onRefresh();
                                }}
                                className="h-7 rounded border border-border bg-input px-2 text-[11px] font-semibold"
                              >
                                <option value="MANAGER">Manager</option>
                                <option value="TEAM_LEAD">Team Lead</option>
                                <option value="MEMBER">Member</option>
                                <option value="VIEWER">Viewer</option>
                              </select>
                            ) : (
                              <Badge variant="outline" className="text-[10px] font-bold">
                                {m.role}
                              </Badge>
                            )}
                          </td>
                          <td className="p-3 text-muted-foreground">
                            {m.workload ? `${m.workload.activeTasks} active / ${m.workload.totalTasks} tasks` : '0 tasks'}
                          </td>
                          <td className="p-3 text-right">
                            <div className="inline-flex items-center gap-1">
                              {canManageMembers && m.userId !== project.ownerId && (
                                <>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => {
                                      setPermModalMember(m);
                                      setMemberPermDraft(m.customPermissions || {});
                                    }}
                                    className="h-7 px-2 text-[11px] gap-1"
                                    title="Customize granular member permissions"
                                  >
                                    <Shield className="w-3.5 h-3.5" />
                                    <span className="hidden xl:inline">Permissions</span>
                                  </Button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRemovingMember(m);
                                      setTransferToUserId('');
                                    }}
                                    className="p-1.5 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                                    title="Remove or transfer member"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {teamSubView === 'departments' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {departments.length === 0 ? (
                <Card className="p-8 text-center text-xs text-muted-foreground md:col-span-2">
                  No departments connected to this project yet.
                </Card>
              ) : (
                departments.map((pd) => (
                  <Card key={pd.id} className="p-4 flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div
                        className="w-9 h-9 rounded-xl flex items-center justify-center text-white shrink-0"
                        style={{ backgroundColor: pd.department.color || '#4f46e5' }}
                      >
                        <Building2 className="w-4 h-4" />
                      </div>
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className="text-sm font-bold text-foreground">{pd.department.name}</h4>
                          <Badge variant="secondary" className="text-[10px]">
                            {pd.membershipMode === 'SELECTED_ONLY' ? 'Selected Employees Only' : 'Whole Department (Dynamic)'}
                          </Badge>
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                          {pd.department._count?.members ?? 0} employees · Default role: <strong>{pd.defaultRole}</strong>
                        </p>
                        {pd.responsibilities && (
                          <p className="text-[11px] text-muted-foreground italic">{pd.responsibilities}</p>
                        )}
                      </div>
                    </div>
                    {canManageMembers && (
                      <button
                        type="button"
                        onClick={async () => {
                          await projectsApi.removeDepartment(project.id, pd.departmentId);
                          await loadAll();
                          onRefresh();
                        }}
                        className="p-1.5 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </Card>
                ))
              )}
            </div>
          )}

          {teamSubView === 'assignment' && (
            <Card className="p-5 space-y-4">
              <div>
                <h4 className="text-sm font-bold text-foreground">Task Assignment Policy & Eligible Assignees</h4>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Control strictly who can be assigned to tasks in this project. Enforced on the backend across Quick Create, Task Drawer & APIs.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {(
                  [
                    {
                      id: 'ANY_WORKSPACE_MEMBER',
                      title: 'Any Workspace Member',
                      desc: 'Any active internal member or employee in the workspace can be assigned.',
                    },
                    {
                      id: 'PROJECT_MEMBERS_ONLY',
                      title: 'Project Members & Connected Departments Only',
                      desc: 'Restrict task assignment to internal members and departments added to this project.',
                    },
                    {
                      id: 'SELECTED_DEPARTMENTS_ONLY',
                      title: 'Specific Departments Only',
                      desc: 'Allow only active employees in the checked departments below.',
                    },
                    {
                      id: 'SELECTED_EMPLOYEES_ONLY',
                      title: 'Specific Selected Employees Only',
                      desc: 'Whitelist exact workspace employees permitted to work on tasks here.',
                    },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={!canManageMembers}
                    onClick={() => setAssignmentPolicy(opt.id)}
                    className={`p-3 rounded-xl border text-left transition-all ${
                      assignmentPolicy === opt.id
                        ? 'border-primary bg-primary/5'
                        : 'border-border bg-card hover:bg-muted/30'
                    }`}
                  >
                    <p className="text-xs font-bold text-foreground">{opt.title}</p>
                    <p className="text-[11px] text-muted-foreground mt-0.5">{opt.desc}</p>
                  </button>
                ))}
              </div>

              {assignmentPolicy === 'SELECTED_DEPARTMENTS_ONLY' && (
                <div className="space-y-1.5 pt-2 border-t border-border">
                  <label className="text-xs font-semibold">Allowed Departments</label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                    {wsDepartments.map((d: any) => (
                      <label key={d.id} className="flex items-center gap-2 p-2 rounded-lg border border-border text-xs cursor-pointer">
                        <input
                          type="checkbox"
                          checked={allowedDeptIds.includes(d.id)}
                          onChange={(e) =>
                            setAllowedDeptIds(
                              e.target.checked
                                ? [...allowedDeptIds, d.id]
                                : allowedDeptIds.filter((x) => x !== d.id),
                            )
                          }
                        />
                        <span className="truncate">{d.name}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {assignmentPolicy === 'SELECTED_EMPLOYEES_ONLY' && (
                <div className="space-y-1.5 pt-2 border-t border-border">
                  <label className="text-xs font-semibold">Allowed Employees</label>
                  <div className="max-h-48 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 p-2 rounded-xl border border-border">
                    {wsMembers.map((m) => (
                      <label key={m.userId} className="flex items-center gap-2 p-1.5 rounded hover:bg-muted text-xs cursor-pointer">
                        <input
                          type="checkbox"
                          checked={allowedUserIds.includes(m.userId)}
                          onChange={(e) =>
                            setAllowedUserIds(
                              e.target.checked
                                ? [...allowedUserIds, m.userId]
                                : allowedUserIds.filter((x) => x !== m.userId),
                            )
                          }
                        />
                        <span className="truncate">{m.user.displayName || m.user.phoneNumber}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {canManageMembers && (
                <div className="flex justify-end">
                  <Button size="sm" onClick={handleSaveAssignmentPolicy} isLoading={savingPolicy} className="text-xs">
                    Save Assignment Rules
                  </Button>
                </div>
              )}
            </Card>
          )}

          {teamSubView === 'history' && (
            <Card className="p-4 divide-y divide-border">
              {history.length === 0 ? (
                <p className="text-xs text-muted-foreground py-6 text-center">No membership changes recorded yet.</p>
              ) : (
                history.map((h) => (
                  <div key={h.id} className="py-2.5 flex items-center justify-between text-xs">
                    <div>
                      <span className="font-semibold">{h.user?.displayName || h.userId}</span>{' '}
                      <span className="text-muted-foreground">({h.action.replace(/_/g, ' ')})</span>
                      {h.newRole && <Badge variant="outline" className="ml-2 text-[10px]">{h.newRole}</Badge>}
                      <Badge variant="secondary" className="ml-1 text-[10px]">{h.source}</Badge>
                    </div>
                    <span className="text-[10px] font-mono text-muted-foreground">
                      {new Date(h.createdAt).toLocaleString()}
                    </span>
                  </div>
                ))
              )}
            </Card>
          )}

          {teamSubView === 'matrix' && (
            <div className="rounded-xl border border-border bg-surface overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-muted/35 border-b border-border text-muted-foreground font-medium">
                  <tr>
                    <th className="p-3">Capability</th>
                    {Object.keys(matrix).map((role) => (
                      <th key={role} className="p-3 text-center">{role.replace(/_/g, ' ')}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {Object.keys(Object.values(matrix)[0] || {}).map((action) => (
                    <tr key={action}>
                      <td className="p-3 font-medium capitalize">{action.replace(/_/g, ' ')}</td>
                      {Object.keys(matrix).map((role) => (
                        <td key={role} className="p-3 text-center">
                          {matrix[role]?.[action] ? '✅' : '—'}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ==================== CLIENTS TAB ==================== */}
      {primaryTab === 'clients' && (
        <div className="space-y-5">
          {/* Isolation info */}
          <div className="flex items-start gap-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 p-3 text-xs text-amber-800 dark:text-amber-300">
            <Briefcase className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Strict External Client Isolation Enabled</p>
              <p className="text-[11px] opacity-90">
                Clients listed here access only the dedicated Client Portal and only items marked Client Visible or shared with them. They are never added as internal employees or workspace members.
              </p>
            </div>
          </div>

          {/* Connected Project Clients */}
          <Card className="overflow-hidden">
            <div className="p-4 border-b border-border flex items-center justify-between">
              <h4 className="text-sm font-bold text-foreground">
                Connected Clients ({projectClients.filter((c) => c.status !== 'REVOKED').length})
              </h4>
              {canManageClients && (
                <Button size="sm" variant="outline" onClick={() => setApprovalModalOpen(true)} className="h-7 text-xs gap-1">
                  <FileCheck className="w-3.5 h-3.5" />
                  <span>Request Deliverable Approval</span>
                </Button>
              )}
            </div>
            {projectClients.length === 0 ? (
              <div className="p-8 text-center text-xs text-muted-foreground">
                No external clients connected to this project yet. Use &quot;Attach Existing Client&quot; or &quot;Invite New Client&quot; above.
              </div>
            ) : (
              <div className="divide-y divide-border">
                {projectClients.map((pc) => (
                  <div key={pc.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <Avatar name={pc.contact?.fullName || pc.client.name} size="sm" />
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-bold text-foreground">{pc.client.name}</span>
                          {pc.client.companyName && pc.client.companyName !== pc.client.name && (
                            <span className="text-xs text-muted-foreground">({pc.client.companyName})</span>
                          )}
                          <Badge variant="outline" className="text-[10px]">
                            {pc.projectRole.replace(/_/g, ' ')}
                          </Badge>
                          <Badge
                            variant={pc.status === 'ACTIVE' ? 'secondary' : pc.status === 'INVITED' ? 'outline' : 'destructive'}
                            className="text-[10px]"
                          >
                            {pc.status}
                          </Badge>
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                          {pc.contact?.fullName || pc.client.contactPerson || 'Primary Contact'}
                          {pc.contact?.email || pc.client.email ? ` · ${pc.contact?.email || pc.client.email}` : ''}
                          {pc.contact?.phoneNumber || pc.client.phoneNumber ? ` · ${pc.contact?.phoneNumber || pc.client.phoneNumber}` : ''}
                        </p>
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {(Object.entries(pc.permissions || {}) as Array<[ClientPermissionKey, boolean]>)
                            .filter(([, enabled]) => enabled)
                            .slice(0, 6)
                            .map(([k]) => (
                              <span key={k} className="px-1.5 py-0.5 rounded bg-muted text-[10px] text-muted-foreground">
                                {CLIENT_PERMISSION_LABELS[k]?.label || k}
                              </span>
                            ))}
                        </div>
                      </div>
                    </div>

                    {canManageClients && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setEditingClientLink(pc);
                            setEditClientPerms({ ...DEFAULT_CLIENT_PERMS, ...(pc.permissions || {}) });
                            setEditClientRole(pc.projectRole);
                            setEditClientStatus(pc.status);
                          }}
                          className="h-7 text-[11px]"
                        >
                          Permissions & Access
                        </Button>
                        {pc.status !== 'REVOKED' && (
                          <button
                            type="button"
                            onClick={async () => {
                              await clientsApi.removeProjectClient(project.id, pc.id);
                              await loadAll();
                              onRefresh();
                            }}
                            className="p-1.5 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                            title="Revoke client access"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* Pending / Recent Invitations */}
          {clientInvitations.length > 0 && (
            <Card className="p-4 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Client Portal Invitations
              </h4>
              <div className="divide-y divide-border">
                {clientInvitations.map((inv) => (
                  <div key={inv.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold">{inv.fullName}</span>
                        <Badge variant="outline" className="text-[10px]">{inv.status}</Badge>
                        {inv.deliveryStatus && (
                          <Badge
                            variant={inv.deliveryStatus === 'SENT' ? 'secondary' : 'outline'}
                            className="text-[10px]"
                          >
                            {inv.deliveryStatus}
                          </Badge>
                        )}
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        {inv.email || ''} {inv.phoneNumber ? `· ${inv.phoneNumber}` : ''}
                        {inv.deliveryError ? ` · ${inv.deliveryError}` : ''}
                      </p>
                    </div>
                    {canManageClients && inv.status === 'PENDING' && (
                      <div className="flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            const res: any = await clientsApi.resendClientInvitation(project.id, inv.id);
                            setFeedbackBanner({
                              type: 'success',
                              msg: res?.delivery?.deliveryError
                                ? `Invitation link rotated. ${res.delivery.deliveryError}`
                                : 'Client invitation resent.',
                              copyUrl: res?.acceptUrl,
                            });
                            await loadAll();
                          }}
                          className="h-7 text-[11px] gap-1"
                        >
                          <RefreshCw className="w-3 h-3" /> Resend
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            await clientsApi.revokeClientInvitation(project.id, inv.id);
                            await loadAll();
                          }}
                          className="h-7 text-[11px] text-destructive"
                        >
                          Revoke
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* Client Deliverable Approvals */}
          <Card className="p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-foreground flex items-center gap-1.5">
                <FileCheck className="w-4 h-4 text-primary" />
                <span>Client Deliverable Approvals ({clientApprovals.length})</span>
              </h4>
            </div>
            {clientApprovals.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4">
                No client approvals requested yet. Send tasks, milestones, or files for sign-off via &quot;Request Deliverable Approval&quot;.
              </p>
            ) : (
              <div className="divide-y divide-border">
                {clientApprovals.map((app) => (
                  <div key={app.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge variant="outline" className="text-[10px]">{app.entityType}</Badge>
                        <span className="font-bold text-foreground">{app.title}</span>
                        {app.client?.name && <span className="text-muted-foreground">{app.client.name}</span>}
                        <Badge
                          variant={
                            app.status === 'APPROVED'
                              ? 'secondary'
                              : app.status === 'AWAITING_CLIENT_APPROVAL'
                              ? 'outline'
                              : 'destructive'
                          }
                          className="text-[10px]"
                        >
                          {app.status.replace(/_/g, ' ')}
                        </Badge>
                      </div>
                      {app.description && <p className="text-muted-foreground">{app.description}</p>}
                      {app.feedback && (
                        <p className="text-foreground bg-muted/40 rounded-lg px-2.5 py-1.5">
                          <strong>Client Feedback:</strong> {app.feedback}
                        </p>
                      )}
                    </div>
                    {canManageClients && (app.status === 'CHANGES_REQUESTED' || app.status === 'REJECTED') && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          await clientsApi.resubmitClientApproval(project.id, app.id, {
                            note: 'Updated based on feedback — ready for review.',
                          });
                          await loadAll();
                          onRefresh();
                        }}
                        className="h-7 text-[11px] shrink-0"
                      >
                        Resubmit for Approval
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* ==================== MODALS ==================== */}

      {/* Add Members Modal */}
      <Dialog open={addMembersOpen} onOpenChange={(o) => !o && setAddMembersOpen(false)} className="max-w-md">
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-base">Add Project Team Members</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 mt-3">
            <div>
              <label className="text-xs font-semibold block mb-1">Role for Added Members</label>
              <select
                value={addRole}
                onChange={(e) => setAddRole(e.target.value as ProjectRole)}
                className="w-full h-9 rounded-xl border border-border bg-input px-3 text-xs"
              >
                <option value="MANAGER">Project Manager</option>
                <option value="TEAM_LEAD">Team Lead</option>
                <option value="MEMBER">Project Member</option>
                <option value="VIEWER">Viewer</option>
              </select>
            </div>
            <Input
              value={memberSearch}
              onChange={(e) => setMemberSearch(e.target.value)}
              placeholder="Search workspace employees..."
              className="h-8 text-xs"
            />
            <div className="max-h-60 overflow-y-auto space-y-1 border border-border rounded-xl p-2">
              {wsMembers
                .filter((wm) => {
                  const q = memberSearch.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    wm.user.displayName?.toLowerCase().includes(q) ||
                    wm.user.phoneNumber?.toLowerCase().includes(q) ||
                    wm.employee?.designation?.toLowerCase().includes(q)
                  );
                })
                .map((wm) => {
                  const already = existingMemberIds.has(wm.userId);
                  return (
                    <label key={wm.userId} className="flex items-center justify-between gap-2 p-1.5 rounded hover:bg-muted text-xs cursor-pointer">
                      <span className="flex items-center gap-2 truncate">
                        <input
                          type="checkbox"
                          disabled={already}
                          checked={already || selectedUserIds.includes(wm.userId)}
                          onChange={(e) => {
                            if (e.target.checked) setSelectedUserIds([...selectedUserIds, wm.userId]);
                            else setSelectedUserIds(selectedUserIds.filter((id) => id !== wm.userId));
                          }}
                        />
                        <span className="truncate">{wm.user.displayName || wm.user.phoneNumber}</span>
                      </span>
                      {already && <Badge variant="secondary" className="text-[9px]">Already in project</Badge>}
                    </label>
                  );
                })}
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setAddMembersOpen(false)}>
              Cancel
            </Button>
            <Button type="button" size="sm" onClick={handleAddMembers} disabled={selectedUserIds.length === 0}>
              Add Selected ({selectedUserIds.length})
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Custom Member Permissions Modal */}
      <Dialog open={Boolean(permModalMember)} onOpenChange={(o) => !o && setPermModalMember(null)} className="max-w-md">
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-base">
              Member Permissions — {permModalMember?.user.displayName}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-2 mt-3 max-h-72 overflow-y-auto">
            {MEMBER_CUSTOM_PERMISSIONS.map((perm) => (
              <label key={perm.key} className="flex items-center justify-between p-2 rounded-xl border border-border text-xs cursor-pointer">
                <span>{perm.label}</span>
                <input
                  type="checkbox"
                  checked={Boolean(memberPermDraft[perm.key])}
                  onChange={(e) =>
                    setMemberPermDraft({ ...memberPermDraft, [perm.key]: e.target.checked })
                  }
                />
              </label>
            ))}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setPermModalMember(null)}>
              Cancel
            </Button>
            <Button type="button" size="sm" onClick={handleSaveMemberPermissions}>
              Save Permission Overrides
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Assign Departments Modal (Dynamic vs Selected Employees Only) */}
      <Dialog open={assignDeptsOpen} onOpenChange={(o) => !o && setAssignDeptsOpen(false)} className="max-w-lg">
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-base">Assign Departments to Project</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 mt-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold block mb-1">Default Member Role</label>
                <select
                  value={deptDefaultRole}
                  onChange={(e) => setDeptDefaultRole(e.target.value as any)}
                  className="w-full h-9 rounded-xl border border-border bg-input px-3 text-xs"
                >
                  <option value="MEMBER">Project Member</option>
                  <option value="TEAM_LEAD">Team Lead</option>
                  <option value="MANAGER">Project Manager</option>
                  <option value="VIEWER">Viewer</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold block mb-1">Department Membership Mode</label>
                <select
                  value={deptMembershipMode}
                  onChange={(e) => setDeptMembershipMode(e.target.value as any)}
                  className="w-full h-9 rounded-xl border border-border bg-input px-3 text-xs"
                >
                  <option value="DYNAMIC">All Department Employees (Dynamic Sync)</option>
                  <option value="SELECTED_ONLY">Selected Employees Only</option>
                </select>
              </div>
            </div>

            <div className="max-h-40 overflow-y-auto space-y-1 border border-border rounded-xl p-2">
              {wsDepartments.map((d: any) => (
                <label key={d.id} className="flex items-center gap-2 p-1.5 rounded hover:bg-muted text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selectedDeptIds.includes(d.id)}
                    onChange={(e) => {
                      if (e.target.checked) setSelectedDeptIds([...selectedDeptIds, d.id]);
                      else setSelectedDeptIds(selectedDeptIds.filter((id) => id !== d.id));
                    }}
                  />
                  <span>{d.name}</span>
                </label>
              ))}
            </div>

            {deptMembershipMode === 'SELECTED_ONLY' && selectedDeptIds.length > 0 && (
              <div>
                <label className="text-xs font-semibold block mb-1">Select Specific Department Employees</label>
                <div className="max-h-36 overflow-y-auto space-y-1 border border-border rounded-xl p-2">
                  {filteredDeptMembersForSelectedMode.length === 0 ? (
                    <p className="text-[11px] text-muted-foreground p-1">No employees currently in selected department(s).</p>
                  ) : (
                    filteredDeptMembersForSelectedMode.map((wm) => (
                      <label key={wm.userId} className="flex items-center gap-2 p-1 text-xs cursor-pointer">
                        <input
                          type="checkbox"
                          checked={deptSelectedUserIds.includes(wm.userId)}
                          onChange={(e) =>
                            setDeptSelectedUserIds(
                              e.target.checked
                                ? [...deptSelectedUserIds, wm.userId]
                                : deptSelectedUserIds.filter((id) => id !== wm.userId),
                            )
                          }
                        />
                        <span>{wm.user.displayName || wm.user.phoneNumber}</span>
                      </label>
                    ))
                  )}
                </div>
              </div>
            )}

            <div>
              <label className="text-xs font-semibold block mb-1">Department Responsibilities (optional)</label>
              <Input
                value={deptResponsibilities}
                onChange={(e) => setDeptResponsibilities(e.target.value)}
                placeholder="e.g., UI/UX deliverables and frontend QA"
                className="h-8 text-xs"
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setAssignDeptsOpen(false)}>
              Cancel
            </Button>
            <Button type="button" size="sm" onClick={handleAssignDepartments} disabled={selectedDeptIds.length === 0}>
              Assign ({selectedDeptIds.length})
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Remove / Transfer Member Modal */}
      <Dialog open={Boolean(removingMember)} onOpenChange={(o) => !o && setRemovingMember(null)} className="max-w-md">
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-base">Remove or Transfer Member</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 mt-3 text-xs">
            <p className="text-muted-foreground">
              Optionally transfer <strong>{removingMember?.user.displayName}</strong>&apos;s tasks before removal:
            </p>
            <select
              value={transferToUserId}
              onChange={(e) => setTransferToUserId(e.target.value)}
              className="w-full h-9 rounded-xl border border-border bg-input px-3 text-xs"
            >
              <option value="">Do not transfer tasks</option>
              {members
                .filter((m) => m.userId !== removingMember?.userId)
                .map((m) => (
                  <option key={m.userId} value={m.userId}>
                    Transfer to {m.user.displayName || m.user.phoneNumber}
                  </option>
                ))}
            </select>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setRemovingMember(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={async () => {
                if (!removingMember) return;
                await projectsApi.removeMember(project.id, removingMember.userId, transferToUserId || undefined);
                setRemovingMember(null);
                await loadAll();
                onRefresh();
              }}
            >
              Remove Member
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Attach Existing Client OR Invite New Client Modal */}
      <Dialog open={Boolean(clientModalMode)} onOpenChange={(o) => !o && setClientModalMode(null)} className="max-w-2xl">
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-base">
              {clientModalMode === 'attach' ? 'Attach Workspace Client to Project' : 'Invite New External Client'}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 mt-3 text-xs">
            {clientModalMode === 'attach' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold block mb-1">Workspace Client</label>
                  <select
                    value={attachClientId}
                    onChange={(e) => {
                      setAttachClientId(e.target.value);
                      setAttachContactId('');
                    }}
                    className="w-full h-9 rounded-xl border border-border bg-input px-3 text-xs"
                  >
                    <option value="">Select client...</option>
                    {wsClients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} {c.companyName && c.companyName !== c.name ? `(${c.companyName})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                {selectedAttachClient?.contacts && selectedAttachClient.contacts.length > 0 && (
                  <div>
                    <label className="font-semibold block mb-1">Contact Representative</label>
                    <select
                      value={attachContactId}
                      onChange={(e) => setAttachContactId(e.target.value)}
                      className="w-full h-9 rounded-xl border border-border bg-input px-3 text-xs"
                    >
                      <option value="">Primary Contact</option>
                      {selectedAttachClient.contacts.map((ct) => (
                        <option key={ct.id} value={ct.id}>
                          {ct.fullName} {ct.designation ? `(${ct.designation})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex gap-2">
                  {(['COMPANY', 'INDIVIDUAL'] as const).map((tp) => (
                    <button
                      key={tp}
                      type="button"
                      onClick={() => setInviteClientType(tp)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-semibold ${
                        inviteClientType === tp ? 'border-primary bg-primary/10 text-primary' : 'border-border'
                      }`}
                    >
                      {tp === 'COMPANY' ? 'Company / Organization Client' : 'Individual Client'}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="font-semibold block mb-1">Client / Display Name *</label>
                    <Input value={inviteName} onChange={(e) => setInviteName(e.target.value)} placeholder="e.g., Acme Retail Group" />
                  </div>
                  {inviteClientType === 'COMPANY' && (
                    <div>
                      <label className="font-semibold block mb-1">Company Name</label>
                      <Input value={inviteCompanyName} onChange={(e) => setInviteCompanyName(e.target.value)} placeholder="Acme Corp" />
                    </div>
                  )}
                  <div>
                    <label className="font-semibold block mb-1">Contact Person</label>
                    <Input value={inviteContactPerson} onChange={(e) => setInviteContactPerson(e.target.value)} placeholder="Jane Smith" />
                  </div>
                  <div>
                    <label className="font-semibold block mb-1">Designation</label>
                    <Input value={inviteDesignation} onChange={(e) => setInviteDesignation(e.target.value)} placeholder="Product Director" />
                  </div>
                  <div>
                    <label className="font-semibold block mb-1">Email Address</label>
                    <Input type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="client@company.com" />
                  </div>
                  <div>
                    <label className="font-semibold block mb-1">WhatsApp / Mobile Number</label>
                    <Input value={invitePhone} onChange={(e) => setInvitePhone(e.target.value)} placeholder="+923001234567" />
                  </div>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-border">
              <div>
                <label className="font-semibold block mb-1">Client Portal Role</label>
                <select
                  value={clientRole}
                  onChange={(e) => applyClientRolePreset(e.target.value as any)}
                  className="w-full h-9 rounded-xl border border-border bg-input px-3 text-xs"
                >
                  <option value="CLIENT_APPROVER">Client Approver (View, Feedback & Sign-Off)</option>
                  <option value="EXTERNAL_CLIENT">External Client (Standard Access)</option>
                  <option value="CLIENT_VIEWER">Client Viewer (Read-Only)</option>
                </select>
              </div>
              <div>
                <label className="font-semibold block mb-1">Notification Frequency</label>
                <select
                  value={clientNotifFreq}
                  onChange={(e) => setClientNotifFreq(e.target.value)}
                  className="w-full h-9 rounded-xl border border-border bg-input px-3 text-xs"
                >
                  <option value="INSTANT">Instant Updates</option>
                  <option value="IMPORTANT_ONLY">Milestones & Approvals Only</option>
                  <option value="DAILY_SUMMARY">Daily Summary</option>
                  <option value="WEEKLY_SUMMARY">Weekly Summary</option>
                </select>
              </div>
            </div>

            {/* Granular Permissions */}
            <div>
              <label className="font-semibold block mb-1.5">Granular Client Permissions</label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-48 overflow-y-auto border border-border rounded-xl p-2.5">
                {(Object.keys(CLIENT_PERMISSION_LABELS) as ClientPermissionKey[]).map((key) => (
                  <label key={key} className="flex items-start gap-2 p-1 rounded hover:bg-muted cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(clientPermsDraft[key])}
                      onChange={(e) => setClientPermsDraft({ ...clientPermsDraft, [key]: e.target.checked })}
                      className="mt-0.5"
                    />
                    <span>
                      <span className="font-semibold block">{CLIENT_PERMISSION_LABELS[key].label}</span>
                      <span className="text-[10px] text-muted-foreground">{CLIENT_PERMISSION_LABELS[key].description}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>

            {/* Delivery Channels */}
            <div className="flex flex-wrap items-center gap-4 pt-1">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} />
                <Mail className="w-3.5 h-3.5 text-muted-foreground" />
                <span>Send Email Invitation</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={sendWhatsapp} onChange={(e) => setSendWhatsapp(e.target.checked)} />
                <MessageSquare className="w-3.5 h-3.5 text-muted-foreground" />
                <span>Send WhatsApp Invite (if configured)</span>
              </label>
            </div>
            <Input
              value={personalMessage}
              onChange={(e) => setPersonalMessage(e.target.value)}
              placeholder="Optional welcome message to include in the invitation..."
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setClientModalMode(null)}>
              Cancel
            </Button>
            <Button type="button" size="sm" onClick={handleAttachOrInviteClient} isLoading={submittingClient}>
              <Send className="w-3.5 h-3.5 mr-1" />
              <span>{clientModalMode === 'attach' ? 'Attach Client' : 'Send Client Invite'}</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Client Permissions & Status Modal */}
      <Dialog open={Boolean(editingClientLink)} onOpenChange={(o) => !o && setEditingClientLink(null)} className="max-w-xl">
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-base">
              Client Access — {editingClientLink?.client.name}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 mt-3 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="font-semibold block mb-1">Portal Role</label>
                <select
                  value={editClientRole}
                  onChange={(e) => setEditClientRole(e.target.value)}
                  className="w-full h-9 rounded-xl border border-border bg-input px-3"
                >
                  <option value="CLIENT_APPROVER">Client Approver</option>
                  <option value="EXTERNAL_CLIENT">External Client</option>
                  <option value="CLIENT_VIEWER">Client Viewer</option>
                </select>
              </div>
              <div>
                <label className="font-semibold block mb-1">Access Status</label>
                <select
                  value={editClientStatus}
                  onChange={(e) => setEditClientStatus(e.target.value as any)}
                  className="w-full h-9 rounded-xl border border-border bg-input px-3"
                >
                  <option value="ACTIVE">Active (Portal Allowed)</option>
                  <option value="SUSPENDED">Suspended (Temporarily Blocked)</option>
                  <option value="REVOKED">Revoked (Access Removed)</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-60 overflow-y-auto border border-border rounded-xl p-2.5">
              {(Object.keys(CLIENT_PERMISSION_LABELS) as ClientPermissionKey[]).map((key) => (
                <label key={key} className="flex items-start gap-2 p-1 rounded hover:bg-muted cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(editClientPerms[key])}
                    onChange={(e) => setEditClientPerms({ ...editClientPerms, [key]: e.target.checked })}
                    className="mt-0.5"
                  />
                  <span>{CLIENT_PERMISSION_LABELS[key].label}</span>
                </label>
              ))}
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setEditingClientLink(null)}>
              Cancel
            </Button>
            <Button type="button" size="sm" onClick={handleSaveEditProjectClient}>
              Save Client Access
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Request Client Approval Modal */}
      <Dialog open={approvalModalOpen} onOpenChange={(o) => !o && setApprovalModalOpen(false)} className="max-w-md">
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-base">Request Client Deliverable Approval</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreateApprovalRequest} className="space-y-3 mt-3 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="font-semibold block mb-1">Item Type</label>
                <select
                  value={approvalEntityType}
                  onChange={(e) => {
                    setApprovalEntityType(e.target.value as any);
                    setApprovalEntityId('');
                  }}
                  className="w-full h-9 rounded-xl border border-border bg-input px-2"
                >
                  <option value="TASK">Task Deliverable</option>
                  <option value="MILESTONE">Project Milestone</option>
                  <option value="DELIVERABLE">General Deliverable</option>
                </select>
              </div>
              <div>
                <label className="font-semibold block mb-1">Assign Client</label>
                <select
                  value={approvalClientId}
                  onChange={(e) => setApprovalClientId(e.target.value)}
                  className="w-full h-9 rounded-xl border border-border bg-input px-2"
                >
                  <option value="">All project clients (each must approve)</option>
                  {projectClients.map((pc) => (
                    <option key={pc.clientId} value={pc.clientId}>{pc.client.name}</option>
                  ))}
                </select>
              </div>
            </div>

            {approvalEntityType === 'TASK' ? (
              <div>
                <label className="font-semibold block mb-1">Select Task</label>
                <select
                  value={approvalEntityId}
                  onChange={(e) => {
                    setApprovalEntityId(e.target.value);
                    const t = projectTasks.find((x) => x.id === e.target.value);
                    if (t && !approvalTitle) setApprovalTitle(`Review ${t.taskKey}: ${t.title}`);
                  }}
                  required
                  className="w-full h-9 rounded-xl border border-border bg-input px-2"
                >
                  <option value="">Select project task...</option>
                  {projectTasks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.taskKey} — {t.title}
                    </option>
                  ))}
                </select>
              </div>
            ) : approvalEntityType === 'MILESTONE' ? (
              <div>
                <label className="font-semibold block mb-1">Select Milestone</label>
                <select
                  value={approvalEntityId}
                  onChange={(e) => {
                    setApprovalEntityId(e.target.value);
                    const m = (project.milestones || []).find((x) => x.id === e.target.value);
                    if (m && !approvalTitle) setApprovalTitle(`Milestone Sign-Off: ${m.title}`);
                  }}
                  required
                  className="w-full h-9 rounded-xl border border-border bg-input px-2"
                >
                  <option value="">Select milestone...</option>
                  {(project.milestones || []).map((m) => (
                    <option key={m.id} value={m.id}>{m.title}</option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label className="font-semibold block mb-1">Deliverable Reference ID</label>
                <Input
                  value={approvalEntityId}
                  onChange={(e) => setApprovalEntityId(e.target.value)}
                  placeholder="e.g., PHASE-1-SIGNOFF"
                  required
                />
              </div>
            )}

            <div>
              <label className="font-semibold block mb-1">Review Title *</label>
              <Input
                value={approvalTitle}
                onChange={(e) => setApprovalTitle(e.target.value)}
                placeholder="e.g., Approve Homepage Designs"
                required
              />
            </div>

            <div>
              <label className="font-semibold block mb-1">Notes for Client</label>
              <textarea
                rows={3}
                value={approvalDesc}
                onChange={(e) => setApprovalDesc(e.target.value)}
                placeholder="Instructions or deliverables summary for the client..."
                className="w-full rounded-xl border border-border bg-input p-2.5 text-xs"
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => setApprovalModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm">Submit Approval Request</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {project.workspaceId && (
        <AddPersonModal
          isOpen={unifiedInviteOpen}
          onClose={() => setUnifiedInviteOpen(false)}
          workspaceId={project.workspaceId}
          defaultInvitationType="PROJECT_COLLABORATOR"
          defaultProjectIds={[project.id]}
          projects={[{ id: project.id, name: project.name }]}
          onInvited={() => {
            void loadAll();
            onRefresh();
          }}
        />
      )}
    </div>
  );
}
