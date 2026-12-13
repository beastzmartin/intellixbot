import { resolveAuthorizedNavigation } from '../../src/modules/user-context/constants/navigation-registry.constant';
import {
  ALL_WORKSPACE_MODULES,
  SystemRoleKey,
  WORKSPACE_ROLE_PERMISSIONS,
  PERMISSION_DEFINITIONS,
} from '../../src/modules/rbac/constants/permissions.constant';
import {
  MEMBER_RETIRED_HRMS_PERMISSIONS,
  RETIRED_ROLE_PERMISSIONS,
} from '../../src/modules/rbac/constants/team-access.constant';
import { RbacSeedService } from '../../src/modules/rbac/services/rbac-seed.service';
import { NotificationRecipientService } from '../../src/modules/notifications/services/notification-recipient.service';

/**
 * DEC-337: a plain member (system role MEMBER, no extra grants) never sees HRMS. The MEMBER role carries no
 * hrms.* key, the seed takes them back from existing workspaces, the HRMS module opens only with hrms.view,
 * and HRMS-only notices skip people without it. Leave and check-in stay with leave.* / attendance.*.
 */
const memberPerms = (WORKSPACE_ROLE_PERMISSIONS[SystemRoleKey.MEMBER] as string[]).slice();
const hrAdminPerms = (WORKSPACE_ROLE_PERMISSIONS[SystemRoleKey.HR_ADMIN] as string[]).slice();
const managerPerms = (WORKSPACE_ROLE_PERMISSIONS[SystemRoleKey.MANAGER] as string[]).slice();

const nav = (over: Partial<Parameters<typeof resolveAuthorizedNavigation>[0]> = {}) =>
  resolveAuthorizedNavigation({
    workspaceType: 'ORGANIZATION',
    isOwner: false,
    memberType: 'EMPLOYEE',
    roleKey: 'MEMBER',
    enabledModules: [...ALL_WORKSPACE_MODULES],
    effectivePermissions: memberPerms,
    ...over,
  });

describe('DEC-337 role defaults', () => {
  it('MEMBER role has no hrms.* permission but keeps leave and attendance self-service', () => {
    expect(memberPerms.filter((p) => p.startsWith('hrms.'))).toEqual([]);
    expect(memberPerms).toEqual(
      expect.arrayContaining(['leave.view', 'leave.create', 'attendance.view', 'attendance.create']),
    );
  });

  it('every former MEMBER hrms key is retired, and none of them is still granted', () => {
    const retired = RETIRED_ROLE_PERMISSIONS[SystemRoleKey.MEMBER] || [];
    expect(MEMBER_RETIRED_HRMS_PERMISSIONS).toHaveLength(18);
    for (const k of MEMBER_RETIRED_HRMS_PERMISSIONS) {
      expect(retired).toContain(k);
      expect(memberPerms).not.toContain(k);
      expect(k.startsWith('hrms.')).toBe(true);
    }
  });

  it('HR and manager roles keep hrms.view', () => {
    expect(hrAdminPerms).toContain('hrms.view');
    expect(managerPerms).toContain('hrms.view');
  });
});

describe('DEC-337 seed takes hrms.* back from an existing MEMBER role', () => {
  it('deletes the retired hrms permissions from the MEMBER system role', async () => {
    const keys = PERMISSION_DEFINITIONS.map((d) => d.key as string);
    const deleteMany = jest.fn().mockResolvedValue({ count: 0 });
    const prisma: any = {
      permission: {
        upsert: jest.fn().mockResolvedValue({}),
        findMany: jest.fn().mockResolvedValue(keys.map((k) => ({ key: k, id: `perm:${k}` }))),
      },
      role: {
        findFirst: jest.fn().mockImplementation(({ where }: any) =>
          Promise.resolve({ id: `role:${where.scope}:${where.key}` }),
        ),
        create: jest.fn(),
      },
      rolePermission: { upsert: jest.fn().mockResolvedValue({}), deleteMany },
    };
    await new RbacSeedService(prisma).seedPermissionsAndRoles();

    const memberCall = deleteMany.mock.calls.find((c) => c[0].where.roleId === 'role:WORKSPACE:MEMBER');
    expect(memberCall).toBeDefined();
    const removed: string[] = memberCall![0].where.permissionId.in;
    for (const k of MEMBER_RETIRED_HRMS_PERMISSIONS) expect(removed).toContain(`perm:${k}`);

    // Nothing hrms-related is (re)granted to MEMBER by the same run.
    const memberGrants = prisma.rolePermission.upsert.mock.calls
      .filter((c: any[]) => c[0].where.roleId_permissionId.roleId === 'role:WORKSPACE:MEMBER')
      .map((c: any[]) => c[0].where.roleId_permissionId.permissionId as string);
    expect(memberGrants.filter((id: string) => id.startsWith('perm:hrms.'))).toEqual([]);
  });
});

