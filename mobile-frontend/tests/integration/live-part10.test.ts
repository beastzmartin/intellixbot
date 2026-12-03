/**
 * Live checks for repo unit 10 (task editing & collaboration) against a real
 * backend. Skipped unless these are set (never commit them):
 *   MOBILE_API_URL   the isolated QA API, e.g. http://127.0.0.1:4310 (own *_test database)
 *   MOBILE_QA_PHONE  a fresh fictitious E.164 number from the QA range
 *   MOBILE_QA_OTP    the QA environment's test OTP
 * The test refuses any API that is not on localhost unless MOBILE_QA_ALLOW_REMOTE=1.
 *
 * Journey: create a task → edit it (and hit a stale version) → assign it and
 * see it in the workload → reassign → comment with a mention and react →
 * attach a file, preview it, remove it → watchers and activity → bulk complete,
 * plus a refused bulk action. Every answer is validated with the app's own schemas.
 */

import {randomUUID} from 'crypto';

import {unwrapSuccessEnvelope} from '../../src/api/client';
import {parseAuthOutcome} from '../../src/features/auth/outcome';
import {
  BulkResultSchema,
  CreatedCommentSchema,
  FileAssetSchema,
  PickerContextSchema,
  ReactionToggleSchema,
  StatusListSchema,
  TaskActivityListSchema,
  TaskAttachmentSchema,
  TaskAttachmentsSchema,
  TaskCommentsSchema,
  WatchersSchema,
} from '../../src/features/tasks/api/collabSchemas';
import {CreateUnifiedResponseSchema, TaskDetailSchema} from '../../src/features/tasks/api/schemas';
import {outcomesFromBulk, summarise} from '../../src/features/tasks/collab/bulkOutcome';
import {encodeMentions, renderMentions} from '../../src/features/tasks/collab/mentions';
import {responseTypeMatches} from '../../src/features/tasks/collab/uploadRules';
import {buildEditPatch, snapshotFromDetail} from '../../src/features/tasks/editor/editDiff';
import {WorkloadResponseSchema} from '../../src/features/workload/api';

const API = process.env.MOBILE_API_URL;
const PHONE = process.env.MOBILE_QA_PHONE;
const OTP = process.env.MOBILE_QA_OTP;
const localOnly = API == null || /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(API) || process.env.MOBILE_QA_ALLOW_REMOTE === '1';
const enabled = API != null && PHONE != null && OTP != null && localOnly;
const d = enabled ? describe : describe.skip;

let token = '';
let workspaceId = '';
let userId = '';
let grants = new Set<string>();

async function call(method: string, path: string, body?: unknown): Promise<{status: number; data: unknown; raw: unknown}> {
  const res = await fetch(`${API}/api/v1${path}`, {
    method,
    headers: {'Content-Type': 'application/json', ...(token ? {Authorization: `Bearer ${token}`} : {})},
    ...(body != null ? {body: JSON.stringify(body)} : {}),
  });
  const text = await res.text();
  const raw = text ? (JSON.parse(text) as unknown) : {};
  return {status: res.status, data: unwrapSuccessEnvelope(raw), raw};
}

function code(raw: unknown): string | undefined {
  const e = (raw as {error?: {code?: unknown}}).error;
  return typeof e?.code === 'string' ? e.code : undefined;
}

/** Node's FormData/Blob (the RN typings in this project describe the RN shape). */
function nodeForm(fields: Array<[string, string]>, file: {text: string; type: string; name: string}): FormData {
  const form = new FormData() as unknown as {append: (n: string, v: unknown, f?: string) => void};
  const NodeBlob = Blob as unknown as new (parts: string[], opts: {type: string}) => unknown;
  form.append('file', new NodeBlob(file.text === '' ? [] : [file.text], {type: file.type}), file.name);
  for (const [k, v] of fields) {
    form.append(k, v);
  }
  return form as unknown as FormData;
}

