/// <reference types="node" />
/**
 * Repo unit 11 contract verification: every bound method + path exists in
 * contracts/api/openapi.json, one binding per operation, real RBAC keys.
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

const T = '{taskId}';
const W = '{workspaceId}';
const I = '{itemId}';
const C = '{checklistId}';

export const PART11_BINDINGS: ReadonlyArray<[string, string]> = [
  ['get', apiPaths.taskRecurrence(T)],
  ['put', apiPaths.taskRecurrence(T)],
  ['patch', apiPaths.taskRecurrence(T)],
  ['delete', apiPaths.taskRecurrence(T)],
  ['post', apiPaths.taskRecurrenceNext(T)],
  ['get', apiPaths.taskReminders(T)],
  ['put', apiPaths.taskReminders(T)],
  ['get', apiPaths.taskReminderLogs(T)],
  ['get', apiPaths.taskCompletionReadiness(T)],
  ['post', apiPaths.taskCompletionProof(T)],
  ['get', apiPaths.taskCompletionProofs(T)],
  ['post', apiPaths.taskCompletionProofReview(T)],
  ['post', apiPaths.taskLocationVerify(T)],
  ['post', apiPaths.taskLocationException(T)],
  ['post', apiPaths.taskLocationExceptionReview(T)],
  ['get', apiPaths.taskLocationVerifications(T)],
  ['post', apiPaths.taskApprovalRequests(T)],
  ['get', apiPaths.workspaceTaskTemplates(W)],
  ['post', apiPaths.workspaceTaskTemplates(W)],
  ['patch', apiPaths.taskTemplate('{templateId}')],
  ['delete', apiPaths.taskTemplate('{templateId}')],
  ['post', apiPaths.workspaceTaskTemplateResolve(W, '{templateId}')],
  ['get', apiPaths.taskChecklists(T)],
  ['patch', apiPaths.taskChecklistsReorder(T)],
  ['patch', apiPaths.checklist(C)],
  ['delete', apiPaths.checklist(C)],
  ['post', apiPaths.checklistDuplicate(C)],
  ['patch', apiPaths.checklistItemsReorder(C)],
  ['patch', apiPaths.checklistItem(I)],
  ['delete', apiPaths.checklistItem(I)],
  ['post', apiPaths.checklistItemAction(I, 'duplicate')],
  ['post', apiPaths.checklistItemAction(I, 'archive')],
  ['post', apiPaths.checklistItemAction(I, 'restore')],
  ['post', apiPaths.checklistItemAction(I, 'submit-proof')],
  ['post', apiPaths.checklistItemAction(I, 'review')],
  ['get', apiPaths.checklistItemSubmissions(I)],
  ['get', apiPaths.workspaceChecklistReviewQueue(W)],
];

describe('repo unit 11 contract bindings', () => {
  it.each(PART11_BINDINGS)('%s %s exists in openapi.json', (verb, relative) => {
    assertRelativeApiPath(relative);
    const full = `${API_PREFIX}${decodeURIComponent(relative)}`;
    expect(spec.paths[full]).toBeDefined();
    expect(spec.paths[full]?.[verb]).toBeDefined();
  });

  it('binds each operation once', () => {
    const keys = PART11_BINDINGS.map(([v, p]) => `${v} ${p}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('uses only real RBAC keys', () => {
    const ids = [
      'tasks.schedule',
      'tasks.proof.submit',
      'tasks.approve',
      'tasks.location',
      'tasks.requestApproval',
      'templates.read',
      'templates.create',
      'templates.update',
      'templates.delete',
      'checklist.review',
      'checklist.configure',
      'checklist.reviewQueue',
    ] as const;
    for (const id of ids) {
      const cap = CAPABILITIES[id] as {all: ReadonlyArray<string>; any?: ReadonlyArray<string>};
      expect(cap).toBeDefined();
      for (const k of [...cap.all, ...(cap.any ?? [])]) {
        expect(PERMISSION_KEYS).toContain(k);
      }
    }
  });

  it('mirrors the backend checks', () => {
    expect(CAPABILITIES['tasks.approve'].all).toEqual(['task.approve']);
    expect(CAPABILITIES['tasks.requestApproval'].all).toEqual(['approval.submit']);
    expect(CAPABILITIES['templates.delete'].all).toEqual(['task.delete']);
  });

  it('never calls the mutating "next occurrence" from a read path', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../../../src/features/tasks/detail/ScheduleSection.tsx'), 'utf8');
    const uses = src.split('createNextOccurrence(').length - 1;
    expect(uses).toBe(1);
    expect(src).toMatch(/ConfirmActionSheet/);
    expect(src).toContain("'Create the next occurrence now?'");
  });
});
