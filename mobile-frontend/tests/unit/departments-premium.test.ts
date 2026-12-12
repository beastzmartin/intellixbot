/**
 * Premium UI phase 6: department task figures, the Departments entry in More, and the row subtitle.
 */
import type {CapabilityId, CapabilityState} from '../../src/access/capabilities';
import {DepartmentCardSchema, DepartmentDetailSchema, type DepartmentCard} from '../../src/api/responses';
import {departmentSubtitle} from '../../src/features/directory/logic';
import {buildMoreHub} from '../../src/features/workspaces/moreHub';

const card = (over: Partial<DepartmentCard> = {}): DepartmentCard =>
  DepartmentCardSchema.parse({id: 'd1', name: 'Design', code: 'DES', description: null, color: null, status: 'ACTIVE', ...over});

describe('department task figures', () => {
  it('keeps the taskStats the server sends (they were dropped before)', () => {
    const raw = {id: 'd1', name: 'Design', status: 'ACTIVE', totalMembers: 6, taskStats: {totalTasks: 20, pendingTasks: 8, completedTasks: 12, overdueTasks: 3, progressPercentage: 60}};
    expect(DepartmentCardSchema.parse(raw).taskStats).toEqual(raw.taskStats);
    expect(DepartmentDetailSchema.parse({...raw, workspaceId: 'w1'}).taskStats?.overdueTasks).toBe(3);
  });

  it('builds the row subtitle from the head and the work needing attention', () => {
    expect(departmentSubtitle(card({manager: {id: 'u1', displayName: 'Priya Shah'} as DepartmentCard['manager'], taskStats: {pendingTasks: 8, overdueTasks: 3}}))).toBe('Priya Shah · 8 open · 3 overdue');
    expect(departmentSubtitle(card({taskStats: {pendingTasks: 0, overdueTasks: 0}}))).toBe('DES');
    expect(departmentSubtitle(card({code: null}))).toBeNull();
  });
});

describe('More → Departments', () => {
  const hub = (allowed: ReadonlyArray<CapabilityId>) =>
    buildMoreHub({
      can: (id: CapabilityId): CapabilityState => (allowed.includes(id) ? 'allowed' : 'denied'),
      activeModule: 'tasks',
      isPersonal: false,
      hasOrganization: false,
      receivedInvitations: 0,
    });
  const find = (groups: ReturnType<typeof hub>) => groups.flatMap(g => g.items).find(i => i.key === 'departments');

  it('opens the directory on the Departments tab for people who may see departments', () => {
    const item = find(hub(['directory.departments']));
    expect(item?.destination).toEqual({kind: 'more', screen: 'DirectoryHome', params: {segment: 'departments'}});
  });

  it('is not offered without department access', () => {
    expect(find(hub(['directory.people']))).toBeUndefined();
  });
});
