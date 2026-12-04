/// <reference types="node" />
/**
 * Repo unit 16 contract verification: every bound method + path exists in
 * openapi.json, one binding per operation, real RBAC keys, memberId/userId
 * kept apart per route, and the provider callback stays unbound.
 */
import * as fs from 'fs';
import * as path from 'path';

import {CAPABILITIES} from '../../../src/access/capabilities';
import {PERMISSION_KEYS} from '../../../src/access/permissionKeys.generated';
import {assertRelativeApiPath} from '../../../src/api/client';
import {API_PREFIX, apiPaths} from '../../../src/config/api';

const spec = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../contracts/api/openapi.json'), 'utf8')) as {paths: Record<string, Record<string, unknown>>};
const W = '{workspaceId}';
const M = '{memberId}';
const U = '{userId}';
const D = '{departmentId}';
const T = '{teamId}';
const I = '{invitationId}';

export const PART16_BINDINGS: ReadonlyArray<[string, string]> = [
  ['get', apiPaths.workspaceMembers(W)],
  ['patch', apiPaths.workspaceMember(W, M)],
  ['delete', apiPaths.workspaceMember(W, M)],
  ['patch', apiPaths.workspaceMemberSub(W, M, 'role')],
  ['post', apiPaths.workspaceMembersBulk(W)],
  ['post', apiPaths.workspaceMemberSub(W, M, 'suspend')],
  ['post', apiPaths.workspaceMemberSub(W, M, 'reactivate')],
  ['post', apiPaths.workspaceMemberSub(W, M, 'deactivate')],
  ['post', apiPaths.workspaceMemberSub(W, M, 'convert-guest')],
  ['get', apiPaths.workspaceMemberSub(W, M, 'impact')],
  ['put', apiPaths.workspaceMemberSub(W, M, 'module-access')],
  ['get', apiPaths.peoplePresets(W)],
  ['post', apiPaths.peopleCheckIdentity(W)],
  ['post', apiPaths.peopleAccounts(W)],
  ['post', apiPaths.peopleAccountsBulk(W)],
  ['post', apiPaths.peopleAccountAction(W, M, 'activate')],
  ['post', apiPaths.peopleAccountAction(W, M, 'resend')],
  ['patch', apiPaths.peopleAccountContact(W, M)],
  ['put', apiPaths.personSub(W, M, 'departments')],
  ['put', apiPaths.personSub(W, M, 'projects')],
  ['patch', apiPaths.personSub(W, M, 'access')],
  ['post', apiPaths.personSub(W, M, 'password-reset-request')],
  ['post', apiPaths.workspaceInvitationsBulk(W)],
  ['post', apiPaths.workspaceInvitationsCsv(W)],
  ['patch', apiPaths.invitation(I)],
  ['post', apiPaths.invitationAction(I, 'retry')],
  ['post', apiPaths.invitationAction(I, 'extend')],
  ['get', apiPaths.invitationByToken('{token}')],
  ['post', apiPaths.organizationInvitations('{organizationId}')],
  ['get', apiPaths.organizationInvitations('{organizationId}')],
  ['post', apiPaths.teamAction(T, 'archive')],
  ['post', apiPaths.teamAction(T, 'restore')],
  ['post', apiPaths.teamMembers(T)],
  ['delete', apiPaths.teamMember(T, M)],
  ['patch', apiPaths.teamMemberRole(T, M)],
  ['get', apiPaths.workspaceDepartmentStats(W)],
  ['post', apiPaths.departmentAction(D, 'archive')],
  ['post', apiPaths.departmentAction(D, 'restore')],
  ['post', apiPaths.departmentAction(D, 'manager')],
  ['delete', apiPaths.departmentMember(D, U)],
  ['patch', apiPaths.departmentMemberRole(D, U)],
  ['get', apiPaths.departmentRead(D, 'tasks')],
  ['get', apiPaths.departmentRead(D, 'reports')],
  ['get', apiPaths.departmentRead(D, 'activity')],
  ['get', apiPaths.departmentRead(D, 'structure')],
  ['put', apiPaths.departmentRead(D, 'structure')],
  ['get', apiPaths.workspaceOrgChart(W)],
  ['get', apiPaths.workspaceMemberReporting(W, U)],
  ['put', apiPaths.workspaceMemberReporting(W, U)],
];

describe('repo unit 16 contract bindings', () => {
  it.each(PART16_BINDINGS)('%s %s exists in openapi.json', (verb, relative) => {
    assertRelativeApiPath(relative);
    const full = `${API_PREFIX}${decodeURIComponent(relative)}`;
    expect(spec.paths[full]).toBeDefined();
    expect(spec.paths[full]?.[verb]).toBeDefined();
  });

  it('binds each operation once', () => {
    const keys = PART16_BINDINGS.map(([v, p]) => `${v} ${p}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('uses the contract parameter name for each id (memberId vs userId)', () => {
    // Reporting and department-member routes take the account id; member routes take the membership id.
    expect(Object.keys(spec.paths)).toContain(`${API_PREFIX}/workspaces/{workspaceId}/members/{userId}/reporting`);
    expect(Object.keys(spec.paths)).toContain(`${API_PREFIX}/departments/{departmentId}/members/{userId}`);
    expect(Object.keys(spec.paths)).toContain(`${API_PREFIX}/workspaces/{workspaceId}/members/{memberId}/impact`);
    const src = fs.readFileSync(path.resolve(__dirname, '../../../src/features/people/api.ts'), 'utf8');
    expect(src).toMatch(/workspaceMemberReporting\(s\.workspaceId, userId\)/);
    expect(src).toMatch(/departmentMember\(departmentId, userId\)/);
    expect(src).toMatch(/workspaceMemberSub\(s\.workspaceId, memberId, 'impact'\)/);
  });

  it('never binds the provider delivery-status callback', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../../../src/config/api.ts'), 'utf8');
    expect(src).not.toContain('delivery-status');
  });

  it('uses only real RBAC keys for unit 16 capabilities', () => {
    const ids = Object.keys(CAPABILITIES).filter(k => /^(people|hierarchy|departments|teams)\./.test(k) || ['invitations.edit', 'invitations.extend', 'invitations.organization'].includes(k)) as Array<keyof typeof CAPABILITIES>;
    expect(ids.length).toBeGreaterThanOrEqual(20);
    for (const id of ids) {
      const c = CAPABILITIES[id] as {all: ReadonlyArray<string>; any?: ReadonlyArray<string>};
      for (const k of [...c.all, ...(c.any ?? [])]) {
        expect(PERMISSION_KEYS).toContain(k);
      }
    }
  });
});
