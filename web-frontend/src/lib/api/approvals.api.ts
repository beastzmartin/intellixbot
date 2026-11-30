import { apiClient } from './client';

export type ApprovalModuleType =
  | 'TASK'
  | 'PROJECT'
  | 'MILESTONE'
  | 'TIME_TRACKING'
  | 'ATTENDANCE'
  | 'CLIENT'
  | 'GENERAL';

export type ApprovalStatus =
  | 'PENDING'
  | 'IN_REVIEW'
  | 'APPROVED'
  | 'REJECTED'
  | 'CHANGES_REQUESTED'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'WITHDRAWN';

export type ApproverType =
  | 'SPECIFIC_USER'
  | 'REPORTING_MANAGER'
  | 'DEPARTMENT_HEAD'
  | 'DEPARTMENT_MANAGER'
  | 'PROJECT_OWNER'
  | 'PROJECT_MANAGER'
  | 'WORKSPACE_OWNER'
  | 'WORKSPACE_ADMIN'
  | 'ROLE'
  | 'CLIENT'
  | 'CUSTOM_GROUP';

export type StagePolicy = 'ANY_ONE' | 'ALL_MUST_APPROVE' | 'MINIMUM_COUNT';

export interface ApprovalRuleCondition {
  field: string;
  operator:
    | 'EQUALS'
    | 'NOT_EQUALS'
    | 'CONTAINS'
    | 'NOT_CONTAINS'
    | 'GREATER_THAN'
    | 'LESS_THAN'
    | 'IS_EMPTY'
    | 'IS_NOT_EMPTY'
    | 'IN'
    | 'NOT_IN';
  value: any;
}

export interface ApprovalStage {
  stageIndex: number;
  name: string;
  approverType: ApproverType;
  approverId?: string;
  roleKey?: string;
  policy?: StagePolicy;
  minApprovals?: number;
  deadlineHours?: number;
  mandatoryComments?: boolean;
  proofRequired?: boolean;
  conditions?: string;
  resolvedApprovers?: Array<{
    id: string;
    displayName: string;
    avatarUrl?: string | null;
    role?: string;
  }>;
}

