'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  BarChart3,
  Briefcase,
  Building2,
  CalendarDays,
  CalendarOff,
  CheckCircle2,
  CheckSquare,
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
import { ProjectFormModal } from '@/components/projects/ProjectFormModal';
import { AddPersonModal } from '@/components/people/AddPersonModal';
import { CreateDepartmentModal } from '@/components/departments/DepartmentModals';
import { apiClient } from '@/lib/api/client';
import { hrApi } from '@/lib/api/hr.api';
import dynamic from 'next/dynamic';

// The task form is large; it loads the first time it is opened, not with this page
const AdvancedAddTaskModal = dynamic(() => import('@/components/tasks/AdvancedAddTaskModal').then((m) => m.AdvancedAddTaskModal), { ssr: false });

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

const ACTION_DEFINITIONS: Record<string, QuickActionDef> = {
  create_task: { id: 'create_task', label: 'New task', icon: Plus, requiredPerm: 'task.create', requiredModule: 'tasks', modal: 'task' },
  create_project: { id: 'create_project', label: 'New project', icon: FolderPlus, requiredPerm: 'project.create', requiredModule: 'projects', modal: 'project' },
  invite_people: { id: 'invite_people', label: 'Add person', icon: UserPlus, requiredAnyPerms: ['workspace.members.invite', 'invitation.create'], modal: 'invite' },
  create_department: { id: 'create_department', label: 'New department', icon: Building2, requiredPerm: 'departments.create', requiredModule: 'departments', modal: 'department' },
  add_client: { id: 'add_client', label: 'Clients', icon: Briefcase, requiredPerm: 'clients.create', requiredModule: 'clients', href: '/clients' },
  generate_report: { id: 'generate_report', label: 'Reports', icon: BarChart3, requiredModule: 'reports', requiredPerm: 'reports.view', href: '/reports' },
  view_approvals: { id: 'view_approvals', label: 'Approvals', icon: FileCheck2, requiredModule: 'approvals', href: '/approvals' },
  manage_workspace: { id: 'manage_workspace', label: 'Settings', icon: Settings, requiredAnyPerms: ['workspace.update', 'settings.update'], href: '/settings' },
  manage_billing: { id: 'manage_billing', label: 'Billing', icon: CreditCard, ownerOrBillingOnly: true, requiredModule: 'billing', href: '/settings?tab=billing' },
  manage_members: { id: 'manage_members', label: 'Members', icon: Users, requiredPerm: 'employees.view', href: '/people' },
  manage_departments: { id: 'manage_departments', label: 'Departments', icon: Building2, requiredPerm: 'departments.view', requiredModule: 'departments', href: '/departments' },
  manage_roles: { id: 'manage_roles', label: 'Roles', icon: Shield, requiredPerm: 'workspace.roles.read', href: '/people?tab=roles' },
  manage_projects: { id: 'manage_projects', label: 'Projects', icon: FolderPlus, requiredPerm: 'project.read', requiredModule: 'projects', href: '/projects' },
  view_workload: { id: 'view_workload', label: 'Workload', icon: BarChart3, requiredPerm: 'workload.read', href: '/workload' },
  view_checklists: { id: 'view_checklists', label: 'Proof queue', icon: CheckCircle2, requiredModule: 'checklists', href: '/checklists' },
  open_my_tasks: { id: 'open_my_tasks', label: 'My tasks', icon: CheckSquare, requiredModule: 'tasks', href: '/my-tasks' },
  open_checklists: { id: 'open_checklists', label: 'Checklists', icon: CheckCircle2, requiredModule: 'checklists', href: '/checklists' },
  add_idea: { id: 'add_idea', label: 'Add idea', icon: Lightbulb, requiredModule: 'ideas', href: '/ideas' },
  open_calendar: { id: 'open_calendar', label: 'Calendar', icon: CalendarDays, requiredModule: 'calendar', href: '/calendar' },
  request_leave: { id: 'request_leave', label: 'Request leave', icon: CalendarOff, requiredModule: 'leave', requiredPerm: 'leave.create', href: '/attendance/leave' },
  view_projects: { id: 'view_projects', label: 'My projects', icon: FolderPlus, requiredModule: 'projects', requiredPerm: 'project.read', href: '/projects' },
  open_attendance: { id: 'open_attendance', label: 'Attendance', icon: Clock, requiredModule: 'attendance', requiredPerm: 'attendance.view', href: '/attendance' },
  review_leave: { id: 'review_leave', label: 'Leave approvals', icon: CalendarOff, requiredModule: 'leave', requiredPerm: 'leave.approve', href: '/attendance/leave' },
  generate_hr_report: { id: 'generate_hr_report', label: 'HR reports', icon: BarChart3, requiredModule: 'attendance', requiredPerm: 'reports.view', href: '/attendance/reports' },
  open_employees: { id: 'open_employees', label: 'Employees', icon: Users, requiredModule: 'employees', requiredPerm: 'employees.view', href: '/attendance/employees' },
};

