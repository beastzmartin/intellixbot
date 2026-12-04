/**
 * Repo unit 16 — permission gates per member, impact handling, bulk entry,
 * CSV preview and the org chart tree / flat list.
 */

import {
  buildOrgTree,
  flatOrgList,
  impactLines,
  impactMatches,
  memberActions,
  needsHandover,
  parseBulkEntry,
  parseCsv,
  peopleError,
  stateLabel,
  toCsv,
  visibleRows,
  type AdminGrants,
} from '../../../src/features/people/logic';
import {AdminPersonSchema, BulkInvitationsResultSchema, CreateAccountResultSchema, type AdminPerson, type MemberImpact, type OrgChart} from '../../../src/features/people/schemas';

const ALL: AdminGrants = {edit: true, departments: true, role: true, suspend: true, deactivate: true, remove: true, impact: true, moduleAccess: true, resendActivation: true, editPending: true, hierarchy: true};
const NONE: AdminGrants = {edit: false, departments: false, role: false, suspend: false, deactivate: false, remove: false, impact: false, moduleAccess: false, resendActivation: false, editPending: false, hierarchy: false};
const person = (over: Partial<AdminPerson>): AdminPerson => ({kind: 'MEMBER', id: 'm1', userId: 'u1', name: 'Probe Member', state: 'ACTIVE', isOwner: false, ...over});

describe('member action gates', () => {
  it('an administrator gets every action for an active member', () => {
    expect(memberActions(person({}), ALL, 'admin')).toEqual(['changeRole', 'departments', 'projects', 'access', 'moduleAccess', 'reporting', 'passwordReset', 'suspend', 'deactivate', 'remove']);
  });

  it('a limited role sees nothing to change', () => {
    expect(memberActions(person({}), NONE, 'admin')).toEqual([]);
    expect(memberActions(person({}), {...NONE, departments: true}, 'admin')).toEqual(['departments']);
  });

  it('never offers status or role changes on the owner or on yourself', () => {
    const owner = memberActions(person({isOwner: true}), ALL, 'admin');
    expect(owner).not.toEqual(expect.arrayContaining(['suspend']));
    expect(owner).not.toContain('remove');
    expect(owner).not.toContain('changeRole');
    expect(owner).not.toContain('moduleAccess');
    const self = memberActions(person({userId: 'admin'}), ALL, 'admin');
    expect(self).not.toContain('suspend');
    expect(self).not.toContain('passwordReset');
    expect(self).toContain('departments');
  });

  it('suspended and deactivated members can be reactivated, not suspended again', () => {
    expect(memberActions(person({state: 'SUSPENDED'}), ALL, 'admin')).toEqual(expect.arrayContaining(['reactivate', 'deactivate']));
    expect(memberActions(person({state: 'SUSPENDED'}), ALL, 'admin')).not.toContain('suspend');
    expect(memberActions(person({state: 'ARCHIVED'}), ALL, 'admin')).toContain('reactivate');
  });

  it('pending accounts get activation actions only', () => {
    const pending = person({state: 'PENDING_VERIFICATION', pending: {invitationId: 'i', phone: '+1…', email: null, expiresAt: null, deliveryStatus: 'SENT', deliveryError: null}});
    expect(memberActions(pending, ALL, 'admin')).toEqual(['resendActivation', 'editContact', 'activateNow', 'remove']);
    expect(memberActions({...pending, state: 'ACTIVATION_EXPIRED'}, ALL, 'admin')).not.toContain('activateNow');
    // Access that ran out is not a pending account: it can be extended, not re-activated.
    expect(memberActions(person({state: 'EXPIRED'}), ALL, 'admin')).toEqual(expect.arrayContaining(['access', 'deactivate']));
    expect(memberActions(person({state: 'EXPIRED'}), ALL, 'admin')).not.toContain('reactivate');
    expect(memberActions(person({kind: 'INVITATION'}), ALL, 'admin')).toEqual([]);
  });

  it('labels states in plain words', () => {
    expect(stateLabel('ARCHIVED')).toBe('Deactivated');
    expect(stateLabel('SOMETHING_NEW')).toBe('Something new');
  });
});

describe('impact preview', () => {
  const impact: MemberImpact = {memberId: 'm1', userId: 'u1', user: {id: 'u1', displayName: 'Probe Member'}, employee: null, impact: {openTasks: 3, managedProjects: 1, departmentsManaged: 0, departmentMemberships: 1, pendingApprovals: 0, activeAutomations: 0, recurringTasks: 0}};
  it('must describe the member being acted on', () => {
    expect(impactMatches(impact, person({}))).toBe(true);
    expect(impactMatches({...impact, memberId: 'other'}, person({}))).toBe(false);
    expect(impactMatches({...impact, userId: 'other'}, person({}))).toBe(false);
  });
  it('lists only non-zero effects, with plurals', () => {
    expect(impactLines(impact)).toEqual(['3 open tasks', '1 project they own', '1 department membership']);
    expect(needsHandover(impact)).toBe(true);
    expect(needsHandover({...impact, impact: {...impact.impact, openTasks: 0, managedProjects: 0}})).toBe(false);
  });
  it('explains server refusals', () => {
    expect(peopleError('CANNOT_SUSPEND_OWNER', undefined)).toMatch(/owner/);
    expect(peopleError('PERMISSION_DENIED', undefined)).toMatch(/no longer have permission/);
  });
});

