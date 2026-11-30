/** Pure helpers for the Ideas module (no React, unit tested with node:test). */

export type GroupBy = 'none' | 'department' | 'assignee' | 'priority' | 'category';
export type IdeaViewMode = 'kanban' | 'list' | 'grid' | 'calendar';

export interface IdeaViewState {
  view: IdeaViewMode;
  space: 'ALL' | 'SKETCHPAD' | 'OPEN' | 'TEAM';
  scope: 'all' | 'mine' | 'trending' | 'rejected' | 'archived';
  groupBy: GroupBy;
  sort: string;
  collapsed: string[];
  filters: Record<string, string>;
}

export const DEFAULT_VIEW_STATE: IdeaViewState = {
  view: 'kanban',
  space: 'ALL',
  scope: 'all',
  groupBy: 'none',
  sort: '',
  collapsed: [],
  filters: {},
};

const VIEWS = ['kanban', 'list', 'grid', 'calendar'];
const SPACES = ['ALL', 'SKETCHPAD', 'OPEN', 'TEAM'];
const SCOPES = ['all', 'mine', 'trending', 'rejected', 'archived'];
const GROUPS = ['none', 'department', 'assignee', 'priority', 'category'];
export const FILTER_KEYS = [
  'departmentId', 'creatorId', 'assigneeId', 'stageId', 'tag', 'priority', 'category', 'minVotes', 'conversion', 'review',
];

/** Saved preferences are untrusted: unknown or outdated values fall back to defaults. */
export function readViewState(saved: unknown): IdeaViewState {
  const raw = (saved && typeof saved === 'object' ? saved : {}) as Record<string, any>;
  const pick = <T extends string>(value: unknown, allowed: string[], fallback: T): T =>
    typeof value === 'string' && allowed.includes(value) ? (value as T) : fallback;
  const filters: Record<string, string> = {};
  if (raw.filters && typeof raw.filters === 'object') {
    for (const key of FILTER_KEYS) if (typeof raw.filters[key] === 'string') filters[key] = raw.filters[key];
  }
  return {
    view: pick(raw.view, VIEWS, 'kanban'),
    space: pick(raw.space, SPACES, 'ALL'),
    scope: pick(raw.scope, SCOPES, 'all'),
    groupBy: pick(raw.groupBy, GROUPS, 'none'),
    sort: typeof raw.sort === 'string' ? raw.sort : '',
    collapsed: Array.isArray(raw.collapsed) ? raw.collapsed.filter((x: unknown) => typeof x === 'string') : [],
    filters,
  };
}

interface Groupable {
  department: { id: string; name: string } | null;
  assignee: { id: string; displayName: string | null } | null;
  priority: string;
  category: string;
}

const PRIORITY_ORDER = ['URGENT', 'HIGH', 'MEDIUM', 'LOW'];

/** Swimlanes for the board, in a stable order with "none" last. */
export function boardGroups<T extends Groupable>(items: T[], groupBy: GroupBy): Array<{ key: string; label: string }> {
  if (groupBy === 'none') return [{ key: '', label: '' }];
  const found = new Map<string, string>();
  for (const item of items) {
    const group = groupOf(item, groupBy);
    found.set(group.key, group.label);
  }
  return Array.from(found.entries())
    .map(([key, label]) => ({ key, label }))
    .sort((a, b) => {
      if (groupBy === 'priority') return PRIORITY_ORDER.indexOf(a.key) - PRIORITY_ORDER.indexOf(b.key);
      if (!a.key || !b.key) return a.key ? -1 : 1;
      return a.label.localeCompare(b.label);
    });
}

export function groupOf(item: Groupable, groupBy: GroupBy): { key: string; label: string } {
  if (groupBy === 'department') return { key: item.department?.id || '', label: item.department?.name || 'No department' };
  if (groupBy === 'assignee') return { key: item.assignee?.id || '', label: item.assignee?.displayName || 'Unassigned' };
  if (groupBy === 'priority') return { key: item.priority, label: titleCase(item.priority) };
  if (groupBy === 'category') return { key: item.category, label: titleCase(item.category) };
  return { key: '', label: '' };
}

/** Neighbours for dropping a card at `index` of a column (the moving card excluded). */
export function dropNeighbours(columnIds: string[], movingId: string, index: number) {
  const ids = columnIds.filter((id) => id !== movingId);
  const at = Math.max(0, Math.min(index, ids.length));
  return {
    ...(at > 0 ? { afterIdeaId: ids[at - 1] } : {}),
    ...(at < ids.length ? { beforeIdeaId: ids[at] } : {}),
  };
}