export function DashboardQuickActions({
  actionIds,
  canCheckInOut = false,
  alreadyCheckedIn = false,
  alreadyCheckedOut = false,
  onMutated,
}: {
  actionIds: string[];
  canCheckInOut?: boolean;
  alreadyCheckedIn?: boolean;
  alreadyCheckedOut?: boolean;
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

  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [deptModalOpen, setDeptModalOpen] = useState(false);
  const [attBusy, setAttBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  if (!activeWorkspaceId) return null;

  const roleKey =
    typeof activeWorkspace?.role === 'string'
      ? activeWorkspace.role
      : activeWorkspace?.role?.key;
  const isOwner = Boolean(activeWorkspace?.isOwner || roleKey === 'OWNER');

  const visibleActions = (actionIds || [])
    .map((id) => ACTION_DEFINITIONS[id])
    .filter((def): def is QuickActionDef => {
      if (!def) return false;
      if (def.ownerOrBillingOnly && !isOwner && !hasPermission('billing.manage')) return false;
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

  const handleAttendanceToggle = async () => {
    if (!activeWorkspaceId || attBusy) return;
    try {
      setAttBusy(true);
      setActionMsg(null);
      if (!alreadyCheckedIn) {
        await hrApi.checkIn(activeWorkspaceId);
        setActionMsg({ type: 'ok', text: 'Checked in.' });
      } else if (!alreadyCheckedOut) {
        await hrApi.checkOut(activeWorkspaceId);
        setActionMsg({ type: 'ok', text: 'Checked out.' });
      }
      await onMutated?.();
    } catch (err: any) {
      setActionMsg({ type: 'err', text: err?.message || 'Unable to record attendance.' });
    } finally {
      setAttBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {actionIds.includes('check_in_out') && canCheckInOut && !alreadyCheckedOut && (
          <Button
            size="sm"
            variant={alreadyCheckedIn ? 'outline' : 'primary'}
            isLoading={attBusy}
            onClick={handleAttendanceToggle}
            className="gap-1.5 text-xs"
          >
            {alreadyCheckedIn ? (
              <LogOut className="h-3.5 w-3.5" strokeWidth={1.5} />
            ) : (
              <LogIn className="h-3.5 w-3.5" strokeWidth={1.5} />
            )}
            <span>{alreadyCheckedIn ? 'Check out' : 'Check in'}</span>
          </Button>
        )}

        {visibleActions.map((act, idx) => {
          const Icon = act.icon;
          const isPrimary = idx === 0 && !actionIds.includes('check_in_out');
          return (
            <Button
              key={act.id}
              size="sm"
              variant={isPrimary ? 'primary' : 'outline'}
              onClick={() => {
                if (act.modal === 'task') setTaskModalOpen(true);
                else if (act.modal === 'project') setProjectModalOpen(true);
                else if (act.modal === 'invite') setInviteModalOpen(true);
                else if (act.modal === 'department') setDeptModalOpen(true);
                else if (act.href) router.push(act.href);
              }}
              className="gap-1.5 text-xs"
            >
              <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
              <span>{act.label}</span>
            </Button>
          );
        })}
      </div>

      {actionMsg && (
        <p
          className={`text-xs font-medium ${
            actionMsg.type === 'ok' ? 'text-success' : 'text-destructive'
          }`}
        >
          {actionMsg.text}
        </p>
      )}

      {taskModalOpen && (
        <AdvancedAddTaskModal
          isOpen={taskModalOpen}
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
          isOpen={projectModalOpen}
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
          isOpen={inviteModalOpen}
          onClose={() => setInviteModalOpen(false)}
          workspaceId={activeWorkspaceId}
          onInvited={() => {
            void onMutated?.();
          }}
        />
      )}

      {deptModalOpen && (
        <CreateDepartmentModal
          isOpen={deptModalOpen}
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
    </div>
  );
}
