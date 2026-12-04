/**
 * Repo unit 12: tree / move rules, portfolio presentations, discussion merge
 * (duplicate events), event routing, impact, permission gating, form diff,
 * file versions, deep links, schema stripping, offline replay.
 */

const mockState = {current: 1, c: new AbortController()};
jest.mock('../../../src/features/workspaces', () => ({
  workspaceContext: {
    isCurrent: (e: number) => e === mockState.current,
    scopeSignal: () => mockState.c.signal,
    revalidate: jest.fn().mockResolvedValue(undefined),
    onScopeChange: jest.fn(() => () => undefined),
  },
}));
jest.mock('../../../src/session', () => ({
  sessionManager: {performProtectedRequest: jest.fn(), subscribeToSessionChanges: jest.fn(() => () => undefined)},
  refreshCoordinator: {getAccessToken: jest.fn(() => 'tok')},
}));

import {
  affectedParents,
  boardColumns,
  buildTree,
  canProject,
  describeImpact,
  folderDestinations,
  impactChanged,
  listDestinations,
  listSiblings,
  mergeComments,
  routeProjectEvent,
  timeline,
} from '../../../src/features/projects/logic';
import {milestoneReplayDecision, replayMilestoneStatus, replayProjectComment} from '../../../src/features/projects/projectOfflineService';
import {ProjectFileSchema, ProjectMembersSchema, EligibleAssigneesSchema, type Folder, type ProjectComment, type ProjectRow, type TaskListRow} from '../../../src/features/projects/schemas';
import {projectNamespaces} from '../../../src/features/projects/screens/ProjectDetailScreen';
import {projectBody, validateProjectForm} from '../../../src/features/projects/screens/ProjectFormSheet';
import {groupVersions} from '../../../src/features/projects/tabs/FilesTab';
import type {ConfirmedScope} from '../../../src/features/workspaces/types';
import {parseDeepLink} from '../../../src/infrastructure/deep-linking/deepLinkParser';
import {safeProjectFilePath} from '../../../src/infrastructure/downloads/secureAttachment';
import {readPickedFileBase64} from '../../../src/infrastructure/files/filePicker';
import {outboxQueue, type OutboxMutation} from '../../../src/infrastructure/offline/outboxQueue';
import {resetPersistentStorageAdapter, setPersistentStorageAdapter} from '../../../src/infrastructure/offline/storageAdapter';
import {sessionManager} from '../../../src/session';

const scope = {epoch: 1, accountId: 'u1', workspaceId: 'ws-1', organizationId: 'org-1'} as unknown as ConfirmedScope;
const req = sessionManager.performProtectedRequest as jest.Mock;

const f = (id: string, parent: string | null, sortOrder = 0): Folder => ({id, projectId: 'p', parentFolderId: parent, name: id, sortOrder});
const l = (id: string, folderId: string | null, sortOrder = 0, isInbox = false): TaskListRow => ({id, projectId: 'p', folderId, name: id, sortOrder, isInbox});

// A → B → C → D (depth 4); E at root
const folders = [f('A', null, 1), f('B', 'A'), f('C', 'B'), f('D', 'C'), f('E', null, 2)];
const lists = [l('L1', 'A', 2), l('L0', 'A', 1), l('R1', null), l('IN', null, 0, true)];

describe('project tree', () => {
  const tree = buildTree(folders, lists);

  it('nests by server parent ids and orders by server sortOrder', () => {
    expect(tree.roots.map(r => r.folder.id)).toEqual(['A', 'E']);
    expect(tree.roots[0]?.children[0]?.children[0]?.children[0]?.depth).toBe(4);
    expect(tree.roots[0]?.lists.map(x => x.id)).toEqual(['L0', 'L1']);
    expect(tree.rootLists.map(x => x.id).sort()).toEqual(['IN', 'R1']);
  });

  it('never loops on a malformed (cyclic) answer', () => {
    const t = buildTree([f('X', 'Y'), f('Y', 'X')], []);
    expect(t.roots).toEqual([]); // both claim a parent; neither becomes a root, and nothing recurses forever
  });

  it('refuses cyclic and too-deep folder destinations', () => {
    const forB = folderDestinations(tree, 'B').map(d => d.folderId);
    expect(forB).not.toContain('B');
    expect(forB).not.toContain('C'); // descendant
    expect(forB).not.toContain('D');
    expect(forB).not.toContain('A'); // current parent
    expect(forB).toContain(null); // root is allowed
    expect(forB).toContain('E'); // E depth 1 + subtree B (3) = 4 ≤ 5
    expect(folderDestinations(tree, 'E').map(d => d.folderId)).toContain('D'); // D depth 4 + E height 1 = exactly 5 levels: allowed
  });

  it('applies the 5-level limit with the moved subtree height', () => {
    const deep = buildTree([...folders, f('Z', null), f('Z2', 'Z')], []);
    // Z subtree height 2; D is depth 4 → 6 levels: not offered
    expect(folderDestinations(deep, 'Z').map(d => d.folderId)).not.toContain('D');
    expect(folderDestinations(deep, 'Z').map(d => d.folderId)).toContain('C'); // 3 + 2 = 5
  });

  it('offers list destinations except the current parent and never for the inbox', () => {
    const d = listDestinations(tree, lists[0] as TaskListRow).map(x => x.folderId);
    expect(d).toContain(null);
    expect(d).not.toContain('A');
    expect(listDestinations(tree, l('IN', null, 0, true))).toEqual([]);
  });

  it('names both parents of a move for refresh', () => {
    expect(affectedParents('A', null)).toEqual(['A', null]);
    expect(affectedParents(null, 'E')).toEqual([null, 'E']);
    expect(affectedParents('A', 'A')).toEqual(['A']);
  });

  it('finds siblings for Up / Down', () => {
    expect(listSiblings(tree, lists[0] as TaskListRow).map(x => x.id)).toEqual(['L0', 'L1']);
  });
});