/** Moves a card between columns locally so the board responds before the server answers. */
export function moveCard<C extends { id: string; total: number; items: Array<{ id: string; stageId: string | null }> }>(
  columns: C[],
  ideaId: string,
  stageId: string,
  neighbours: { afterIdeaId?: string; beforeIdeaId?: string },
): C[] {
  const card = columns.flatMap((c) => c.items).find((i) => i.id === ideaId);
  if (!card) return columns;
  return columns.map((column) => {
    const had = column.items.some((i) => i.id === ideaId);
    let items = column.items.filter((i) => i.id !== ideaId);
    if (column.id === stageId) {
      const before = neighbours.beforeIdeaId ? items.findIndex((i) => i.id === neighbours.beforeIdeaId) : -1;
      const after = neighbours.afterIdeaId ? items.findIndex((i) => i.id === neighbours.afterIdeaId) : -1;
      const at = before >= 0 ? before : after >= 0 ? after + 1 : items.length;
      items = [...items.slice(0, at), { ...card, stageId }, ...items.slice(at)];
    }
    const has = column.id === stageId;
    return { ...column, items, total: column.total + (has && !had ? 1 : !has && had ? -1 : 0) };
  });
}

/** Six weeks starting on the Monday on or before the first of the month, in local time. */
export function monthGrid(year: number, month: number): Date[] {
  const first = new Date(year, month, 1);
  const offset = (first.getDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, i) => new Date(year, month, 1 - offset + i));
}

export const dayKey = (date: Date) => `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;

/** Card preview text without Markdown markers. */
export function plainExcerpt(text: string): string {
  return text.replace(/^\s*(#{1,4}|[-*>]|\d+[.)])\s+/gm, '').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();
}

export function titleCase(value: string): string {
  return value.toLowerCase().replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
}

/** `datetime-local` value (local time) for an ISO timestamp. */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function timeAgo(iso: string, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 86400 * 30) return `${Math.floor(seconds / 86400)}d ago`;
  return new Date(iso).toLocaleDateString();
}

export const REVIEW_LABELS: Record<string, string> = {
  PENDING: 'Awaiting review',
  APPROVED: 'Approved',
  CHANGES_REQUESTED: 'Changes requested',
  REJECTED: 'Rejected',
};

export const CONVERSION_LABELS: Record<string, string> = {
  SCHEDULED: 'Scheduled',
  WAITING_APPROVAL: 'Converts after approval',
  PROCESSING: 'Converting',
  SUCCEEDED: 'Converted',
  BLOCKED: 'Conversion blocked',
  FAILED: 'Conversion failed',
  CANCELLED: 'Schedule cancelled',
};

/** Mentions are the members whose "@Name" appears in the text. */
export function mentionedIds(text: string, members: Array<{ id: string; displayName: string | null }>): string[] {
  const lower = text.toLowerCase();
  return members
    .filter((m) => m.displayName && lower.includes(`@${m.displayName.toLowerCase()}`))
    .map((m) => m.id)
    .slice(0, 20);
}

export type MarkdownInline = { type: 'text' | 'bold' | 'italic' | 'code' | 'link'; text: string; href?: string };
export type MarkdownBlock =
  | { type: 'heading' | 'paragraph' | 'quote'; content: MarkdownInline[] }
  | { type: 'ul' | 'ol'; items: MarkdownInline[][] };

/** Only http(s) and mail links are followed; anything else stays as text. */
export function parseInline(text: string): MarkdownInline[] {
  const out: MarkdownInline[] = [];
  const pattern = /(\*\*([^*]+)\*\*)|(`([^`]+)`)|(_([^_]+)_)|(\[([^\]]+)\]\(((?:https?:\/\/|mailto:)[^\s)]+)\))/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    if (match.index > last) out.push({ type: 'text', text: text.slice(last, match.index) });
    if (match[1]) out.push({ type: 'bold', text: match[2] });
    else if (match[3]) out.push({ type: 'code', text: match[4] });
    else if (match[5]) out.push({ type: 'italic', text: match[6] });
    else out.push({ type: 'link', text: match[8], href: match[9] });
    last = pattern.lastIndex;
  }
  if (last < text.length) out.push({ type: 'text', text: text.slice(last) });
  return out;
}

export function parseMarkdown(source: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) blocks.push({ type: 'paragraph', content: parseInline(paragraph.join('\n')) });
    paragraph = [];
  };
  for (const line of source.replace(/\r/g, '').split('\n')) {
    const bullet = line.match(/^\s*[-*]\s+(.*)$/);
    const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    const heading = line.match(/^#{1,4}\s+(.*)$/);
    const quote = line.match(/^>\s?(.*)$/);
    if (bullet || numbered) {
      flush();
      const type = bullet ? 'ul' : 'ol';
      const item = parseInline((bullet || numbered)![1]);
      const previous = blocks[blocks.length - 1];
      if (previous && previous.type === type) (previous as { items: MarkdownInline[][] }).items.push(item);
      else blocks.push({ type, items: [item] });
    } else if (heading || quote) {
      flush();
      blocks.push({ type: heading ? 'heading' : 'quote', content: parseInline((heading || quote)![1]) });
    } else if (!line.trim()) flush();
    else paragraph.push(line);
  }
  flush();
  return blocks;
}
