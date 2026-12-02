/**
 * The shape of an approval rule. The basic rule builder (levels) and the visual builder (graph) both end up as the
 * same graph, and one executor runs it.
 */
export const CHECKPOINTS = ['COMPLETION', 'CREATION', 'ASSIGNMENT', 'START', 'STATUS', 'MILESTONE', 'REOPEN'] as const;
export type Checkpoint = (typeof CHECKPOINTS)[number];

export const APPROVER_TYPES = [
  'TASK_CREATOR',
  'REPORTING_MANAGER',
  'MANAGERS_MANAGER',
  'SECONDARY_MANAGER',
  'DEPARTMENT_HEAD',
  'DEPARTMENT_MANAGER',
  'ASSISTANT_MANAGER',
  'TEAM_LEAD',
  'QUALITY_REVIEWER',
  'BACKUP_APPROVER',
  'DEPARTMENT_MEMBERS',
  'PROJECT_OWNER',
  'PROJECT_MANAGER',
  'PROJECT_LEAD',
  'PROJECT_REVIEWER',
  'PROJECT_APPROVER',
  'WORKSPACE_OWNER',
  'WORKSPACE_ADMIN',
  'MEMBER',
  'ROLE',
  'EXTERNAL_CLIENT',
] as const;
export type ApproverType = (typeof APPROVER_TYPES)[number];

export const DEPARTMENT_APPROVERS: ApproverType[] = [
  'DEPARTMENT_HEAD',
  'DEPARTMENT_MANAGER',
  'ASSISTANT_MANAGER',
  'TEAM_LEAD',
  'QUALITY_REVIEWER',
  'BACKUP_APPROVER',
  'DEPARTMENT_MEMBERS',
];
export const MODES = ['SINGLE', 'EVERYONE', 'FIRST_RESPONSE', 'ANY_ONE', 'MIN_COUNT', 'MAJORITY'] as const;
export type Mode = (typeof MODES)[number];
export const DEPARTMENT_SOURCES = ['TASK', 'ASSIGNEE', 'CREATOR', 'PROJECT', 'SELECTED'] as const;
export const ESCALATION_ACTIONS = [
  'REMIND',
  'NOTIFY_MANAGER',
  'NOTIFY_DEPARTMENT_HEAD',
  'NOTIFY_ADMIN',
  'REASSIGN_BACKUP',
  'ADD_APPROVER',
  'NEXT_REVIEWER',
  'MARK_OVERDUE',
  'BLOCK',
] as const;
export const ACTION_TYPES = [
  'COMPLETE_TASK',
  'REOPEN_TASK',
  'UPDATE_STATUS',
  'ADD_COMMENT',
  'ADD_TAG',
  'REMOVE_TAG',
  'UPDATE_FIELD',
  'CREATE_TASK',
  'ASSIGN_TASK',
  'ACTIVATE_DEPENDENTS',
  'TRIGGER_AUTOMATION',
  'SEND_NOTIFICATION',
] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

