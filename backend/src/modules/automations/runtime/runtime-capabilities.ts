import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { CapabilityDescriptor, FieldSpec } from '../foundation/capability-registry';
import { TASK_TRIGGER_VARIABLES } from '../foundation/core-capabilities';
import { JsonObject } from '../foundation/workflow-definition';
import { validateExpression } from './condition-evaluator';
import { validateSchedule } from './schedule';

/** Capabilities the Studio runtime itself implements (triggers it can start runs from, and flow control). */
const STUDIO = { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' } as const;
const REQUIRES = { permissions: [PermissionKey.AUTOMATION_MANAGE], module: 'automation' } as const;

export const MANUAL_TRIGGER = 'automations.trigger.manual';
export const SCHEDULE_TRIGGER = 'automations.trigger.schedule';
export const WEBHOOK_TRIGGER = 'automations.trigger.webhook';
export const EXPRESSION_CONDITION = 'core.condition.expression';
export const FLOW_DELAY = 'flow.delay';
export const FLOW_WAIT_EVENT = 'flow.wait_for_event';
export const FLOW_WAIT_APPROVAL = 'flow.wait_for_approval';
export const FLOW_SUBWORKFLOW = 'flow.subworkflow';
export const FLOW_KEYS = [FLOW_DELAY, FLOW_WAIT_EVENT, FLOW_WAIT_APPROVAL, FLOW_SUBWORKFLOW];

export const WEBHOOK_FIELD_TYPES = [
  'string',
  'number',
  'integer',
  'boolean',
  'datetime',
  'uuid',
] as const;

const isObj = (v: unknown): v is JsonObject =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function validatePayloadSchema(config: JsonObject) {
  const out: Array<{ path: string; message: string; code: string }> = [];
  const fields = Array.isArray(config.payloadSchema) ? config.payloadSchema : [];
  if (fields.length > 50)
    out.push({
      path: 'payloadSchema',
      code: 'WEBHOOK_SCHEMA_INVALID',
      message: 'At most 50 fields.',
    });
  const names = new Set<string>();
  fields.forEach((f, i) => {
    if (!isObj(f) || typeof f.name !== 'string' || !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(f.name)) {
      out.push({
        path: `payloadSchema[${i}].name`,
        code: 'WEBHOOK_SCHEMA_INVALID',
        message: 'Field names use letters, digits and _.',
      });
      return;
    }
    if (names.has(f.name))
      out.push({
        path: `payloadSchema[${i}].name`,
        code: 'WEBHOOK_SCHEMA_INVALID',
        message: 'Field names are unique.',
      });
    names.add(f.name);
    if (!WEBHOOK_FIELD_TYPES.includes(f.type as (typeof WEBHOOK_FIELD_TYPES)[number])) {
      out.push({
        path: `payloadSchema[${i}].type`,
        code: 'WEBHOOK_SCHEMA_INVALID',
        message: `Type is one of ${WEBHOOK_FIELD_TYPES.join(', ')}.`,
      });
    }
  });
  return out;
}

const SCHEDULE_OUTPUTS: FieldSpec[] = [
  { name: 'schedule.scheduledFor', type: 'datetime', label: 'Planned time' },
  { name: 'schedule.firedAt', type: 'datetime', label: 'Actual time' },
];

export const RUNTIME_CAPABILITIES: readonly CapabilityDescriptor[] = [
  {
    kind: 'TRIGGER',
    key: MANUAL_TRIGGER,
    version: 1,
    title: 'Run on demand',
    description:
      'Someone starts the automation, optionally for one task. The person who starts it is the actor.',
    ownerModule: 'automations',
    inputs: [{ name: 'resourceType', type: 'enum', label: 'Runs for', enum: ['NONE', 'TASK'] }],
    outputs: [
      ...TASK_TRIGGER_VARIABLES,
      { name: 'input.note', type: 'text', label: 'Note from the person' },
    ],
    sourceEvents: ['automation.manual'],
    requires: REQUIRES,
    billing: { mode: 'RUN_METER', meterKey: 'automation_runs' },
    implementation: STUDIO,
  },
  {
    kind: 'TRIGGER',
    key: SCHEDULE_TRIGGER,
    version: 1,
    title: 'On a schedule',
    description:
      'Once at a time, or repeatedly every N minutes, hours, days, weeks or months in a time zone.',
    ownerModule: 'automations',
    inputs: [
      { name: 'timezone', type: 'string', label: 'Time zone', required: true, maxLength: 64 },
      { name: 'schedule', type: 'object', label: 'Schedule', required: true },
    ],
    outputs: SCHEDULE_OUTPUTS,
    sourceEvents: ['automation.schedule'],
    requires: REQUIRES,
    billing: { mode: 'RUN_METER', meterKey: 'automation_runs' },
    implementation: STUDIO,
    validateConfig: validateSchedule,
  },
  {
    kind: 'TRIGGER',
    key: WEBHOOK_TRIGGER,
    version: 1,
    title: 'Incoming webhook',
    description: "Another system posts signed JSON (HMAC-SHA256) to this automation's endpoint.",
    ownerModule: 'automations',
    inputs: [{ name: 'payloadSchema', type: 'object[]', label: 'Expected fields' }],
    outputs: [{ name: 'webhook.deliveryId', type: 'string', label: 'Delivery id' }],
    dynamicOutputPrefixes: ['payload.'],
    sourceEvents: ['automation.webhook'],
    requires: REQUIRES,
    billing: { mode: 'RUN_METER', meterKey: 'automation_runs' },
    implementation: STUDIO,
    validateConfig: validatePayloadSchema,
  },
  {
    kind: 'CONDITION',
    key: EXPRESSION_CONDITION,
    version: 1,
    title: 'Conditions',
    description:
      'Nested AND / OR / NOT over task fields, custom fields, previous values, earlier steps and business time.',
    ownerModule: 'automations',
    inputs: [{ name: 'expression', type: 'object', label: 'Conditions', required: true }],
    outputs: [],
    requires: REQUIRES,
    billing: { mode: 'NONE' },
    implementation: STUDIO,
    validateConfig: (c) => validateExpression(c.expression, 'expression'),
  },
  {
    kind: 'ACTION',
    key: FLOW_DELAY,
    version: 1,
    title: 'Wait',
    description:
      'Pauses for a duration (optionally counting business hours only) or until a date and time.',
    ownerModule: 'automations',
    inputs: [
      { name: 'seconds', type: 'integer', label: 'Seconds' },
      { name: 'until', type: 'string', label: 'Until', allowVariables: true, maxLength: 200 },
      { name: 'businessHours', type: 'boolean', label: 'Count business hours only' },
    ],
    outputs: [{ name: 'wokeAt', type: 'datetime', label: 'Continued at' }],
    requires: REQUIRES,
    billing: { mode: 'NONE' },
    implementation: STUDIO,
    validateConfig: (c) => {
      const has = (k: string) => c[k] !== undefined && c[k] !== null && c[k] !== '';
      if (has('seconds') === has('until'))
        return [{ path: '', code: 'DELAY_INVALID', message: 'Give either seconds or until.' }];
      if (has('seconds') && (Number(c.seconds) < 1 || Number(c.seconds) > 30 * 86400)) {
        return [{ path: 'seconds', code: 'DELAY_INVALID', message: 'Wait 1 second to 30 days.' }];
      }
      return [];
    },
  },
  {
    kind: 'ACTION',
    key: FLOW_WAIT_EVENT,
    version: 1,
    title: 'Wait for an event',
    description:
      'Continues when the event happens to the same record; leaves through timeout if it does not in time.',
    ownerModule: 'automations',
    inputs: [{ name: 'eventType', type: 'string', label: 'Event', required: true, maxLength: 120 }],
    outputs: [
      { name: 'eventId', type: 'string', label: 'Event id' },
      { name: 'eventType', type: 'string', label: 'Event' },
    ],
    ports: ['timeout'],
    requires: REQUIRES,
    billing: { mode: 'NONE' },
    implementation: STUDIO,
  },
  {
    kind: 'ACTION',
    key: FLOW_WAIT_APPROVAL,
    version: 1,
    title: 'Wait for approval',
    description:
      "Continues when the task's approval is approved (next) or rejected; timeout escalates.",
    ownerModule: 'automations',
    inputs: [],
    outputs: [
      { name: 'approvalRequestId', type: 'uuid', label: 'Approval' },
      { name: 'decision', type: 'enum', label: 'Decision', enum: ['APPROVED', 'REJECTED'] },
    ],
    ports: ['rejected', 'timeout'],
    requires: {
      ...REQUIRES,
      permissions: [PermissionKey.AUTOMATION_MANAGE, PermissionKey.TASK_READ],
    },
    billing: { mode: 'NONE' },
    implementation: STUDIO,
  },
  {
    kind: 'ACTION',
    key: FLOW_SUBWORKFLOW,
    version: 1,
    title: 'Run another automation',
    description: 'Runs a pinned published version of another Studio automation and waits for it.',
    ownerModule: 'automations',
    inputs: [
      { name: 'ruleId', type: 'uuid', label: 'Automation', required: true },
      { name: 'version', type: 'integer', label: 'Version', required: true },
    ],
    outputs: [
      { name: 'childRunId', type: 'uuid', label: 'Run' },
      { name: 'status', type: 'string', label: 'Result' },
    ],
    ports: ['failed', 'timeout'],
    requires: REQUIRES,
    billing: { mode: 'NONE' },
    implementation: STUDIO,
  },
];
