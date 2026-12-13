/**
 * Pure project logic (repo unit 12): permission gating, folder / list tree and
 * valid move destinations, portfolio presentations, discussion merge (realtime
 * duplicates), event routing and destructive-impact comparison. The server
 * stays authoritative: these helpers only decide what to offer and what to
 * re-read.
 */

import type {CapabilityState} from '../../access/capabilities';
import type {RealtimeDomainEvent} from '../../infrastructure/realtime/realtimeClient';

import type {Folder, ProjectAction, ProjectComment, ProjectImpact, ProjectPermissions, ProjectRow, TaskListRow} from './schemas';

// ---------------------------------------------------------------- permissions

/**
 * A project action is offered only when the workspace grant is allowed AND the
 * server's per-project answer (`currentUserPermissions`) says yes. Unknown
 * project permissions (old server) hide the action; the server decides anyway.
 */
export function canProject(workspace: CapabilityState, perms: ProjectPermissions | undefined | null, action: ProjectAction): boolean {
  return workspace === 'allowed' && perms?.[action] === true;
}

// ---------------------------------------------------------------- tree

export const MAX_FOLDER_DEPTH = 5; // folders.service.ts FOLDER_MAX_DEPTH_EXCEEDED

export interface FolderNode {
  folder: Folder;
  depth: number;
  children: FolderNode[];
  lists: TaskListRow[];
}

export interface ProjectTree {
  roots: FolderNode[];
  rootLists: TaskListRow[];
}

const byOrder = <T extends {sortOrder?: number | null | undefined; name: string}>(a: T, b: T): number =>
  (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name);