export interface ApproverRef {
  type: ApproverType;
  userIds?: string[];
  roleKeys?: string[];
  departmentIds?: string[];
  departmentSource?: (typeof DEPARTMENT_SOURCES)[number];
  /** PRIMARY: one department or assignee. ALL: every relevant department or every assignee's manager. */
  spread?: 'PRIMARY' | 'ALL';
  clientIds?: string[];
}
export interface Condition {
  field: string;
  operator: string;
  value?: unknown;
  value2?: unknown;
}
export interface ConditionGroup {
  op: 'AND' | 'OR';
  items: Array<Condition | ConditionGroup>;
}
export interface ScopeFilter {
  type:
    | 'DEPARTMENTS'
    | 'PROJECTS'
    | 'EMPLOYEES'
    | 'TEAMS'
    | 'CREATORS'
    | 'ASSIGNEES'
    | 'ROLES'
    | 'TAGS'
    | 'CATEGORIES'
    | 'RECURRING'
    | 'CUSTOM_FIELD';
  ids?: string[];
  includeChildren?: boolean;
  condition?: Condition;
}
export interface Action {
  type: ActionType;
  config?: Record<string, unknown>;
}
export interface Escalation {
  afterMinutes: number;
  action: (typeof ESCALATION_ACTIONS)[number];
  approvers?: ApproverRef[];
}
export interface Level {
  id: string;
  name: string;
  approvers: ApproverRef[];
  mode: Mode;
  minApprovals?: number;
  rejectionPolicy?: 'TERMINATE' | 'TOLERATE';
  onReject?: 'REJECT' | 'CHANGES';
  entryConditions?: ConditionGroup | null;
  reviewChecklist?: Array<{ id: string; label: string; required?: boolean }>;
  requireComment?: boolean;
  requireProof?: boolean;
  deadlineMinutes?: number | null;
  businessHours?: boolean;
  remindBefore?: number[];
  remindAfter?: number[];
  escalations?: Escalation[];
  fallback?: ApproverRef[];
  independent?: boolean;
  allowDelegation?: boolean;
  allowReassign?: boolean;
  allowEscalate?: boolean;
  allowSelf?: boolean;
  mandatory?: boolean;
  autoApprove?: ConditionGroup | null;
  reviewsFields?: string[];
}
export interface Requirements {
  checklist?: boolean;
  customFieldIds?: string[];
  attachments?: number;
  remarks?: boolean;
  proof?: boolean;
  subtasks?: boolean;
  timeLogs?: boolean;
}
export const NODE_TYPES = [
  'START',
  'TRIGGER',
  'CONDITION',
  'BRANCH',
  'APPROVAL',
  'PARALLEL_APPROVAL',
  'MERGE',
  'REMINDER',
  'WAIT',
  'ESCALATION',
  'REASSIGN',
  'NOTIFY',
  'REQUEST_CHANGES',
  'UPDATE_STATUS',
  'ADD_COMMENT',
  'ADD_TAG',
  'UPDATE_FIELD',
  'COMPLETE_TASK',
  'REOPEN_TASK',
  'TRIGGER_AUTOMATION',
  'END',
] as const;
export type NodeType = (typeof NODE_TYPES)[number];
export interface GraphNode {
  id: string;
  type: NodeType;
  name?: string;
  x?: number;
  y?: number;
  config?: any;
}
export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  port?: string;
}
export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}
export interface RuleDefinition {
  builder: 'BASIC' | 'ADVANCED';
  trigger: { type: Checkpoint; statusIds?: string[]; milestoneIds?: string[] };
  scope: { include: ScopeFilter[]; exclude: ScopeFilter[] };
  conditions: ConditionGroup | null;
  /** APPROVAL asks people, AUTOMATIC approves when the conditions hold, NONE exempts matching tasks */
  method: 'APPROVAL' | 'AUTOMATIC' | 'NONE';
  chain: 'SEQUENTIAL' | 'PARALLEL';
  levels: Level[];
  graph?: Graph | null;
  requirements: Requirements;
  rejection: { mode: 'RETURN' | 'CANCEL_TASK' | 'STATUS'; statusId?: string };
  resubmission: { mode: 'RESTART' | 'FROM_LEVEL' | 'AFFECTED'; maxRevisions?: number };
  statuses: { submitted?: string; changes?: string; approved?: string };
  actions: {
    approved: Action[];
    rejected: Action[];
    changes: Action[];
    timeout: Action[];
    cancelled: Action[];
  };
  mutedEvents: string[];
  allowBulk: boolean;
  allowSelf: boolean;
  overridable: boolean;
  cumulative: boolean;
  completeOnApprove: boolean;
}

