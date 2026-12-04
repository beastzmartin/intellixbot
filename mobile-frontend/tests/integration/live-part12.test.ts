/**
 * Live checks for repo unit 12 (projects) against an isolated backend.
 * Skipped unless set (never commit them):
 *   MOBILE_API_URL     isolated QA API (localhost only unless MOBILE_QA_ALLOW_REMOTE=1)
 *   MOBILE_QA_PHONE    fresh fictitious number: project OWNER
 *   MOBILE_QA_PHONE_2  fresh fictitious number: MEMBER (joins the workspace by invitation)
 *   MOBILE_QA_OTP      the QA environment's test OTP
 *
 * Journey: create from the portfolio (template list read) → add a member →
 * milestone, folder / list and task → discussion → archive and restore.
 * Also: moving a list updates both parents; a removed member cannot reopen
 * the (private) project; a duplicate discussion answer cannot duplicate an
 * entry; a file version is uploaded and downloaded with the right type.
 */

import {randomUUID} from 'crypto';

import {unwrapSuccessEnvelope} from '../../src/api/client';
import {parseAuthOutcome} from '../../src/features/auth/outcome';
import {buildTree, folderDestinations, listDestinations, mergeComments} from '../../src/features/projects/logic';
import {
  EligibleAssigneesSchema,
  FoldersSchema,
  MilestonesSchema,
  ProjectCommentsSchema,
  ProjectDetailSchema,
  ProjectFileSchema,
  ProjectFilesSchema,
  ProjectImpactSchema,
  ProjectListSchema,
  ProjectMembersSchema,
  ProjectOverviewSchema,
  ProjectSummarySchema,
  ProjectTemplatesSchema,
  TaskListRowSchema,
  TaskListRowsSchema,
} from '../../src/features/projects/schemas';
import {groupVersions} from '../../src/features/projects/tabs/FilesTab';
import {responseTypeMatches} from '../../src/features/tasks/collab/uploadRules';

const API = process.env.MOBILE_API_URL;
const OWNER = process.env.MOBILE_QA_PHONE;
const MEMBER = process.env.MOBILE_QA_PHONE_2;
const OTP = process.env.MOBILE_QA_OTP;
const localOnly = API == null || /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(API) || process.env.MOBILE_QA_ALLOW_REMOTE === '1';
const d = API != null && OWNER != null && MEMBER != null && OTP != null && localOnly ? describe : describe.skip;

type S = {token: string; userId: string};
let owner: S = {token: '', userId: ''};
let member: S = {token: '', userId: ''};
let workspaceId = '';
let projectId = '';

async function call(who: S | null, method: string, path: string, body?: unknown): Promise<{status: number; data: unknown; raw: unknown; type: string | null; text: string}> {
  const res = await fetch(`${API}/api/v1${path}`, {method, headers: {'Content-Type': 'application/json', ...(who?.token ? {Authorization: `Bearer ${who.token}`} : {})}, ...(body != null ? {body: JSON.stringify(body)} : {})});
  const text = await res.text();
  let raw: unknown = {};
  try {
    raw = text ? (JSON.parse(text) as unknown) : {};
  } catch {
    raw = text;
  }
  return {status: res.status, data: unwrapSuccessEnvelope(raw), raw, type: res.headers.get('content-type'), text};
}

async function signIn(phone: string): Promise<S> {
  const sent = await call(null, 'POST', '/auth/otp/send', {phoneNumber: phone});
  const v = await call(null, 'POST', '/auth/otp/verify', {challengeId: (sent.data as {challengeId: string}).challengeId, otp: OTP, clientPlatform: 'IOS'});
  const o = parseAuthOutcome(v.data);
  if (o?.outcome !== 'SESSION') {
    throw new Error('sign-in failed');
  }
  const s: S = {token: o.accessToken, userId: ''};
  s.userId = ((await call(s, 'GET', '/me/context')).data as {user: {id: string}}).user.id;
  return s;
}

