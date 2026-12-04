import {z} from 'zod';

const str = z.string();
const nstr = z.string().nullable().optional();
const nnum = z.number().nullable().optional();

export const IdeaVisibilityEnum = z.enum(['PRIVATE', 'WORKSPACE', 'DEPARTMENTS']);
export type IdeaVisibility = z.infer<typeof IdeaVisibilityEnum>;

export const IdeaPriorityEnum = z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']);
export type IdeaPriority = z.infer<typeof IdeaPriorityEnum>;

export const IdeaSpaceFilterEnum = z.enum(['ALL', 'SKETCHPAD', 'OPEN', 'TEAM']);
export type IdeaSpaceFilter = z.infer<typeof IdeaSpaceFilterEnum>;

export const IdeaScopeFilterEnum = z.enum(['all', 'mine', 'trending', 'archived', 'rejected']);
export type IdeaScopeFilter = z.infer<typeof IdeaScopeFilterEnum>;

export const IdeaPersonSchema = z.object({
  id: str,
  displayName: nstr,
  avatarUrl: nstr,
});

export const IdeaNamedSchema = z.object({
  id: str,
  name: str,
  color: nstr,
});

export const IdeaCapabilitiesSchema = z.object({
  edit: z.boolean().default(false),
  share: z.boolean().default(false),
  move: z.boolean().default(false),
  archive: z.boolean().default(false),
  delete: z.boolean().default(false),
  vote: z.boolean().default(false),
  comment: z.boolean().default(false),
  suggest: z.boolean().default(false),
  submitReview: z.boolean().default(false),
  review: z.boolean().default(false),
  assignReviewer: z.boolean().default(false),
  promote: z.boolean().default(false),
  schedule: z.boolean().default(false),
});

export const IdeaLinkedTaskSchema = z.object({
  id: str,
  taskKey: nstr,
  progress: z.number().optional().default(0),
  statusName: nstr,
  statusColor: nstr,
  completed: z.boolean().optional().default(false),
  removed: z.boolean().optional().default(false),
  title: nstr,
});

export const IdeaItemSchema = z.object({
  id: str,
  workspaceId: nstr,
  title: str,
  description: nstr,
  excerpt: str.optional().default(''),
  category: str.optional().default('GENERAL'),
  priority: IdeaPriorityEnum.optional().default('MEDIUM'),
  tags: z.array(str).optional().default([]),
  visibility: IdeaVisibilityEnum.optional().default('PRIVATE'),
  stageId: nstr,
  position: z.number().optional().default(0),
  author: IdeaPersonSchema.nullable().optional(),
  authorId: str,
  assignee: IdeaPersonSchema.nullable().optional(),
  assigneeId: nstr,
  reviewer: IdeaPersonSchema.nullable().optional(),
  reviewerId: nstr,
  department: IdeaNamedSchema.nullable().optional(),
  departmentId: nstr,
  sharedDepartments: z.array(IdeaNamedSchema).optional().default([]),
  project: IdeaNamedSchema.nullable().optional(),
  projectId: nstr,
  requiresApproval: z.boolean().optional().default(false),
  reviewStatus: z
    .enum(['NONE', 'PENDING', 'CHANGES_REQUESTED', 'APPROVED', 'REJECTED'])
    .optional()
    .default('NONE'),
  conversionMode: z
    .enum(['MANUAL', 'AFTER_DAYS', 'AT_DATETIME', 'AFTER_APPROVAL'])
    .optional()
    .default('MANUAL'),
  conversionState: z
    .enum([
      'NONE',
      'SCHEDULED',
      'WAITING_APPROVAL',
      'PROCESSING',
      'SUCCEEDED',
      'BLOCKED',
      'FAILED',
      'CANCELLED',
    ])
    .optional()
    .default('NONE'),
  conversionError: nstr,
  convertedAt: nstr,
  linkedTaskId: nstr,
  linkedTask: IdeaLinkedTaskSchema.nullable().optional(),
  voteCount: z.number().optional().default(0),
  commentCount: z.number().optional().default(0),
  suggestionCount: z.number().optional().default(0),
  attachmentCount: z.number().optional().default(0),
  voted: z.boolean().optional().default(false),
  following: z.boolean().optional().default(false),
  archivedAt: nstr,
  createdAt: str,
  updatedAt: nstr,
  lastActivityAt: str.optional(),
  capabilities: IdeaCapabilitiesSchema.optional(),
});
export type IdeaItem = z.infer<typeof IdeaItemSchema>;

export const IdeaListResponseSchema = z.object({
  items: z.array(IdeaItemSchema),
  meta: z.object({
    page: z.number(),
    limit: z.number(),
    total: z.number(),
    totalPages: z.number(),
  }),
});

export const IdeaStageSchema = z.object({
  id: str,
  kind: str,
  name: str,
  color: str,
  description: nstr,
  position: z.number(),
});

export const IdeaMetaSchema = z.object({
  stages: z.array(IdeaStageSchema).default([]),
  categories: z.array(str).default(['GENERAL']),
  tags: z.array(str).default([]),
  departments: z.array(IdeaNamedSchema.extend({canShare: z.boolean().optional().default(false)})).default([]),
  reactions: z.array(str).default([]),
  permissions: z.record(z.boolean()).default({}),
  members: z
    .array(
      z.object({
        id: str,
        displayName: nstr,
        avatarUrl: nstr,
        canReview: z.boolean().optional().default(false),
      }),
    )
    .default([]),
});
export type IdeaMeta = z.infer<typeof IdeaMetaSchema>;

