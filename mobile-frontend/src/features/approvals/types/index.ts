import {z} from 'zod';

const str = z.string();
const nstr = z.string().nullable().optional();
const nnum = z.number().nullable().optional();
const nbool = z.boolean().nullable().optional();

export const ApprovalDecisionEnum = z.enum(['APPROVE', 'REJECT', 'REQUEST_CHANGES']);
export type ApprovalDecisionType = z.infer<typeof ApprovalDecisionEnum>;

export const ApprovalTabEnum = z.enum([
  'AWAITING_MY_APPROVAL',
  'SUBMITTED_BY_ME',
  'CHANGES_REQUESTED',
  'APPROVED',
  'REJECTED',
  'HISTORY',
  'ALL',
]);
export type ApprovalTab = z.infer<typeof ApprovalTabEnum>;

export const ApprovalPersonSchema = z.object({
  id: str,
  displayName: nstr,
  avatarUrl: nstr,
});
export type ApprovalPerson = z.infer<typeof ApprovalPersonSchema>;

export const ApprovalNamedSchema = z.object({
  id: str,
  name: str,
  color: nstr,
  identifierPrefix: nstr,
});
export type ApprovalNamed = z.infer<typeof ApprovalNamedSchema>;

export const ApprovalLevelSummarySchema = z.object({
  id: str,
  name: str,
  levelNumber: nnum,
  dueAt: nstr,
  status: str,
  overdueAt: nstr,
});

export const ApprovalTaskRefSchema = z.object({
  id: str,
  taskKey: nstr,
  title: str,
  priority: nstr,
  dueDate: nstr,
  isArchived: nbool,
  status: ApprovalNamedSchema.nullable().optional(),
  project: ApprovalNamedSchema.nullable().optional(),
  department: ApprovalNamedSchema.nullable().optional(),
});

export const ApprovalInboxItemSchema = z.object({
  id: str,
  title: nstr,
  module: nstr,
  status: str,
  displayStatus: str,
  checkpoint: nstr,
  priority: nstr,
  currentStage: z.number().optional().default(1),
  totalStages: z.number().optional().default(1),
  submissionVersion: z.number().optional().default(1),
  requestedAt: str,
  dueAt: nstr,
  resolvedAt: nstr,
  escalatedAt: nstr,
  blockedAt: nstr,
  isOverdue: nbool,
  task: ApprovalTaskRefSchema.nullable().optional(),
  requester: ApprovalPersonSchema,
  workflow: ApprovalNamedSchema.extend({module: nstr}).nullable().optional(),
  department: ApprovalNamedSchema.nullable().optional(),
  project: ApprovalNamedSchema.nullable().optional(),
  currentApprovers: z.array(ApprovalPersonSchema).optional().default([]),
  currentLevels: z.array(ApprovalLevelSummarySchema).optional().default([]),
  canDecide: z.boolean().optional().default(false),
  myStageId: nstr,
  bulkAllowed: z.boolean().optional().default(false),
});
export type ApprovalInboxItem = z.infer<typeof ApprovalInboxItemSchema>;

export const ApprovalInboxResponseSchema = z.object({
  items: z.array(ApprovalInboxItemSchema),
  meta: z.object({
    page: z.number(),
    limit: z.number(),
    total: z.number(),
    totalPages: z.number(),
  }),
});
export type ApprovalInboxResponse = z.infer<typeof ApprovalInboxResponseSchema>;

export const ApprovalDashboardSchema = z.object({
  metrics: z.object({
    totalRequests: z.number(),
    pendingRequests: z.number(),
    awaitingMyApproval: z.number(),
    approvedRequests: z.number(),
    rejectedRequests: z.number(),
    changesRequested: z.number(),
    overdueApprovals: z.number(),
    escalated: z.number(),
    blocked: z.number(),
    approvedToday: z.number(),
    submittedByMe: z.number(),
    averageTurnaroundHours: z.number(),
  }),
  permissions: z
    .object({viewAll: nbool, viewDepartment: nbool, manage: nbool, reassign: nbool, override: nbool})
    .optional(),
});
export type ApprovalDashboard = z.infer<typeof ApprovalDashboardSchema>;

export const ApprovalSeatSchema = z.object({
  id: str,
  userId: str,
  user: ApprovalPersonSchema,
  status: str,
  source: str,
  sourceLabel: nstr,
  reason: nstr,
  originalName: nstr,
  respondedAt: nstr,
  assignedAt: str,
  isExternal: z.boolean().optional().default(false),
});
export type ApprovalSeat = z.infer<typeof ApprovalSeatSchema>;

export const ReviewChecklistItemSchema = z.object({
  id: str,
  label: str,
  required: z.boolean().optional(),
});

export const ApprovalLevelDetailSchema = z.object({
  nodeId: str,
  stageId: nstr,
  levelNumber: z.number(),
  name: str,
  mode: str,
  minApprovals: nnum,
  status: str,
  activatedAt: nstr,
  dueAt: nstr,
  completedAt: nstr,
  overdueAt: nstr,
  escalatedAt: nstr,
  carriedOver: z.boolean().optional().default(false),
  blockedReason: nstr,
  approvers: z.array(ApprovalSeatSchema).optional().default([]),
  expected: z.array(str).optional().default([]),
  reviewChecklist: z.array(ReviewChecklistItemSchema).optional().default([]),
  requireComment: z.boolean().optional().default(false),
  requireProof: z.boolean().optional().default(false),
  allowDelegation: z.boolean().optional().default(true),
  allowReassign: z.boolean().optional().default(true),
  allowEscalate: z.boolean().optional().default(true),
});
export type ApprovalLevelDetail = z.infer<typeof ApprovalLevelDetailSchema>;