export interface ApprovalWorkflow {
  id: string;
  workspaceId: string;
  name: string;
  description?: string | null;
  module: ApprovalModuleType;
  status: 'ACTIVE' | 'INACTIVE' | 'DRAFT' | 'ARCHIVED';
  version: number;
  isDefault: boolean;
  priority: number;
  triggerEvent?: string | null;
  scopeDepartmentIds?: string[] | null;
  scopeProjectIds?: string[] | null;
  scopeEmployeeIds?: string[] | null;
  conditions?: ApprovalRuleCondition[] | null;
  triggerStatusId?: string | null;
  approvedStatusId?: string | null;
  rejectedStatusId?: string | null;
  autoCompleteAction: boolean;
  rejectionAction?: string | null;
  resubmissionMode: 'CURRENT_STAGE' | 'FIRST_STAGE';
  allowSelfApproval: boolean;
  deadlineHours?: number | null;
  escalationRules?: string | null;
  stages: ApprovalStage[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  versions?: Array<{
    id: string;
    version: number;
    createdAt: string;
    createdBy?: string | null;
  }>;
  _count?: {
    requests: number;
  };
}

export interface ApprovalDecision {
  id: string;
  requestId: string;
  stageIndex: number;
  approverId: string;
  decision: 'APPROVE' | 'REJECT' | 'REQUEST_CHANGES' | 'DELEGATE';
  comment?: string | null;
  rejectionReason?: string | null;
  revisionInstructions?: string | null;
  delegatedToId?: string | null;
  submissionVersion: number;
  decidedAt: string;
  approver?: {
    id: string;
    displayName: string;
    avatarUrl?: string | null;
  };
}

export interface ApprovalSubmission {
  id: string;
  requestId: string;
  version: number;
  submittedById: string;
  description?: string | null;
  evidenceUrls?: string[] | null;
  attachments?: any[] | null;
  notes?: string | null;
  submittedAt: string;
  submittedBy?: {
    id: string;
    displayName: string;
    avatarUrl?: string | null;
  };
}

export interface ApprovalComment {
  id: string;
  requestId: string;
  authorId: string;
  content: string;
  isInternalOnly: boolean;
  createdAt: string;
  author: {
    id: string;
    displayName: string;
    avatarUrl?: string | null;
  };
}

export interface ApprovalAuditLog {
  id: string;
  action: string;
  actorId: string;
  stageIndex?: number | null;
  fromState?: string | null;
  toState?: string | null;
  notes?: string | null;
  metadata?: string | null;
  createdAt: string;
  actor: {
    id: string;
    displayName: string;
    avatarUrl?: string | null;
  };
}

export interface ApprovalRequest {
  id: string;
  workspaceId: string;
  title?: string | null;
  module: ApprovalModuleType;
  entityType: string;
  entityId?: string | null;
  taskId?: string | null;
  projectId?: string | null;
  departmentId?: string | null;
  workflowId?: string | null;
  workflowVersion: number;
  requestedById: string;
  priority: 'URGENT' | 'HIGH' | 'MEDIUM' | 'LOW';
  status: ApprovalStatus;
  currentStage: number;
  totalStages: number;
  submissionVersion: number;
  requestedAt: string;
  dueAt?: string | null;
  isOverdue: boolean;
  resolvedAt?: string | null;
  resolvedById?: string | null;
  cancelledAt?: string | null;
  cancelledReason?: string | null;
  rejectionReason?: string | null;
  revisionNotes?: string | null;
  evidenceDescription?: string | null;
  evidenceUrls?: string[] | null;
  notes?: string | null;
  delegatedToUserId?: string | null;
  escalatedAt?: string | null;
  requester: {
    id: string;
    displayName: string;
    email?: string | null;
    avatarUrl?: string | null;
    phoneNumber?: string | null;
  };
  task?: {
    id: string;
    title: string;
    taskKey: string;
    priority?: string;
    status?: { id: string; name: string; color: string };
    project?: {
      id: string;
      name: string;
      identifierPrefix: string;
      color?: string | null;
    } | null;
    department?: {
      id: string;
      name: string;
      color?: string | null;
    } | null;
  } | null;
  decisions?: ApprovalDecision[];
  submissions?: ApprovalSubmission[];
  comments?: ApprovalComment[];
  auditLogs?: ApprovalAuditLog[];
  workflow?: {
    id: string;
    name: string;
    module: string;
    version?: number;
    stages?: string;
    allowSelfApproval?: boolean;
  } | null;
  workflowStages?: ApprovalStage[];
  currentStageDefinition?: ApprovalStage | null;
  eligibleApprovers?: Array<{
    id: string;
    displayName: string;
    avatarUrl?: string | null;
    role?: string;
  }>;
}

export interface ApprovalDashboardSummary {
  metrics: {
    totalRequests: number;
    pendingRequests: number;
    awaitingMyApproval: number;
    approvedRequests: number;
    rejectedRequests: number;
    changesRequested: number;
    overdueApprovals: number;
    averageTurnaroundHours: number;
  };
  recentRequests: ApprovalRequest[];
  upcomingDeadlines: ApprovalRequest[];
  departmentWisePending: Array<{
    id: string;
    name: string;
    color?: string | null;
    pendingCount: number;
  }>;
}

export interface ApprovalDelegation {
  id: string;
  workspaceId: string;
  primaryUserId: string;
  backupUserId: string;
  startDate: string;
  endDate: string;
  reason?: string | null;
  isActive: boolean;
  createdAt: string;
  primaryUser: { id: string; displayName: string; avatarUrl?: string | null };
  backupUser: { id: string; displayName: string; avatarUrl?: string | null };
}

export interface ApprovalSettings {
  id: string;
  workspaceId: string;
  enabled: boolean;
  allowSelfApproval: boolean;
  allowDelegation: boolean;
  allowWithdrawal: boolean;
  allowBulkApproval: boolean;
  defaultDeadlineHours: number;
  requireTaskProof: boolean;
  requireTaskChecklist: boolean;
  reminderFrequencyHours: number;
  escalationHours: number;
}

export interface CreateApprovalWorkflowDto {
  name: string;
  description?: string;
  module?: ApprovalModuleType;
  triggerEvent?: string;
  status?: 'ACTIVE' | 'INACTIVE' | 'DRAFT';
  isDefault?: boolean;
  priority?: number;
  scopeDepartmentIds?: string[];
  scopeProjectIds?: string[];
  scopeEmployeeIds?: string[];
  conditions?: ApprovalRuleCondition[];
  triggerStatusId?: string;
  approvedStatusId?: string;
  rejectedStatusId?: string;
  autoCompleteAction?: boolean;
  rejectionAction?: string;
  resubmissionMode?: 'CURRENT_STAGE' | 'FIRST_STAGE';
  allowSelfApproval?: boolean;
  deadlineHours?: number;
  escalationRules?: string;
  stages: ApprovalStage[];
}

export interface CreateApprovalRequestDto {
  title?: string;
  module?: ApprovalModuleType;
  entityType?: string;
  entityId?: string;
  taskId?: string;
  projectId?: string;
  departmentId?: string;
  workflowId?: string;
  priority?: 'URGENT' | 'HIGH' | 'MEDIUM' | 'LOW';
  notes?: string;
  evidenceDescription?: string;
  evidenceUrls?: string[];
  attachments?: any[];
  dueAt?: string;
}

export interface SubmitApprovalDecisionDto {
  decision: 'APPROVE' | 'REJECT' | 'REQUEST_CHANGES' | 'DELEGATE';
  comment?: string;
  rejectionReason?: string;
  revisionInstructions?: string;
  delegatedToId?: string;
}

export const approvalsApi = {
  // Dashboard
  async getDashboardSummary(workspaceId: string): Promise<ApprovalDashboardSummary> {
    return apiClient<ApprovalDashboardSummary>(`/workspaces/${workspaceId}/approval-dashboard`);
  },

  // Workflows
  async listWorkflows(workspaceId: string, query?: { module?: string; status?: string }): Promise<ApprovalWorkflow[]> {
    const params = new URLSearchParams();
    if (query?.module) params.set('module', query.module);
    if (query?.status) params.set('status', query.status);
    const qs = params.toString();
    return apiClient<ApprovalWorkflow[]>(`/workspaces/${workspaceId}/approval-workflows${qs ? `?${qs}` : ''}`);
  },

  async getWorkflow(workflowId: string): Promise<ApprovalWorkflow> {
    return apiClient<ApprovalWorkflow>(`/approval-workflows/${workflowId}`);
  },

  async createWorkflow(workspaceId: string, data: CreateApprovalWorkflowDto): Promise<ApprovalWorkflow> {
    return apiClient<ApprovalWorkflow>(`/workspaces/${workspaceId}/approval-workflows`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async updateWorkflow(workflowId: string, data: Partial<CreateApprovalWorkflowDto>): Promise<ApprovalWorkflow> {
    return apiClient<ApprovalWorkflow>(`/approval-workflows/${workflowId}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },

  async duplicateWorkflow(workflowId: string): Promise<ApprovalWorkflow> {
    return apiClient<ApprovalWorkflow>(`/approval-workflows/${workflowId}/duplicate`, {
      method: 'POST',
    });
  },

  async activateWorkflow(workflowId: string): Promise<ApprovalWorkflow> {
    return apiClient<ApprovalWorkflow>(`/approval-workflows/${workflowId}/activate`, {
      method: 'POST',
    });
  },

  async deactivateWorkflow(workflowId: string): Promise<ApprovalWorkflow> {
    return apiClient<ApprovalWorkflow>(`/approval-workflows/${workflowId}/deactivate`, {
      method: 'POST',
    });
  },

  async archiveWorkflow(workflowId: string): Promise<ApprovalWorkflow> {
    return apiClient<ApprovalWorkflow>(`/approval-workflows/${workflowId}/archive`, {
      method: 'POST',
    });
  },

  async simulateWorkflow(workspaceId: string, data: any): Promise<any> {
    return apiClient<any>(`/workspaces/${workspaceId}/approval-workflows/simulate`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  // Requests
  async listRequests(
    workspaceId: string,
    query: {
      tab?: string;
      module?: string;
      status?: string;
      priority?: string;
      projectId?: string;
      departmentId?: string;
      search?: string;
      page?: number;
      limit?: number;
    } = {},
  ): Promise<{ items: ApprovalRequest[]; meta: { page: number; limit: number; total: number; totalPages: number } }> {
    const params = new URLSearchParams();
    if (query.tab) params.set('tab', query.tab);
    if (query.module) params.set('module', query.module);
    if (query.status) params.set('status', query.status);
    if (query.priority) params.set('priority', query.priority);
    if (query.projectId) params.set('projectId', query.projectId);
    if (query.departmentId) params.set('departmentId', query.departmentId);
    if (query.search) params.set('search', query.search);
    if (query.page) params.set('page', String(query.page));
    if (query.limit) params.set('limit', String(query.limit));
    const qs = params.toString();
    return apiClient<{ items: ApprovalRequest[]; meta: any }>(
      `/workspaces/${workspaceId}/approvals${qs ? `?${qs}` : ''}`,
    );
  },

  async getRequestDetails(requestId: string): Promise<ApprovalRequest> {
    return apiClient<ApprovalRequest>(`/approvals/${requestId}`);
  },

  async createRequest(workspaceId: string, data: CreateApprovalRequestDto): Promise<ApprovalRequest> {
    return apiClient<ApprovalRequest>(`/workspaces/${workspaceId}/approvals`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async submitDecision(requestId: string, data: SubmitApprovalDecisionDto): Promise<ApprovalRequest> {
    return apiClient<ApprovalRequest>(`/approvals/${requestId}/decisions`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async resubmitRequest(requestId: string, data: { notes?: string; evidenceDescription?: string; evidenceUrls?: string[] }): Promise<ApprovalRequest> {
    return apiClient<ApprovalRequest>(`/approvals/${requestId}/resubmit`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async withdrawRequest(requestId: string, reason?: string): Promise<ApprovalRequest> {
    return apiClient<ApprovalRequest>(`/approvals/${requestId}/withdraw`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  async cancelRequest(requestId: string, reason: string): Promise<ApprovalRequest> {
    return apiClient<ApprovalRequest>(`/approvals/${requestId}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  // Bulk Actions
  async bulkAction(
    workspaceId: string,
    data: { requestIds: string[]; action: 'APPROVE' | 'REJECT' | 'REASSIGN' | 'REMIND'; comment?: string; newApproverId?: string },
  ): Promise<{ successful: string[]; failed: Array<{ id: string; error: string }> }> {
    return apiClient<{ successful: string[]; failed: any[] }>(`/workspaces/${workspaceId}/approvals/bulk`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  // Comments
  async addComment(requestId: string, content: string, isInternalOnly: boolean = false): Promise<ApprovalComment> {
    return apiClient<ApprovalComment>(`/approvals/${requestId}/comments`, {
      method: 'POST',
      body: JSON.stringify({ content, isInternalOnly }),
    });
  },

  // Delegations
  async listDelegations(workspaceId: string): Promise<ApprovalDelegation[]> {
    return apiClient<ApprovalDelegation[]>(`/workspaces/${workspaceId}/approval-delegations`);
  },

  async createDelegation(workspaceId: string, data: { backupUserId: string; startDate: string; endDate: string; reason?: string }): Promise<ApprovalDelegation> {
    return apiClient<ApprovalDelegation>(`/workspaces/${workspaceId}/approval-delegations`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async revokeDelegation(delegationId: string): Promise<ApprovalDelegation> {
    return apiClient<ApprovalDelegation>(`/approval-delegations/${delegationId}`, {
      method: 'DELETE',
    });
  },

  // Settings
  async getSettings(workspaceId: string): Promise<ApprovalSettings> {
    return apiClient<ApprovalSettings>(`/workspaces/${workspaceId}/approval-settings`);
  },

  async updateSettings(workspaceId: string, data: Partial<ApprovalSettings>): Promise<ApprovalSettings> {
    return apiClient<ApprovalSettings>(`/workspaces/${workspaceId}/approval-settings`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },
};
