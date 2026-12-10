export type DepartmentStatus = 'ACTIVE' | 'INACTIVE' | 'ARCHIVED';
export type DepartmentRole = 'HEAD' | 'MANAGER' | 'MEMBER';

export interface UserSnippet {
  id: string;
  displayName: string;
  avatarUrl?: string | null;
  phoneNumber?: string;
  email?: string;
}

export interface DepartmentMember {
  id: string;
  departmentId: string;
  userId: string;
  departmentRole: DepartmentRole;
  joinedAt: string;
  user: UserSnippet;
  activeWorkload?: number;
}

export interface DepartmentMetrics {
  totalTasks: number;
  completedTasks: number;
  pendingTasks: number;
  overdueTasks: number;
  completionRate: number;
}

export interface Department {
  id: string;
  workspaceId: string;
  organizationId?: string | null;
  name: string;
  code: string;
  description?: string | null;
  icon?: string | null;
  color?: string | null;
  parentDepartmentId?: string | null;
  parentDepartment?: { id: string; name: string; code: string } | null;
  childDepartments?: Array<{ id: string; name: string; code: string; status: DepartmentStatus }>;
  managerId?: string | null;
  manager?: UserSnippet | null;
  status: DepartmentStatus;
  memberCount: number;
  members?: DepartmentMember[];
  metrics: DepartmentMetrics;
  createdAt: string;
  updatedAt: string;
  archivedAt?: string | null;
  deletedAt?: string | null;
}

export interface DepartmentSummaryStats {
  totalDepartments: number;
  activeDepartments: number;
  totalMembers: number;
  unassignedEmployees: number;
}

export interface DepartmentActivity {
  id: string;
  workspaceId: string;
  departmentId: string;
  actorId: string;
  actor?: UserSnippet | null;
  activityType: string;
  metadata?: string | null;
  createdAt: string;
}

export interface DepartmentReports {
  completionRate: number;
  totalTasks: number;
  completedTasks: number;
  pendingTasks: number;
  overdueTasks: number;
  priorityBreakdown: {
    urgent: number;
    high: number;
    medium: number;
    low: number;
  };
  memberWorkload: Array<{
    userId: string;
    displayName: string;
    avatarUrl?: string | null;
    role: DepartmentRole;
    activeTasks: number;
    completedTasks: number;
    overdueTasks?: number;
  }>;
}

export interface DepartmentTask {
  id: string;
  taskKey: string;
  title: string;
  description?: string | null;
  priority: 'URGENT' | 'HIGH' | 'MEDIUM' | 'LOW';
  status: {
    id: string;
    name: string;
    color: string;
    category: 'TODO' | 'IN_PROGRESS' | 'DONE' | 'CANCELLED';
  };
  progress: number;
  dueDate?: string | null;
  owner?: UserSnippet | null;
  assignments: Array<{ user: UserSnippet }>;
}
