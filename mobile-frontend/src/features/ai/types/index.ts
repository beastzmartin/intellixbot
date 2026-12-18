import {z} from 'zod';

const str = z.string();
const nstr = z.string().nullable().optional();
const nnum = z.number().nullable().optional();

export const DraftPriorityEnum = z.enum(['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE']);
export type DraftPriority = z.infer<typeof DraftPriorityEnum>;

export const RecurrenceTypeEnum = z.enum(['DAILY', 'WEEKDAYS', 'WEEKLY', 'MONTHLY', 'YEARLY']);
export type DraftRecurrenceType = z.infer<typeof RecurrenceTypeEnum>;

export const DraftSectionEnum = z.enum([
  'title',
  'description',
  'details',
  'people',
  'schedule',
  'checklist',
  'subtasks',
  'tags',
  'customFields',
]);
export type DraftSection = z.infer<typeof DraftSectionEnum>;

export const AssistActionEnum = z.enum([
  'improve',
  'expand',
  'shorten',
  'fix_grammar',
  'translate',
  'checklist',
  'subtasks',
]);
export type AssistAction = z.infer<typeof AssistActionEnum>;

export const DraftWarningSchema = z.object({
  field: str.optional().default(''),
  code: str.optional().default(''),
  message: str.optional().default(''),
  severity: z.enum(['error', 'warning', 'info']).optional().default('warning'),
});
export type DraftWarning = z.infer<typeof DraftWarningSchema>;

export const DraftRecurrenceSchema = z.object({
  type: RecurrenceTypeEnum,
  interval: z.number(),
  daysOfWeek: z.array(str).default([]),
  dayOfMonth: nnum,
  endDate: nstr,
  count: nnum,
});

export const DraftSubtaskSchema = z.object({
  title: str,
  assigneeId: nstr,
  dueDate: nstr,
  priority: DraftPriorityEnum.default('MEDIUM'),
});

export const DraftFieldValueSchema = z.object({
  customFieldId: str,
  value: str,
});

/**
 * Completion requirements the AI read from the instruction (server `DraftProof`). Kept so they survive the
 * round trip back to POST …/tasks/ai/create; before this field existed the schema stripped them.
 */
export const DraftProofSchema = z.object({
  photo: z.boolean().default(false),
  beforeAfter: z.boolean().default(false),
  location: z.boolean().default(false),
  signature: z.boolean().default(false),
  note: z.boolean().default(false),
  approval: z.boolean().default(false),
});
export type DraftProof = z.infer<typeof DraftProofSchema>;

export const TaskDraftSchema = z.object({
  ref: str,
  title: str,
  description: str.default(''),
  objectives: z.array(str).default([]),
  deliverables: z.array(str).default([]),
  acceptanceCriteria: z.array(str).default([]),
  assigneeIds: z.array(str).default([]),
  projectId: nstr,
  departmentId: nstr,
  priority: DraftPriorityEnum.default('MEDIUM'),
  taskType: str.default('TASK'),
  startDate: nstr,
  dueDate: nstr,
  dueTime: nstr,
  estimatedMinutes: nnum,
  labelIds: z.array(str).default([]),
  newTags: z.array(str).default([]),
  checklist: z.array(str).default([]),
  subtasks: z.array(DraftSubtaskSchema).default([]),
  dependsOn: z.array(str).default([]),
  recurrence: DraftRecurrenceSchema.nullable().optional(),
  customFieldValues: z.array(DraftFieldValueSchema).default([]),
  proof: DraftProofSchema.nullable().optional(),
  warnings: z.array(DraftWarningSchema).optional().default([]),
});
export type TaskDraft = z.infer<typeof TaskDraftSchema>;

export const AiTaskContextSchema = z.object({
  available: z.boolean(),
  reason: nstr,
  timezone: str.default('UTC'),
  today: str.optional().default(''),
  defaultDueTime: str.default('19:00'),
  capabilities: z
    .object({
      canAssign: z.boolean().default(false),
      canCreateLabels: z.boolean().default(false),
    })
    .default({canAssign: false, canCreateLabels: false}),
  limits: z
    .object({
      maxTasks: z.number().default(10),
      maxInputChars: z.number().default(20000),
      maxAudioBytes: z.number().default(25 * 1024 * 1024),
      maxAudioSeconds: z.number().default(900),
    })
    .default({
      maxTasks: 10,
      maxInputChars: 20000,
      maxAudioBytes: 25 * 1024 * 1024,
      maxAudioSeconds: 900,
    }),
  members: z
    .array(
      z.object({
        id: str,
        name: str,
        detail: nstr,
        isSelf: z.boolean().optional().default(false),
      }),
    )
    .default([]),
  projects: z.array(z.object({id: str, name: str})).default([]),
  departments: z.array(z.object({id: str, name: str})).default([]),
  labels: z.array(z.object({id: str, name: str})).default([]),
  customFields: z
    .array(
      z.object({
        id: str,
        name: str,
        fieldType: str,
        isRequired: z.boolean().optional().default(false),
        options: z.array(z.object({key: str, label: str})).optional().default([]),
      }),
    )
    .default([]),
  priorities: z.array(DraftPriorityEnum).optional().default(['URGENT', 'HIGH', 'MEDIUM', 'LOW']),
  taskTypes: z.array(str).optional().default(['TASK']),
  recurrenceTypes: z.array(RecurrenceTypeEnum).optional().default([]),
  weekdays: z.array(str).optional().default([]),
});
export type AiTaskContext = z.infer<typeof AiTaskContextSchema>;