export const LIMITS = {
  levels: 15,
  nodes: 60,
  edges: 120,
  conditions: 40,
  depth: 5,
  approvers: 10,
  people: 50,
  fallbacks: 8,
  escalations: 6,
  reminders: 6,
  actions: 15,
  scope: 20,
  revisions: 50,
};

const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
export const isGroup = (v: any): v is ConditionGroup => Boolean(v && Array.isArray(v.items));

/** Fills in what is missing so the rest of the code never has to guess. */
export function normalizeDefinition(raw: any): RuleDefinition {
  const d = raw || {};
  return {
    builder: d.builder === 'ADVANCED' ? 'ADVANCED' : 'BASIC',
    trigger: {
      type: CHECKPOINTS.includes(d.trigger?.type) ? d.trigger.type : 'COMPLETION',
      statusIds: list(d.trigger?.statusIds),
      milestoneIds: list(d.trigger?.milestoneIds),
    },
    scope: { include: list(d.scope?.include), exclude: list(d.scope?.exclude) },
    conditions: isGroup(d.conditions) && d.conditions.items.length ? d.conditions : null,
    method: ['AUTOMATIC', 'NONE'].includes(d.method) ? d.method : 'APPROVAL',
    chain: d.chain === 'PARALLEL' ? 'PARALLEL' : 'SEQUENTIAL',
    levels: list<any>(d.levels).map((l, i) => ({
      ...l,
      id: String(l?.id || `level-${i + 1}`),
      name: String(l?.name || `Level ${i + 1}`),
      approvers: list(l?.approvers),
      mode: MODES.includes(l?.mode) ? l.mode : 'ANY_ONE',
    })),
    graph: d.graph?.nodes ? { nodes: list(d.graph.nodes), edges: list(d.graph.edges) } : null,
    requirements: d.requirements || {},
    rejection: { mode: ['CANCEL_TASK', 'STATUS'].includes(d.rejection?.mode) ? d.rejection.mode : 'RETURN', statusId: d.rejection?.statusId },
    resubmission: {
      mode: ['FROM_LEVEL', 'AFFECTED'].includes(d.resubmission?.mode) ? d.resubmission.mode : 'RESTART',
      maxRevisions: d.resubmission?.maxRevisions,
    },
    statuses: d.statuses || {},
    actions: {
      approved: list(d.actions?.approved),
      rejected: list(d.actions?.rejected),
      changes: list(d.actions?.changes),
      timeout: list(d.actions?.timeout),
      cancelled: list(d.actions?.cancelled),
    },
    mutedEvents: list(d.mutedEvents),
    allowBulk: d.allowBulk === true,
    allowSelf: d.allowSelf === true,
    overridable: d.overridable !== false,
    cumulative: d.cumulative === true,
    completeOnApprove: d.completeOnApprove !== false,
  };
}

export interface Issue {
  severity: 'ERROR' | 'WARNING';
  path: string;
  message: string;
}
const err = (path: string, message: string): Issue => ({ severity: 'ERROR', path, message });
const warn = (path: string, message: string): Issue => ({ severity: 'WARNING', path, message });

function checkApprovers(refs: ApproverRef[] | undefined, path: string, out: Issue[], required = true) {
  if (!refs?.length) {
    if (required) out.push(err(path, 'Choose at least one approver.'));
    return;
  }
  if (refs.length > LIMITS.approvers) out.push(err(path, `Use at most ${LIMITS.approvers} approver entries.`));
  refs.forEach((r, i) => {
    const p = `${path}[${i}]`;
    if (!APPROVER_TYPES.includes(r?.type)) out.push(err(p, 'Unknown approver type.'));
    else if (r.type === 'MEMBER' && !r.userIds?.length) out.push(err(p, 'Choose the member.'));
    else if (r.type === 'ROLE' && !r.roleKeys?.length) out.push(err(p, 'Choose the role.'));
    else if (DEPARTMENT_APPROVERS.includes(r.type) && r.departmentSource === 'SELECTED' && !r.departmentIds?.length)
      out.push(err(p, 'Choose the department.'));
    if ((r?.userIds?.length || 0) > LIMITS.people) out.push(err(p, `Name at most ${LIMITS.people} people.`));
  });
}

