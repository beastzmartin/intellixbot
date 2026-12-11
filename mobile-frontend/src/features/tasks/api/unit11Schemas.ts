/**
 * Runtime schemas for repo unit 11 (recurrence, reminders, completion proof,
 * location, templates, checklist extensions). The contract declares no
 * response bodies here; each shape mirrors the backend source named beside it.
 * Parsing strips unknown fields: storage keys of proof files, exact captured
 * coordinates and target coordinates never reach app state or caches.
 */

import {z} from 'zod';

import {ChecklistItemSchema, UserRefSchema} from './schemas';

const str = z.string();
const nstr = z.string().nullable().optional();
const nnum = z.number().nullable().optional();
const nbool = z.boolean().nullable().optional();

// ---------------------------------------------------------------- recurrence

/** prisma RecurrenceRule (tasks.service.ts getTaskRecurrence → row or null). Only ONE next date is exposed. */
export const RecurrenceRuleSchema = z.object({
  id: str,
  sourceTaskId: str,
  recurrenceType: str,
  frequency: z.number(),
  intervalDays: nnum,
  daysOfWeek: nstr,
  dayOfMonth: nnum,
  monthDayPolicy: nstr,
  endMode: str,
  timezone: str,
  startsAt: str,
  endsAt: nstr,
  maxOccurrences: nnum,
  occurrenceCount: nnum,
  nextOccurrenceAt: nstr,
  lastOccurrenceAt: nstr,
  behavior: str,
  status: str,
  skipMissedOccurrences: nbool,
});
export type RecurrenceRule = z.infer<typeof RecurrenceRuleSchema>;
export const MaybeRecurrenceSchema = z.union([RecurrenceRuleSchema, z.null()]).or(
  // An empty body (204 / {}) also means "no rule".
  z.object({}).strict().transform(() => null),
);

/** POST /tasks/{id}/recurrence/next creates the next occurrence (a task). Identity only. */
export const CreatedOccurrenceSchema = z.object({id: str, title: nstr, dueDate: nstr});

// ---------------------------------------------------------------- reminders

/** prisma TaskReminder (task-reminders.service.ts listRemindersWithLogsForTask). */
export const TaskReminderSchema = z.object({
  id: str,
  reminderType: str,
  scheduledAt: str,
  offsetMinutes: z.number(),
  channels: str, // comma-separated
  timezone: nstr,
  status: str, // PENDING, PROCESSED, FAILED, CANCELLED
  isOverdueReminder: nbool,
  userId: str,
  user: z.object({id: str, displayName: nstr}).nullable().optional(),
});
export type TaskReminder = z.infer<typeof TaskReminderSchema>;

/** prisma ReminderDeliveryLog (latest 50, newest first). `metadata` and `errorMessage` stay on the server. */
export const ReminderDeliveryLogSchema = z.object({
  id: str,
  reminderId: str,
  channel: str,
  status: str, // SENT, FAILED, SKIPPED, BLOCKED
  attempt: nnum,
  deliveredAt: nstr,
  createdAt: str,
});
export type ReminderDeliveryLog = z.infer<typeof ReminderDeliveryLogSchema>;

export const RemindersWithLogsSchema = z.object({
  reminders: z.array(TaskReminderSchema),
  deliveryLogs: z.array(ReminderDeliveryLogSchema),
});
export type RemindersWithLogs = z.infer<typeof RemindersWithLogsSchema>;
export const ReminderLogsSchema = z.array(ReminderDeliveryLogSchema);

// ---------------------------------------------------------------- completion readiness & proof

/** task-completion-engine.service.ts CompletionBlocker. Codes/categories kept as text: a new one must still parse. */
export const CompletionBlockerSchema = z.object({
  code: str,
  category: str,
  title: str,
  message: str,
  nextAction: str,
  metadata: z.record(z.unknown()).nullable().optional(),
});
export type CompletionBlocker = z.infer<typeof CompletionBlockerSchema>;

/**
 * The task's evidence rules v2 (backend tasks/domain/evidence-rules.ts), as readiness reports them. What to
 * capture, never captured values. The site's geofence coordinates are dropped here: only whether a geofence
 * applies and its radius reach the app.
 */