export const AiPublicMetaSchema = z.object({
  requestId: str.optional().default(''),
  model: str.optional().default(''),
  cached: z.boolean().optional().default(false),
  fallbackUsed: z.boolean().optional().default(false),
  latencyMs: z.number().optional().default(0),
  inputLanguage: nstr,
});
export type AiPublicMeta = z.infer<typeof AiPublicMetaSchema>;

export const TranscribeResultSchema = z.object({
  text: str,
  language: nstr,
  durationSeconds: nnum,
  meta: AiPublicMetaSchema.optional(),
});
export type TranscribeResult = z.infer<typeof TranscribeResultSchema>;

export const DraftsResponseSchema = z.object({
  drafts: z.array(TaskDraftSchema),
  warnings: z.array(DraftWarningSchema).optional().default([]),
  meta: AiPublicMetaSchema.optional(),
});

export const RegenerateResponseSchema = z.object({
  draft: TaskDraftSchema,
  warnings: z.array(DraftWarningSchema).optional().default([]),
  meta: AiPublicMetaSchema.optional(),
});

export const ValidateDraftsResponseSchema = z.object({
  drafts: z.array(TaskDraftSchema),
  ready: z.boolean(),
});

export const AssistResponseSchema = z.object({
  text: str.optional(),
  items: z.array(str).optional(),
  subtasks: z
    .array(z.object({title: str, priority: DraftPriorityEnum.default('MEDIUM')}))
    .optional(),
  meta: AiPublicMetaSchema.optional(),
});

export const CreateTasksResultSchema = z.object({
  created: z.array(
    z.object({
      ref: str,
      taskId: str,
      title: str,
      approvalStatus: nstr,
      deduplicated: z.boolean().optional().default(false),
    }),
  ),
  failed: z.array(
    z.object({
      ref: str,
      code: str,
      message: str,
    }),
  ),
  createdCount: z.number(),
});
export type CreateTasksResult = z.infer<typeof CreateTasksResultSchema>;

export const WorkspaceAiOverviewSchema = z.object({
  enabled: z.boolean().optional(),
  available: z.boolean().optional(),
  reason: nstr,
  rights: z
    .object({
      canUse: z.boolean().optional(),
      canRead: z.boolean().optional(),
      canManage: z.boolean().optional(),
    })
    .optional(),
  /** Platform input limits (ai-admin.service.ts workspaceOverview()). */
  limits: z
    .object({maxInputChars: nnum, maxAudioBytes: nnum, maxAudioSeconds: nnum})
    .nullable()
    .optional(),
  rewriteModes: z.array(str).optional(),
  summaryLengths: z.array(str).optional(),
});
export type WorkspaceAiOverview = z.infer<typeof WorkspaceAiOverviewSchema>;

export const AiTextResultSchema = z.object({
  text: str.optional(),
  summary: str.optional(),
  keyPoints: z.array(str).optional(),
  translation: str.optional(),
  sourceLanguage: nstr,
  targetLanguage: nstr,
  meta: AiPublicMetaSchema.optional(),
});
export type AiTextResult = z.infer<typeof AiTextResultSchema>;

/**
 * GET /workspaces/{id}/ai/billing (ai-billing.service.ts workspaceOverview()). Nested exactly as the server
 * sends it; every figure is the server's (no local pricing). Unknown fields are ignored.
 */
const AiBillingLimitSchema = z.object({
  id: str,
  name: nstr,
  metric: str,
  period: nstr,
  featureRule: nstr,
  enforcement: nstr,
  limit: nnum,
  used: nnum,
  remaining: nnum,
  percent: nnum,
  resetsAt: nstr,
});
export type AiBillingLimit = z.infer<typeof AiBillingLimitSchema>;

const AiFeatureStateSchema = z.object({key: str, label: str, available: z.boolean(), reason: nstr});
export type AiFeatureState = z.infer<typeof AiFeatureStateSchema>;

export const WorkspaceAiBillingSchema = z.object({
  plan: z.object({code: nstr, name: nstr}).nullable().optional(),
  billing: z
    .object({
      mode: nstr,
      modeLabel: nstr,
      unlimited: z.boolean().nullable().optional(),
      monthlyIncludedUsd: nnum,
      trialExpiresAt: nstr,
    })
    .nullable()
    .optional(),
  credits: z
    .object({
      balanceUsd: nnum,
      balanceInr: nnum,
      includedUsd: nnum,
      trialUsd: nnum,
      purchasedUsd: nnum,
      lowBalanceUsd: nnum,
    })
    .nullable()
    .optional(),
  thisMonth: z
    .object({
      requests: nnum,
      succeeded: nnum,
      failed: nnum,
      inputTokens: nnum,
      outputTokens: nnum,
      audioMinutes: nnum,
      chargedUsd: nnum,
      chargedInr: nnum,
    })
    .nullable()
    .optional(),
  limits: z.array(AiBillingLimitSchema).optional(),
  requestsRemaining: nnum,
  voice: z.object({usedMinutes: nnum, remainingMinutes: nnum}).nullable().optional(),
  nextResetAt: nstr,
  features: z.array(z.object({key: str, label: str, features: z.array(AiFeatureStateSchema)})).optional(),
  pendingRequests: nnum,
});
export type WorkspaceAiBilling = z.infer<typeof WorkspaceAiBillingSchema>;

/** POST /workspaces/{id}/ai/ask (ai-assistant.service.ts ask()). `advisory` is always true on the server. */
export const AskResultSchema = z.object({
  answer: str,
  advisory: z.boolean().optional().default(true),
  lookups: z.array(z.object({name: str, status: str})).optional().default([]),
  meta: z
    .object({
      requestId: str.optional(),
      model: nstr,
      fallbackUsed: z.boolean().optional(),
      latencyMs: nnum,
    })
    .optional(),
});
export type AskResult = z.infer<typeof AskResultSchema>;
