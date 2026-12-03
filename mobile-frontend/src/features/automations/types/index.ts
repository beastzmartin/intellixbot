import {z} from 'zod';

const str = z.string();
const nstr = z.string().nullable().optional();
const nnum = z.number().nullable().optional();

export const AutomationStatusEnum = z.enum(['ACTIVE', 'PAUSED', 'DRAFT', 'ARCHIVED']);
export type AutomationStatus = z.infer<typeof AutomationStatusEnum>;

export const TriggerConfigSchema = z.object({
  triggerType: str,
  options: z.record(z.unknown()).nullable().optional(),
});
export type TriggerConfig = z.infer<typeof TriggerConfigSchema>;

export const ConditionRuleSchema = z.object({
  field: str,
  operator: str,
  value: z.unknown().optional(),
});
export type ConditionRule = z.infer<typeof ConditionRuleSchema>;

export const ConditionGroupSchema = z.object({
  logicalOperator: z.enum(['AND', 'OR']).optional(),
  conditions: z.array(ConditionRuleSchema),
});
export type ConditionGroup = z.infer<typeof ConditionGroupSchema>;

export const ConditionsInputSchema = z.union([ConditionGroupSchema, z.array(ConditionRuleSchema)]).nullable().optional();
export type ConditionsInput = z.infer<typeof ConditionsInputSchema>;

export const ActionConfigSchema = z.object({
  actionType: str,
  config: z.record(z.unknown()).default({}),
});
export type ActionConfig = z.infer<typeof ActionConfigSchema>;

export const AutomationActiveConfigSchema = z.object({
  version: z.number().optional(),
  trigger: TriggerConfigSchema,
  conditions: ConditionsInputSchema,
  actions: z.array(ActionConfigSchema),
});

export const AutomationCreatorSchema = z.object({
  id: str,
  displayName: nstr,
  avatarUrl: nstr,
});

export const AutomationListItemSchema = z.object({
  id: str,
  workspaceId: str,
  name: str,
  description: nstr,
  status: str,
  scopeType: str.optional(),
  activeVersion: z.number().optional().default(1),
  createdAt: str,
  creator: AutomationCreatorSchema.nullable().optional(),
  activeConfig: AutomationActiveConfigSchema.nullable().optional(),
});
export type AutomationListItem = z.infer<typeof AutomationListItemSchema>;

export const AutomationListSchema = z.array(AutomationListItemSchema);

export const AutomationDetailSchema = z.object({
  id: str,
  workspaceId: str,
  name: str,
  description: nstr,
  status: str,
  scopeType: str.optional(),
  scopeId: nstr,
  executionPolicy: str.optional(),
  activeVersion: z.number().optional().default(1),
  createdAt: str,
  updatedAt: nstr,
  creator: AutomationCreatorSchema.nullable().optional(),
  activeVersionConfig: AutomationActiveConfigSchema.nullable().optional(),
  stats: z
    .object({
      totalRuns: z.number(),
      successCount: z.number(),
      lastRunAt: nstr,
      lastStatus: nstr,
    })
    .optional(),
});
export type AutomationDetail = z.infer<typeof AutomationDetailSchema>;

export const AutomationStatusUpdateSchema = z.object({
  success: z.boolean().optional(),
  status: str,
});

export const AutomationActionExecutionSchema = z.object({
  id: str,
  actionIndex: z.number(),
  actionType: str,
  status: str,
  safeResult: nstr,
  failureCode: nstr,
  startedAt: nstr,
  completedAt: nstr,
});

export const AutomationExecutionSchema = z.object({
  id: str,
  ruleId: str,
  versionId: nstr,
  workspaceId: str,
  resourceId: nstr,
  triggerEvent: str,
  status: str,
  chainDepth: nnum,
  durationMs: nnum,
  failureCode: nstr,
  startedAt: nstr,
  completedAt: nstr,
  createdAt: str,
  actions: z.array(AutomationActionExecutionSchema).optional().default([]),
});
export type AutomationExecution = z.infer<typeof AutomationExecutionSchema>;

export const AutomationExecutionsSchema = z.array(AutomationExecutionSchema);

export const AutomationSimulationResultSchema = z.object({
  simulationId: str,
  taskId: str,
  taskTitle: str,
  triggerType: str,
  triggerMatched: z.boolean(),
  conditionsPassed: z.boolean(),
  conditionDetails: z.array(
    z.object({
      field: str,
      expected: z.unknown().optional(),
      actual: z.unknown().optional(),
      operator: str,
      passed: z.boolean(),
    }),
  ),
  actionsPlanned: z.array(
    z.object({
      actionType: str,
      config: z.record(z.unknown()).default({}),
      willExecute: z.boolean(),
    }),
  ),
});
export type AutomationSimulationResult = z.infer<typeof AutomationSimulationResultSchema>;

export const KNOWN_TRIGGER_LABELS: Readonly<Record<string, string>> = {
  TASK_CREATED: 'When task is created',
  TASK_STATUS_CHANGED: 'When task status changes',
  TASK_PRIORITY_CHANGED: 'When task priority changes',
  TASK_ASSIGNEE_ADDED: 'When assignee is added',
  TASK_COMPLETED: 'When task is completed',
  TASK_REOPENED: 'When task is reopened',
  COMMENT_CREATED: 'When comment is added',
};

export const KNOWN_ACTION_LABELS: Readonly<Record<string, string>> = {
  UPDATE_TASK_STATUS: 'Update task status',
  UPDATE_TASK_PRIORITY: 'Update task priority',
  ASSIGN_USER: 'Assign team member',
  ASSIGN_DEPARTMENT: 'Assign department',
  ADD_COMMENT: 'Post task comment',
  SEND_NOTIFICATION: 'Send notification',
};

export function describeTrigger(triggerType: string): string {
  return KNOWN_TRIGGER_LABELS[triggerType] ?? `Trigger: ${triggerType.replace(/_/g, ' ').toLowerCase()}`;
}

export function describeAction(actionType: string): string {
  return KNOWN_ACTION_LABELS[actionType] ?? `Action: ${actionType.replace(/_/g, ' ').toLowerCase()}`;
}