/** Folders and lists as the server returned them, nested by server parent ids. Orphans fall back to the root. */
export function buildTree(folders: ReadonlyArray<Folder>, lists: ReadonlyArray<TaskListRow>): ProjectTree {
  const ids = new Set(folders.map(f => f.id));
  const nodes = new Map<string, FolderNode>();
  for (const f of folders) {
    nodes.set(f.id, {folder: f, depth: 1, children: [], lists: []});
  }
  const roots: FolderNode[] = [];
  for (const f of [...folders].sort(byOrder)) {
    const node = nodes.get(f.id) as FolderNode;
    const parent = f.parentFolderId != null && ids.has(f.parentFolderId) && f.parentFolderId !== f.id ? nodes.get(f.parentFolderId) : undefined;
    if (parent != null) {
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }
  const setDepth = (n: FolderNode, d: number, seen: Set<string>): void => {
    if (seen.has(n.folder.id)) {
      return; // defensive: never loop on a malformed answer
    }
    seen.add(n.folder.id);
    n.depth = d;
    n.children.forEach(c => setDepth(c, d + 1, seen));
  };
  const seen = new Set<string>();
  roots.forEach(r => setDepth(r, 1, seen));
  const rootLists: TaskListRow[] = [];
  for (const l of [...lists].sort(byOrder)) {
    const node = l.folderId != null ? nodes.get(l.folderId) : undefined;
    if (node != null) {
      node.lists.push(l);
    } else {
      rootLists.push(l);
    }
  }
  return {roots, rootLists};
}

function flatten(tree: ProjectTree): FolderNode[] {
  const out: FolderNode[] = [];
  const walk = (n: FolderNode): void => {
    out.push(n);
    n.children.forEach(walk);
  };
  tree.roots.forEach(walk);
  return out;
}

function subtreeHeight(n: FolderNode): number {
  return 1 + Math.max(0, ...n.children.map(subtreeHeight));
}

function descendants(n: FolderNode): Set<string> {
  const s = new Set<string>();
  const walk = (x: FolderNode): void => {
    s.add(x.folder.id);
    x.children.forEach(walk);
  };
  walk(n);
  return s;
}

export interface Destination {
  /** null = project root */
  folderId: string | null;
  label: string;
}

/**
 * Where a folder may move: not into itself or its descendants (cycle), not
 * where the result would be deeper than 5 levels, not where it already is.
 */
export function folderDestinations(tree: ProjectTree, folderId: string): Destination[] {
  const all = flatten(tree);
  const me = all.find(n => n.folder.id === folderId);
  if (me == null) {
    return [];
  }
  const blocked = descendants(me);
  const height = subtreeHeight(me);
  const out: Destination[] = [];
  if (me.folder.parentFolderId != null) {
    out.push({folderId: null, label: 'Project root'});
  }
  for (const n of all) {
    if (blocked.has(n.folder.id) || n.folder.id === me.folder.parentFolderId) {
      continue;
    }
    if (n.depth + height > MAX_FOLDER_DEPTH) {
      continue;
    }
    out.push({folderId: n.folder.id, label: `${'  '.repeat(n.depth - 1)}${n.folder.name}`});
  }
  return out;
}

/** Where a task list may move: any folder of the project or the root, except its current parent. Inbox lists never move. */
export function listDestinations(tree: ProjectTree, list: TaskListRow): Destination[] {
  if (list.isInbox === true) {
    return [];
  }
  const out: Destination[] = list.folderId != null ? [{folderId: null, label: 'Project root'}] : [];
  for (const n of flatten(tree)) {
    if (n.folder.id !== list.folderId) {
      out.push({folderId: n.folder.id, label: `${'  '.repeat(n.depth - 1)}${n.folder.name}`});
    }
  }
  return out;
}

/** Both parents a move touches, so both branches are re-read. */
export function affectedParents(fromFolderId: string | null | undefined, toFolderId: string | null): Array<string | null> {
  const from = fromFolderId ?? null;
  return from === toFolderId ? [from] : [from, toFolderId];
}

/** Siblings of a list (same parent) in order, for Up / Down reorder. */
export function listSiblings(tree: ProjectTree, list: TaskListRow): TaskListRow[] {
  if (list.folderId == null) {
    return tree.rootLists;
  }
  return flatten(tree).find(n => n.folder.id === list.folderId)?.lists ?? [];
}

// ---------------------------------------------------------------- portfolio

export type Presentation = 'list' | 'board' | 'timeline';

export const BOARD_COLUMNS: ReadonlyArray<{key: string; label: string; statuses: ReadonlyArray<string>}> = [
  {key: 'planning', label: 'Planning', statuses: ['PLANNING', 'NOT_STARTED']},
  {key: 'active', label: 'In progress', statuses: ['IN_PROGRESS', 'ACTIVE', 'UNDER_REVIEW']},
  {key: 'hold', label: 'On hold', statuses: ['ON_HOLD']},
  {key: 'done', label: 'Done', statuses: ['COMPLETED', 'CANCELLED', 'ARCHIVED']},
];

export function boardColumns(rows: ReadonlyArray<ProjectRow>): Array<{key: string; label: string; rows: ProjectRow[]}> {
  const cols = BOARD_COLUMNS.map(c => ({key: c.key, label: c.label, rows: rows.filter(r => c.statuses.includes(r.status))}));
  const known = new Set(BOARD_COLUMNS.flatMap(c => c.statuses));
  const other = rows.filter(r => !known.has(r.status));
  if (other.length > 0) {
    cols.push({key: 'other', label: 'Other', rows: other});
  }
  return cols;
}

export interface TimelineBar {
  row: ProjectRow;
  /** 0–1 offsets inside the shown window; null when the project has no dates. */
  start: number | null;
  end: number | null;
  overdue: boolean;
}

/** Positions from the server's start / due dates only. No dates are invented. */
export function timeline(rows: ReadonlyArray<ProjectRow>, now: number = Date.now()): {from: number; to: number; bars: TimelineBar[]} {
  const times = rows.flatMap(r => [r.startDate, r.dueDate].filter((d): d is string => d != null).map(d => Date.parse(d))).filter(Number.isFinite);
  const from = times.length > 0 ? Math.min(...times, now) : now;
  const to = times.length > 0 ? Math.max(...times, now) : now + 1;
  const span = Math.max(1, to - from);
  const pos = (d: string | null | undefined): number | null => (d == null || !Number.isFinite(Date.parse(d)) ? null : (Date.parse(d) - from) / span);
  const bars = [...rows]
    .sort((a, b) => (Date.parse(a.dueDate ?? '') || Infinity) - (Date.parse(b.dueDate ?? '') || Infinity))
    .map(row => {
      const s = pos(row.startDate);
      const e = pos(row.dueDate);
      return {
        row,
        start: s ?? e,
        end: e ?? s,
        overdue: row.dueDate != null && Date.parse(row.dueDate) < now && row.status !== 'COMPLETED' && row.status !== 'CANCELLED',
      };
    });
  return {from, to, bars};
}

// ---------------------------------------------------------------- discussion

/**
 * Merges comments by id, newest version wins; a duplicate realtime event or a
 * replayed POST answer can never create a second entry.
 */
export function mergeComments(existing: ReadonlyArray<ProjectComment>, incoming: ReadonlyArray<ProjectComment>): ProjectComment[] {
  const map = new Map(existing.map(c => [c.id, c]));
  for (const c of incoming) {
    map.set(c.id, c);
  }
  return [...map.values()].sort((a, b) => Number(b.isPinned) - Number(a.isPinned) || Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

// ---------------------------------------------------------------- realtime

export const PROJECT_EVENTS = [
  'project.created',
  'project.status.changed',
  'project.completed',
  'project.member.added',
  'project.role.changed',
  'project.access.changed',
  'project.comment.created',
  'project.comment.mention',
  'milestone.completed',
] as const;
export type ProjectEvent = (typeof PROJECT_EVENTS)[number];

export type ProjectRead = 'portfolio' | 'detail' | 'members' | 'comments' | 'milestones' | 'activity';

/**
 * Verified against the emitters (projects.service.ts, project-collaboration.service.ts,
 * project-progress.service.ts): resourceType 'project' + resourceId = projectId, except
 * milestone.completed (resource milestone, data.projectId). Access / role events force a
 * fresh detail read before anything restricted is rendered.
 */
export function routeProjectEvent(e: RealtimeDomainEvent, projectId: string | null, workspaceId: string): {name: ProjectEvent; refresh: ProjectRead[]; recheckAccess: boolean; commentId: string | null} | null {
  if (!(PROJECT_EVENTS as ReadonlyArray<string>).includes(e.eventType)) {
    return null;
  }
  if (e.workspaceId != null && e.workspaceId !== workspaceId) {
    return null;
  }
  const pid = e.resourceType === 'project' ? e.resourceId : typeof e.data?.projectId === 'string' ? e.data.projectId : null;
  const name = e.eventType as ProjectEvent;
  if (projectId != null && pid !== projectId) {
    return null;
  }
  const commentId = typeof e.data?.commentId === 'string' ? e.data.commentId : null;
  switch (name) {
    case 'project.comment.created':
    case 'project.comment.mention':
      return {name, refresh: ['comments'], recheckAccess: false, commentId};
    case 'milestone.completed':
      return {name, refresh: ['milestones', 'detail', 'activity'], recheckAccess: false, commentId: null};
    case 'project.member.added':
    case 'project.role.changed':
    case 'project.access.changed':
      return {name, refresh: ['detail', 'members', 'portfolio'], recheckAccess: true, commentId: null};
    default:
      return {name, refresh: ['detail', 'portfolio', 'activity'], recheckAccess: false, commentId: null};
  }
}

// ---------------------------------------------------------------- impact

export function impactChanged(before: ProjectImpact, after: ProjectImpact): boolean {
  return before.taskCount !== after.taskCount || before.memberCount !== after.memberCount || before.milestoneCount !== after.milestoneCount || before.fileCount !== after.fileCount;
}

export function describeImpact(i: ProjectImpact): string {
  const part = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;
  return `${part(i.taskCount, 'task')}, ${part(i.milestoneCount, 'milestone')}, ${part(i.fileCount, 'file')} and ${part(i.memberCount, 'member')} will be affected.`;
}

export const PROGRESS_STATUSES = ['NOT_STARTED', 'IN_PROGRESS', 'ON_TRACK', 'AT_RISK', 'DELAYED', 'COMPLETED'] as const;
export const PROJECT_STATUSES = ['PLANNING', 'NOT_STARTED', 'IN_PROGRESS', 'ACTIVE', 'ON_HOLD', 'UNDER_REVIEW', 'COMPLETED', 'CANCELLED'] as const;

export function label(v: string | null | undefined): string {
  return v == null ? '' : v.charAt(0) + v.slice(1).toLowerCase().replace(/_/g, ' ');
}

/** Numeric 0–100 progress when known and finite; null when untracked or omitted. */
export function knownProgress(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function isProjectOverdue(row: Pick<ProjectRow, 'dueDate' | 'status'>, now: number = Date.now()): boolean {
  return row.dueDate != null && Date.parse(row.dueDate) < now && row.status !== 'COMPLETED' && row.status !== 'CANCELLED';
}