export const EvidenceRulesSchema = z.object({
  location: z
    .object({
      required: z.boolean(),
      geofence: z.object({radiusMeters: z.number()}).passthrough().nullable().optional(),
      maxAccuracyMeters: nnum,
    })
    .transform(l => ({required: l.required, geofenceRadiusMeters: l.geofence?.radiusMeters ?? null, maxAccuracyMeters: l.maxAccuracyMeters ?? null}))
    .nullable()
    .optional(),
  photoSlots: z
    .array(z.object({key: str, label: str, required: z.boolean(), minCount: z.number(), liveCaptureOnly: z.boolean(), selfie: z.boolean().optional()}))
    .optional()
    .default([]),
  signature: z.object({required: z.boolean(), label: str}).nullable().optional(),
  formFields: z
    .array(
      z.object({
        key: str,
        label: str,
        type: z.enum(['text', 'number', 'boolean', 'select', 'date']),
        required: z.boolean(),
        options: z.array(str).optional(),
        min: z.number().optional(),
        max: z.number().optional(),
      }),
    )
    .optional()
    .default([]),
  maxCaptureAgeMinutes: nnum,
  requireApproval: z.boolean().optional().default(false),
});
export type EvidenceRulesView = z.infer<typeof EvidenceRulesSchema>;

export const CompletionReadinessSchema = z.object({
  taskId: str,
  canComplete: z.boolean(),
  canSubmitForApproval: z.boolean(),
  requiresApprovalFlow: z.boolean(),
  actionRequired: str, // COMPLETE | SUBMIT_FOR_APPROVAL | BLOCKED | ALREADY_DONE
  blockers: z.array(CompletionBlockerSchema),
  summary: z.object({
    checklistsRemaining: z.number(),
    checklistApprovalsPending: z.number(),
    blockingDependencies: z.number(),
    locationVerified: z.boolean(),
    proofSatisfied: z.boolean(),
    missingCustomFields: z.number(),
    approvalStatus: str,
    clientApprovalStatus: str,
  }),
  // Completion Engine 2.0 contract (additive: older servers omit it)
  completionCycle: z.number().optional(),
  isCompleted: z.boolean().optional(),
  readiness: z.object({state: str, totalRequirements: z.number(), satisfiedRequirements: z.number()}).optional(),
  requirements: z.array(z.object({key: str, status: str})).optional(),
  proof: z
    .object({
      required: z.boolean(),
      verificationMode: str,
      status: str,
      version: z.number().nullable(),
      evidenceRules: EvidenceRulesSchema.nullable().optional(),
    })
    .optional(),
  approval: z.object({required: z.boolean(), status: str}).optional(),
  nextAction: z.object({type: str, allowed: z.boolean()}).optional(),
});
export type CompletionReadiness = z.infer<typeof CompletionReadinessSchema>;

/** Proof attachment descriptor as stored (`storageKey` stripped). */
export const ProofAttachmentSchema = z.object({
  attachmentId: nstr,
  originalFileName: nstr,
  fileName: nstr,
  mimeType: str,
  sizeBytes: nnum,
  mediaType: nstr,
});
export type ProofAttachment = z.infer<typeof ProofAttachmentSchema>;

/** prisma TaskCompletionProof (+ submittedBy / reviewedBy, attachments parsed), newest version first. */
export const CompletionProofSchema = z.object({
  id: str,
  version: z.number(),
  proofType: str,
  notes: nstr,
  externalUrl: nstr,
  attachments: z.array(ProofAttachmentSchema).optional(),
  submittedById: str,
  submittedBy: UserRefSchema.nullable().optional(),
  submittedAt: str,
  status: str, // SUBMITTED, APPROVED, CHANGES_REQUESTED, REJECTED, SUPERSEDED
  reviewedBy: UserRefSchema.nullable().optional(),
  reviewedAt: nstr,
  reviewComment: nstr,
  rejectionReason: nstr,
});
export type CompletionProof = z.infer<typeof CompletionProofSchema>;
export const CompletionProofsSchema = z.array(CompletionProofSchema);

