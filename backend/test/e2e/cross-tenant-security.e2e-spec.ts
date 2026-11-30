import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as request from 'supertest';
import * as cookieParser from 'cookie-parser';
import { authConfig } from '../../src/config/auth.config';
import { intellixConfig } from '../../src/config/intellix.config';
import { AuthModule } from '../../src/modules/auth/auth.module';
import { UsersModule } from '../../src/modules/users/users.module';
import { AuditModule } from '../../src/modules/audit/audit.module';
import { DatabaseModule } from '../../src/core/database/database.module';
import { CacheModule } from '../../src/core/cache/cache.module';
import { RbacModule } from '../../src/modules/rbac/rbac.module';
import { OrganizationsModule } from '../../src/modules/organizations/organizations.module';
import { WorkspacesModule } from '../../src/modules/workspaces/workspaces.module';
import { TeamsModule } from '../../src/modules/teams/teams.module';
import { InvitationsModule } from '../../src/modules/invitations/invitations.module';
import { UserContextModule } from '../../src/modules/user-context/user-context.module';
import { PrismaService } from '../../src/core/database/prisma.service';
import { RedisService } from '../../src/core/cache/redis.service';
import {
  PermissionKey,
  SystemRoleKey,
} from '../../src/modules/rbac/constants/permissions.constant';
import { TransformResponseInterceptor } from '../../src/common/interceptors/transform-response.interceptor';
import { RequestIdMiddleware } from '../../src/common/middleware/request-id.middleware';
import { HttpExceptionFilter } from '../../src/common/filters/http-exception.filter';

