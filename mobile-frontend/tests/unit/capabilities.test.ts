import {CAPABILITIES, evaluateCapability, organizationAnswerKey} from '../../src/access/capabilities';
import {PERMISSION_KEYS} from '../../src/access/permissionKeys.generated';
import type {ConfirmedScope} from '../../src/features/workspaces/types';
import {isTabAvailable} from '../../src/navigation/registry';

const scope = (over: Partial<ConfirmedScope> = {}): ConfirmedScope => ({
  epoch: 1,
  accountId: 'acct',
  workspaceId: 'ws',
  workspaceName: 'WS',
  workspaceType: 'ORGANIZATION',
  isPersonal: false,
  isOwner: false,
  organizationId: 'org',
  organizationName: 'Org',
  memberType: 'EMPLOYEE',
  roleName: 'Member',
  grants: new Set<string>(),
  confirmedAt: 0,
  ...over,
});

const none = new Map<string, 'allowed' | 'denied'>();
const directoryTab = {anyOf: ['directory.people', 'directory.departments', 'directory.teams'] as const};

describe('capabilities', () => {
  it('uses only real backend permission keys', () => {
    for (const cap of Object.values(CAPABILITIES)) {
      for (const key of cap.all) {
        expect(PERMISSION_KEYS).toContain(key);
      }
    }
    expect(PERMISSION_KEYS.length).toBeGreaterThanOrEqual(38);
  });

  it('is unresolved before a scope exists', () => {
    expect(evaluateCapability('directory.people', null, none)).toBe('unresolved');
  });

  it('requires every key the backend asserts (People needs both)', () => {
    expect(evaluateCapability('directory.people', scope({grants: new Set(['employees.view'])}), none)).toBe('denied');
    expect(
      evaluateCapability('directory.people', scope({grants: new Set(['employees.view', 'workspace.members.read'])}), none),
    ).toBe('allowed');
  });

  it('keeps two workspaces with different grants apart', () => {
    const a = scope({workspaceId: 'A', grants: new Set(['departments.view'])});
    const b = scope({workspaceId: 'B', grants: new Set(['invitation.read'])});
    expect(evaluateCapability('directory.departments', a, none)).toBe('allowed');
    expect(evaluateCapability('directory.departments', b, none)).toBe('denied');
    expect(evaluateCapability('invitations.sent', b, none)).toBe('allowed');
  });

  it('omits organization-only and invitation operations in Personal', () => {
    const p = scope({isPersonal: true, organizationId: null, grants: new Set(PERMISSION_KEYS)});
    expect(evaluateCapability('directory.teams', p, none)).toBe('denied');
    expect(evaluateCapability('invitations.create', p, none)).toBe('denied');
  });

  it('never derives organization grants; only the server answer settles them', () => {
    const s = scope({grants: new Set(['team.read'])}); // a workspace grant does not imply the org grant
    expect(evaluateCapability('directory.teams', s, none)).toBe('unresolved');
    const answers = new Map([[organizationAnswerKey('acct', 'org', 'directory.teams'), 'allowed' as const]]);
    expect(evaluateCapability('directory.teams', s, answers)).toBe('allowed');
    const otherAccount = new Map([[organizationAnswerKey('someone-else', 'org', 'directory.teams'), 'allowed' as const]]);
    expect(evaluateCapability('directory.teams', s, otherAccount)).toBe('unresolved');
  });

  it('a restricted guest or client with only shared-item access gets no Directory tab', () => {
    const guest = scope({memberType: 'GUEST', grants: new Set(['task.read', 'project.read'])});
    const state = (id: keyof typeof CAPABILITIES) => evaluateCapability(id, guest, none);
    expect(isTabAvailable(directoryTab, state)).toBe(false);
  });

  it('shows Directory when any destination is allowed', () => {
    const s = scope({grants: new Set(['departments.view'])});
    expect(isTabAvailable(directoryTab, id => evaluateCapability(id, s, none))).toBe(true);
  });
});