/** Proof submit / review answers: only identity and status are trusted; the app re-reads readiness. */
export const ProofWriteSchema = z.object({id: nstr, status: nstr}).passthrough().transform(v => ({id: v.id ?? null, status: v.status ?? null}));

// ---------------------------------------------------------------- location

/**
 * prisma TaskLocationVerification. Captured and target coordinates are dropped:
 * the app shows status, distance and accuracy only.
 */
export const LocationVerificationSchema = z.object({
  id: str,
  userId: str,
  status: str, // VERIFIED, OUTSIDE_RADIUS, LOW_ACCURACY, PERMISSION_DENIED, FAILED, EXCEPTION_REQUESTED, EXCEPTION_APPROVED, EXCEPTION_REJECTED
  allowedRadiusMeters: nnum,
  accuracyMeters: nnum,
  distanceMeters: nnum,
  capturedAt: nstr,
  readingAgeSeconds: nnum,
  exceptionReason: nstr,
  exceptionReviewedAt: nstr,
  exceptionReviewNote: nstr,
  createdAt: str,
  message: nstr,
  phase: z.enum(['CHECK_IN', 'CHECK_OUT', 'CHECKPOINT']).nullable().optional(),
  checkpointId: nstr,
  deviceSource: nstr,
  queuedOffline: nbool,
  riskFlags: z.array(z.string()).nullable().optional(),
  /** Set when the viewer may not see another person's accuracy/distance. */
  coordinatesRestricted: nbool,
  user: z.object({id: str, displayName: nstr}).nullable().optional(),
});
export type LocationVerification = z.infer<typeof LocationVerificationSchema>;

/** Site or checkpoint of a task (the task's own copy). */
const LocationSiteSchema = z.object({
  id: nstr,
  name: nstr,
  address: nstr,
  latitude: z.number(),
  longitude: z.number(),
  radiusMeters: z.number(),
  required: nbool,
});
export type LocationSite = z.infer<typeof LocationSiteSchema>;

/** GET /tasks/{id}/location (task-location.service.ts getState). */
export const LocationStateSchema = z.object({
  taskId: str,
  policy: z.object({
    mode: z.enum(['NONE', 'INFORMATIONAL', 'START', 'COMPLETION', 'START_AND_COMPLETION']),
    site: LocationSiteSchema.nullable(),
    checkpoints: z.array(LocationSiteSchema),
    maxAccuracyMeters: z.number(),
    maxReadingAgeSeconds: z.number(),
    requireMobileDevice: z.boolean(),
    allowOfflinePending: z.boolean(),
    instructions: nstr,
  }),
  progress: z.object({
    checkedIn: z.boolean(),
    checkedOut: z.boolean(),
    checkpointsDone: z.array(z.string()),
    checkpointsMissing: z.array(z.string()),
    startSatisfied: z.boolean(),
    completionSatisfied: z.boolean(),
    pendingException: z.boolean(),
  }),
  me: z.object({
    userId: str,
    checkedIn: z.boolean(),
    checkedOut: z.boolean(),
    checkpointsDone: z.array(z.string()),
    pendingException: z.boolean(),
    isAssignee: z.boolean(),
    canVerify: z.boolean(),
    canReview: z.boolean(),
    nextAction: z.enum(['CHECK_IN', 'VERIFY_CHECKPOINT', 'CHECK_OUT', 'AWAIT_EXCEPTION']).nullable(),
  }),
});
export type LocationState = z.infer<typeof LocationStateSchema>;
export const LocationVerificationsSchema = z.array(LocationVerificationSchema);

// ---------------------------------------------------------------- approval request

/** POST /tasks/{id}/approval-requests (approvals.service.ts createApprovalRequest): identity for the inbox link. */
export const CreatedApprovalRequestSchema = z.object({id: str, status: nstr});

// ---------------------------------------------------------------- templates

/** prisma TaskTemplate (task-unified.service.ts listTaskTemplates; templateData stays opaque here). */
export const TaskTemplateSchema = z.object({
  id: str,
  name: str,
  description: nstr,
  scopeType: str,
  category: nstr,
  isActive: nbool,
  createdBy: str,
  projectId: nstr,
  departmentId: nstr,
});
export type TaskTemplate = z.infer<typeof TaskTemplateSchema>;
export const TaskTemplatesSchema = z.array(TaskTemplateSchema);

