'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import {
  BarChart3,
  Briefcase,
  Building2,
  CalendarDays,
  CalendarOff,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  Clock,
  CreditCard,
  FileCheck2,
  FolderPlus,
  Lightbulb,
  LogIn,
  LogOut,
  Plus,
  Settings,
  Shield,
  UserPlus,
  Users,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { useAuth } from '@/lib/auth/AuthContext';
import { apiClient } from '@/lib/api/client';
import { hrApi } from '@/lib/api/hr.api';

// Heavy creation modals load only when opened, keeping /dashboard First Load JS lean.
const AdvancedAddTaskModal = dynamic(
  () => import('@/components/tasks/AdvancedAddTaskModal').then((m) => m.AdvancedAddTaskModal),
  { ssr: false },
);
const ProjectFormModal = dynamic(
  () => import('@/components/projects/ProjectFormModal').then((m) => m.ProjectFormModal),
  { ssr: false },
);
const AddPersonModal = dynamic(
  () => import('@/components/people/AddPersonModal').then((m) => m.AddPersonModal),
  { ssr: false },
);
const CreateDepartmentModal = dynamic(
  () => import('@/components/departments/DepartmentModals').then((m) => m.CreateDepartmentModal),
  { ssr: false },
);

interface QuickActionDef {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: string | number }>;
  requiredPerm?: string;
  requiredAnyPerms?: string[];
  requiredModule?: string;
  ownerOrBillingOnly?: boolean;
  href?: string;
  modal?: 'task' | 'project' | 'invite' | 'department';
}

export const BILLING_DELEGATE_PERMISSIONS = [
  'billing.view',
  'billing.manage',
  'billing.subscription.manage',
  'billing.seats.manage',
  'billing.payments.make',
  'billing.invoices.download',
  'billing.details.update',
  'billing.ai.request',
] as const;

const ACTION_DEFINITIONS: Record<string, QuickActionDef> = {
  create_task: { id: 'create_task', label: 'New task', icon: Plus, requiredPerm: 'task.create', requiredModule: 'tasks', modal: 'task' },
  create_project: { id: 'create_project', label: 'New project', icon: FolderPlus, requiredPerm: 'project.create', requiredModule: 'projects', modal: 'project' },
  invite_people: { id: 'invite_people', label: 'Add member', icon: UserPlus, requiredAnyPerms: ['workspace.members.invite', 'invitation.create'], modal: 'invite' },
  create_department: { id: 'create_department', label: 'New department', icon: Building2, requiredPerm: 'departments.create', requiredModule: 'departments', modal: 'department' },
  add_client: { id: 'add_client', label: 'Clients', icon: Briefcase, requiredPerm: 'clients.create', requiredModule: 'clients', href: '/clients' },
  generate_report: { id: 'generate_report', label: 'Reports', icon: BarChart3, requiredModule: 'reports', requiredPerm: 'reports.view', href: '/reports' },
  view_approvals: { id: 'view_approvals', label: 'Approvals', icon: FileCheck2, requiredAnyPerms: ['approval.read', 'approval.decide', 'task.approve'], requiredModule: 'approvals', href: '/approvals' },
  manage_workspace: { id: 'manage_workspace', label: 'Settings', icon: Settings, requiredAnyPerms: ['workspace.update', 'settings.update'], href: '/settings' },
  manage_billing: { id: 'manage_billing', label: 'Billing', icon: CreditCard, ownerOrBillingOnly: true, href: '/settings?tab=billing' },
  manage_members: { id: 'manage_members', label: 'Members', icon: Users, requiredPerm: 'employees.view', href: '/people' },
  manage_departments: { id: 'manage_departments', label: 'Departments', icon: Building2, requiredPerm: 'departments.view', requiredModule: 'departments', href: '/departments' },
  manage_roles: { id: 'manage_roles', label: 'Roles', icon: Shield, requiredPerm: 'workspace.roles.read', href: '/people?tab=roles' },
  manage_projects: { id: 'manage_projects', label: 'Projects', icon: FolderPlus, requiredPerm: 'project.read', requiredModule: 'projects', href: '/projects' },
  view_workload: { id: 'view_workload', label: 'Workload', icon: BarChart3, requiredPerm: 'workload.read', href: '/workload' },
  view_checklists: { id: 'view_checklists', label: 'Proof queue', icon: CheckCircle2, requiredAnyPerms: ['checklist.manage', 'checklist.review', 'task.read'], requiredModule: 'checklists', href: '/checklists' },
  open_my_tasks: { id: 'open_my_tasks', label: 'My tasks', icon: CheckSquare, requiredPerm: 'task.read', requiredModule: 'tasks', href: '/my-tasks' },
  open_checklists: { id: 'open_checklists', label: 'Checklists', icon: CheckCircle2, requiredAnyPerms: ['checklist.complete', 'checklist.manage', 'checklist.submit_proof', 'task.read'], requiredModule: 'checklists', href: '/checklists' },
  add_idea: { id: 'add_idea', label: 'Add idea', icon: Lightbulb, requiredAnyPerms: ['idea.read', 'idea.create'], requiredModule: 'ideas', href: '/ideas' },
  open_calendar: { id: 'open_calendar', label: 'Calendar', icon: CalendarDays, requiredAnyPerms: ['calendar.view', 'task.read'], requiredModule: 'calendar', href: '/calendar' },
  request_leave: { id: 'request_leave', label: 'Request leave', icon: CalendarOff, requiredModule: 'leave', requiredPerm: 'leave.create', href: '/attendance/leave' },
  view_projects: { id: 'view_projects', label: 'My projects', icon: FolderPlus, requiredModule: 'projects', requiredPerm: 'project.read', href: '/projects' },
  open_attendance: { id: 'open_attendance', label: 'Attendance', icon: Clock, requiredModule: 'attendance', requiredPerm: 'attendance.view', href: '/attendance' },
  review_leave: { id: 'review_leave', label: 'Leave approvals', icon: CalendarOff, requiredModule: 'leave', requiredPerm: 'leave.approve', href: '/attendance/leave' },
  generate_hr_report: { id: 'generate_hr_report', label: 'HR reports', icon: BarChart3, requiredModule: 'attendance', requiredPerm: 'reports.view', href: '/attendance/reports' },
  open_employees: { id: 'open_employees', label: 'Employees', icon: Users, requiredModule: 'employees', requiredPerm: 'employees.view', href: '/attendance/employees' },
};