export const ApprovalDecisionRecordSchema = z.object({
  id: str,
  stageId: nstr,
  decision: str,
  comment: nstr,
  rejectionReason: nstr,
  revisionInstructions: nstr,
  decidedAt: str,
  submissionVersion: z.number().optional().default(1),
  approver: ApprovalPersonSchema,
  isOverride: z.boolean().optional().default(false),
});

export const ApprovalCommentRecordSchema = z.object({
  id: str,
  content: str,
  createdAt: str,
  isInternalOnly: z.boolean().optional(),
  author: ApprovalPersonSchema,
});

export const ApprovalTimelineEntrySchema = z.object({
  id: str,
  at: str,
  action: str,
  text: str,
  actor: z
    .object({
      id: nstr,
      displayName: nstr,
    })
    .nullable()
    .optional(),
  notes: nstr,
  level: nnum,
  toState: nstr,
});

export const ApprovalActionsSchema = z.object({
  approve: z.boolean().optional().default(false),
  requestChanges: z.boolean().optional().default(false),
  reject: z.boolean().optional().default(false),
  requestProof: z.boolean().optional().default(false),
  comment: z.boolean().optional().default(false),
  delegate: z.boolean().optional().default(false),
  reassign: z.boolean().optional().default(false),
  escalate: z.boolean().optional().default(false),
  override: z.boolean().optional().default(false),
  cancel: z.boolean().optional().default(false),
  retryBlocked: z.boolean().optional().default(false),
  retryActions: z.boolean().optional().default(false),
  withdraw: z.boolean().optional().default(false),
  resubmit: z.boolean().optional().default(false),
  stageId: nstr,
});

export const ApprovalAttachmentSchema = z.object({
  id: str,
  originalFileName: nstr,
  fileName: nstr,
  mimeType: nstr,
  sizeBytes: nnum,
  url: nstr,
});

export const ApprovalDetailsSchema = z.object({
  id: str,
  workspaceId: str,
  title: nstr,
  notes: nstr,
  module: nstr,
  entityType: nstr,
  entityId: nstr,
  taskId: nstr,
  projectId: nstr,
  departmentId: nstr,
  priority: nstr,
  status: str,
  displayStatus: str,
  checkpoint: nstr,
  currentStage: z.number().optional().default(1),
  totalStages: z.number().optional().default(1),
  submissionVersion: z.number().optional().default(1),
  requestedAt: str,
  dueAt: nstr,
  startedAt: nstr,
  resolvedAt: nstr,
  finalizedAt: nstr,
  escalatedAt: nstr,
  blockedAt: nstr,
  blockedReason: nstr,
  rejectionReason: nstr,
  revisionNotes: nstr,
  cancelledReason: nstr,
  changeKind: nstr,
  requester: ApprovalPersonSchema,
  rule: z
    .object({
      name: str,
      workflowId: nstr,
      version: nnum,
    })
    .nullable()
    .optional(),
  task: ApprovalTaskRefSchema.extend({
    description: nstr,
    attachments: z.array(ApprovalAttachmentSchema).optional().default([]),
    creator: ApprovalPersonSchema.nullable().optional(),
    assignments: z.array(z.object({userId: str, user: ApprovalPersonSchema.nullable().optional()})).optional().default([]),
    checklists: z.array(z.object({items: z.array(z.object({id: str, title: str, isCompleted: nbool})).optional().default([])})).optional().default([]),
    customValues: z.array(z.object({id: str, value: z.unknown().optional(), customField: z.object({name: str, fieldType: nstr})})).optional().default([]),
    proofSubmissions: z
      .array(z.object({id: str, version: nnum, notes: nstr, externalUrl: nstr, submittedBy: ApprovalPersonSchema.nullable().optional()}))
      .optional()
      .default([]),
  })
    .nullable()
    .optional(),
  levels: z.array(ApprovalLevelDetailSchema).optional().default([]),
  workflowStages: z.array(ApprovalLevelDetailSchema).optional().default([]),
  currentStageDefinition: ApprovalLevelDetailSchema.nullable().optional(),
  decisions: z.array(ApprovalDecisionRecordSchema).optional().default([]),
  comments: z.array(ApprovalCommentRecordSchema).optional().default([]),
  timeline: z.array(ApprovalTimelineEntrySchema).optional().default([]),
  actions: ApprovalActionsSchema,
  /** The step the server holds until approval (approval-gate.service.ts guard()). Shape depends on `type`. */
  pendingChange: z.unknown().optional(),
  submissions: z
    .array(
      z.object({
        id: str,
        version: z.number(),
        notes: nstr,
        description: nstr,
        submittedAt: nstr,
        createdAt: nstr,
        submittedBy: ApprovalPersonSchema.nullable().optional(),
        changed: z.array(str).optional().default([]),
      }),
    )
    .optional()
    .default([]),
});
export type ApprovalDetails = z.infer<typeof ApprovalDetailsSchema>;

export const TaskApprovalSummarySchema = z.object({
  enabled: z.boolean(),
  required: z.boolean(),
  satisfied: z.boolean(),
  approvalStatus: nstr,
  request: z
    .object({
      id: str,
      status: str,
      displayStatus: str,
      dueAt: nstr,
      ruleName: nstr,
    })
    .nullable()
    .optional(),
});
export type TaskApprovalSummary = z.infer<typeof TaskApprovalSummarySchema>;

export const ApprovalAckSchema = z.object({
  id: nstr,
  status: nstr,
  displayStatus: nstr,
}).passthrough();