function checkLevel(l: Level, path: string, out: Issue[]) {
  if (!l.name?.trim()) out.push(err(`${path}.name`, 'Give the level a name.'));
  checkApprovers(l.approvers, `${path}.approvers`, out);
  if (!MODES.includes(l.mode)) out.push(err(`${path}.mode`, 'Choose how the level is decided.'));
  if (l.mode === 'MIN_COUNT' && !(Number.isInteger(l.minApprovals) && l.minApprovals! >= 1 && l.minApprovals! <= LIMITS.people))
    out.push(err(`${path}.minApprovals`, 'Enter how many approvals are needed.'));
  if (l.deadlineMinutes != null && !(l.deadlineMinutes >= 5 && l.deadlineMinutes <= 525600))
    out.push(err(`${path}.deadlineMinutes`, 'A deadline is between 5 minutes and one year.'));
  if (!l.deadlineMinutes && (l.remindBefore?.length || l.remindAfter?.length))
    out.push(warn(`${path}.remindBefore`, 'Reminders around the deadline need a deadline.'));
  if ((l.escalations?.length || 0) > LIMITS.escalations) out.push(err(`${path}.escalations`, `Use at most ${LIMITS.escalations} escalation steps.`));
  if ((l.remindBefore?.length || 0) + (l.remindAfter?.length || 0) > LIMITS.reminders)
    out.push(err(`${path}.remindBefore`, `Use at most ${LIMITS.reminders} reminders.`));
  for (const [i, m] of [...(l.remindBefore || []), ...(l.remindAfter || [])].entries())
    if (!(Number(m) >= 1)) out.push(err(`${path}.reminders[${i}]`, 'Enter the minutes.'));
  (l.escalations || []).forEach((e, i) => {
    if (!ESCALATION_ACTIONS.includes(e.action)) out.push(err(`${path}.escalations[${i}]`, 'Unknown escalation.'));
    if (!(e.afterMinutes >= 1)) out.push(err(`${path}.escalations[${i}]`, 'Enter when the escalation happens.'));
    if (e.action === 'ADD_APPROVER') checkApprovers(e.approvers, `${path}.escalations[${i}].approvers`, out);
  });
  if ((l.fallback?.length || 0) > LIMITS.fallbacks) out.push(err(`${path}.fallback`, `Use at most ${LIMITS.fallbacks} fallbacks.`));
  checkApprovers(l.fallback, `${path}.fallback`, out, false);
  if (!l.fallback?.length) out.push(warn(`${path}.fallback`, 'Without a fallback the request is blocked when nobody can approve.'));
  if (l.autoApprove && l.mandatory !== false)
    out.push(err(`${path}.autoApprove`, 'A mandatory level cannot approve itself. Mark the level as optional first.'));
}