describe('Cross-Tenant Security Negative Tests (E2E)', () => {
  let app: INestApplication;
  let jwtService: JwtService;

  // UUIDs
  const userA_Owner = '11111111-1111-4111-8111-111111111111';
  const userA_Member = '22222222-2222-4222-8222-222222222222';
  const userB_Owner = '33333333-3333-4333-8333-333333333333';
  const userB_Member = '44444444-4444-4444-8444-444444444444';

  const orgAId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const orgBId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  const wsAId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const wsBId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

  const roleOwnerOrgId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const roleMemberOrgId = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
  const roleOwnerWsId = '77777777-7777-4777-8777-777777777777';
  const roleMemberWsId = '88888888-8888-4888-8888-888888888888';

  const invForBId = '99999999-9999-4999-8999-999999999999';

  let tokenUserA_Owner: string;
  let tokenUserA_Member: string;

  type MockOrg = {
    id: string;
    name: string;
    slug: string;
    ownerId: string;
    status: string;
    settings: Record<string, unknown>;
    members: Array<{ userId: string; role: typeof roleOwnerOrg; status: string }>;
    createdAt: Date;
    updatedAt: Date;
  };

  type MockWs = {
    id: string;
    organizationId: string;
    name: string;
    slug: string;
    ownerId: string;
    type: string;
    visibility: string;
    status: string;
    members: Array<{ userId: string; role: typeof roleOwnerWs; status: string }>;
    createdAt: Date;
    updatedAt: Date;
  };

  // Tenant fixtures
  const orgA: MockOrg = {
    id: orgAId,
    name: 'Organization A',
    slug: 'org-a',
    ownerId: userA_Owner,
    status: 'ACTIVE',
    settings: {},
    members: [],
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const orgB: MockOrg = {
    id: orgBId,
    name: 'Organization B',
    slug: 'org-b',
    ownerId: userB_Owner,
    status: 'ACTIVE',
    settings: {},
    members: [],
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const wsA: MockWs = {
    id: wsAId,
    organizationId: orgAId,
    name: 'Workspace A',
    slug: 'ws-a',
    ownerId: userA_Owner,
    type: 'ORGANIZATION',
    visibility: 'INTERNAL',
    status: 'ACTIVE',
    members: [],
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const wsB: MockWs = {
    id: wsBId,
    organizationId: orgBId,
    name: 'Workspace B',
    slug: 'ws-b',
    ownerId: userB_Owner,
    type: 'ORGANIZATION',
    visibility: 'INTERNAL',
    status: 'ACTIVE',
    members: [],
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const roleOwnerOrg = {
    id: roleOwnerOrgId,
    key: SystemRoleKey.OWNER,
    name: 'Owner',
    scope: 'ORGANIZATION',
    isSystem: true,
    permissions: [{ permission: { key: PermissionKey.ORGANIZATION_UPDATE } }],
  };

  const roleMemberOrg = {
    id: roleMemberOrgId,
    key: SystemRoleKey.MEMBER,
    name: 'Member',
    scope: 'ORGANIZATION',
    isSystem: true,
    permissions: [{ permission: { key: PermissionKey.ORGANIZATION_READ } }],
  };

  const roleOwnerWs = {
    id: roleOwnerWsId,
    key: SystemRoleKey.OWNER,
    name: 'Owner',
    scope: 'WORKSPACE',
    isSystem: true,
    permissions: [{ permission: { key: PermissionKey.WORKSPACE_UPDATE } }],
  };

  const roleMemberWs = {
    id: roleMemberWsId,
    key: SystemRoleKey.MEMBER,
    name: 'Member',
    scope: 'WORKSPACE',
    isSystem: true,
    permissions: [{ permission: { key: PermissionKey.WORKSPACE_READ } }],
  };

  beforeAll(async () => {
    const mockPrisma = {
      user: {
        findUnique: jest.fn().mockImplementation(({ where }) => {
          if (where.id === userA_Owner) {
            return {
              id: userA_Owner,
              phoneNumber: '+919000000001',
              status: 'ACTIVE',
              phoneVerifiedAt: new Date(),
            };
          }
          if (where.id === userA_Member) {
            return {
              id: userA_Member,
              phoneNumber: '+919000000002',
              status: 'ACTIVE',
              phoneVerifiedAt: new Date(),
            };
          }
          if (where.id === userB_Owner) {
            return {
              id: userB_Owner,
              phoneNumber: '+919000000003',
              status: 'ACTIVE',
              phoneVerifiedAt: new Date(),
            };
          }
          if (where.id === userB_Member) {
            return {
              id: userB_Member,
              phoneNumber: '+919000000004',
              status: 'ACTIVE',
              phoneVerifiedAt: new Date(),
            };
          }
          return null;
        }),
      },
      session: {
        findUnique: jest.fn().mockImplementation(({ where }) => {
          if (where.id) {
            const userId = where.id.includes('owner_a')
              ? userA_Owner
              : where.id.includes('member_a')
                ? userA_Member
                : where.id.includes('owner_b')
                  ? userB_Owner
                  : userB_Member;
            return {
              id: where.id,
              userId,
              user: {
                id: userId,
                status: 'ACTIVE',
                phoneNumber:
                  userId === userA_Owner
                    ? '+919000000001'
                    : userId === userA_Member
                      ? '+919000000002'
                      : userId === userB_Owner
                        ? '+919000000003'
                        : '+919000000004',
              },
              status: 'ACTIVE',
              revokedAt: null,
              expiresAt: new Date(Date.now() + 86400000),
            };
          }
          return null;
        }),
        update: jest.fn(),
      },
      organization: {
        findUnique: jest.fn().mockImplementation(({ where, include }) => {
          let base = null;
          if (where.id === orgAId) base = { ...orgA };
          if (where.id === orgBId) base = { ...orgB };
          if (!base) return null;

          if (include?.members) {
            const actorId = include.members.where?.userId;
            if (base.id === orgAId && actorId === userA_Owner) {
              base.members = [{ userId: userA_Owner, role: roleOwnerOrg, status: 'ACTIVE' }];
            } else if (base.id === orgAId && actorId === userA_Member) {
              base.members = [{ userId: userA_Member, role: roleMemberOrg, status: 'ACTIVE' }];
            } else if (base.id === orgBId && actorId === userB_Owner) {
              base.members = [{ userId: userB_Owner, role: roleOwnerOrg, status: 'ACTIVE' }];
            } else if (base.id === orgBId && actorId === userB_Member) {
              base.members = [{ userId: userB_Member, role: roleMemberOrg, status: 'ACTIVE' }];
            } else {
              base.members = [];
            }
          } else {
            base.members = [];
          }
          return base;
        }),
      },
      organizationMembership: {
        findUnique: jest.fn().mockImplementation(({ where }) => {
          if (where.organizationId_userId) {
            const { organizationId, userId } = where.organizationId_userId;
            if (organizationId === orgAId && userId === userA_Owner) {
              return {
                id: 'mem_a_owner',
                organizationId,
                userId,
                roleId: roleOwnerOrg.id,
                role: roleOwnerOrg,
                status: 'ACTIVE',
              };
            }
            if (organizationId === orgAId && userId === userA_Member) {
              return {
                id: 'mem_a_member',
                organizationId,
                userId,
                roleId: roleMemberOrg.id,
                role: roleMemberOrg,
                status: 'ACTIVE',
              };
            }
          }
          return null;
        }),
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      workspace: {
        findUnique: jest.fn().mockImplementation(({ where, include }) => {
          let base = null;
          if (where.id === wsAId) base = { ...wsA };
          if (where.id === wsBId) base = { ...wsB };
          if (!base) return null;

          if (include?.members) {
            const actorId = include.members.where?.userId;
            if (base.id === wsAId && actorId === userA_Owner) {
              base.members = [{ userId: userA_Owner, role: roleOwnerWs, status: 'ACTIVE' }];
            } else if (base.id === wsAId && actorId === userA_Member) {
              base.members = [{ userId: userA_Member, role: roleMemberWs, status: 'ACTIVE' }];
            } else if (base.id === wsBId && actorId === userB_Owner) {
              base.members = [{ userId: userB_Owner, role: roleOwnerWs, status: 'ACTIVE' }];
            } else if (base.id === wsBId && actorId === userB_Member) {
              base.members = [{ userId: userB_Member, role: roleMemberWs, status: 'ACTIVE' }];
            } else {
              base.members = [];
            }
          } else {
            base.members = [];
          }
          return base;
        }),
      },
      workspaceMembership: {
        findUnique: jest.fn().mockImplementation(({ where }) => {
          if (where.workspaceId_userId) {
            const { workspaceId, userId } = where.workspaceId_userId;
            if (workspaceId === wsAId && userId === userA_Owner) {
              return {
                id: 'wsm_a_owner',
                workspaceId,
                userId,
                roleId: roleOwnerWs.id,
                role: roleOwnerWs,
                status: 'ACTIVE',
              };
            }
            if (workspaceId === wsAId && userId === userA_Member) {
              return {
                id: 'wsm_a_member',
                workspaceId,
                userId,
                roleId: roleMemberWs.id,
                role: roleMemberWs,
                status: 'ACTIVE',
              };
            }
          }
          return null;
        }),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      role: {
        findUnique: jest.fn().mockImplementation(({ where }) => {
          if (where.id === roleOwnerOrg.id) return roleOwnerOrg;
          if (where.id === roleMemberOrg.id) return roleMemberOrg;
          if (where.id === roleOwnerWs.id) return roleOwnerWs;
          if (where.id === roleMemberWs.id) return roleMemberWs;
          return null;
        }),
        findFirst: jest.fn().mockImplementation(({ where }) => {
          if (where.key === SystemRoleKey.OWNER && where.scope === 'ORGANIZATION')
            return roleOwnerOrg;
          if (where.key === SystemRoleKey.MEMBER && where.scope === 'ORGANIZATION')
            return roleMemberOrg;
          if (where.key === SystemRoleKey.OWNER && where.scope === 'WORKSPACE') return roleOwnerWs;
          if (where.key === SystemRoleKey.MEMBER && where.scope === 'WORKSPACE')
            return roleMemberWs;
          return null;
        }),
      },
      invitation: {
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn().mockImplementation(({ where }) => {
          if (where.id === invForBId) {
            return {
              id: invForBId,
              tokenHash: 'hash_b',
              recipientPhoneNumber: '+919000000004', // User B Member's phone
              organizationId: orgBId,
              roleId: roleMemberOrg.id,
              status: 'PENDING',
              expiresAt: new Date(Date.now() + 86400000),
            };
          }
          return null;
        }),
        create: jest.fn().mockImplementation(({ data }) => ({
          id: 'inv_created_id',
          ...data,
          role: roleMemberOrg,
          organization: orgA,
          workspace: null,
          status: 'PENDING',
          expiresAt: new Date(Date.now() + 86400000),
        })),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      auditLog: {
        create: jest.fn().mockResolvedValue({ id: 'audit_1' }),
      },
    };

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [authConfig, intellixConfig],
        }),
        DatabaseModule,
        CacheModule,
        AuditModule,
        RbacModule,
        AuthModule,
        UsersModule,
        OrganizationsModule,
        WorkspacesModule,
        TeamsModule,
        InvitationsModule,
        UserContextModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(mockPrisma)
      .overrideProvider(RedisService)
      .useValue({
        checkHealth: jest.fn().mockResolvedValue({ isHealthy: true }),
        getClient: jest.fn().mockReturnValue({
          status: 'ready',
          incr: jest.fn().mockResolvedValue(1),
          expire: jest.fn(),
        }),
      })
      .compile();

    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    app.use(new RequestIdMiddleware().use);
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalInterceptors(new TransformResponseInterceptor());
    app.useGlobalFilters(new HttpExceptionFilter());

    await app.init();

    jwtService = moduleFixture.get<JwtService>(JwtService);
    const configService = moduleFixture.get<ConfigService>(ConfigService);
    const secret = configService.get<string>(
      'auth.jwtSecret',
      'dev_test_jwt_access_token_secret_strictly_32_chars',
    );

    tokenUserA_Owner = jwtService.sign(
      { sub: userA_Owner, sessionId: 'sess_owner_a', phoneNumber: '+919000000001' },
      { secret },
    );
    tokenUserA_Member = jwtService.sign(
      { sub: userA_Member, sessionId: 'sess_member_a', phoneNumber: '+919000000002' },
      { secret },
    );
  });

  afterAll(async () => {
    await app.close();
  });

  describe('1. Cross-Organization Isolation: User A vs Organization B', () => {
    it('Negative: User A (Owner of Org A) cannot view Organization B details', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/organizations/${orgBId}`)
        .set('Authorization', `Bearer ${tokenUserA_Owner}`);

      expect(res.status).toBe(403);
    });

    it('Negative: User A cannot update Organization B', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/v1/organizations/${orgBId}`)
        .set('Authorization', `Bearer ${tokenUserA_Owner}`)
        .send({ name: 'Hacked Org Name' });

      expect(res.status).toBe(403);
    });

    it('Negative: User A cannot archive Organization B', async () => {
      const res = await request(app.getHttpServer())
        .post(`/api/v1/organizations/${orgBId}/archive`)
        .set('Authorization', `Bearer ${tokenUserA_Owner}`);

      expect(res.status).toBe(403);
    });

    it('Negative: User A cannot list members of Organization B', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/organizations/${orgBId}/members`)
        .set('Authorization', `Bearer ${tokenUserA_Owner}`);

      expect(res.status).toBe(403);
    });
  });

  describe('2. Cross-Workspace Isolation: User A vs Workspace B', () => {
    it('Negative: User A cannot read Workspace B', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/workspaces/${wsBId}`)
        .set('Authorization', `Bearer ${tokenUserA_Owner}`);

      expect(res.status).toBe(403);
    });

    it('Negative: User A cannot update Workspace B', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/v1/workspaces/${wsBId}`)
        .set('Authorization', `Bearer ${tokenUserA_Owner}`)
        .send({ name: 'Hacked Workspace' });

      expect(res.status).toBe(403);
    });

    it('Negative: User A cannot archive Workspace B', async () => {
      const res = await request(app.getHttpServer())
        .post(`/api/v1/workspaces/${wsBId}/archive`)
        .set('Authorization', `Bearer ${tokenUserA_Owner}`);

      expect(res.status).toBe(403);
    });
  });

  describe('3. Cross-Tenant Invitation Isolation', () => {
    it('Negative: Member A cannot invite users into Organization B', async () => {
      const res = await request(app.getHttpServer())
        .post(`/api/v1/organizations/${orgBId}/invitations`)
        .set('Authorization', `Bearer ${tokenUserA_Member}`)
        .send({
          recipientPhoneNumber: '+919876543210',
          roleId: roleMemberOrgId,
        });

      expect(res.status).toBe(403);
    });

    it('Negative: Member A cannot invite users into Workspace B', async () => {
      const res = await request(app.getHttpServer())
        .post(`/api/v1/workspaces/${wsBId}/invitations`)
        .set('Authorization', `Bearer ${tokenUserA_Member}`)
        .send({
          recipientPhoneNumber: '+919876543210',
          roleId: roleMemberWsId,
        });

      expect(res.status).toBe(403);
    });
  });

  describe('4. Privilege Escalation Prevention (Delegation Ceiling)', () => {
    it('Negative: Member A cannot invite or assign the OWNER role in Org A', async () => {
      const res = await request(app.getHttpServer())
        .post(`/api/v1/organizations/${orgAId}/invitations`)
        .set('Authorization', `Bearer ${tokenUserA_Member}`)
        .send({
          recipientPhoneNumber: '+919876543210',
          roleId: roleOwnerOrgId, // Protected OWNER role
        });

      expect(res.status).toBe(403);
    });
  });

  describe('5. Invitation Recipient Phone Identity Enforcement', () => {
    it('Negative: User A cannot accept an invitation issued to User B phone number', async () => {
      const res = await request(app.getHttpServer())
        .post(`/api/v1/invitations/${invForBId}/accept`)
        .set('Authorization', `Bearer ${tokenUserA_Member}`)
        .send({ token: 'some_token' });

      expect(res.status).toBe(403);
    });
  });
});
