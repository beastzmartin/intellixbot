import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { PrismaClient } from '@prisma/client';
import * as cookieParser from 'cookie-parser';
import * as fs from 'fs';
import * as path from 'path';
import * as request from 'supertest';

export function resolveHierarchyTestDbUrl(): string {
  const raw =
    process.env.TEST_DATABASE_URL ||
    (fs.existsSync(path.join(__dirname, '../../.env'))
      ? (fs.readFileSync(path.join(__dirname, '../../.env'), 'utf8').match(/^DATABASE_URL="?([^"\n]+)/m)?.[1] || '')
          .replace(/\/[^/?]+(\?|$)/, '/task_management_hierarchy_test$1')
      : '');
  if (!raw || !/_test(\?|$)/.test(raw)) {
    throw new Error('Refusing to run PG fixture against a non-test or unset database URL.');
  }
  return raw;
}

export interface FixtureActor {
  id: string;
  token: string;
  phoneNumber: string;
  memberId?: string;
  employeeId?: string;
}

export interface HierarchyRbacFixture {
  app: INestApplication;
  prisma: PrismaClient;
  limiter: any;
  badQueries: string[];
  serverErrors: string[];
  orgAId: string;
  orgBId: string;
  wsA1Id: string;
  wsA2Id: string;
  wsB1Id: string;
  deptSalesId: string;
  deptOpsId: string;
  teamSalesAId: string;
  teamSalesBId: string;
  projPublicId: string;
  projRestrictedId: string;
  projPrivateId: string;
  customRoleId: string;
  clientId: string;
  actors: {
    orgAOwner: FixtureActor;
    orgAAdminNoWs: FixtureActor;
    orgBOwner: FixtureActor;
    wsAdmin: FixtureActor;
    level1Vp: FixtureActor;
    level2Manager: FixtureActor;
    level3Lead: FixtureActor;
    level4Employee: FixtureActor;
    multiWsUser: FixtureActor; // MANAGER in wsA1, VIEWER in wsA2
    guestEmpty: FixtureActor; // GUEST with scopedProjectIds: '[]', scopedTaskIds: '[]'
    externalClient: FixtureActor;
    customDenyUser: FixtureActor; // Custom role with explicit DENY override on task.read
    privateCreator: FixtureActor; // Created projPrivateId for level2Manager (owner)
  };
  call: (
    token: string,
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    route: string,
    body?: object,
  ) => Promise<request.Response>;
  ok: (
    token: string,
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    route: string,
    body?: object,
  ) => Promise<any>;
  teardown: () => Promise<void>;
}

export async function bootPostgresApp(dbUrl: string) {
  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
  // Fail closed immediately if PostgreSQL is unreachable or unmigrated
  const [{ db }] = await prisma.$queryRawUnsafe<Array<{ db: string }>>(
    'SELECT current_database() AS db',
  );
  if (!db || !db.endsWith('_test')) {
    await prisma.$disconnect();
    throw new Error(`Expected *_test PostgreSQL database, got "${db}"`);
  }

  const tables = await prisma.$queryRaw<Array<{ t: string }>>`
    SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
  `;
  if (tables.length > 0) {
    await prisma.$executeRawUnsafe(
      `TRUNCATE ${tables.map((x) => `"${x.t}"`).join(',')} CASCADE`,
    );
  }

  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: dbUrl,
    REDIS_HOST: '127.0.0.1',
    REDIS_PORT: '1',
    DEFAULT_TEST_OTP: '246810',
    ADMIN_PHONE_NUMBER: '',
    INTELLIX_ACCESS_TOKEN: '',
  });

  const { AppModule } = await import('../../src/app.module');
  const { HttpExceptionFilter } = await import('../../src/common/filters/http-exception.filter');
  const { TransformResponseInterceptor } = await import(
    '../../src/common/interceptors/transform-response.interceptor'
  );
  const { RateLimiterService } = await import('../../src/modules/auth/services/rate-limiter.service');
  const { PrismaService } = await import('../../src/core/database/prisma.service');

  const badQueries: string[] = [];
  const serverErrors: string[] = [];
  const noop = () => undefined;

  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(ThrottlerStorage)
    .useValue({ increment: async () => ({ totalHits: 1, timeToExpire: 1 }) })
    .setLogger({ log: noop, error: process.env.E2E_LOG ? console.error : noop, warn: noop })
    .compile();

  const app = mod.createNestApplication({ rawBody: true });
  (app.get(PrismaService) as any).$use(async (p: any, next: any) => {
    try {
      return await next(p);
    } catch (e: any) {
      if (e?.name === 'PrismaClientValidationError' || ['P2021', 'P2022', 'P2003'].includes(e?.code)) {
        badQueries.push(`${p.model}.${p.action}: ${e.code || ''} ${String(e.message).slice(0, 180)}`);
      }
      throw e;
    }
  });
  app.use(cookieParser());
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );
  app.useGlobalInterceptors(new TransformResponseInterceptor());
  app.useGlobalFilters(new HttpExceptionFilter());
  await app.init();

  const limiter: any = app.get(RateLimiterService);
  return { app, prisma, limiter, badQueries, serverErrors };
}

