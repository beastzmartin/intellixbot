/**
 * Automation Studio Part 8: the simplified mobile editor. A mobile form covers one trigger, an optional
 * "priority is" check and up to five steps (comment on the task, or send an in-app message). Anything richer is
 * an advanced workflow: mobile opens it read-only and never rewrites its graph — saving name or description
 * sends the stored definition back unchanged (`definitionForSave`).
 */
import {basicEditBlockers, type StudioDefinition, type StudioJson, type StudioNode} from '../types/studioDefinition';

export const COMMENT_ACTION = 'tasks.action.add_comment';
export const MESSAGE_ACTION = 'notifications.action.send_message';
export const EXPRESSION_CONDITION = 'core.condition.expression';
export const MOBILE_TRIGGERS = [
  'tasks.trigger.task_created',
  'tasks.trigger.task_completed',
  'tasks.trigger.task_overdue',
  'automations.trigger.manual',
] as const;
export const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const;
export const MAX_MOBILE_STEPS = 5;

export type MobileStep =
  | {kind: 'comment'; content: string}
  | {kind: 'message'; title: string; message: string; toAssignee: boolean};

export interface MobileForm {
  triggerKey: string;
  priorityIs: string | null;
  steps: MobileStep[];
}

const isObj = (v: unknown): v is Record<string, StudioJson> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** The form a definition corresponds to, or null when it is advanced-only for mobile. */
export function formFromDefinition(def: StudioDefinition): MobileForm | null {
  if (basicEditBlockers(def).length) {
    return null;
  }
  const trigger = def.nodes.find(n => n.kind === 'TRIGGER');
  if (!trigger || !(MOBILE_TRIGGERS as readonly string[]).includes(trigger.capability.key)) {
    return null;
  }
  // Walk the single main path from the trigger
  const order: StudioNode[] = [];
  let cur: StudioNode | undefined = trigger;
  const seen = new Set<string>();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    order.push(cur);
    const nextEdge = def.edges.find(e => e.from === (cur as StudioNode).id);
    cur = nextEdge ? def.nodes.find(n => n.id === nextEdge.to) : undefined;
  }
  if (order.length !== def.nodes.length) {
    return null;
  }
  let priorityIs: string | null = null;
  const steps: MobileStep[] = [];
  for (const n of order.slice(1)) {
    if (n.kind === 'CONDITION') {
      const p = priorityOf(n);
      if (p === null || priorityIs !== null || steps.length) {
        return null;
      }
      priorityIs = p;
    } else if (n.capability.key === COMMENT_ACTION && typeof n.config.content === 'string' && Object.keys(n.config).length === 1) {
      steps.push({kind: 'comment', content: n.config.content});
    } else if (n.capability.key === MESSAGE_ACTION && isPlainMessage(n.config)) {
      steps.push({
        kind: 'message',
        title: String(n.config.title),
        message: String(n.config.message),
        toAssignee: true,
      });
    } else {
      return null;
    }
  }
  if (steps.length > MAX_MOBILE_STEPS) {
    return null;
  }
  return {triggerKey: trigger.capability.key, priorityIs, steps};
}

function priorityOf(n: StudioNode): string | null {
  if (n.capability.key !== EXPRESSION_CONDITION) {
    return null;
  }
  const e = n.config.expression;
  const leaf = isObj(e) && Array.isArray(e.items) && e.items.length === 1 ? e.items[0] : e;
  if (!isObj(leaf) || leaf.path !== 'task.priority' || leaf.operator !== 'EQUALS' || typeof leaf.value !== 'string') {
    return null;
  }
  return leaf.value;
}

function isPlainMessage(c: Record<string, StudioJson>): boolean {
  const keys = Object.keys(c).sort().join(',');
  return (
    keys === 'channels,groups,message,title' &&
    Array.isArray(c.channels) &&
    c.channels.length === 1 &&
    c.channels[0] === 'IN_APP' &&
    Array.isArray(c.groups) &&
    c.groups.length === 1 &&
    c.groups[0] === 'TASK_ASSIGNEE'
  );
}

/** Problems with a form before it is sent (the server validates again). */
export function formProblems(name: string, form: MobileForm): string[] {
  const out: string[] = [];
  if (!name.trim()) {
    out.push('Give the automation a name.');
  }
  if (!(MOBILE_TRIGGERS as readonly string[]).includes(form.triggerKey)) {
    out.push('Choose when it runs.');
  }
  if (form.priorityIs !== null && !(PRIORITIES as readonly string[]).includes(form.priorityIs)) {
    out.push('Choose a priority.');
  }
  if (!form.steps.length) {
    out.push('Add at least one step.');
  }
  if (form.steps.length > MAX_MOBILE_STEPS) {
    out.push(`Use at most ${MAX_MOBILE_STEPS} steps on mobile.`);
  }
  form.steps.forEach((s, i) => {
    if (s.kind === 'comment' && !s.content.trim()) {
      out.push(`Step ${i + 1}: write the comment.`);
    }
    if (s.kind === 'message' && (!s.title.trim() || !s.message.trim())) {
      out.push(`Step ${i + 1}: write the message title and text.`);
    }
  });
  return out;
}

