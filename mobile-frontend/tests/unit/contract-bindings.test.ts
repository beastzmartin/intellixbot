/// <reference types="node" />
/**
 * Every bound path + verb must exist in ../contracts/api/openapi.json.
 */
import * as fs from 'fs';
import * as path from 'path';

import {assertRelativeApiPath} from '../../src/api/client';
import {API_PATHS, API_PREFIX, apiPaths} from '../../src/config/api';

const spec = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../contracts/api/openapi.json'), 'utf8')) as {
  paths: Record<string, Record<string, unknown>>;
};

const BINDINGS: Array<[string, string]> = [
  ['get', API_PATHS.PUBLIC_SITE],
  ['get', API_PATHS.AUTH_PROVIDERS],
  ['post', API_PATHS.AUTH_OTP_SEND],
  ['post', API_PATHS.AUTH_OTP_VERIFY],
  ['post', API_PATHS.AUTH_OTP_RESEND],
  ['post', API_PATHS.AUTH_EMAIL_OTP_SEND],
  ['post', API_PATHS.AUTH_LOGIN_PASSWORD],
  ['post', API_PATHS.AUTH_MFA_VERIFY],
  ['post', API_PATHS.AUTH_PHONE_GATE_SEND],
  ['post', API_PATHS.AUTH_PHONE_GATE_VERIFY],
  ['post', API_PATHS.AUTH_GOOGLE_NATIVE_START],
  ['post', API_PATHS.AUTH_GOOGLE_NATIVE],
  ['post', API_PATHS.AUTH_GOOGLE_LINK_CHALLENGE],
  ['post', API_PATHS.AUTH_GOOGLE_LINK_CONFIRM],
  ['post', API_PATHS.AUTH_REFRESH],
  ['post', API_PATHS.AUTH_LOGOUT],
  ['get', API_PATHS.AUTH_SESSIONS],
  ['post', API_PATHS.AUTH_SESSIONS_REVOKE_OTHERS],
  ['get', API_PATHS.ME_ONBOARDING],
  ['get', API_PATHS.ME_CONTEXT],
  ['post', API_PATHS.ME_CONTEXT_SWITCH],
  ['get', API_PATHS.ME_INVITATIONS],
  ['get', API_PATHS.ACCOUNT_SECURITY],
  ['post', API_PATHS.ACCOUNT_REAUTH_OTP],
  ['post', API_PATHS.ACCOUNT_REAUTH],
  ['post', API_PATHS.ACCOUNT_IDENTIFIERS],
  ['post', API_PATHS.ACCOUNT_IDENTIFIERS_VERIFY],
  ['put', API_PATHS.ACCOUNT_PASSWORD],
  ['delete', apiPaths.authSession('{id}')],
  ['get', apiPaths.workspacePeople('{workspaceId}')],
  ['get', apiPaths.workspacePerson('{workspaceId}', '{memberId}')],
  ['get', apiPaths.workspaceDepartments('{workspaceId}')],
  ['get', apiPaths.department('{departmentId}')],
  ['get', apiPaths.departmentMembers('{departmentId}')],
  ['get', apiPaths.organizationTeams('{organizationId}')],
  ['get', apiPaths.team('{teamId}')],
  ['get', apiPaths.workspaceInvitations('{workspaceId}')],
  ['post', apiPaths.workspaceInvitations('{workspaceId}')],
  ['get', apiPaths.workspaceRoles('{workspaceId}')],
  ['get', apiPaths.workspacePermissions('{workspaceId}')],
  ['post', apiPaths.invitationAccept('{invitationId}')],
  ['post', apiPaths.invitationDecline('{invitationId}')],
  ['post', apiPaths.invitationResend('{invitationId}')],
  ['post', apiPaths.invitationRevoke('{invitationId}')],
];

describe('contract bindings', () => {
  it.each(BINDINGS)('%s %s exists in openapi.json', (verb, relative) => {
    const full = `${API_PREFIX}${decodeURIComponent(relative)}`;
    expect(spec.paths[full]).toBeDefined();
    expect(spec.paths[full]?.[verb]).toBeDefined();
  });

  it('rejects a path that repeats the /api/v1 prefix', () => {
    expect(() => assertRelativeApiPath('/api/v1/auth/refresh')).toThrow();
    expect(() => assertRelativeApiPath('/auth/refresh')).not.toThrow();
  });

  it('encodes ids into the path (no tenant headers)', () => {
    expect(apiPaths.workspacePeople('a/b')).toBe('/workspaces/a%2Fb/people');
  });
});