/** Structure only. What the values refer to (members, fields, statuses) is checked against the database. */
export function validateDefinition(def: RuleDefinition): Issue[] {
  const out: Issue[] = [];
  if (!CHECKPOINTS.includes(def.trigger.type)) out.push(err('trigger', 'Choose when the rule applies.'));
  if (def.trigger.type === 'STATUS' && !def.trigger.statusIds?.length) out.push(err('trigger.statusIds', 'Choose the status that needs approval.'));
  if (def.scope.include.length + def.scope.exclude.length > LIMITS.scope) out.push(err('scope', `Use at most ${LIMITS.scope} scope filters.`));
  for (const side of ['include', 'exclude'] as const)
    def.scope[side].forEach((f, i) => {
      if (f.type === 'CUSTOM_FIELD' ? !f.condition?.field : !f.ids?.length) out.push(err(`scope.${side}[${i}]`, 'Choose what this filter covers.'));
    });
  let count = 0;
  const walk = (g: ConditionGroup, depth: number, path: string) => {
    if (depth > LIMITS.depth) return void out.push(err(path, `Nest conditions at most ${LIMITS.depth} levels deep.`));
    if (!g.items.length) out.push(err(path, 'Add a condition to the group or remove it.'));
    g.items.forEach((c, i) => {
      if (isGroup(c)) return walk(c, depth + 1, `${path}.items[${i}]`);
      count++;
      if (!c.field || !c.operator) out.push(err(`${path}.items[${i}]`, 'Complete the condition.'));
    });
  };
  if (def.conditions) walk(def.conditions, 1, 'conditions');
  if (count > LIMITS.conditions) out.push(err('conditions', `Use at most ${LIMITS.conditions} conditions.`));
  if (def.resubmission.maxRevisions != null && !(def.resubmission.maxRevisions >= 1 && def.resubmission.maxRevisions <= LIMITS.revisions))
    out.push(err('resubmission.maxRevisions', `Allow between 1 and ${LIMITS.revisions} revisions.`));
  if (def.rejection.mode === 'STATUS' && !def.rejection.statusId) out.push(err('rejection.statusId', 'Choose the status after rejection.'));
  for (const [k, acts] of Object.entries(def.actions)) {
    if (acts.length > LIMITS.actions) out.push(err(`actions.${k}`, `Use at most ${LIMITS.actions} actions.`));
    acts.forEach((a, i) => {
      if (!ACTION_TYPES.includes(a.type)) out.push(err(`actions.${k}[${i}]`, 'Unknown action.'));
      if (a.type === 'COMPLETE_TASK' && k !== 'approved')
        out.push(err(`actions.${k}[${i}]`, 'A task can only be completed after final approval.'));
      checkAction(a.type, a.config, `actions.${k}[${i}]`, out);
    });
  }
  if (def.method !== 'APPROVAL') {
    if (def.builder === 'BASIC' && def.levels.length) out.push(err('levels', 'A rule without people to ask cannot have approval levels.'));
    if (def.builder === 'ADVANCED') out.push(err('method', 'Use the basic builder for automatic rules.'));
    if (def.method === 'AUTOMATIC' && !def.conditions && !def.scope.include.length)
      out.push(err('conditions', 'Automatic approval needs a condition or a scope, so it never covers every task.'));
    return out;
  }
  if (def.builder === 'BASIC') {
    if (!def.levels.length) out.push(err('levels', 'Add at least one approval level.'));
    if (def.levels.length > LIMITS.levels) out.push(err('levels', `Use at most ${LIMITS.levels} levels.`));
    if (new Set(def.levels.map((l) => l.id)).size !== def.levels.length) out.push(err('levels', 'Every level needs its own ID.'));
    def.levels.forEach((l, i) => checkLevel(l, `levels[${i}]`, out));
    if (def.levels.length && def.levels.every((l) => l.mandatory === false) )
      out.push(warn('levels', 'No level is mandatory, so a task could be approved without anybody looking at it.'));
  } else {
    out.push(...validateGraph(def.graph || { nodes: [], edges: [] }));
  }
  return out;
}

function checkAction(type: string, config: any, path: string, out: Issue[]) {
  const need = (key: string, text: string) => !config?.[key] && out.push(err(path, text));
  if (type === 'UPDATE_STATUS') need('statusId', 'Choose the status.');
  if (type === 'ADD_COMMENT') need('content', 'Write the comment.');
  if (type === 'ADD_TAG' || type === 'REMOVE_TAG') need('labelId', 'Choose the tag.');
  if (type === 'UPDATE_FIELD') need('customFieldId', 'Choose the custom field.');
  if (type === 'CREATE_TASK') need('title', 'Write the title of the follow-up task.');
  if (type === 'ASSIGN_TASK') need('userId', 'Choose who the next task is assigned to.');
  if (type === 'TRIGGER_AUTOMATION') need('ruleId', 'Choose the automation.');
}

