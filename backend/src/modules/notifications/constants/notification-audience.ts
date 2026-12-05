/**
 * Notification Engine V2 — audience specification.
 *
 * An audience is a set of recipient types (dynamic sources such as
 * TASK_ASSIGNEE or DIRECT_REPORTS) plus an optional `AudienceSpec` that
 * parameterizes the selector types (which teams, which departments, which
 * permissions, which clients) and lists exclusions.
 *
 * Everything here is pure so it can be unit tested without a database. The
 * recipient service resolves the spec against live membership at delivery
 * time, so dynamic audiences always reflect current membership.
 */

export interface AudienceExclusions {
  userIds?: string[];
  roleKeys?: string[];
  recipientTypes?: string[];
  departmentIds?: string[];
  teamIds?: string[];
  /** Exclude guests, project collaborators and client users. */
  externalUsers?: boolean;
}

export interface AudienceSpec {
  teamIds?: string[];
  departmentIds?: string[];
  includeSubDepartments?: boolean;
  permissionKeys?: string[];
  clientIds?: string[];
  exclude?: AudienceExclusions;
}

/** Hard ceilings so one rule cannot fan out without bound. */
export const AUDIENCE_LIMITS = {
  maxSelectorIds: 200,
  maxExcludedIds: 500,
  maxReportDepth: 10,
  maxResolvedRecipients: 5000,
  maxPermissionScanMembers: 2000,
} as const;

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const KEY_RE = /^[A-Za-z0-9_.:-]{1,100}$/;

function cleanList(v: unknown, re: RegExp, max: number): string[] {
  if (!Array.isArray(v)) return [];
  const out = new Set<string>();
  for (const item of v) {
    if (typeof item !== 'string') continue;
    const s = item.trim();
    if (re.test(s)) out.add(s);
    if (out.size >= max) break;
  }
  return Array.from(out);
}

/**
 * Normalizes untrusted input (request body or stored JSON) into a safe spec.
 * Unknown keys are dropped, ids must look like ids, lists are capped.
 */
export function normalizeAudienceSpec(raw: unknown): AudienceSpec {
  let src: any = raw;
  if (typeof raw === 'string') {
    try {
      src = JSON.parse(raw);
    } catch {
      src = {};
    }
  }
  if (!src || typeof src !== 'object' || Array.isArray(src)) return {};
  const max = AUDIENCE_LIMITS.maxSelectorIds;
  const spec: AudienceSpec = {};
  const teamIds = cleanList(src.teamIds, ID_RE, max);
  const departmentIds = cleanList(src.departmentIds, ID_RE, max);
  const permissionKeys = cleanList(src.permissionKeys, KEY_RE, 50);
  const clientIds = cleanList(src.clientIds, ID_RE, max);
  if (teamIds.length) spec.teamIds = teamIds;
  if (departmentIds.length) spec.departmentIds = departmentIds;
  if (src.includeSubDepartments === true) spec.includeSubDepartments = true;
  if (permissionKeys.length) spec.permissionKeys = permissionKeys;
  if (clientIds.length) spec.clientIds = clientIds;

  const ex = src.exclude;
  if (ex && typeof ex === 'object' && !Array.isArray(ex)) {
    const exMax = AUDIENCE_LIMITS.maxExcludedIds;
    const exclude: AudienceExclusions = {};
    const userIds = cleanList(ex.userIds, ID_RE, exMax);
    const roleKeys = cleanList(ex.roleKeys, KEY_RE, 50);
    const recipientTypes = cleanList(ex.recipientTypes, /^[A-Z_]{1,40}$/, 40);
    const exDepts = cleanList(ex.departmentIds, ID_RE, max);
    const exTeams = cleanList(ex.teamIds, ID_RE, max);
    if (userIds.length) exclude.userIds = userIds;
    if (roleKeys.length) exclude.roleKeys = roleKeys;
    if (recipientTypes.length) exclude.recipientTypes = recipientTypes;
    if (exDepts.length) exclude.departmentIds = exDepts;
    if (exTeams.length) exclude.teamIds = exTeams;
    if (ex.externalUsers === true) exclude.externalUsers = true;
    if (Object.keys(exclude).length) spec.exclude = exclude;
  }
  return spec;
}

export function isEmptyAudienceSpec(spec: AudienceSpec | null | undefined): boolean {
  return !spec || Object.keys(spec).length === 0;
}

/**
 * Expands department ids to include every descendant. Cycle-safe: a
 * department reached twice is visited once.
 */
export function expandDepartmentSubtree(
  rootIds: string[],
  edges: Array<{ id: string; parentDepartmentId: string | null }>,
): string[] {
  const children = new Map<string, string[]>();
  for (const e of edges) {
    if (!e.parentDepartmentId) continue;
    const list = children.get(e.parentDepartmentId) || [];
    list.push(e.id);
    children.set(e.parentDepartmentId, list);
  }
  const seen = new Set<string>();
  const stack = [...rootIds];
  while (stack.length) {
    const id = stack.pop() as string;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const c of children.get(id) || []) stack.push(c);
  }
  return Array.from(seen);
}