describe('bulk entry and CSV', () => {
  it('parses name + contact lines and flags problems per line', () => {
    const {rows, tooMany} = parseBulkEntry('Asha Rao, +12025550161\nBen, ben@example.test\nNoContact\nCara, +1 (202) 555-0162\nDup, ben@example.test');
    expect(tooMany).toBe(false);
    expect(rows.map(r => [r.fullName, r.email ?? r.phoneNumber ?? null, r.error != null])).toEqual([
      ['Asha Rao', '+12025550161', false],
      ['Ben', 'ben@example.test', false],
      ['NoContact', null, true],
      ['Cara', '+12025550162', false],
      ['Dup', 'ben@example.test', true],
    ]);
  });
  it('caps at 100 rows', () => {
    const text = Array.from({length: 105}, (_, i) => `P${i}, p${i}@example.test`).join('\n');
    const r = parseBulkEntry(text);
    expect(r.rows).toHaveLength(100);
    expect(r.tooMany).toBe(true);
  });
  it('mirrors the server CSV reader and refuses what it cannot read', () => {
    expect(parseCsv('name,email')).toMatchObject({ok: false});
    expect(parseCsv('foo,bar\nx,y')).toMatchObject({ok: false});
    expect(parseCsv('name,email\n"A, B",a@example.test')).toMatchObject({ok: false});
    const ok = parseCsv('Full Name,Email Address,Phone\nAsha,asha@example.test,\nBen,,+12025550163\nBad,,123');
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.rows.map(r => r.error == null)).toEqual([true, true, false]);
      expect(toCsv(ok.rows)).toBe('name,email,phone\nAsha,asha@example.test,\nBen,,+12025550163');
    }
  });
});

describe('org chart', () => {
  const chart: OrgChart = {
    departments: [
      {id: 'd1', name: 'Ops', color: null, status: 'ACTIVE', parentId: null, members: 2},
      {id: 'd2', name: 'Field', color: null, status: 'ACTIVE', parentId: 'd1', members: 1},
      {id: 'd3', name: 'Loop A', color: null, status: 'ACTIVE', parentId: 'd4', members: 0},
      {id: 'd4', name: 'Loop B', color: null, status: 'ARCHIVED', parentId: 'd3', members: 0},
    ],
    people: [
      {id: 'u1', displayName: 'Zed', avatarUrl: null, designation: 'Lead', departmentId: 'd1', managerId: null},
      {id: 'u2', displayName: 'Amy', avatarUrl: null, designation: null, departmentId: 'd2', managerId: 'u1'},
      {id: 'u3', displayName: 'Bo', avatarUrl: null, designation: null, departmentId: null, managerId: 'u9'},
    ],
    canManage: true,
  };
  it('builds a department tree, keeps cycles visible and groups people without a department', () => {
    const tree = buildOrgTree(chart);
    expect(tree.map(n => n.label)).toEqual(['Ops', 'Loop A', 'Loop B', 'No department']);
    const ops = tree[0];
    expect(ops?.children.map(c => c.label)).toEqual(['Field', 'Zed']);
    expect(ops?.children[0]?.children.map(c => c.label)).toEqual(['Amy']);
  });
  it('collapses and expands', () => {
    const tree = buildOrgTree(chart);
    expect(visibleRows(tree, new Set()).map(r => r.node.label)).toEqual(['Ops', 'Loop A', 'Loop B', 'No department']);
    expect(visibleRows(tree, new Set(['d:d1', 'd:d2'])).map(r => [r.node.label, r.depth])).toEqual([
      ['Ops', 0],
      ['Field', 1],
      ['Amy', 2],
      ['Zed', 1],
      ['Loop A', 0],
      ['Loop B', 0],
      ['No department', 0],
    ]);
  });
  it('flat list spells out department and manager', () => {
    expect(flatOrgList(chart)).toEqual([
      {id: 'u2', name: 'Amy', detail: 'Field · reports to Zed'},
      {id: 'u3', name: 'Bo', detail: 'No department · reports to someone outside this view'},
      {id: 'u1', name: 'Zed', detail: 'Lead · Ops'},
    ]);
  });
});

describe('schemas drop secrets', () => {
  it('bulk invitation results never keep share tokens', () => {
    const parsed = BulkInvitationsResultSchema.parse({total: 1, succeeded: 1, failed: 0, results: [{index: 0, success: true, data: {shareToken: 'secret', inviteUrl: 'https://x/?token=secret'}}]});
    expect(JSON.stringify(parsed)).not.toContain('secret');
  });
  it('admin person keeps ids apart and parses a live pending member', () => {
    const live = {kind: 'MEMBER', id: 'm1', userId: 'u1', name: 'P', avatarUrl: null, email: null, phoneNumber: '+1…', emailVerified: false, phoneVerified: false, isOwner: false, accountType: 'EMPLOYEE', memberType: 'EMPLOYEE', role: {id: 'r', name: 'Member', key: 'MEMBER', isSystemRole: true}, state: 'PENDING', designation: null, employeeCode: 'E1', departmentId: null, reportingManagerId: null, employmentType: 'FULL_TIME', taskAssignmentEligible: true, expiresAt: null, joinedAt: 'x', lastActiveAt: null, pending: {invitationId: 'i', email: null, phone: '+1…', expiresAt: 'x', deliveryStatus: 'SENT', deliveryError: null}, moduleAccess: {}, allowedLoginMethods: null, scopedProjectIds: [], departments: [], projects: [], tasks: {total: 0, open: []}, activity: [], planned: {departmentIds: []}};
    const p = AdminPersonSchema.parse(live);
    expect([p.id, p.userId]).toEqual(['m1', 'u1']);
    expect(JSON.stringify(p)).not.toContain('planned');
  });
  it('create-account result keeps the activation URL only for an explicit share', () => {
    const r = CreateAccountResultSchema.parse({outcome: 'CREATED', memberId: 'm', employeeId: 'e', fullName: 'P', activationUrl: 'https://app/activate?token=t', delivery: {status: 'SENT', channels: 'WHATSAPP', error: null}, warnings: []});
    expect(r.activationUrl).toContain('token=');
  });
});