/**
 * The definition a form describes. Node ids, positions and runtime settings of an existing simple definition are
 * kept for steps at the same position, so a round trip from web to mobile and back changes nothing else.
 */
export function definitionFromForm(form: MobileForm, base: StudioDefinition | null): StudioDefinition {
  const oldTrigger = base?.nodes.find(n => n.kind === 'TRIGGER');
  const oldCond = base?.nodes.find(n => n.kind === 'CONDITION');
  const oldActions = base?.nodes.filter(n => n.kind === 'ACTION') ?? [];
  const keep = (old: StudioNode | undefined, fallbackId: string): Pick<StudioNode, 'id'> & Partial<StudioNode> =>
    old ? {id: old.id, ...(old.x !== undefined ? {x: old.x} : {}), ...(old.y !== undefined ? {y: old.y} : {}), ...(old.runtime ? {runtime: old.runtime} : {})} : {id: fallbackId};
  const nodes: StudioNode[] = [
    {
      ...keep(oldTrigger, 'trigger'),
      kind: 'TRIGGER',
      capability: {key: form.triggerKey, version: 1},
      config: form.triggerKey === 'automations.trigger.manual' ? {resourceType: 'TASK'} : {},
    },
  ];
  if (form.priorityIs !== null) {
    nodes.push({
      ...keep(oldCond, 'when'),
      kind: 'CONDITION',
      capability: {key: EXPRESSION_CONDITION, version: 1},
      config: {expression: {op: 'AND', items: [{path: 'task.priority', operator: 'EQUALS', value: form.priorityIs}]}},
    });
  }
  form.steps.forEach((s, i) => {
    const old = oldActions[i];
    const sameKind = old && old.capability.key === (s.kind === 'comment' ? COMMENT_ACTION : MESSAGE_ACTION);
    nodes.push({
      ...keep(sameKind ? old : undefined, uniqueId(`step${i + 1}`, nodes)),
      kind: 'ACTION',
      capability: {key: s.kind === 'comment' ? COMMENT_ACTION : MESSAGE_ACTION, version: 1},
      config:
        s.kind === 'comment'
          ? {content: s.content.trim()}
          : {channels: ['IN_APP'], groups: ['TASK_ASSIGNEE'], title: s.title.trim(), message: s.message.trim()},
    });
  });
  const edges = nodes.slice(1).map((n, i) => {
    const from = nodes[i] as StudioNode;
    const port = from.kind === 'CONDITION' ? 'true' : 'next';
    return {id: `${from.id}-${n.id}-${port}`, from: from.id, to: n.id, port};
  });
  return {
    schemaVersion: 1,
    scope: base?.scope ?? {type: 'WORKSPACE', id: null},
    policy: base?.policy ?? {onActionFailure: 'STOP_ON_FAILURE', policyRefs: []},
    nodes,
    edges,
    presentation: {...(base?.presentation ?? {}), builder: 'MOBILE'},
  };
}

function uniqueId(want: string, nodes: StudioNode[]): string {
  let id = want;
  let n = 1;
  while (nodes.some(x => x.id === id)) {
    id = `${want}_${n++}`;
  }
  return id;
}

/**
 * What mobile sends when saving. A simple definition is rebuilt from the form; an advanced one is sent back exactly
 * as stored (only the rule's name and description can change on mobile).
 */
export function definitionForSave(
  stored: StudioDefinition | null,
  form: MobileForm | null,
): StudioDefinition {
  if (stored && !formFromDefinition(stored)) {
    return stored;
  }
  if (!form) {
    throw new Error('A simple workflow needs its form.');
  }
  return definitionFromForm(form, stored);
}

/** Moves a step up or down; out-of-range moves leave the form unchanged. */
export function moveStep(form: MobileForm, index: number, delta: -1 | 1): MobileForm {
  const to = index + delta;
  if (index < 0 || index >= form.steps.length || to < 0 || to >= form.steps.length) {
    return form;
  }
  const steps = form.steps.slice();
  [steps[index], steps[to]] = [steps[to] as MobileStep, steps[index] as MobileStep];
  return {...form, steps};
}

export const emptyForm = (): MobileForm => ({
  triggerKey: 'tasks.trigger.task_created',
  priorityIs: null,
  steps: [{kind: 'comment', content: ''}],
});

export const TRIGGER_TEXT: Record<string, string> = {
  'tasks.trigger.task_created': 'A task is created',
  'tasks.trigger.task_completed': 'A task is completed',
  'tasks.trigger.task_overdue': 'A task becomes overdue',
  'automations.trigger.manual': 'Someone runs it on a task',
};
