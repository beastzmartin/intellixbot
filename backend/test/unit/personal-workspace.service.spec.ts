import { PersonalWorkspaceService } from '../../src/modules/workspaces/services/personal-workspace.service';
import { PrismaService } from '../../src/core/database/prisma.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { SystemRoleKey } from '../../src/modules/rbac/constants/permissions.constant';

describe('PersonalWorkspaceService Unit Tests', () => {
  let service: PersonalWorkspaceService;
  let prisma: PrismaService;
  let authz: AuthorizationService;

  beforeEach(() => {
    prisma = {
      workspace: {
        findFirst: jest.fn(),
      },
      $transaction: jest.fn(),
    } as unknown as PrismaService;

    authz = {
      getSystemRoleId: jest.fn().mockResolvedValue('role_owner_workspace_id'),
    } as unknown as AuthorizationService;

    service = new PersonalWorkspaceService(prisma, authz);
  });

  it('should return existing personal workspace idempotently if already active', async () => {
    const existingWs = {
      id: 'ws_personal_123',
      name: 'My Workspace',
      ownerId: 'user_1',
      type: 'PERSONAL',
      visibility: 'PRIVATE',
      status: 'ACTIVE',
    };

    (prisma.workspace.findFirst as jest.Mock).mockResolvedValue(existingWs);

    const result = await service.getOrCreatePersonalWorkspace('user_1');
    expect(result).toEqual(existingWs);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('should provision a new personal workspace with owner membership if none exists', async () => {
    (prisma.workspace.findFirst as jest.Mock).mockResolvedValue(null);

    const createdWs = {
      id: 'ws_personal_new',
      name: 'My Workspace',
      slug: 'personal-user-123',
      ownerId: 'user-12345678',
      type: 'PERSONAL',
      visibility: 'PRIVATE',
      status: 'ACTIVE',
    };

    (prisma.$transaction as jest.Mock).mockImplementation(async (callback) => {
      const tx = {
        workspace: {
          create: jest.fn().mockResolvedValue(createdWs),
        },
        workspaceMembership: {
          create: jest.fn().mockResolvedValue({ id: 'mem_1' }),
        },
      };
      return callback(tx);
    });

    const result = await service.getOrCreatePersonalWorkspace('user-12345678');
    expect(result).toEqual(createdWs);
    expect(authz.getSystemRoleId).toHaveBeenCalledWith(SystemRoleKey.OWNER, 'WORKSPACE');
    expect(prisma.$transaction).toHaveBeenCalled();
  });
});
