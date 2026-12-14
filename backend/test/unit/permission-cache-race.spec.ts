import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';

const WS = 'ws-1';
const USER = 'user-1';

const workspaceWith = (keys: PermissionKey[]) => ({
  id: WS,
  ownerId: 'somebody-else',
  type: 'ORGANIZATION',
  status: 'ACTIVE',
  workspaceSettings: null,
  members: [
    {
      id: 'm-1',
      userId: USER,
      status: 'ACTIVE',
      memberType: 'EMPLOYEE',
      permissionOverrides: [],
      role: {
        id: 'r-1',
        key: 'CUSTOM',
        name: 'Custom',
        isSystemRole: false,
        permissions: keys.map((key) => ({ scope: 'ALL', permission: { key } })),
      },
    },
  ],
});

const before = workspaceWith([PermissionKey.ATTENDANCE_VIEW, PermissionKey.ATTENDANCE_MANAGE]);
const after = workspaceWith([PermissionKey.ATTENDANCE_VIEW]);

describe('Permission cache while a role changes', () => {
  it.each([
    ['the whole workspace', undefined],
    ['one person', USER],
  ])('does not keep permissions that were read before %s was invalidated', async (_label, userId) => {
    let finishSlowRead!: (value: unknown) => void;
    const findUnique = jest
      .fn()
      .mockImplementationOnce(() => new Promise((resolve) => (finishSlowRead = resolve)))
      .mockResolvedValue(after);
    const service = new AuthorizationService({ workspace: { findUnique } } as any);

    const slow = service.can(USER, PermissionKey.ATTENDANCE_MANAGE, { workspaceId: WS });
    while (!finishSlowRead) await new Promise((resolve) => setImmediate(resolve));
    service.invalidatePermissionCache(WS, userId, false); // the role changed while that read was running
    finishSlowRead(before);
    await slow;

    expect(await service.can(USER, PermissionKey.ATTENDANCE_MANAGE, { workspaceId: WS })).toBe(false);
    expect(await service.can(USER, PermissionKey.ATTENDANCE_VIEW, { workspaceId: WS })).toBe(true);
  });

  it('still caches when nothing changed', async () => {
    const findUnique = jest.fn().mockResolvedValue(before);
    const service = new AuthorizationService({ workspace: { findUnique } } as any);
    await service.can(USER, PermissionKey.ATTENDANCE_MANAGE, { workspaceId: WS });
    const reads = findUnique.mock.calls.length;
    expect(await service.can(USER, PermissionKey.ATTENDANCE_MANAGE, { workspaceId: WS })).toBe(true);
    expect(findUnique.mock.calls.length).toBe(reads);
  });
});