const row = (id: string, status: string, startDate: string | null, dueDate: string | null): ProjectRow =>
  ({id, workspaceId: 'ws', name: id, status, progress: 10, createdAt: 'x', updatedAt: 'x', startDate, dueDate}) as ProjectRow;

describe('portfolio presentations', () => {
  it('groups the board by server status, keeping unknown statuses visible', () => {
    const cols = boardColumns([row('a', 'ACTIVE', null, null), row('b', 'ON_HOLD', null, null), row('c', 'NEW_THING', null, null)]);
    expect(cols.find(c => c.key === 'active')?.rows.map(r => r.id)).toEqual(['a']);
    expect(cols.find(c => c.key === 'other')?.rows.map(r => r.id)).toEqual(['c']);
  });

  it('places timeline bars only from server dates and flags overdue', () => {
    const now = Date.parse('2026-12-04T00:00:00Z');
    const t = timeline([row('late', 'ACTIVE', '2026-11-01', '2026-11-20'), row('none', 'ACTIVE', null, null), row('due', 'ACTIVE', '2026-12-01', '2027-01-01')], now);
    const late = t.bars.find(b => b.row.id === 'late');
    expect(late?.overdue).toBe(true);
    expect(late?.start).toBe(0);
    expect(t.bars.find(b => b.row.id === 'none')?.start).toBeNull();
    expect(t.bars.find(b => b.row.id === 'due')?.end).toBe(1);
  });
});

const comment = (id: string, createdAt: string, extra: Partial<ProjectComment> = {}): ProjectComment => ({id, authorId: 'u', content: id, isPinned: false, createdAt, ...extra});

describe('discussion', () => {
  it('a duplicate event / answer never duplicates an entry; pinned first', () => {
    const a = comment('a', '2026-12-01T00:00:00Z');
    const b = comment('b', '2026-12-02T00:00:00Z');
    const merged = mergeComments([a, b], [b, {...b, content: 'edited'}, comment('p', '2026-12-03T00:00:00Z', {isPinned: true})]);
    expect(merged.map(c => c.id)).toEqual(['p', 'a', 'b']);
    expect(merged.find(c => c.id === 'b')?.content).toBe('edited');
  });
});

describe('realtime routing', () => {
  it('accepts verified events for this project only', () => {
    expect(routeProjectEvent({eventType: 'project.comment.created', workspaceId: 'ws-1', resourceType: 'project', resourceId: 'p1', data: {commentId: 'c9'}}, 'p1', 'ws-1')).toMatchObject({refresh: ['comments'], commentId: 'c9'});
    expect(routeProjectEvent({eventType: 'project.comment.created', resourceType: 'project', resourceId: 'p2'}, 'p1', 'ws-1')).toBeNull();
    expect(routeProjectEvent({eventType: 'project.comment.created', workspaceId: 'ws-2', resourceType: 'project', resourceId: 'p1'}, 'p1', 'ws-1')).toBeNull();
    expect(routeProjectEvent({eventType: 'project.secret', resourceType: 'project', resourceId: 'p1'}, 'p1', 'ws-1')).toBeNull();
  });

  it('access and role events force a fresh read before rendering', () => {
    for (const ev of ['project.access.changed', 'project.role.changed', 'project.member.added']) {
      expect(routeProjectEvent({eventType: ev, resourceType: 'project', resourceId: 'p1'}, 'p1', 'ws-1')?.recheckAccess).toBe(true);
    }
  });

  it('routes milestone events by data.projectId', () => {
    expect(routeProjectEvent({eventType: 'milestone.completed', resourceType: 'milestone', resourceId: 'm1', data: {projectId: 'p1'}}, 'p1', 'ws-1')?.refresh).toContain('milestones');
  });
});