const PRIMARY_CTA_CLS =
  'gap-1.5 text-xs font-semibold bg-brand-gradient text-white shadow-[0_4px_12px_-4px_rgba(109,40,217,0.5)] hover:brightness-110 border-0';

export function DashboardQuickActions({
  actionIds,
  canCheckInOut = false,
  alreadyCheckedIn = false,
  alreadyCheckedOut = false,
  taskModalOpen: controlledTaskOpen,
  onTaskModalOpenChange,
  onNotice,
  onMutated,
}: {
  actionIds: string[];
  canCheckInOut?: boolean;
  alreadyCheckedIn?: boolean;
  alreadyCheckedOut?: boolean;
  taskModalOpen?: boolean;
  onTaskModalOpenChange?: (open: boolean) => void;
  onNotice?: (msg: { type: 'ok' | 'err'; text: string }) => void;
  onMutated?: () => Promise<void> | void;
}) {
  const router = useRouter();
  const { user } = useAuth();
  const {
    activeWorkspaceId,
    activeWorkspace,
    hasPermission,
    isModuleEnabled,
  } = useWorkspace();

  const [internalTaskOpen, setInternalTaskOpen] = useState(false);
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [deptModalOpen, setDeptModalOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [attBusy, setAttBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const moreRef = useRef<HTMLDivElement>(null);

  const taskModalOpen = controlledTaskOpen ?? internalTaskOpen;
  const setTaskModalOpen = onTaskModalOpenChange ?? setInternalTaskOpen;

  useEffect(() => {
    if (!moreOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) {
        setMoreOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [moreOpen]);

  if (!activeWorkspaceId) return null;

  const roleKey =
    typeof activeWorkspace?.role === 'string'
      ? activeWorkspace.role
      : activeWorkspace?.role?.key;
  const isOwner = Boolean(activeWorkspace?.isOwner || roleKey === 'OWNER');
  const isPersonal = (activeWorkspace?.type || '').toUpperCase() === 'PERSONAL';

  const visibleActions = (actionIds || [])
    .map((id) => ACTION_DEFINITIONS[id])
    .filter((def): def is QuickActionDef => {
      if (!def) return false;
      if (
        def.ownerOrBillingOnly &&
        (isPersonal || (!isOwner && !BILLING_DELEGATE_PERMISSIONS.some((p) => hasPermission(p))))
      ) {
        return false;
      }
      if (def.requiredModule && !isModuleEnabled(def.requiredModule as any)) return false;
      if (def.requiredPerm && !isOwner && !hasPermission(def.requiredPerm)) return false;
      if (
        def.requiredAnyPerms &&
        !isOwner &&
        !def.requiredAnyPerms.some((p) => hasPermission(p))
      ) {
        return false;
      }
      return true;
    })
    .slice(0, 6);

  const showAttendanceBtn = actionIds.includes('check_in_out') && canCheckInOut && !alreadyCheckedOut;
  const attendanceIsPrimary = showAttendanceBtn && !alreadyCheckedIn;
  const primaryAction = !attendanceIsPrimary ? visibleActions[0] : undefined;
  const secondaryActions = attendanceIsPrimary ? visibleActions : visibleActions.slice(1);

  const triggerAction = (act: QuickActionDef) => {
    setMoreOpen(false);
    if (act.modal === 'task') setTaskModalOpen(true);
    else if (act.modal === 'project') setProjectModalOpen(true);
    else if (act.modal === 'invite') setInviteModalOpen(true);
    else if (act.modal === 'department') setDeptModalOpen(true);
    else if (act.href) router.push(act.href);
  };

  const handleAttendanceToggle = async () => {
    if (!activeWorkspaceId || attBusy) return;
    try {
      setAttBusy(true);
      setActionMsg(null);
      if (!alreadyCheckedIn) {
        await hrApi.checkIn(activeWorkspaceId);
        const msg = { type: 'ok' as const, text: 'Checked in.' };
        setActionMsg(msg);
        onNotice?.(msg);
      } else if (!alreadyCheckedOut) {
        await hrApi.checkOut(activeWorkspaceId);
        const msg = { type: 'ok' as const, text: 'Checked out.' };
        setActionMsg(msg);
        onNotice?.(msg);
      }
      await onMutated?.();
    } catch (err: any) {
      const msg = { type: 'err' as const, text: err?.message || 'Unable to record attendance.' };
      setActionMsg(msg);
      onNotice?.(msg);
    } finally {
      setAttBusy(false);
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {showAttendanceBtn && (
          <Button
            size="sm"
            variant={attendanceIsPrimary ? 'primary' : 'outline'}
            isLoading={attBusy}
            onClick={handleAttendanceToggle}
            className={attendanceIsPrimary ? PRIMARY_CTA_CLS : 'gap-1.5 text-xs'}
          >
            {alreadyCheckedIn ? (
              <LogOut className="h-3.5 w-3.5" strokeWidth={1.5} />
            ) : (
              <LogIn className="h-3.5 w-3.5" strokeWidth={1.5} />
            )}
            <span>{alreadyCheckedIn ? 'Check out' : 'Check in'}</span>
          </Button>
        )}

        {secondaryActions.length === 1 && !showAttendanceBtn ? (
          (() => {
            const act = secondaryActions[0];
            const Icon = act.icon;
            return (
              <Button
                key={act.id}
                size="sm"
                variant="outline"
                onClick={() => triggerAction(act)}
                className="gap-1.5 text-xs"
              >
                <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
                <span>{act.label}</span>
              </Button>
            );
          })()
        ) : secondaryActions.length > 0 ? (
          <div ref={moreRef} className="relative">
            <Button
              size="sm"
              variant="outline"
              aria-haspopup="menu"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen((v) => !v)}
              className="gap-1 text-xs"
            >
              <span>Quick actions</span>
              <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.5} />
            </Button>
            {moreOpen && (
              <div
                role="menu"
                aria-label="Quick actions"
                className="animate-menu-in absolute right-0 top-full z-40 mt-1.5 w-48 rounded-xl border border-border bg-surface-elevated p-1 text-xs shadow-popover"
              >
                {secondaryActions.map((act) => {
                  const Icon = act.icon;
                  return (
                    <button
                      key={act.id}
                      type="button"
                      role="menuitem"
                      onClick={() => triggerAction(act)}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-foreground transition-colors hover:bg-surface-hover cursor-pointer"
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" strokeWidth={1.5} />
                      <span className="truncate">{act.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : null}

        {primaryAction && (
          <Button
            size="sm"
            variant="primary"
            onClick={() => triggerAction(primaryAction)}
            title={primaryAction.id === 'create_task' ? 'New task (N)' : primaryAction.label}
            className={PRIMARY_CTA_CLS}
          >
            <primaryAction.icon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
            <span>{primaryAction.label}</span>
          </Button>
        )}
      </div>

      {!onNotice && actionMsg && (
        <p
          role="status"
          className={`text-xs font-medium ${actionMsg.type === 'ok' ? 'text-success-ink' : 'text-destructive-ink'
            }`}
        >
          {actionMsg.text}
        </p>
      )}

      {taskModalOpen && (
        <AdvancedAddTaskModal
          isOpen
          onClose={() => setTaskModalOpen(false)}
          workspaceId={activeWorkspaceId}
          sourceModule="DASHBOARD"
          onCreated={() => {
            setTaskModalOpen(false);
            void onMutated?.();
          }}
        />
      )}

      {projectModalOpen && (
        <ProjectFormModal
          isOpen
          onClose={() => setProjectModalOpen(false)}
          workspaceId={activeWorkspaceId}
          currentUserId={user?.id}
          onSaved={(p) => {
            setProjectModalOpen(false);
            void onMutated?.();
            if (p?.id) router.push(`/projects/${p.id}`);
          }}
        />
      )}

      {inviteModalOpen && (
        <AddPersonModal
          isOpen
          onClose={() => setInviteModalOpen(false)}
          workspaceId={activeWorkspaceId}
          onInvited={() => {
            void onMutated?.();
          }}
        />
      )}

      {deptModalOpen && (
        <CreateDepartmentModal
          isOpen
          onClose={() => setDeptModalOpen(false)}
          onCreate={async (payload) => {
            await apiClient(`/workspaces/${activeWorkspaceId}/departments`, {
              method: 'POST',
              body: JSON.stringify(payload),
            });
            setDeptModalOpen(false);
            void onMutated?.();
          }}
        />
      )}
    </>
  );
}