export const portsOf = (n: GraphNode): string[] => {
  if (n.type === 'CONDITION') return ['yes', 'no'];
  if (n.type === 'BRANCH') return [...list<any>(n.config?.branches).map((b) => String(b.id)), 'else'];
  if (n.type === 'APPROVAL' || n.type === 'PARALLEL_APPROVAL') return ['approved', 'rejected'];
  return n.type === 'END' || n.type === 'REQUEST_CHANGES' ? [] : ['next'];
};
/** Ports that may stay unconnected because the rule says what happens then. */
const OPTIONAL_PORTS: Record<string, string[]> = { APPROVAL: ['rejected'], PARALLEL_APPROVAL: ['rejected'] };
export const ACTION_NODES: NodeType[] = [
  'NOTIFY', 'REMINDER', 'UPDATE_STATUS', 'ADD_COMMENT', 'ADD_TAG', 'UPDATE_FIELD', 'COMPLETE_TASK', 'REOPEN_TASK', 'TRIGGER_AUTOMATION', 'ESCALATION', 'REASSIGN',
];
export const portOf = (e: GraphEdge, n?: GraphNode) =>
  e.port || (n?.type === 'APPROVAL' || n?.type === 'PARALLEL_APPROVAL' ? 'approved' : 'next');

export function validateGraph(g: Graph): Issue[] {
  const out: Issue[] = [];
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  if (g.nodes.length > LIMITS.nodes) out.push(err('graph', `Use at most ${LIMITS.nodes} steps.`));
  if (g.edges.length > LIMITS.edges) out.push(err('graph', `Use at most ${LIMITS.edges} connections.`));
  if (byId.size !== g.nodes.length) out.push(err('graph', 'Every step needs its own ID.'));
  for (const n of g.nodes) if (!NODE_TYPES.includes(n.type)) out.push(err(`node:${n.id}`, 'Unknown step type.'));
  const starts = g.nodes.filter((n) => n.type === 'START');
  if (starts.length !== 1) out.push(err('graph', 'A workflow has exactly one start.'));
  if (!g.nodes.some((n) => n.type === 'END')) out.push(err('graph', 'Add an end.'));
  for (const e of g.edges) {
    const from = byId.get(e.from);
    if (!from || !byId.has(e.to)) {
      out.push(err(`edge:${e.id}`, 'This connection leads nowhere.'));
      continue;
    }
    if (!portsOf(from).includes(portOf(e, from))) out.push(err(`edge:${e.id}`, 'This connection starts at an outlet that does not exist.'));
    if (byId.get(e.to)!.type === 'START') out.push(err(`edge:${e.id}`, 'Nothing can lead back to the start.'));
  }
  const outs = new Map<string, GraphEdge[]>();
  for (const e of g.edges) (outs.get(e.from) || outs.set(e.from, []).get(e.from)!).push(e);

  // No cycles: revisions go through "request changes", which is bounded by the revision limit
  const state = new Map<string, 1 | 2>();
  let cycle = false;
  const visit = (id: string) => {
    if (state.get(id) === 2) return;
    if (state.get(id) === 1) {
      cycle = true;
      return;
    }
    state.set(id, 1);
    for (const e of outs.get(id) || []) if (byId.has(e.to)) visit(e.to);
    state.set(id, 2);
  };
  if (starts[0]) visit(starts[0].id);
  for (const n of g.nodes) if (!state.has(n.id) && starts[0]) out.push(err(`node:${n.id}`, 'This step can never be reached.'));
  for (const n of g.nodes) if (!state.has(n.id)) visit(n.id);
  if (cycle) out.push(err('graph', 'Steps may not form a loop. Use "Request changes" to send work back.'));

  for (const n of g.nodes) {
    const p = `node:${n.id}`;
    const edges = outs.get(n.id) || [];
    for (const port of portsOf(n))
      if (!edges.some((e) => portOf(e, n) === port) && !OPTIONAL_PORTS[n.type]?.includes(port))
        out.push(err(p, ['yes', 'no', 'else'].includes(port) || n.type === 'BRANCH' ? `Connect the "${port}" path.` : 'Connect this step to the next one.'));
    if (n.type === 'APPROVAL' || n.type === 'PARALLEL_APPROVAL') checkLevel({ ...(n.config || {}), id: n.id, name: n.name || n.config?.name || '' }, p, out);
    if (n.type === 'CONDITION' && !(isGroup(n.config?.conditions) && n.config.conditions.items.length)) out.push(err(p, 'Add a condition.'));
    if (n.type === 'BRANCH') {
      const branches = list<any>(n.config?.branches);
      if (!branches.length) out.push(err(p, 'Add a branch.'));
      branches.forEach((b) => !(isGroup(b.conditions) && b.conditions.items.length) && out.push(err(p, 'Every branch needs a condition.')));
    }
    if (n.type === 'WAIT' && !(n.config?.minutes >= 1 && n.config.minutes <= 525600)) out.push(err(p, 'Enter how long to wait.'));
    if (n.type === 'ESCALATION' || n.type === 'REASSIGN') checkApprovers(n.config?.approvers, p, out);
    if (n.type === 'REASSIGN' && !byId.has(n.config?.targetNodeId)) out.push(err(p, 'Choose the approval step to reassign.'));
    if (['UPDATE_STATUS', 'ADD_COMMENT', 'ADD_TAG', 'UPDATE_FIELD', 'TRIGGER_AUTOMATION'].includes(n.type)) checkAction(n.type, n.config, p, out);
    if (n.type === 'MERGE' && g.edges.filter((e) => e.to === n.id).length < 2) out.push(warn(p, 'A merge usually joins two or more paths.'));
  }

  // Every way to a successful end, or to completing the task, must pass an approval
  if (!cycle && starts[0]) {
    const seen = new Set<string>();
    const bare = (id: string) => {
      if (seen.has(id)) return;
      seen.add(id);
      const n = byId.get(id)!;
      if (n.type === 'END' && n.config?.outcome !== 'REJECTED') out.push(err(`node:${id}`, 'This end can be reached without any approval.'));
      if (n.type === 'COMPLETE_TASK') out.push(err(`node:${id}`, 'The task could be completed here without any approval.'));
      if (n.type === 'APPROVAL' || n.type === 'PARALLEL_APPROVAL') {
        // Only the rejected path is still without an approval
        for (const e of outs.get(id) || []) if (portOf(e, n) === 'rejected' && byId.has(e.to)) bare(e.to);
        if (n.config?.mandatory === false || isGroup(n.config?.entryConditions)) {
          // A level that may be skipped is no guarantee
          for (const e of outs.get(id) || []) if (portOf(e, n) === 'approved' && byId.has(e.to)) bare(e.to);
        }
        return;
      }
      for (const e of outs.get(id) || []) if (byId.has(e.to)) bare(e.to);
    };
    bare(starts[0].id);
  }
  return out;
}