d('live repo unit 12', () => {
  jest.setTimeout(240_000);

  beforeAll(async () => {
    owner = await signIn(OWNER as string);
    member = await signIn(MEMBER as string);
    workspaceId = ((await call(owner, 'POST', '/workspaces', {name: 'Mobile QA Part 12'})).data as {id: string}).id;
    await call(owner, 'POST', '/me/context/switch-workspace', {workspaceId});
    await call(owner, 'POST', `/workspaces/${workspaceId}/invitations`, {recipientPhoneNumber: MEMBER, invitationType: 'EMPLOYEE', assignDirectlyIfExisting: false, sendViaWhatsapp: false});
    const inv = ((await call(member, 'GET', '/me/invitations')).data as Array<{id: string; workspaceId?: string; workspace?: {id: string}}>).find(i => (i.workspaceId ?? i.workspace?.id) === workspaceId);
    await call(member, 'POST', `/invitations/${inv?.id}/accept`, {});
    expect((await call(member, 'POST', '/me/context/switch-workspace', {workspaceId})).status).toBe(200);
  });

  afterAll(async () => {
    for (const s of [owner, member]) {
      if (s.token) {
        await call(s, 'POST', '/auth/logout');
      }
    }
  });

  it('portfolio: templates, create, summary, list with sortDirection', async () => {
    expect(ProjectTemplatesSchema.safeParse((await call(owner, 'GET', `/workspaces/${workspaceId}/project-templates`)).data).success).toBe(true);
    const created = await call(owner, 'POST', `/workspaces/${workspaceId}/projects`, {name: 'QA Delivery', identifierPrefix: 'QAD', visibility: 'PRIVATE', status: 'PLANNING'});
    expect(created.status).toBe(201);
    projectId = (created.data as {id: string}).id;
    expect(ProjectSummarySchema.parse((await call(owner, 'GET', `/workspaces/${workspaceId}/projects/summary`)).data).totalProjects).toBeGreaterThanOrEqual(1);
    const list = await call(owner, 'GET', `/workspaces/${workspaceId}/projects?quickFilter=all&sortBy=name&sortDirection=asc`);
    expect(list.status).toBe(200);
    expect(ProjectListSchema.parse(list.data).some(p => p.id === projectId)).toBe(true);
    const wrong = await call(owner, 'GET', `/workspaces/${workspaceId}/projects?sortOrder=asc`);
    expect(wrong.status).toBe(400); // the DTO name matters: the app sends sortDirection
    const detail = ProjectDetailSchema.parse((await call(owner, 'GET', `/projects/${projectId}`)).data);
    expect(detail.currentUserPermissions?.manage_members).toBe(true);
    expect(ProjectOverviewSchema.safeParse((await call(owner, 'GET', `/projects/${projectId}/overview`)).data).success).toBe(true);
  });

  it('member can be added, sees the project, eligible list follows the policy', async () => {
    expect((await call(member, 'GET', `/projects/${projectId}`)).status).toBeGreaterThanOrEqual(403); // private: not yet a member
    expect((await call(owner, 'POST', `/projects/${projectId}/members`, {members: [{userId: member.userId, role: 'MEMBER'}]})).status).toBeLessThan(300);
    expect(ProjectMembersSchema.parse((await call(owner, 'GET', `/projects/${projectId}/members`)).data).some(m => m.userId === member.userId)).toBe(true);
    const seen = await call(member, 'GET', `/projects/${projectId}`);
    expect(seen.status).toBe(200);
    expect(ProjectDetailSchema.parse(seen.data).currentUserPermissions?.manage_members).toBe(false);
    expect((await call(owner, 'PATCH', `/projects/${projectId}/access`, {taskAssignmentPolicy: 'PROJECT_MEMBERS_ONLY'})).status).toBe(200);
    const el = EligibleAssigneesSchema.parse((await call(owner, 'GET', `/projects/${projectId}/eligible-assignees`)).data);
    expect(el.policy).toBe('PROJECT_MEMBERS_ONLY');
    expect(el.members.some(m => m.userId === member.userId)).toBe(true);
  });

  it('structure: milestone, folder / list, task; moving a list updates both parents', async () => {
    const ms = await call(owner, 'POST', `/projects/${projectId}/milestones`, {title: 'Beta', targetDate: new Date(Date.now() + 14 * 864e5).toISOString()});
    expect(ms.status).toBe(201);
    const f1 = (await call(owner, 'POST', `/projects/${projectId}/folders`, {name: 'Build'})).data as {id: string};
    const f2 = (await call(owner, 'POST', `/projects/${projectId}/folders`, {name: 'Launch'})).data as {id: string};
    const list = TaskListRowSchema.parse((await call(owner, 'POST', `/projects/${projectId}/task-lists`, {name: 'Sprint 1', folderId: f1.id})).data);
    const task = await call(owner, 'POST', `/task-lists/${list.id}/tasks`, {title: 'Write release notes', idempotencyKey: randomUUID(), assigneeIds: [member.userId]});
    expect(task.status).toBe(201);
    expect((await call(owner, 'POST', `/projects/${projectId}/milestones/${(ms.data as {id: string}).id}/tasks`, {taskIds: [(task.data as {id: string}).id]})).status).toBeLessThan(300);

    const before = buildTree(FoldersSchema.parse((await call(owner, 'GET', `/projects/${projectId}/folders`)).data), TaskListRowsSchema.parse((await call(owner, 'GET', `/projects/${projectId}/task-lists`)).data));
    expect(listDestinations(before, list).map(x => x.folderId)).toContain(f2.id);
    const moved = await call(owner, 'POST', `/task-lists/${list.id}/move`, {targetFolderId: f2.id});
    expect(moved.status).toBe(200);
    expect(TaskListRowSchema.parse(moved.data).folderId).toBe(f2.id);
    const after = buildTree(FoldersSchema.parse((await call(owner, 'GET', `/projects/${projectId}/folders`)).data), TaskListRowsSchema.parse((await call(owner, 'GET', `/projects/${projectId}/task-lists`)).data));
    expect(after.roots.find(n => n.folder.id === f1.id)?.lists.map(l => l.id)).not.toContain(list.id);
    expect(after.roots.find(n => n.folder.id === f2.id)?.lists.map(l => l.id)).toContain(list.id);

    // A folder cannot move into itself: the app does not offer it and the server refuses it.
    expect(folderDestinations(after, f1.id).map(x => x.folderId)).not.toContain(f1.id);
    const cyc = await call(owner, 'POST', `/folders/${f1.id}/move`, {targetParentFolderId: f1.id});
    expect(cyc.status).toBeGreaterThanOrEqual(400);

    const milestones = MilestonesSchema.parse((await call(member, 'GET', `/projects/${projectId}/milestones`)).data);
    expect(milestones[0]?.title).toBe('Beta');
  });

  it('discussion: post, pin, react, read state; a duplicate answer never duplicates an entry', async () => {
    const posted = await call(member, 'POST', `/projects/${projectId}/comments`, {content: `Ready for review @${owner.userId}`});
    expect(posted.status).toBe(201);
    expect((await call(owner, 'POST', `/projects/${projectId}/comments/${(posted.data as {id: string}).id}/pin`)).status).toBe(200);
    expect((await call(owner, 'POST', `/projects/${projectId}/comments/${(posted.data as {id: string}).id}/reactions`, {emoji: '👍'})).status).toBe(200);
    const first = ProjectCommentsSchema.parse((await call(owner, 'GET', `/projects/${projectId}/comments`)).data);
    expect(first.comments.find(c => c.id === (posted.data as {id: string}).id)?.isUnread).toBe(true);
    const second = ProjectCommentsSchema.parse((await call(owner, 'GET', `/projects/${projectId}/comments`)).data);
    const merged = mergeComments(mergeComments([], first.comments), second.comments);
    expect(merged.filter(c => c.id === (posted.data as {id: string}).id)).toHaveLength(1);
    expect(merged[0]?.isPinned).toBe(true);
    expect((await call(owner, 'POST', `/projects/${projectId}/comments/mark-read`)).status).toBe(200);
    expect(ProjectCommentsSchema.parse((await call(owner, 'GET', `/projects/${projectId}/comments`)).data).comments.every(c => c.isUnread !== true)).toBe(true);
  });

  it('files: upload, new version, download that version with the right type', async () => {
    const b64 = (s: string): string => Buffer.from(s).toString('base64');
    const v1 = ProjectFileSchema.parse((await call(owner, 'POST', `/projects/${projectId}/files`, {originalFileName: 'plan.txt', mimeType: 'text/plain', sizeBytes: 7, contentBase64: b64('plan v1')})).data);
    const v2 = ProjectFileSchema.parse((await call(owner, 'POST', `/projects/${projectId}/files/${v1.id}/versions`, {originalFileName: 'plan.txt', mimeType: 'text/plain', sizeBytes: 7, contentBase64: b64('plan v2')})).data);
    expect(v2.versionNumber).toBe(2);
    const groups = groupVersions(ProjectFilesSchema.parse((await call(member, 'GET', `/projects/${projectId}/files`)).data));
    expect(groups.find(g => g.latest.id === v2.id)?.older.map(o => o.id)).toContain(v1.id);
    const dl = await call(member, 'GET', `/projects/${projectId}/files/${v2.id}/download`);
    expect(dl.status).toBe(200);
    expect(responseTypeMatches('text/plain', dl.type)).toBe(true);
    expect(dl.text).toBe('plan v2');
  });

  it('archive → restore, impact before delete', async () => {
    expect((await call(owner, 'POST', `/projects/${projectId}/archive`)).status).toBe(200);
    expect(ProjectDetailSchema.parse((await call(owner, 'GET', `/projects/${projectId}`)).data).archivedAt).not.toBeNull();
    expect((await call(owner, 'POST', `/projects/${projectId}/restore`)).status).toBe(200);
    expect(ProjectDetailSchema.parse((await call(owner, 'GET', `/projects/${projectId}`)).data).archivedAt ?? null).toBeNull();
    const impact = ProjectImpactSchema.parse((await call(owner, 'GET', `/projects/${projectId}/impact`)).data);
    expect(impact.taskCount).toBeGreaterThanOrEqual(1);
    expect(impact.fileCount).toBeGreaterThanOrEqual(1);
  });

  it('a removed member cannot reopen the project (link or cached id)', async () => {
    expect((await call(owner, 'DELETE', `/projects/${projectId}/members/${member.userId}?transferTasksToUserId=${owner.userId}`)).status).toBe(200);
    const again = await call(member, 'GET', `/projects/${projectId}`);
    expect([403, 404]).toContain(again.status);
    expect([403, 404]).toContain((await call(member, 'GET', `/projects/${projectId}/comments`)).status);
  });
});
