/// <reference types="node" />
/**
 * Repo unit 12 contract verification: every bound method + path exists in
 * contracts/api/openapi.json, one binding per operation, real RBAC keys.
 */
import * as fs from 'fs';
import * as path from 'path';

import {CAPABILITIES} from '../../../src/access/capabilities';
import {PERMISSION_KEYS} from '../../../src/access/permissionKeys.generated';
import {assertRelativeApiPath} from '../../../src/api/client';
import {API_PREFIX, apiPaths} from '../../../src/config/api';

const spec = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../contracts/api/openapi.json'), 'utf8')) as {paths: Record<string, Record<string, unknown>>};

const W = '{workspaceId}';
const Pj = '{projectId}';
const P = apiPaths.projectSub;

export const PART12_BINDINGS: ReadonlyArray<[string, string]> = [
  ['get', apiPaths.workspaceProjects(W)],
  ['post', apiPaths.workspaceProjects(W)],
  ['get', apiPaths.workspaceProjectsSummary(W)],
  ['get', apiPaths.workspaceProjectTemplates(W)],
  ['get', apiPaths.projectPermissionMatrix()],
  ['get', apiPaths.project(Pj)],
  ['patch', apiPaths.project(Pj)],
  ['delete', apiPaths.project(Pj)],
  ['patch', P(Pj, 'access')],
  ['get', P(Pj, 'overview')],
  ['get', P(Pj, 'workload')],
  ['get', P(Pj, 'reports')],
  ['get', P(Pj, 'activity')],
  ['get', P(Pj, 'export')],
  ['get', P(Pj, 'impact')],
  ['post', P(Pj, 'bookmark')],
  ['delete', P(Pj, 'bookmark')],
  ['post', P(Pj, 'progress/manual')],
  ['get', P(Pj, 'progress/history')],
  ['get', P(Pj, 'eligible-assignees')],
  ['get', P(Pj, 'notification-preferences')],
  ['post', P(Pj, 'notification-preferences')],
  ['post', P(Pj, 'archive')],
  ['post', P(Pj, 'restore')],
  ['post', P(Pj, 'duplicate')],
  ['post', P(Pj, 'templates')],
  ['get', P(Pj, 'members')],
  ['post', P(Pj, 'members')],
  ['patch', apiPaths.projectMemberRole(Pj, '{userId}')],
  ['patch', apiPaths.projectMemberPermissions(Pj, '{userId}')],
  ['delete', apiPaths.projectMember(Pj, '{userId}')],
  ['get', P(Pj, 'members/history')],
  ['get', P(Pj, 'departments')],
  ['post', P(Pj, 'departments')],
  ['delete', apiPaths.projectDepartment(Pj, '{departmentId}')],
  ['get', P(Pj, 'task-groups')],
  ['post', P(Pj, 'task-groups')],
  ['post', P(Pj, 'task-groups/reorder')],
  ['patch', apiPaths.projectTaskGroup(Pj, '{groupId}')],
  ['delete', apiPaths.projectTaskGroup(Pj, '{groupId}')],
  ['get', P(Pj, 'milestones')],
  ['post', P(Pj, 'milestones')],
  ['post', P(Pj, 'milestones/reorder')],
  ['patch', apiPaths.projectMilestone(Pj, '{milestoneId}')],
  ['delete', apiPaths.projectMilestone(Pj, '{milestoneId}')],
  ['post', apiPaths.projectMilestoneTasks(Pj, '{milestoneId}')],
  ['post', apiPaths.projectMilestoneDependencies(Pj, '{milestoneId}')],
  ['delete', apiPaths.projectMilestoneDependency(Pj, '{milestoneId}', '{dependsOnMilestoneId}')],
  ['get', P(Pj, 'files')],
  ['post', P(Pj, 'files')],
  ['get', apiPaths.projectFileDownload(Pj, '{fileId}')],
  ['patch', apiPaths.projectFile(Pj, '{fileId}')],
  ['delete', apiPaths.projectFile(Pj, '{fileId}')],
  ['post', apiPaths.projectFileVersions(Pj, '{fileId}')],
  ['get', P(Pj, 'comments')],
  ['post', P(Pj, 'comments')],
  ['patch', apiPaths.projectComment(Pj, '{commentId}')],
  ['delete', apiPaths.projectComment(Pj, '{commentId}')],
  ['post', apiPaths.projectCommentReactions(Pj, '{commentId}')],
  ['post', apiPaths.projectCommentPin(Pj, '{commentId}')],
  ['post', P(Pj, 'comments/mark-read')],
  ['get', apiPaths.projectTaskLists(Pj)],
  ['post', apiPaths.projectTaskLists(Pj)],
  ['get', apiPaths.taskList('{taskListId}')],
  ['patch', apiPaths.taskList('{taskListId}')],
  ['delete', apiPaths.taskList('{taskListId}')],
  ['post', apiPaths.taskListMove('{taskListId}')],
  ['post', apiPaths.taskListReorder('{taskListId}')],
  ['get', P(Pj, 'folders')],
  ['post', P(Pj, 'folders')],
  ['get', apiPaths.folder('{folderId}')],
  ['patch', apiPaths.folder('{folderId}')],
  ['delete', apiPaths.folder('{folderId}')],
  ['post', apiPaths.folderMove('{folderId}')],
  ['get', P(Pj, 'approval-structure')],
  ['put', P(Pj, 'approval-structure')],
];

describe('repo unit 12 contract bindings', () => {
  it.each(PART12_BINDINGS)('%s %s exists in openapi.json', (verb, relative) => {
    assertRelativeApiPath(relative);
    const full = `${API_PREFIX}${decodeURIComponent(relative)}`;
    expect(spec.paths[full]).toBeDefined();
    expect(spec.paths[full]?.[verb]).toBeDefined();
  });

  it('binds each operation once', () => {
    const keys = PART12_BINDINGS.map(([v, p]) => `${v} ${p}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('uses only real RBAC keys', () => {
    const ids = ['projects.read', 'projects.update', 'projects.archive', 'projects.restore', 'projects.delete', 'projects.export', 'projects.activity', 'folders.read', 'folders.create', 'folders.update', 'folders.delete', 'taskLists.update', 'taskLists.delete'] as const;
    for (const id of ids) {
      for (const k of CAPABILITIES[id].all) {
        expect(PERMISSION_KEYS).toContain(k);
      }
    }
  });

  it('sends the list query names the DTO whitelists (sortDirection, not sortOrder)', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../../../src/features/projects/api.ts'), 'utf8');
    expect(src).toMatch(/sortDirection: q\.sortDirection/);
    expect(src).not.toMatch(/sortOrder: q\./);
  });
});