/** The graph a definition runs as. Level rules become a straight line, or parallel paths that meet again. */
export function compile(def: RuleDefinition): Graph {
  if (def.builder === 'ADVANCED' && def.graph) return def.graph;
  const nodes: GraphNode[] = [{ id: 'start', type: 'START' }];
  const edges: GraphEdge[] = [];
  const link = (from: string, to: string, port?: string) => edges.push({ id: `${from}-${port || 'next'}-${to}`, from, to, port });
  const levels = def.method === 'APPROVAL' ? def.levels : [];
  levels.forEach((l, i) => nodes.push({ id: l.id, type: 'APPROVAL', name: l.name, config: { ...l, levelNumber: i + 1 } }));
  nodes.push({ id: 'end', type: 'END', config: { outcome: 'APPROVED' } });
  if (!levels.length) link('start', 'end');
  else if (def.chain === 'PARALLEL' && levels.length > 1) {
    nodes.push({ id: 'merge', type: 'MERGE' });
    for (const l of levels) {
      link('start', l.id);
      link(l.id, 'merge', 'approved');
    }
    link('merge', 'end');
  } else {
    link('start', levels[0].id);
    levels.forEach((l, i) => link(l.id, levels[i + 1]?.id || 'end', 'approved'));
  }
  return { nodes, edges };
}