describe('impact, permissions, form', () => {
  it('detects a changed impact so the person decides again', () => {
    const a = {taskCount: 3, memberCount: 2, milestoneCount: 1, fileCount: 0};
    expect(impactChanged(a, {...a})).toBe(false);
    expect(impactChanged(a, {...a, taskCount: 4})).toBe(true);
    expect(describeImpact(a)).toBe('3 tasks, 1 milestone, 0 files and 2 members will be affected.');
  });

  it('needs both the workspace grant and the per-project answer', () => {
    expect(canProject('allowed', {manage_files: true}, 'manage_files')).toBe(true);
    expect(canProject('allowed', {manage_files: false}, 'manage_files')).toBe(false);
    expect(canProject('denied', {manage_files: true}, 'manage_files')).toBe(false);
    expect(canProject('allowed', undefined, 'manage_files')).toBe(false);
  });

  it('builds create and edit bodies from changed fields only', () => {
    const base = {name: 'A', description: '', identifierPrefix: '', status: 'PLANNING', priority: 'MEDIUM', visibility: 'WORKSPACE', startDate: '', dueDate: '', templateId: null};
    expect(projectBody(base, {...base, name: 'B'}, false)).toEqual({name: 'B'});
    expect(projectBody(base, {...base, dueDate: ''}, false)).toEqual({});
    expect(projectBody({...base, dueDate: '2026-12-31'}, {...base, dueDate: ''}, false)).toEqual({dueDate: null});
    expect(projectBody(base, {...base, name: 'New', identifierPrefix: 'ops', templateId: 't1'}, true)).toMatchObject({name: 'New', identifierPrefix: 'OPS', templateId: 't1'});
    expect(validateProjectForm({...base, name: ' '}).name).toBeDefined();
    expect(validateProjectForm({...base, identifierPrefix: '1X'}).identifierPrefix).toBeDefined();
    expect(validateProjectForm({...base, startDate: '2026-12-10', dueDate: '2026-12-01'}).dueDate).toBeDefined();
  });
});