const TemplateChecklistSchema = z.object({
  title: str,
  items: z.array(z.object({title: str}).passthrough().transform(i => ({title: i.title}))).optional(),
});

/** POST …/task-templates/{id}/resolve → `{template, resolvedFields, warnings}` (task-unified.service.ts resolveTemplateForAddTask). */
export const ResolvedTemplateSchema = z.object({
  template: z.object({id: str, name: str}),
  resolvedFields: z.object({
    title: z.string(),
    description: z.string(),
    priority: str,
    taskType: nstr,
    projectId: nstr,
    departmentIds: z.array(str).optional(),
    assigneeIds: z.array(str).optional(),
    assignmentMode: nstr,
    estimatedMinutes: nnum,
    untilDone: nbool,
    checklists: z.array(TemplateChecklistSchema).optional(),
    subtasks: z.array(z.object({title: str}).passthrough().transform(s => ({title: s.title}))).optional(),
    requiresApproval: nbool,
    requiresCompletionProof: nbool,
    completionProofType: nstr,
    completionProofPrompt: nstr,
    dueTime: nstr,
  }),
  warnings: z.array(z.string()).optional(),
});
export type ResolvedTemplate = z.infer<typeof ResolvedTemplateSchema>;

// ---------------------------------------------------------------- checklists

/** Checklist items with the unit 11 fields (normalizeItemShape). */
export const ChecklistItemFullSchema = ChecklistItemSchema.extend({
  isArchived: nbool,
  proofTypes: z.array(str).optional(),
  proofType: nstr,
  proofPrompt: nstr,
  reviewComment: nstr,
  rejectionReason: nstr,
  dueDate: nstr,
});
export type ChecklistItemFull = z.infer<typeof ChecklistItemFullSchema>;

export const ChecklistFullSchema = z.object({
  id: str,
  taskId: nstr,
  title: str,
  sortOrder: nnum,
  items: z.array(ChecklistItemFullSchema),
});
export type ChecklistFull = z.infer<typeof ChecklistFullSchema>;
export const ChecklistsFullSchema = z.array(ChecklistFullSchema);

/** prisma ChecklistItemSubmission (+ submittedBy / reviewedBy; attachments parsed, storage keys stripped). */
export const ChecklistSubmissionSchema = z.object({
  id: str,
  version: z.number(),
  proofType: str,
  comment: nstr,
  attachments: z.array(ProofAttachmentSchema).optional(),
  status: str, // SUBMITTED, APPROVED, CHANGES_REQUESTED
  submittedById: str,
  submittedBy: UserRefSchema.nullable().optional(),
  reviewedBy: UserRefSchema.nullable().optional(),
  reviewNotes: nstr,
  submittedAt: str,
});
export type ChecklistSubmission = z.infer<typeof ChecklistSubmissionSchema>;
export const ChecklistSubmissionsSchema = z.array(ChecklistSubmissionSchema);

/** GET /workspaces/{id}/checklists/review-queue (checklists.service.ts listReviewQueue). */
export const ReviewQueueSchema = z.object({
  showPage: nbool,
  policy: z
    .object({allowSelfApproval: nbool, requireProof: nbool, allowedProofTypes: z.array(str).nullable().optional()})
    .partial()
    .optional(),
  items: z.array(
    ChecklistItemFullSchema.extend({
      checklist: z
        .object({
          id: str,
          title: str,
          task: z.object({id: str, taskKey: nstr, title: str, project: z.object({id: str, name: str}).nullable().optional()}).nullable().optional(),
        })
        .nullable()
        .optional(),
      submissions: z.array(ChecklistSubmissionSchema).optional(),
    }),
  ),
});
export type ReviewQueue = z.infer<typeof ReviewQueueSchema>;
export type ReviewQueueItem = ReviewQueue['items'][number];

/** Checklist / item writes return the row; only identity is trusted, the app re-reads the list. */
export const IdOnlySchema = z.object({id: str});