/** The approval steps of a graph in the order they are met, for progress displays. */
export function approvalSteps(g: Graph): GraphNode[] {
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  const depth = new Map<string, number>();
  const walk = (id: string, d: number) => {
    if (d > g.nodes.length || (depth.get(id) ?? -1) >= d) return;
    depth.set(id, d);
    for (const e of g.edges) if (e.from === id) walk(e.to, d + 1);
  };
  const start = g.nodes.find((n) => n.type === 'START');
  if (start) walk(start.id, 0);
  return g.nodes
    .filter((n) => n.type === 'APPROVAL' || n.type === 'PARALLEL_APPROVAL')
    .sort((a, b) => (depth.get(a.id) ?? 99) - (depth.get(b.id) ?? 99))
    .map((n) => byId.get(n.id)!);
}

/** Can `target` still be reached from `from`? */
export function reaches(g: Graph, from: string, target: string): boolean {
  const seen = new Set<string>();
  const stack = g.edges.filter((e) => e.from === from).map((e) => e.to);
  while (stack.length) {
    const id = stack.pop()!;
    if (id === target) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const e of g.edges) if (e.from === id) stack.push(e.to);
  }
  return false;
}

/**
 * Cumulative mode: puts compatible level rules behind each other. Returns the reason when they cannot be combined —
 * chains that disagree are never merged silently.
 */
export function combine(defs: Array<{ name: string; def: RuleDefinition }>): { def: RuleDefinition } | { conflict: string } {
  const [first, ...rest] = defs;
  for (const { name, def } of defs) {
    if (!def.cumulative) return { conflict: `"${name}" is not marked as combinable.` };
    if (def.builder !== 'BASIC' || def.method !== 'APPROVAL' || def.chain !== 'SEQUENTIAL')
      return { conflict: `"${name}" is not a sequential level rule.` };
    for (const key of ['rejection', 'resubmission', 'statuses', 'completeOnApprove', 'allowSelf'] as const)
      if (JSON.stringify(def[key]) !== JSON.stringify(first.def[key])) return { conflict: `"${name}" and "${first.name}" disagree on ${key}.` };
  }
  const merged = normalizeDefinition(JSON.parse(JSON.stringify(first.def)));
  merged.levels = defs.flatMap(({ def }, i) => def.levels.map((l) => ({ ...l, id: `r${i + 1}-${l.id}` })));
  for (const { def } of rest) {
    const r = def.requirements;
    const m = merged.requirements;
    merged.requirements = {
      checklist: m.checklist || r.checklist,
      remarks: m.remarks || r.remarks,
      proof: m.proof || r.proof,
      subtasks: m.subtasks || r.subtasks,
      timeLogs: m.timeLogs || r.timeLogs,
      attachments: Math.max(m.attachments || 0, r.attachments || 0),
      customFieldIds: [...new Set([...(m.customFieldIds || []), ...(r.customFieldIds || [])])],
    };
    for (const k of Object.keys(merged.actions) as Array<keyof RuleDefinition['actions']>) merged.actions[k].push(...def.actions[k]);
    merged.allowBulk = merged.allowBulk && def.allowBulk;
    merged.overridable = merged.overridable && def.overridable;
  }
  if (merged.levels.length > LIMITS.levels) return { conflict: `Together they have more than ${LIMITS.levels} levels.` };
  return { def: merged };
}