export async function createHierarchyRbacFixture(): Promise<HierarchyRbacFixture> {
  const dbUrl = resolveHierarchyTestDbUrl();
  const { app, prisma, limiter, badQueries, serverErrors } = await bootPostgresApp(dbUrl);
  const { EntitlementsService } = await import('../../src/modules/saas/core/entitlements.service');
  const { AuthorizationService } = await import('../../src/modules/rbac/services/authorization.service');
  const entitlements = app.get(EntitlementsService);
  const authz = app.get(AuthorizationService);

  const call = async (
    token: string,
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    route: string,
    body?: object,
  ) => {
    limiter.memoryStore.clear();
    let req = (request(app.getHttpServer()) as any)[method](`/api/v1${route}`).set(
      'Authorization',
      `Bearer ${token}`,
    );
    if (body) req = req.send(body);
    const res = await req;
    if (res.status >= 500) {
      serverErrors.push(`${method.toUpperCase()} ${route} -> ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
    }
    return res;
  };

  const ok = async (
    token: string,
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    route: string,
    body?: object,
  ) => {
    const res = await call(token, method, route, body);
    if (res.status >= 400) {
      throw new Error(`${method.toUpperCase()} ${route} -> ${res.status} ${JSON.stringify(res.body)}`);
    }
    return res.body.data;
  };

  let phoneCounter = 1;
  const loginPhone = async (phoneNumber: string) => {
    limiter.memoryStore.clear();
    const challenge = await request(app.getHttpServer())
      .post('/api/v1/auth/send-otp')
      .send({ phoneNumber });
    limiter.memoryStore.clear();
    const verified = await request(app.getHttpServer())
      .post('/api/v1/auth/verify-otp')
      .send({ challengeId: challenge.body.data.challengeId, otp: '246810' });
    return {
      id: verified.body.data.user.id as string,
      token: verified.body.data.tokens.accessToken as string,
      phoneNumber,
    };
  };

  const nextPhone = () => `+1202555${String(1000 + phoneCounter++).slice(-4)}`;

  const unlockWorkspaceModules = async (wsId: string, ownerToken: string) => {
    await entitlements.forWorkspace(wsId);
    await prisma.workspaceSubscription.updateMany({
      where: { workspaceId: wsId },
      data: { overrides: JSON.stringify({ grant: ['automation', 'reports', 'attendance', 'leave', 'approvals'], limits: { seats: null } }) },
    });
    entitlements.invalidate(wsId);
    await ok(ownerToken, 'patch', `/workspaces/${wsId}/settings`, {
      enabledModules: [
        'tasks',
        'projects',
        'ideas',
        'employees',
        'departments',
        'clients',
        'templates',
        'checklists',
        'attendance',
        'leave',
        'approvals',
        'automation',
        'reports',
        'activity',
        'time_tracking',
        'calendar',
      ],
      acknowledgeDependencyWarnings: true,
    });
  };

  // 1. Organization A Owner + Org A + Workspace A1 + Workspace A2
  const orgAOwner = await loginPhone(nextPhone());
  await ok(orgAOwner.token, 'post', '/users/me/onboarding', {
    displayName: 'Org A Owner',
    workspaceName: 'Personal A',
    workspaceType: 'BUSINESS',
  });
  const orgA = await ok(orgAOwner.token, 'post', '/organizations', {
    name: 'Org Alpha',
    slug: 'org-alpha-fix',
  });
  const wsA1 = await ok(orgAOwner.token, 'post', `/organizations/${orgA.id}/workspaces`, {
    name: 'WS Alpha One',
  });
  const wsA2 = await ok(orgAOwner.token, 'post', `/organizations/${orgA.id}/workspaces`, {
    name: 'WS Alpha Two',
  });
  await unlockWorkspaceModules(wsA1.id, orgAOwner.token);
  await unlockWorkspaceModules(wsA2.id, orgAOwner.token);

  // 2. Organization B Owner + Org B + Workspace B1
  const orgBOwner = await loginPhone(nextPhone());
  await ok(orgBOwner.token, 'post', '/users/me/onboarding', {
    displayName: 'Org B Owner',
    workspaceName: 'WS Beta Seed',
    workspaceType: 'BUSINESS',
  });
  const orgB = await ok(orgBOwner.token, 'post', '/organizations', {
    name: 'Org Beta',
    slug: 'org-beta-fix',
  });
  const wsB1 = await ok(orgBOwner.token, 'post', `/organizations/${orgB.id}/workspaces`, {
    name: 'WS Beta One',
  });
  await unlockWorkspaceModules(wsB1.id, orgBOwner.token);

  // 3. Provision accounts in wsA1
  const provisionAndLogin = async (
    wsId: string,
    ownerToken: string,
    accountType: string,
    fullName: string,
    extra: Record<string, any> = {},
  ): Promise<FixtureActor> => {
    const phone = nextPhone();
    const res = await ok(ownerToken, 'post', `/workspaces/${wsId}/people/accounts`, {
      accountType,
      fullName,
      phoneNumber: phone,
      activationMethod: 'DIRECT',
      ...extra,
    });
    const session = await loginPhone(phone);
    return { ...session, memberId: res.memberId, employeeId: res.employeeId };
  };

  const wsAdmin = await provisionAndLogin(wsA1.id, orgAOwner.token, 'ADMINISTRATOR', 'WS Admin');
  const level1Vp = await provisionAndLogin(wsA1.id, orgAOwner.token, 'DEPARTMENT_HEAD', 'L1 VP Dept Head');
  const level2Manager = await provisionAndLogin(wsA1.id, orgAOwner.token, 'MANAGER', 'L2 Reporting Manager');
  const level3Lead = await provisionAndLogin(wsA1.id, orgAOwner.token, 'MANAGER', 'L3 Team Lead');
  const level4Employee = await provisionAndLogin(wsA1.id, orgAOwner.token, 'EMPLOYEE', 'L4 Leaf Employee');
  const multiWsUser = await provisionAndLogin(wsA1.id, orgAOwner.token, 'MANAGER', 'Multi WS Actor');
  const dummyProj = await ok(orgAOwner.token, 'post', `/workspaces/${wsA1.id}/projects`, {
    name: 'Temp Seed Proj',
    identifierPrefix: 'TMP',
    visibility: 'PRIVATE',
  });
  const guestEmpty = await provisionAndLogin(wsA1.id, orgAOwner.token, 'GUEST', 'Empty Allowlist Guest', {
    projectIds: [dummyProj.id],
  });
  await prisma.projectMember.deleteMany({ where: { workspaceId: wsA1.id, userId: guestEmpty.id } });
  await prisma.project.delete({ where: { id: dummyProj.id } });
  await prisma.workspaceMembership.update({
    where: { workspaceId_userId: { workspaceId: wsA1.id, userId: guestEmpty.id } },
    data: { scopedProjectIds: '[]', scopedTaskIds: '[]' },
  });
  const customDenyUser = await provisionAndLogin(wsA1.id, orgAOwner.token, 'EMPLOYEE', 'Custom Deny Employee');
  const privateCreator = await provisionAndLogin(wsA1.id, orgAOwner.token, 'MANAGER', 'Private Creator');

  // Ensure multiWsUser is VIEWER in wsA2
  const wsA2ViewerRole = await prisma.role.findFirstOrThrow({
    where: { key: 'VIEWER', scope: 'WORKSPACE' },
  });
  await prisma.workspaceMembership.create({
    data: {
      workspaceId: wsA2.id,
      userId: multiWsUser.id,
      roleId: wsA2ViewerRole.id,
      memberType: 'VIEWER',
      status: 'ACTIVE',
      invitedBy: orgAOwner.id,
    },
  });

  // Org Admin WITHOUT WorkspaceMembership in wsA1 or wsA2
  const orgAAdminNoWs = await loginPhone(nextPhone());
  const orgAdminRole = await prisma.role.findFirstOrThrow({
    where: { key: 'ADMIN', scope: 'ORGANIZATION' },
  });
  await prisma.organizationMembership.create({
    data: {
      organizationId: orgA.id,
      userId: orgAAdminNoWs.id,
      roleId: orgAdminRole.id,
      status: 'ACTIVE',
    },
  });

  // 4. Reporting chain L1 <- L2 <- L3 <- L4
  const empByUser = new Map<string, string>();
  const ensureEmp = async (actor: FixtureActor, managerUserId?: string, deptId?: string) => {
    const existing = await prisma.employee.findUnique({
      where: { workspaceId_userId: { workspaceId: wsA1.id, userId: actor.id } },
    });
    if (existing) {
      const updated = await prisma.employee.update({
        where: { id: existing.id },
        data: {
          reportingManagerId: managerUserId ?? null,
          ...(deptId ? { departmentId: deptId } : {}),
        },
      });
      empByUser.set(actor.id, updated.id);
      return updated.id;
    }
    const created = await prisma.employee.create({
      data: {
        workspaceId: wsA1.id,
        userId: actor.id,
        membershipId: actor.memberId || null,
        employeeCode: `EMP-${empByUser.size + 101}`,
        fullName: actor.phoneNumber,
        reportingManagerId: managerUserId ?? null,
        departmentId: deptId ?? null,
        status: 'ACTIVE',
      },
    });
    empByUser.set(actor.id, created.id);
    return created.id;
  };

  // Departments & Two Org Teams mapped in Sales dept context
  const deptSales = await ok(orgAOwner.token, 'post', `/workspaces/${wsA1.id}/departments`, {
    name: 'Sales Department',
    code: 'SALES',
    managerId: level1Vp.id,
  });
  const deptOps = await ok(orgAOwner.token, 'post', `/workspaces/${wsA1.id}/departments`, {
    name: 'Operations Department',
    code: 'OPS',
  });

  await ok(orgAOwner.token, 'post', `/departments/${deptSales.id}/members`, {
    userId: level2Manager.id,
    departmentRole: 'MANAGER',
  });
  await ok(orgAOwner.token, 'post', `/departments/${deptSales.id}/members`, {
    userId: level3Lead.id,
    departmentRole: 'MEMBER',
  });
  await ok(orgAOwner.token, 'post', `/departments/${deptSales.id}/members`, {
    userId: level4Employee.id,
    departmentRole: 'MEMBER',
  });

  level1Vp.employeeId = await ensureEmp(level1Vp, undefined, deptSales.id);
  level2Manager.employeeId = await ensureEmp(level2Manager, level1Vp.id, deptSales.id);
  level3Lead.employeeId = await ensureEmp(level3Lead, level2Manager.id, deptSales.id);
  level4Employee.employeeId = await ensureEmp(level4Employee, level3Lead.id, deptSales.id);
  wsAdmin.employeeId = await ensureEmp(wsAdmin, undefined, deptOps.id);
  privateCreator.employeeId = await ensureEmp(privateCreator, undefined, deptOps.id);
  customDenyUser.employeeId = await ensureEmp(customDenyUser, level3Lead.id, deptSales.id);

  // Sync WorkspaceMembership reportingManagerId
  for (const [actor, mgr] of [
    [level2Manager, level1Vp.id],
    [level3Lead, level2Manager.id],
    [level4Employee, level3Lead.id],
    [customDenyUser, level3Lead.id],
  ] as Array<[FixtureActor, string]>) {
    await prisma.workspaceMembership.update({
      where: { workspaceId_userId: { workspaceId: wsA1.id, userId: actor.id } },
      data: { reportingManagerId: mgr, departmentId: deptSales.id },
    });
  }

  // Two Org Teams
  const teamSalesA = await prisma.team.create({
    data: {
      organizationId: orgA.id,
      name: 'Sales Alpha Team',
      slug: 'sales-alpha-team',
      createdBy: orgAOwner.id,
      members: {
        create: [
          { userId: level2Manager.id, role: 'LEADER' },
          { userId: level3Lead.id, role: 'MEMBER' },
        ],
      },
    },
  });
  const teamSalesB = await prisma.team.create({
    data: {
      organizationId: orgA.id,
      name: 'Sales Beta Team',
      slug: 'sales-beta-team',
      createdBy: orgAOwner.id,
      members: {
        create: [
          { userId: level3Lead.id, role: 'LEADER' },
          { userId: level4Employee.id, role: 'MEMBER' },
        ],
      },
    },
  });

  // 5. Projects (PUBLIC, RESTRICTED to Sales, PRIVATE owned by level2Manager created by privateCreator)
  const projPublic = await ok(orgAOwner.token, 'post', `/workspaces/${wsA1.id}/projects`, {
    name: 'Public Roadmap',
    identifierPrefix: 'PUB',
    visibility: 'PUBLIC',
  });
  const projRestricted = await ok(orgAOwner.token, 'post', `/workspaces/${wsA1.id}/projects`, {
    name: 'Restricted Sales Vault',
    identifierPrefix: 'RES',
    visibility: 'RESTRICTED',
    departmentIds: [deptSales.id],
  });
  const projPrivate = await ok(privateCreator.token, 'post', `/workspaces/${wsA1.id}/projects`, {
    name: 'Executive Private Vault',
    identifierPrefix: 'PRV',
    visibility: 'PRIVATE',
    ownerId: level2Manager.id,
  });

  // 6. Custom role + explicit DENY on task.read
  const customRole = await ok(orgAOwner.token, 'post', `/workspaces/${wsA1.id}/roles`, {
    name: 'Restricted Contributor',
    description: 'Baseline contributor with explicit override deny test',
    permissionConfigs: [
      { key: 'workspace.read', granted: true, scope: 'ALL' },
      { key: 'task.read', granted: true, scope: 'OWN' },
      { key: 'task.create', granted: true, scope: 'OWN' },
      { key: 'project.read', granted: true, scope: 'SELECTED_PROJECTS' },
    ],
  });
  await prisma.workspaceMembership.update({
    where: { workspaceId_userId: { workspaceId: wsA1.id, userId: customDenyUser.id } },
    data: { roleId: customRole.id },
  });
  const taskReadPerm = await prisma.permission.findUniqueOrThrow({ where: { key: 'task.read' } });
  await prisma.memberPermissionOverride.create({
    data: {
      workspaceId: wsA1.id,
      membershipId: customDenyUser.memberId!,
      permissionId: taskReadPerm.id,
      effect: 'DENY',
      scope: 'NO_ACCESS',
      grantedBy: orgAOwner.id,
      reason: 'Fixture explicit DENY verification',
    },
  });

  // 7. External Client in wsA1 linked to Public Roadmap only
  const externalClient = await loginPhone(nextPhone());
  const clientRow = await prisma.client.create({
    data: {
      workspaceId: wsA1.id,
      name: 'Acme External Co',
      companyName: 'Acme External Co',
      status: 'ACTIVE',
      userId: externalClient.id,
      createdBy: orgAOwner.id,
    },
  });
  const contactRow = await prisma.clientContact.create({
    data: {
      workspaceId: wsA1.id,
      clientId: clientRow.id,
      userId: externalClient.id,
      fullName: 'External Client Contact',
      isPrimary: true,
      status: 'ACTIVE',
    },
  });
  await prisma.project.update({
    where: { id: projPublic.id },
    data: { clientPortalEnabled: true },
  });
  await prisma.projectClient.create({
    data: {
      workspaceId: wsA1.id,
      projectId: projPublic.id,
      clientId: clientRow.id,
      contactId: contactRow.id,
      userId: externalClient.id,
      projectRole: 'EXTERNAL_CLIENT',
      status: 'ACTIVE',
      permissionsJson: JSON.stringify({ canViewTasks: true, canComment: true, canDownloadFiles: true }),
      addedBy: orgAOwner.id,
    },
  });

  // Clear authz caches so all direct DB updates apply immediately
  authz.invalidatePermissionCache(wsA1.id);
  authz.invalidatePermissionCache(wsA2.id);

  return {
    app,
    prisma,
    limiter,
    badQueries,
    serverErrors,
    orgAId: orgA.id,
    orgBId: orgB.id,
    wsA1Id: wsA1.id,
    wsA2Id: wsA2.id,
    wsB1Id: wsB1.id,
    deptSalesId: deptSales.id,
    deptOpsId: deptOps.id,
    teamSalesAId: teamSalesA.id,
    teamSalesBId: teamSalesB.id,
    projPublicId: projPublic.id,
    projRestrictedId: projRestricted.id,
    projPrivateId: projPrivate.id,
    customRoleId: customRole.id,
    clientId: clientRow.id,
    actors: {
      orgAOwner,
      orgAAdminNoWs,
      orgBOwner,
      wsAdmin,
      level1Vp,
      level2Manager,
      level3Lead,
      level4Employee,
      multiWsUser,
      guestEmpty,
      externalClient,
      customDenyUser,
      privateCreator,
    },
    call,
    ok,
    teardown: async () => {
      await app.close();
      await prisma.$disconnect();
    },
  };
}