/**
 * Walks a reporting graph (userId -> reportingManagerId).
 * - `managersAbove(subject, 2)` returns [manager, skipLevelManager].
 * - `reportsBelow(subject)` returns direct reports and, when `transitive`,
 *   every indirect report down to `maxDepth`. Cycle-safe.
 */
export function managersAbove(
  subjectId: string,
  managerOf: Map<string, string | null>,
  levels: number,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>([subjectId]);
  let cur: string | null | undefined = subjectId;
  for (let i = 0; i < levels; i++) {
    const next: string | null | undefined = cur ? managerOf.get(cur) : null;
    if (!next || seen.has(next)) break;
    out.push(next);
    seen.add(next);
    cur = next;
  }
  return out;
}

export function reportsBelow(
  subjectId: string,
  managerOf: Map<string, string | null>,
  transitive: boolean,
  maxDepth: number = AUDIENCE_LIMITS.maxReportDepth,
): { direct: string[]; indirect: string[] } {
  const reportsOf = new Map<string, string[]>();
  for (const [uid, mgr] of managerOf) {
    if (!mgr || mgr === uid) continue;
    const list = reportsOf.get(mgr) || [];
    list.push(uid);
    reportsOf.set(mgr, list);
  }
  const direct = Array.from(new Set(reportsOf.get(subjectId) || [])).filter((u) => u !== subjectId);
  if (!transitive) return { direct, indirect: [] };
  const seen = new Set<string>([subjectId, ...direct]);
  const indirect: string[] = [];
  let frontier = direct;
  for (let depth = 1; depth < maxDepth && frontier.length; depth++) {
    const next: string[] = [];
    for (const m of frontier) {
      for (const r of reportsOf.get(m) || []) {
        if (seen.has(r)) continue;
        seen.add(r);
        indirect.push(r);
        next.push(r);
      }
    }
    frontier = next;
  }
  return { direct, indirect };
}

export interface ExclusionFacts {
  userId: string;
  sourceTypes: string[];
  roleKey?: string | null;
  memberType?: string | null;
  departmentIds: string[];
  teamIds: string[];
  isExternal: boolean;
}

/** Returns the exclusion reason code, or null when the candidate stays. */
export function exclusionReason(facts: ExclusionFacts, exclude: AudienceExclusions | undefined): string | null {
  if (!exclude) return null;
  if (exclude.userIds?.includes(facts.userId)) return 'EXCLUDED_USER';
  if (exclude.externalUsers && facts.isExternal) return 'EXCLUDED_EXTERNAL_USER';
  if (exclude.roleKeys?.length) {
    const keys = [facts.roleKey, facts.memberType].filter(Boolean) as string[];
    if (keys.some((k) => exclude.roleKeys!.includes(k))) return 'EXCLUDED_ROLE';
  }
  if (exclude.departmentIds?.length && facts.departmentIds.some((d) => exclude.departmentIds!.includes(d))) {
    return 'EXCLUDED_DEPARTMENT';
  }
  if (exclude.teamIds?.length && facts.teamIds.some((t) => exclude.teamIds!.includes(t))) {
    return 'EXCLUDED_TEAM';
  }
  if (exclude.recipientTypes?.length) {
    // Excluding a source type removes the person only if every reason they
    // were included came from excluded sources.
    const remaining = facts.sourceTypes.filter((s) => !exclude.recipientTypes!.includes(s));
    if (facts.sourceTypes.length > 0 && remaining.length === 0) return 'EXCLUDED_RECIPIENT_TYPE';
  }
  return null;
}

export const EXCLUSION_REASON_LABELS: Record<string, string> = {
  SELF_SUPPRESSED: 'The person who caused the event is not notified about it',
  EXCLUDED_USER: 'Excluded by name',
  EXCLUDED_EXTERNAL_USER: 'External users are excluded',
  EXCLUDED_ROLE: 'Excluded by role',
  EXCLUDED_DEPARTMENT: 'Excluded by department',
  EXCLUDED_TEAM: 'Excluded by team',
  EXCLUDED_RECIPIENT_TYPE: 'Only matched an excluded audience',
  USER_INACTIVE: 'Account is inactive or deleted',
  NO_ACTIVE_MEMBERSHIP: 'Not an active member of this workspace',
  MEMBERSHIP_EXPIRED: 'Workspace access has expired',
  WORKSPACE_OR_ORG_INACTIVE: 'Workspace or organization is inactive',
  SIGNIN_POLICY_BLOCKED: 'Blocked by the sign-in policy',
  CLIENT_EVENT_NOT_CLIENT_FACING: 'This event is internal and never goes to clients',
  AUDIENCE_LIMIT_REACHED: 'Audience exceeded the safety limit',
};

export function describeExclusion(reason: string): string {
  return EXCLUSION_REASON_LABELS[reason] || 'No access to the related item';
}

/**
 * Events clients may receive. Clients and their contacts only ever get
 * events on this list, and only for projects their client is linked to.
 */
export const CLIENT_FACING_EVENT_KEYS = new Set([
  'client.invitation.accepted',
  'milestone.completed',
  'project.completed',
  'project.status.changed',
  'task.client_request.created',
]);

export function isClientFacingEvent(eventKey: string | null | undefined): boolean {
  if (!eventKey) return false;
  return CLIENT_FACING_EVENT_KEYS.has(eventKey);
}
