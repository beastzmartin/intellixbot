import type { Calendar } from '../../approvals/engine/business-time';
import { JsonObject, JsonValue } from '../foundation/workflow-definition';
import type { EvaluationScope } from './condition-evaluator';

/**
 * How a run sees its data: the condition scope and `{{...}}` resolution. One implementation for the worker and for
 * Testing Studio (Part 7), so a simulation takes the branch a live run with the same input would take.
 */

const isObj = (v: unknown): v is JsonObject =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export interface RunData {
  /** The run context: `{ trigger, event }`. */
  context: JsonObject;
  /** The task the run is about, as loaded with status, customValues and assignments (or null). */
  task: Record<string, unknown> | null;
  /** Outputs of finished steps by node id. */
  outputs: Map<string, JsonObject>;
  now: Date;
  calendar: Calendar | null;
}

export function buildEvaluationScope(d: RunData): EvaluationScope {
  const ctx = d.context || {};
  const trigger = (isObj(ctx.trigger) ? ctx.trigger : {}) as JsonObject;
  const event = (isObj(ctx.event) ? ctx.event : null) as JsonObject | null;
  const eventData = (event && isObj(event.data) ? event.data : {}) as JsonObject;
  const task = d.task;
  const custom = new Map(
    (
      (task?.customValues as Array<{
        customFieldId: string;
        value: string;
        numberValue: unknown;
        booleanValue: boolean | null;
        dateValue: Date | string | null;
        optionKeys: string[];
      }>) || []
    ).map((v) => [
      v.customFieldId,
      (v.booleanValue ??
        (v.numberValue !== null && v.numberValue !== undefined ? Number(v.numberValue) : null) ??
        (v.dateValue
          ? v.dateValue instanceof Date
            ? v.dateValue.toISOString()
            : String(v.dateValue)
          : null) ??
        (v.optionKeys?.length ? v.optionKeys : null) ??
        v.value) as JsonValue,
    ]),
  );
  const taskValue = (field: string): JsonValue | undefined => {
    if (!task) return undefined;
    if (field === 'statusCategory')
      return ((task.status as { category?: string } | null)?.category ?? undefined) as
        JsonValue | undefined;
    if (field === 'assigneeIds')
      return ((task.assignments as Array<{ userId: string }>) || []).map((a) => a.userId);
    const v = task[field];
    return v instanceof Date ? v.toISOString() : (v as JsonValue | undefined);
  };
  const get = (path: string): JsonValue | undefined => {
    if (path.startsWith('task.customFields.'))
      return custom.get(path.slice('task.customFields.'.length));
    if (path.startsWith('task.')) return taskValue(path.slice(5));
    if (path.startsWith('attendance.')) return trigger[path] ?? eventData[path.slice(11)];
    if (path === 'event.type') return (event?.type as JsonValue) ?? undefined;
    if (path.startsWith('event.data.')) return eventData[path.slice(11)];
    if (path.startsWith('trigger.')) {
      const key = path.slice(8);
      return (
        trigger[key] ?? trigger[`attendance.${key}`] ?? (eventData[key] as JsonValue | undefined)
      );
    }
    if (path.startsWith('nodes.')) {
      const [, nodeId, ...rest] = path.split('.');
      const out = d.outputs.get(nodeId);
      return out ? out[rest.join('.')] : undefined;
    }
    return undefined;
  };
  const previous = (path: string): JsonValue | undefined => {
    if (!path.startsWith('task.')) return undefined;
    const f = path.slice(5);
    const cap = f.charAt(0).toUpperCase() + f.slice(1);
    const prev = isObj(eventData.previous) ? (eventData.previous as JsonObject)[f] : undefined;
    return eventData[`previous${cap}`] ?? eventData[`old${cap}`] ?? prev;
  };
  return { get, previous, now: d.now, calendar: d.calendar };
}

/** Replaces `{{trigger.x}}` and `{{nodes.id.out}}`. A string that is exactly one reference keeps the value's type. */
export function resolveVariables(
  config: JsonObject,
  context: JsonObject,
  outputs: Map<string, JsonObject>,
): JsonObject {
  const trigger = (isObj(context?.trigger) ? context.trigger : {}) as JsonObject;
  const lookup = (ref: string): JsonValue | undefined => {
    const parts = ref.trim().split('.');
    if (parts[0] === 'trigger') return trigger[parts.slice(1).join('.')];
    if (parts[0] === 'nodes') return outputs.get(parts[1])?.[parts.slice(2).join('.')];
    return undefined;
  };
  const walk = (v: JsonValue): JsonValue => {
    if (typeof v === 'string') {
      const whole = /^\{\{\s*([^{}]+?)\s*\}\}$/.exec(v);
      if (whole) return lookup(whole[1]) ?? null;
      return v.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_m, ref: string) => {
        const x = lookup(ref);
        return x === undefined || x === null
          ? ''
          : typeof x === 'object'
            ? JSON.stringify(x)
            : String(x);
      });
    }
    if (Array.isArray(v)) return v.map(walk);
    if (isObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(config) as JsonObject;
}