describe('files', () => {
  const file = (id: string, v: number, group: string | null, createdAt = '2026-12-01T00:00:00Z') => ProjectFileSchema.parse({id, originalFileName: 'a.txt', mimeType: 'text/plain', sizeBytes: 5, versionNumber: v, versionGroupId: group, createdAt, storageKey: 'secret', storageProvider: 'LOCAL', checksum: 'x'});

  it('strips storage internals', () => {
    expect(JSON.stringify(file('f', 1, null))).not.toMatch(/secret|storageProvider|checksum/);
  });

  it('groups versions with the newest first', () => {
    const g = groupVersions([file('v1', 1, 'grp'), file('v2', 2, 'grp'), file('solo', 1, null)]);
    const grp = g.find(x => x.latest.id === 'v2');
    expect(grp?.older.map(o => o.id)).toEqual(['v1']);
    expect(g.find(x => x.latest.id === 'solo')?.older).toEqual([]);
  });

  it('builds download paths only from safe ids', () => {
    expect(safeProjectFilePath('p1', 'f1')).toBe('/projects/p1/files/f1/download');
    expect(safeProjectFilePath('p1', '../x')).toBeNull();
  });

  it('refuses to read oversize files before touching them', async () => {
    const fetchImpl = jest.fn();
    expect(await readPickedFileBase64({uri: 'file:///a', name: 'a', mimeType: 'text/plain', sizeBytes: 30 * 1024 * 1024}, 25 * 1024 * 1024, fetchImpl as unknown as typeof fetch)).toMatchObject({ok: false});
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('schemas', () => {
  it('drops workspace-member internals from members and eligible assignees', () => {
    const m = ProjectMembersSchema.parse([{userId: 'u', role: 'MEMBER', user: {id: 'u', displayName: 'Ana', departmentMemberships: [], phoneNumber: '+91'}}]);
    expect(JSON.stringify(m)).not.toMatch(/phoneNumber|departmentMemberships/);
    const e = EligibleAssigneesSchema.parse({policy: 'ANY_WORKSPACE_MEMBER', members: [{userId: 'u', allowedLoginMethods: ['OTP'], guestPermissions: {}, user: {id: 'u'}}]});
    expect(JSON.stringify(e)).not.toMatch(/allowedLoginMethods|guestPermissions/);
  });
});

describe('deep links', () => {
  it('opens a project or one of its destinations; refuses unknown sub-routes', () => {
    expect(parseDeepLink('atmp://projects')).toEqual({kind: 'projects_home', workspaceId: undefined});
    expect(parseDeepLink('atmp://workspaces/ws-1/projects/p-1/files')).toEqual({kind: 'project', workspaceId: 'ws-1', projectId: 'p-1', tab: 'files'});
    expect(parseDeepLink('https://app.atmp.io/projects/p-1/milestones')).toMatchObject({kind: 'project', tab: 'milestones'});
    expect(parseDeepLink('atmp://projects/p-1/settings')).toBeNull();
  });

  it('knows which saved snapshots to delete when access is refused', () => {
    expect(projectNamespaces('p1')).toEqual(['project:p1', 'project-milestones:p1', 'project-comments:p1']);
  });
});

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => Promise.resolve(m.get(k) ?? null),
    setItem: (k: string, v: string) => {
      m.set(k, v);
      return Promise.resolve();
    },
    removeItem: (k: string) => {
      m.delete(k);
      return Promise.resolve();
    },
    getAllKeys: () => Promise.resolve([...m.keys()]),
    multiRemove: (ks: readonly string[]) => {
      ks.forEach(k => m.delete(k));
      return Promise.resolve();
    },
  };
}

describe('offline project writes', () => {
  beforeEach(async () => {
    req.mockReset();
    setPersistentStorageAdapter(memoryStorage() as unknown as Parameters<typeof setPersistentStorageAdapter>[0]);
    await outboxQueue.__resetForTests();
  });
  afterAll(() => resetPersistentStorageAdapter());

  it('decides milestone replays from the current server status', () => {
    expect(milestoneReplayDecision('UPCOMING', 'COMPLETED', 'UPCOMING')).toBe('send');
    expect(milestoneReplayDecision('COMPLETED', 'COMPLETED', 'UPCOMING')).toBe('already_done');
    expect(milestoneReplayDecision('ON_HOLD', 'COMPLETED', 'UPCOMING')).toBe('conflict');
    expect(milestoneReplayDecision(null, 'COMPLETED', 'UPCOMING')).toBe('gone');
  });

  it('keeps the original from-status when a queued milestone change is replaced', async () => {
    await outboxQueue.enqueueMilestoneStatus(scope, {projectId: 'p', milestoneId: 'm', status: 'IN_PROGRESS', fromStatus: 'UPCOMING'});
    const second = await outboxQueue.enqueueMilestoneStatus(scope, {projectId: 'p', milestoneId: 'm', status: 'COMPLETED', fromStatus: 'IN_PROGRESS'});
    expect(second.payload.fromStatus).toBe('UPCOMING');
    expect(outboxQueue.getForScope(scope)).toHaveLength(1);
  });

  const mutation = (kind: 'project.comment' | 'milestone.status', payload: object): OutboxMutation =>
    ({localMutationId: 'm', idempotencyKey: 'k', accountId: 'u1', workspaceId: 'ws-1', organizationId: 'org-1', queuedAt: '2026-12-04T10:00:00Z', status: 'syncing', kind, payload}) as OutboxMutation;

  it('does not post a queued project comment twice', async () => {
    req.mockResolvedValueOnce({ok: true, status: 200, data: {comments: [{id: 'c', authorId: 'u1', content: 'hi', isPinned: false, createdAt: '2026-12-04T10:00:03Z'}], lastReadAt: null}});
    const r = await replayProjectComment(scope, mutation('project.comment', {projectId: 'p', content: 'hi'}));
    expect(r.outcome).toBe('succeeded');
    expect(req).toHaveBeenCalledTimes(1);
  });

  it('turns a competing milestone change into a conflict without sending', async () => {
    req.mockResolvedValueOnce({ok: true, status: 200, data: [{id: 'm1', title: 'M', targetDate: 'x', status: 'ON_HOLD', progress: 0}]});
    const r = await replayMilestoneStatus(scope, mutation('milestone.status', {projectId: 'p', milestoneId: 'm1', status: 'COMPLETED', fromStatus: 'UPCOMING'}));
    expect(r.outcome).toBe('conflict');
    expect(req).toHaveBeenCalledTimes(1);
  });

  it('a revoked member cannot replay into the project', async () => {
    req.mockResolvedValueOnce({ok: false, status: 403, isNetworkError: false, isCancelled: false, problem: {type: 'about:blank', title: 'x', status: 403, detail: 'No access'}});
    const r = await replayProjectComment(scope, mutation('project.comment', {projectId: 'p', content: 'hi'}));
    expect(r.outcome).toBe('failed');
    expect(req).toHaveBeenCalledTimes(1);
  });
});