async function createTask(title: string): Promise<string> {
  const key = randomUUID();
  const r = await call('POST', `/workspaces/${workspaceId}/tasks/unified`, {title, idempotencyKey: key});
  expect(r.status).toBe(201);
  const parsed = CreateUnifiedResponseSchema.parse(r.data);
  // Same key again: the server must not create a second task.
  const again = await call('POST', `/workspaces/${workspaceId}/tasks/unified`, {title, idempotencyKey: key});
  expect([200, 201, 409]).toContain(again.status);
  if (again.status !== 409) {
    expect(CreateUnifiedResponseSchema.parse(again.data).primaryTask?.id).toBe(parsed.primaryTask?.id);
  }
  return parsed.primaryTask?.id as string;
}

async function detail(taskId: string) {
  const r = await call('GET', `/tasks/${taskId}`);
  expect(r.status).toBe(200);
  return TaskDetailSchema.parse(r.data);
}

d('live repo unit 10', () => {
  jest.setTimeout(180_000);

  beforeAll(async () => {
    const sent = await call('POST', '/auth/otp/send', {phoneNumber: PHONE});
    expect(sent.status).toBe(200);
    const challengeId = (sent.data as {challengeId: string}).challengeId;
    const verified = await call('POST', '/auth/otp/verify', {challengeId, otp: OTP, clientPlatform: 'IOS'});
    expect(verified.status).toBe(200);
    const outcome = parseAuthOutcome(verified.data);
    expect(outcome?.outcome).toBe('SESSION');
    if (outcome?.outcome === 'SESSION') {
      token = outcome.accessToken;
    }
    const ctx = (await call('GET', '/me/context')).data as {user: {id: string}};
    userId = ctx.user.id;
    const created = await call('POST', '/workspaces', {name: 'Mobile QA Part 10'});
    expect(created.status).toBe(201);
    workspaceId = (created.data as {id: string}).id;
    const sw = await call('POST', '/me/context/switch-workspace', {workspaceId});
    expect(sw.status).toBe(200);
    grants = new Set((sw.data as {effectivePermissions: string[]}).effectivePermissions);
    for (const k of ['task.create', 'task.update', 'task.assign', 'task.read']) {
      expect(grants.has(k)).toBe(true);
    }
  });

  afterAll(async () => {
    if (token) {
      await call('POST', '/auth/logout');
    }
  });

  let taskId = '';

  it('pickers: create-context and statuses match the schemas', async () => {
    const ctx = await call('GET', `/workspaces/${workspaceId}/tasks/create-context`);
    expect(ctx.status).toBe(200);
    const parsed = PickerContextSchema.parse(ctx.data);
    expect(parsed.eligibleMembers.some(m => m.userId === userId)).toBe(true);
    const statuses = await call('GET', `/workspaces/${workspaceId}/task-statuses`);
    expect(statuses.status).toBe(200);
    expect(StatusListSchema.parse(statuses.data).length).toBeGreaterThan(0);
  });

  it('create → edit with a dirty-field patch → stale version answers 409', async () => {
    taskId = await createTask('Mobile QA unit 10 task');
    const before = await detail(taskId);
    const base = snapshotFromDetail(before);
    const patch = buildEditPatch(base, {...base, title: 'Mobile QA edited', priority: 'HIGH', description: 'Edited on mobile'});
    expect(Object.keys(patch).sort()).toEqual(['description', 'priority', 'title']);
    const saved = await call('PATCH', `/tasks/${taskId}`, {...patch, expectedVersion: before.version});
    expect(saved.status).toBe(200);
    const after = await detail(taskId);
    expect(after.title).toBe('Mobile QA edited');
    expect(after.priority).toBe('HIGH');
    expect(after.version).toBeGreaterThan(before.version);

    const stale = await call('PATCH', `/tasks/${taskId}`, {title: 'Stale write', expectedVersion: before.version});
    expect(stale.status).toBe(409);
    expect(code(stale.raw)).toBe('TASK_VERSION_CONFLICT');
    expect((await detail(taskId)).title).toBe('Mobile QA edited');
  });

  it('assign → visible in workload → reassign (remove)', async () => {
    const add = await call('POST', `/tasks/${taskId}/assignees`, {userIds: [userId]});
    expect(add.status).toBe(200);
    expect((await detail(taskId)).assignments?.some(a => a.userId === userId)).toBe(true);
    if (grants.has('workload.read')) {
      const wl = await call('GET', `/workspaces/${workspaceId}/workload`);
      expect(wl.status).toBe(200);
      const me = WorkloadResponseSchema.parse(wl.data).members.find(m => m.userId === userId);
      expect(me?.tasks.some(t => t.id === taskId)).toBe(true);
    }
    const rm = await call('DELETE', `/tasks/${taskId}/assignees/${userId}`);
    expect(rm.status).toBe(200);
    expect((await detail(taskId)).assignments?.some(a => a.userId === userId)).toBe(false);
    await call('POST', `/tasks/${taskId}/assignees`, {userIds: [userId]});
  });

  it('comment with a mention, react, list, delete', async () => {
    const {content} = encodeMentions('Please check @Me', [{userId, displayName: 'Me'}]);
    const posted = await call('POST', `/tasks/${taskId}/comments`, {content});
    expect(posted.status).toBe(201);
    const c = CreatedCommentSchema.parse(posted.data);
    expect(c.content).toContain(`@${userId}`);
    const react = await call('POST', `/tasks/${taskId}/comments/${c.id}/reactions`, {emoji: '👍'});
    expect(react.status).toBe(200);
    expect(ReactionToggleSchema.parse(react.data).action).toBe('ADDED');
    const list = await call('GET', `/tasks/${taskId}/comments`);
    expect(list.status).toBe(200);
    const comments = TaskCommentsSchema.parse(list.data);
    const mine = comments.find(x => x.id === c.id);
    expect(mine?.reactions?.some(r => r.emoji === '👍' && r.userId === userId)).toBe(true);
    expect(renderMentions(mine?.content ?? '', new Map([[userId, 'Me']])).some(s => s.kind === 'mention' && s.text === '@Me')).toBe(true);
    const second = await call('POST', `/tasks/${taskId}/comments`, {content: 'to delete'});
    const del = await call('DELETE', `/comments/${CreatedCommentSchema.parse(second.data).id}`);
    expect(del.status).toBe(200);
  });

  it('attach a file (multipart), preview it with the right type, remove it', async () => {
    const form = nodeForm([['visibility', 'INTERNAL_ONLY']], {text: 'hello from mobile QA', type: 'text/plain', name: 'qa-note.txt'});
    const res = await fetch(`${API}/api/v1/tasks/${taskId}/attachments/upload`, {method: 'POST', headers: {Authorization: `Bearer ${token}`}, body: form});
    expect(res.status).toBe(201);
    const att = TaskAttachmentSchema.parse(unwrapSuccessEnvelope(await res.json()));
    expect(JSON.stringify(att)).not.toContain('storageKey');
    const list = TaskAttachmentsSchema.parse((await call('GET', `/tasks/${taskId}/attachments`)).data);
    expect(list.some(a => a.id === att.id)).toBe(true);

    const dl = await fetch(`${API}/api/v1/attachments/${att.id}/download?inline=1`, {headers: {Authorization: `Bearer ${token}`}});
    expect(dl.status).toBe(200);
    expect(responseTypeMatches(att.mimeType, dl.headers.get('content-type'))).toBe(true);
    expect(await dl.text()).toBe('hello from mobile QA');

    const empty = nodeForm([], {text: '', type: 'text/plain', name: 'empty.txt'});
    const refused = await fetch(`${API}/api/v1/tasks/${taskId}/attachments/upload`, {method: 'POST', headers: {Authorization: `Bearer ${token}`}, body: empty});
    expect(refused.status).toBe(400);

    expect((await call('DELETE', `/attachments/${att.id}`)).status).toBe(200);
  });

  it('link an existing stored file to the task and open it', async () => {
    const form = nodeForm([], {text: 'stored once, linked later', type: 'text/plain', name: 'stored.txt'});
    const up = await fetch(`${API}/api/v1/workspaces/${workspaceId}/files/upload`, {method: 'POST', headers: {Authorization: `Bearer ${token}`}, body: form});
    expect(up.status).toBe(201);
    const assetId = (unwrapSuccessEnvelope(await up.json()) as {assetId: string}).assetId;
    const meta = await call('GET', `/files/assets/${assetId}?workspaceId=${workspaceId}`);
    expect(meta.status).toBe(200);
    const asset = FileAssetSchema.parse(meta.data);
    const linked = await call('POST', `/tasks/${taskId}/attachments`, {
      originalFileName: asset.originalFileName,
      mimeType: asset.mimeType,
      sizeBytes: asset.sizeBytes,
      storageKey: asset.storageKey,
    });
    expect(linked.status).toBe(201);
    const att = TaskAttachmentSchema.parse(linked.data);
    const dl = await fetch(`${API}/api/v1/attachments/${att.id}/download`, {headers: {Authorization: `Bearer ${token}`}});
    // Verified with the local storage provider; a cloud provider is MOB10-005.
    expect(dl.status).toBe(200);
    expect(await dl.text()).toBe('stored once, linked later');
    const presigned = await call('GET', `/files/assets/${assetId}/presigned-url?workspaceId=${workspaceId}&expiresSeconds=300`);
    expect(presigned.status).toBe(200);
    expect((await call('DELETE', `/attachments/${att.id}`)).status).toBe(200);
    const otherWs = await call('GET', `/files/assets/${assetId}?workspaceId=${randomUUID()}`);
    expect(otherWs.status).toBeGreaterThanOrEqual(400);
    expect((await call('DELETE', `/files/assets/${assetId}?workspaceId=${workspaceId}`)).status).toBe(200);
  });

  it('watchers and activity', async () => {
    expect((await call('POST', `/tasks/${taskId}/watchers`, {})).status).toBeLessThan(300);
    const w = WatchersSchema.parse((await call('GET', `/tasks/${taskId}/watchers`)).data);
    expect(w.some(x => x.userId === userId)).toBe(true);
    expect((await call('DELETE', `/tasks/${taskId}/watchers`, {})).status).toBeLessThan(300);
    const act = await call('GET', `/tasks/${taskId}/activity`);
    expect(act.status).toBe(200);
    expect(TaskActivityListSchema.parse(act.data).length).toBeGreaterThan(0);
  });

  it('duplicate and reparent', async () => {
    const dup = await call('POST', `/tasks/${taskId}/duplicate`, {includeChecklists: true});
    expect(dup.status).toBe(201);
    const dupId = (dup.data as {id: string}).id;
    expect((await call('POST', `/tasks/${dupId}/reparent`, {newParentTaskId: taskId})).status).toBe(200);
    expect((await detail(dupId)).parentTaskId).toBe(taskId);
    expect((await call('POST', `/tasks/${dupId}/reparent`, {newParentTaskId: null})).status).toBe(200);
    expect((await detail(dupId)).parentTaskId ?? null).toBeNull();
  });

  it('bulk complete with per-task outcomes, and a refused bulk', async () => {
    const second = await createTask('Mobile QA bulk peer');
    const ids = [taskId, second];
    const r = await call('POST', '/tasks/bulk', {taskIds: ids, complete: true});
    expect(r.status).toBe(200);
    const outcomes = outcomesFromBulk(ids, {ok: true, status: 200, data: BulkResultSchema.parse(r.data)});
    expect(summarise(outcomes)).toEqual({succeeded: 2, failed: 0, unknown: 0});
    for (const id of ids) {
      expect((await detail(id)).completedAt).not.toBeNull();
    }
    // An id outside this workspace makes the whole request refused before anything runs.
    const refused = await call('POST', '/tasks/bulk', {taskIds: [second, randomUUID()], moveToTrash: true});
    expect(refused.status).toBe(400);
    expect(code(refused.raw)).toBe('CROSS_WORKSPACE_BULK_FORBIDDEN');
    const refusedOutcomes = outcomesFromBulk([second], {
      ok: false,
      status: 400,
      isNetworkError: false,
      isCancelled: false,
      problem: {type: 'about:blank', title: 'x', status: 400, code: code(refused.raw)},
    });
    expect(summarise(refusedOutcomes).failed).toBe(1);
    expect((await detail(second)).deletedAt ?? null).toBeNull();
  });
});
