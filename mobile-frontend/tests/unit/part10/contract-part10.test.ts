/// <reference types="node" />
/**
 * Repo unit 10 contract verification: every bound method + path exists in
 * ../contracts/api/openapi.json (placeholders use the contract's own names),
 * each operation has exactly one binding, and every unit 10 capability uses
 * real RBAC keys.
 */
import * as fs from 'fs';
import * as path from 'path';

import {CAPABILITIES} from '../../../src/access/capabilities';
import {PERMISSION_KEYS} from '../../../src/access/permissionKeys.generated';
import {assertRelativeApiPath} from '../../../src/api/client';
import {API_PREFIX, apiPaths} from '../../../src/config/api';

const spec = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../contracts/api/openapi.json'), 'utf8')) as {
  paths: Record<string, Record<string, unknown>>;
};

const W = '{workspaceId}';
const T = '{taskId}';

export const PART10_BINDINGS: ReadonlyArray<[string, string]> = [
  // Assignees and edit
  ['post', apiPaths.taskAssignees(T)],
  ['delete', apiPaths.taskAssignee(T, '{userId}')],
  ['patch', apiPaths.task(T)],
  ['get', apiPaths.workspaceTaskStatuses(W)],
  ['get', apiPaths.workspaceTaskCreateContext(W)],
  ['post', apiPaths.taskMove(T)],
  ['post', apiPaths.taskReorder(T)],
  ['post', apiPaths.taskReparent(T)],
  ['post', apiPaths.taskDuplicate(T)],
  ['post', apiPaths.projectTasks('{projectId}')],
  ['post', apiPaths.taskListTasks('{taskListId}')],
  // Pickers and inline creation
  ['get', apiPaths.workspaceLabels(W)],
  ['post', apiPaths.workspaceLabels(W)],
  ['post', apiPaths.workspaceProjects(W)],
  ['get', apiPaths.projectTaskLists('{projectId}')],
  ['post', apiPaths.projectTaskLists('{projectId}')],
  // Bulk & query
  ['post', apiPaths.taskBulk()],
  ['post', apiPaths.taskBulkMoveProject()],
  ['post', apiPaths.taskQuery()],
  // Watchers
  ['get', apiPaths.taskWatchers(T)],
  ['post', apiPaths.taskWatchers(T)],
  ['put', apiPaths.taskWatchers(T)],
  ['delete', apiPaths.taskWatchers(T)],
  ['delete', apiPaths.taskWatcher(T, '{targetUserId}')],
  // Comments
  ['get', apiPaths.taskComments(T)],
  ['post', apiPaths.taskComments(T)],
  ['post', apiPaths.taskCommentReactions(T, '{commentId}')],
  ['delete', apiPaths.comment('{commentId}')],
  // Attachments and files
  ['get', apiPaths.taskAttachments(T)],
  ['post', apiPaths.taskAttachmentUpload(T)],
  ['post', apiPaths.taskAttachments(T)],
  ['get', apiPaths.attachmentDownload('{attachmentId}')],
  ['delete', apiPaths.attachment('{attachmentId}')],
  ['post', apiPaths.workspaceFileUpload(W)],
  ['get', apiPaths.fileAsset('{assetId}')],
  ['get', apiPaths.fileAssetPresignedUrl('{assetId}')],
  ['get', apiPaths.fileAssetDownload('{assetId}')],
  ['delete', apiPaths.fileAsset('{assetId}')],
  // Activity
  ['get', apiPaths.taskActivity(T)],
  // Labels and links cleanup
  ['patch', apiPaths.label('{labelId}')],
  ['delete', apiPaths.label('{labelId}')],
  ['put', apiPaths.taskLabels(T)],
  ['delete', apiPaths.taskLabel(T, '{labelId}')],
  ['post', apiPaths.taskDependencies(T)],
  ['patch', apiPaths.dependency('{dependencyId}')],
  ['delete', apiPaths.dependency('{dependencyId}')],
  ['delete', apiPaths.relationship('{relationshipId}')],
  ['patch', apiPaths.checklistItem('{itemId}')],
];

describe('repo unit 10 contract bindings', () => {
  it.each(PART10_BINDINGS)('%s %s exists in openapi.json', (verb, relative) => {
    assertRelativeApiPath(relative);
    const full = `${API_PREFIX}${decodeURIComponent(relative)}`;
    expect(spec.paths[full]).toBeDefined();
    expect(spec.paths[full]?.[verb]).toBeDefined();
  });

  it('binds each operation once', () => {
    const keys = PART10_BINDINGS.map(([v, p]) => `${v} ${p}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('no longer uses the unrouted Part 4 paths', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../../../src/features/tasks/api/tasks.ts'), 'utf8');
    // Code, not the comments that record the fix.
    expect(src).not.toMatch(/BASE\}\/task-relationships/);
    expect(src).not.toMatch(/BASE\}\/task-dependencies/);
    expect(src).not.toMatch(/BASE\}\/workspaces\/\$\{scope\.workspaceId\}\/tasks\/query/);
    expect(src).not.toMatch(/BASE\}\/checklists\/\$\{checklistId\}\/items\/\$\{itemId\}/);
  });

  it('uses only real backend RBAC keys in unit 10 capabilities', () => {
    const ids = [
      'tasks.assign',
      'tasks.move',
      'tasks.bulkMove',
      'tasks.duplicate',
      'tasks.structure',
      'tasks.bulk',
      'tasks.discuss.read',
      'tasks.comment',
      'tasks.attach',
      'tasks.watchers.manage',
      'labels.manage',
      'projects.create',
      'taskLists.create',
      'files.workspace',
    ] as const;
    for (const id of ids) {
      const cap = CAPABILITIES[id];
      expect(cap).toBeDefined();
      for (const perm of cap.all) {
        expect(PERMISSION_KEYS).toContain(perm);
      }
    }
  });

  it('maps capabilities to the comment/attachment keys the backend actually asserts', () => {
    expect(CAPABILITIES['tasks.assign'].all).toEqual(['task.assign']);
    expect(CAPABILITIES['tasks.move'].all).toEqual(['task.move']);
    expect(CAPABILITIES['tasks.comment'].all).toEqual(['comment.create']);
    expect(CAPABILITIES['tasks.attach'].all).toEqual(['attachment.create']);
    expect(CAPABILITIES['tasks.comment.moderate'].all).toEqual(['comment.delete']);
    expect(CAPABILITIES['tasks.attach.moderate'].all).toEqual(['attachment.delete']);
    expect(CAPABILITIES['tasks.discuss.read'].all).toEqual(['task.read']);
    expect(CAPABILITIES['labels.manage'].all).toEqual(['workspace.update']);
  });
});