describe('DEC-337 navigation: HRMS opens only with hrms.view', () => {
  it('plain member: no HRMS item and hrmsAvailable false', () => {
    const r = nav();
    expect(r.items.filter((i) => i.moduleGroup === 'hrms')).toEqual([]);
    expect(r.groups.some((g) => g.key === 'hrms')).toBe(false);
    expect(r.hrmsAvailable).toBe(false);
  });

  it('old fallbacks (leave.view, attendance.view, approval.read, leave.approve) do not open HRMS', () => {
    const r = nav({
      effectivePermissions: [...memberPerms, 'leave.view', 'attendance.view', 'approval.read', 'leave.approve'],
    });
    expect(r.items.filter((i) => i.moduleGroup === 'hrms')).toEqual([]);
    expect(r.hrmsAvailable).toBe(false);
  });

  it('a self-service hrms key without hrms.view does not open HRMS either', () => {
    const r = nav({ effectivePermissions: [...memberPerms, 'hrms.payslips.self', 'hrms.leave.view'] });
    expect(r.hrmsAvailable).toBe(false);
  });

  it('member still sees Attendance and Leave', () => {
    const r = nav();
    expect(r.attendanceAvailable).toBe(true);
    expect(r.items.some((i) => i.moduleGroup === 'attendance')).toBe(true);
  });

  it('HR admin, manager and owner keep HRMS', () => {
    expect(nav({ roleKey: 'HR_ADMIN', effectivePermissions: hrAdminPerms }).hrmsAvailable).toBe(true);
    expect(nav({ roleKey: 'MANAGER', effectivePermissions: managerPerms }).hrmsAvailable).toBe(true);
    expect(nav({ isOwner: true, roleKey: 'OWNER', effectivePermissions: [] }).hrmsAvailable).toBe(true);
  });

  it('a member given hrms.view on purpose (custom role / override) sees HRMS', () => {
    const r = nav({ effectivePermissions: [...memberPerms, 'hrms.view', 'hrms.leave.view'] });
    expect(r.hrmsAvailable).toBe(true);
    expect(r.items.some((i) => i.id === 'hrms-me')).toBe(true);
    expect(r.items.some((i) => i.id === 'hrms-leave')).toBe(true);
  });

  it('module off for the workspace or for the member hides HRMS even with hrms.view', () => {
    const withView = [...hrAdminPerms];
    expect(
      nav({ effectivePermissions: withView, enabledModules: ALL_WORKSPACE_MODULES.filter((m) => m !== 'hrms') })
        .hrmsAvailable,
    ).toBe(false);
    expect(nav({ effectivePermissions: withView, memberModuleAccess: { hrms: false } }).hrmsAvailable).toBe(false);
  });
});

describe('DEC-337 HRMS-only notices skip people without hrms.view', () => {
  const user = { id: 'u-1', status: 'ACTIVE', deletedAt: null };
  const ws = {
    id: 'ws-1',
    ownerId: 'owner-1',
    status: 'ACTIVE',
    deletedAt: null,
    organizationId: 'org-1',
    organization: { id: 'org-1', status: 'ACTIVE', deletedAt: null },
    type: 'TEAM',
    enabledModules: JSON.stringify(['tasks', 'hrms', 'attendance', 'leave']),
  };
  const mem = { userId: 'u-1', memberType: 'EMPLOYEE', moduleAccess: null, scopedProjectIds: null, scopedTaskIds: null, role: { key: 'MEMBER' } };
  const make = (perms: string[], isOwner = false) =>
    new NotificationRecipientService({} as any, {
      resolveUserSecurityContext: jest.fn().mockResolvedValue({ isOwner, effectivePermissions: perms }),
    } as any);
  const check = (svc: NotificationRecipientService, eventKey: string) =>
    svc.canUserAccessNotificationTarget({
      userId: 'u-1',
      workspaceId: 'ws-1',
      resourceType: 'HRMS_PAYSLIP',
      resourceId: 'ps-1',
      eventKey,
      preloaded: { user, workspace: ws, membership: mem },
    } as any);

  it('plain member does not get hrms.* notices but still gets leave.* and attendance.*', async () => {
    const svc = make(memberPerms);
    expect(await check(svc, 'hrms.payslip.published')).toMatchObject({ allowed: false, reason: 'HR_HRMS_NOT_GRANTED' });
    expect((await check(svc, 'leave.decided')).allowed).toBe(true);
    expect((await check(svc, 'attendance.late_arrival')).allowed).toBe(true);
  });

  it('people with hrms.view still get hrms.* notices', async () => {
    expect((await check(make(hrAdminPerms), 'hrms.payslip.published')).allowed).toBe(true);
  });
});