const commentShape = {
  id: str,
  parentId: nstr,
  kind: z.enum(['COMMENT', 'SUGGESTION']).default('COMMENT'),
  suggestionStatus: nstr,
  body: str,
  removed: z.boolean().optional().default(false),
  edited: z.boolean().optional().default(false),
  createdAt: str,
  author: IdeaPersonSchema.nullable().optional(),
  reactions: z.array(z.object({emoji: str, count: z.number(), mine: z.boolean()})).optional().default([]),
  canEdit: z.boolean().optional().default(false),
  canDelete: z.boolean().optional().default(false),
  canResolve: z.boolean().optional().default(false),
};
export const IdeaCommentSchema = z.object({...commentShape, replies: z.array(z.object(commentShape)).optional().default([])});
export type IdeaComment = z.infer<typeof IdeaCommentSchema>;
export type IdeaReply = Omit<IdeaComment, 'replies'>;

export const IdeaCommentsResponseSchema = z.object({
  items: z.array(IdeaCommentSchema),
  meta: z.object({
    page: z.number(),
    total: z.number(),
    totalPages: z.number(),
  }),
});

export const IdeaAttachmentSchema = z.object({
  id: str,
  originalFileName: str,
  mimeType: nstr,
  sizeBytes: nnum,
  createdAt: nstr,
});
export type IdeaAttachment = z.infer<typeof IdeaAttachmentSchema>;

export const IdeaPrefillSchema = z.object({
  task: z.object({
    title: str,
    description: nstr,
    priority: nstr,
    projectId: nstr,
    departmentId: nstr,
    assigneeIds: z.array(str).optional().default([]),
  }),
  requiresShareConfirmation: z.boolean().optional().default(false),
  approvalSatisfied: z.boolean().optional().default(true),
});
export type IdeaPrefill = z.infer<typeof IdeaPrefillSchema>;

export const IdeaConvertResponseSchema = z.object({
  taskId: str,
}).passthrough();

export const IdeaAiContextSchema = z.object({
  available: z.boolean(),
  reason: nstr,
  categories: z.array(str).default(['GENERAL']),
  limits: z
    .object({
      maxInputChars: z.number().default(12000),
      maxAudioBytes: z.number().default(25 * 1024 * 1024),
      maxAudioSeconds: z.number().default(900),
    })
    .default({
      maxInputChars: 12000,
      maxAudioBytes: 25 * 1024 * 1024,
      maxAudioSeconds: 900,
    }),
});
export type IdeaAiContext = z.infer<typeof IdeaAiContextSchema>;

export const IdeaAiStructureResponseSchema = z.object({
  idea: z.object({
    title: str,
    summary: str.optional().default(''),
    objective: str.optional().default(''),
    expectedBenefits: z.array(str).optional().default([]),
    category: str.optional().default('GENERAL'),
    implementationApproach: str.optional().default(''),
    estimatedEffort: z
      .object({
        level: str,
        label: str.optional().default(''),
        rationale: str.optional().default(''),
      })
      .optional(),
    risks: z.array(str).optional().default([]),
    nextSteps: z.array(str).optional().default([]),
    priority: IdeaPriorityEnum.optional().default('MEDIUM'),
    tags: z.array(str).optional().default([]),
    openQuestions: z.array(str).optional().default([]),
  }),
  description: str,
});
export type IdeaAiStructureResponse = z.infer<typeof IdeaAiStructureResponseSchema>;

export const IdeaAiActionEnum = z.enum([
  'improve',
  'expand',
  'summarize',
  'alternatives',
  'feasibility',
  'action_plan',
]);
export type IdeaAiAction = z.infer<typeof IdeaAiActionEnum>;

export const IdeaAiActionResponseSchema = z.object({
  action: IdeaAiActionEnum,
  result: z.record(z.unknown()),
  source: z
    .object({
      ideaId: str,
      updatedAt: str,
    })
    .nullable()
    .optional(),
  canApply: z.boolean().optional().default(false),
});
export type IdeaAiActionResponse = z.infer<typeof IdeaAiActionResponseSchema>;

export const IdeaAiDiscussionSummarySchema = z.object({
  counts: z.object({
    votes: z.number(),
    comments: z.number(),
    participants: z.number(),
  }),
  summary: z
    .object({
      summary: str,
      sentiment: str,
      themes: z.array(z.object({text: str, commentIds: z.array(str)})).optional().default([]),
      concerns: z.array(z.object({text: str, commentIds: z.array(str)})).optional().default([]),
      openQuestions: z.array(z.object({text: str, commentIds: z.array(str)})).optional().default([]),
    })
    .nullable(),
  insufficient: z.boolean().optional().default(false),
});

export const IdeaAiSimilarSchema = z.object({
  items: z
    .array(
      z.object({
        id: str,
        title: str,
        score: z.number(),
        relation: nstr,
        reason: nstr,
      }),
    )
    .optional()
    .default([]),
});

export const IdeaAiTaskPlanSchema = z.object({
  instruction: str,
  requiresShareConfirmation: z.boolean().optional().default(false),
  projectId: nstr,
});
export type IdeaAiTaskPlan = z.infer<typeof IdeaAiTaskPlanSchema>;

export const WorkspaceProjectOptionSchema = z.object({
  id: str,
  name: str,
  color: nstr,
});
export type WorkspaceProjectOption = z.infer<typeof WorkspaceProjectOptionSchema>;

export const IdeaHistorySchema = z.array(
  z.object({id: str, action: str, status: nstr, comment: nstr, createdAt: str, actor: IdeaPersonSchema.nullable().optional()}),
);
export const IdeaActivitySchema = z.array(z.object({id: str, action: str, createdAt: str, actor: IdeaPersonSchema.nullable().optional()}));
export const IdeaVotersSchema = z.array(z.object({id: nstr, displayName: nstr, avatarUrl: nstr}));
