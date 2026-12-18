import { HttpStatus, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { PrismaClient } from '@prisma/client';
import * as cookieParser from 'cookie-parser';
import * as express from 'express';
import * as http from 'http';
import { AddressInfo } from 'net';
import * as request from 'supertest';
import { resolveHierarchyTestDbUrl } from '../fixtures/hierarchy-rbac.fixture';
import { SystemRoleKey } from '../../src/modules/rbac/constants/permissions.constant';

jest.setTimeout(300000);

describe('Part 5 Auth, Activation & Session Security — Real PostgreSQL 16 HTTP E2E (SEC-14..17)', () => {
  let dbUrl: string;
  let prisma: PrismaClient;
  let app: any;
  let httpServer: any;
  let limiter: any;

  const delivered: Array<{ channel: 'whatsapp' | 'email'; to: string; text: string }> = [];
  const sink = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const b = JSON.parse(body || '{}');
      if (b.messaging_product) {
        delivered.push({
          channel: 'whatsapp',
          to: `+${b.to}`,
          text: b.template.components[0].parameters[0].text,
        });
      } else {
        delivered.push({ channel: 'email', to: b.to, text: b.text || '' });
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"id":"m1","messages":[{"id":"m1"}]}');
    });
  });

  const lastCode = (to: string) => {
    const match = [...delivered].reverse().find((d) => d.to === to && /\b\d{6}\b/.test(d.text));
    if (!match) throw new Error(`No OTP delivered to ${to}`);
    return (match.text.match(/\b\d{6}\b/) as RegExpMatchArray)[0];
  };

  beforeAll(async () => {
    await new Promise<void>((resolve) => sink.listen(0, '127.0.0.1', resolve));
    const sinkUrl = `http://127.0.0.1:${(sink.address() as AddressInfo).port}`;

    dbUrl = resolveHierarchyTestDbUrl();
    prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
    const tables = await prisma.$queryRaw<Array<{ t: string }>>`
      SELECT tablename AS t FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'
    `;
    if (tables.length > 0) {
      await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((x) => `"${x.t}"`).join(',')} CASCADE`);
    }

    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_URL: dbUrl,
      REDIS_HOST: '127.0.0.1',
      REDIS_PORT: '1',
      INTELLIX_API_URL: sinkUrl,
      INTELLIX_ACCESS_TOKEN: 'sink-token',
      EMAIL_API_URL: sinkUrl,
      EMAIL_API_KEY: 'sink-key',
      DEFAULT_TEST_OTP: '',
      ADMIN_PHONE_NUMBER: '',
    });

    const { AppModule } = await import('../../src/app.module');
    const { HttpExceptionFilter } = await import('../../src/common/filters/http-exception.filter');
    const { TransformResponseInterceptor } = await import('../../src/common/interceptors/transform-response.interceptor');
    const { RateLimiterService } = await import('../../src/modules/auth/services/rate-limiter.service');

    const quiet = () => undefined;
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage)
      .useValue({ increment: async () => ({ totalHits: 1, timeToExpire: 1 }) })
      .setLogger({ log: quiet, error: process.env.E2E_LOG ? console.error : quiet, warn: quiet })
      .compile();

    app = mod.createNestApplication({ bodyParser: false });
    app.use(
      express.json({
        verify: (req: any, _res, buf) => {
          if (buf?.length) req.rawBody = Buffer.from(buf);
        },
      }),
    );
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

    httpServer = app.getHttpServer();
    limiter = app.get(RateLimiterService);
  });

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await new Promise<void>((resolve) => sink.close(() => resolve()));
  });

  async function signupWithPhoneAndEmail(phone: string, email: string, name: string, password: string) {
    limiter.memoryStore.clear();
    const start = await request(httpServer)
      .post('/api/v1/auth/register/email-start')
      .send({
        fullName: name,
        email,
        phoneNumber: phone,
        password,
        confirmPassword: password,
        acceptTerms: true,
      })
      .expect(HttpStatus.OK);
    const emailChallengeId = start.body.data.challengeId;

    const verifyEmail = await request(httpServer)
      .post('/api/v1/auth/register/email-verify')
      .send({ challengeId: emailChallengeId, otp: lastCode(email) })
      .expect(HttpStatus.OK);

    const regToken = verifyEmail.body.data.registrationToken;
    const phoneChallengeId = verifyEmail.body.data.challenge?.challengeId;
    const verifyPhone = await request(httpServer)
      .post('/api/v1/auth/register/phone-verify')
      .send({
        registrationToken: regToken,
        challengeId: phoneChallengeId,
        otp: lastCode(phone),
        clientPlatform: 'ANDROID',
        acceptTerms: true,
      })
      .expect(HttpStatus.OK);
    return verifyPhone.body.data;
  }

  it('SEC-14 & SEC-15: enforces privileged MFA + memberMethods for HR_ADMIN and supports ORG_INHERITED admin access', async () => {
    const ownerAuth = await signupWithPhoneAndEmail('+14155551101', 'owner-p5@example.com', 'Owner P5', 'OwnerPass!2026');
    const hrAuth = await signupWithPhoneAndEmail('+14155551102', 'hradmin-p5@example.com', 'HR Admin P5', 'HrAdminPass!2026');
    const orgAdminAuth = await signupWithPhoneAndEmail('+14155551103', 'orgadmin-p5@example.com', 'Org Admin P5', 'OrgAdminPass!2026');

    const org = await prisma.organization.create({
      data: {
        name: 'Part5 Org',
        slug: `part5-org-${Date.now()}`,
        ownerId: ownerAuth.user.id,
        createdBy: ownerAuth.user.id,
        status: 'ACTIVE',
      },
    });
    const ws = await prisma.workspace.create({
      data: {
        name: 'Part5 Team WS',
        slug: `part5-ws-${Date.now()}`,
        ownerId: ownerAuth.user.id,
        createdBy: ownerAuth.user.id,
        organizationId: org.id,
        type: 'TEAM',
        visibility: 'ORGANIZATION',
        status: 'ACTIVE',
      },
    });

    const hrRole = await prisma.role.findFirst({ where: { key: SystemRoleKey.HR_ADMIN, scope: 'WORKSPACE' } });
    const adminRole = await prisma.role.findFirst({ where: { key: SystemRoleKey.ADMIN, scope: 'ORGANIZATION' } });
    expect(hrRole).toBeTruthy();
    expect(adminRole).toBeTruthy();

    await prisma.workspaceMembership.create({
      data: {
        workspaceId: ws.id,
        userId: hrAuth.user.id,
        roleId: hrRole!.id,
        status: 'ACTIVE',
        memberType: 'EMPLOYEE',
        allowedLoginMethods: JSON.stringify(['WHATSAPP_OTP']),
      },
    });
    await prisma.organizationMembership.create({
      data: {
        organizationId: org.id,
        userId: orgAdminAuth.user.id,
        roleId: adminRole!.id,
        status: 'ACTIVE',
      },
    });

    // Self-lockout protection refuses requireMfaForPrivileged before owner verifies MFA
    await request(httpServer)
      .put(`/api/v1/workspaces/${ws.id}/auth-policy`)
      .set('Authorization', `Bearer ${ownerAuth.tokens.accessToken}`)
      .send({
        requireMfaForPrivileged: true,
        allowedMethods: ['PASSWORD', 'WHATSAPP_OTP', 'EMAIL_OTP'],
      })
      .expect(HttpStatus.BAD_REQUEST);

    // Once owner has verified MFA on their session, PUT /auth-policy succeeds and invalidates policy cache
    await prisma.session.update({
      where: { id: ownerAuth.session.id },
      data: { mfaVerifiedAt: new Date() },
    });
    await request(httpServer)
      .put(`/api/v1/workspaces/${ws.id}/auth-policy`)
      .set('Authorization', `Bearer ${ownerAuth.tokens.accessToken}`)
      .send({
        requireMfaForPrivileged: true,
        allowedMethods: ['PASSWORD', 'WHATSAPP_OTP', 'EMAIL_OTP'],
      })
      .expect(HttpStatus.OK);

    // HR_ADMIN signed in with PASSWORD: policy status reports both MFA_REQUIRED (privileged) & LOGIN_METHOD_NOT_ALLOWED (memberMethods)
    const hrStatus = await request(httpServer)
      .get(`/api/v1/workspaces/${ws.id}/auth-policy/status`)
      .set('Authorization', `Bearer ${hrAuth.tokens.accessToken}`)
      .expect(HttpStatus.OK);

    expect(hrStatus.body.data.satisfied).toBe(false);
    const codes = hrStatus.body.data.requirements.map((r: any) => r.code);
    expect(codes).toContain('MFA_REQUIRED');
    expect(codes).toContain('LOGIN_METHOD_NOT_ALLOWED');

    // ORG_INHERITED admin sees policy requirements evaluated cleanly as privileged (MFA_REQUIRED) without access denied
    const orgAdminStatus = await request(httpServer)
      .get(`/api/v1/workspaces/${ws.id}/auth-policy/status`)
      .set('Authorization', `Bearer ${orgAdminAuth.tokens.accessToken}`)
      .expect(HttpStatus.OK);
    expect(orgAdminStatus.body.data.satisfied).toBe(false);
    expect(orgAdminStatus.body.data.requirements.map((r: any) => r.code)).toContain('MFA_REQUIRED');

    // Password recovery for privileged HR_ADMIN requires second verification challenge before reset
    limiter.memoryStore.clear();
    const forgotRes = await request(httpServer)
      .post('/api/v1/auth/password/forgot')
      .send({ identifier: 'hradmin-p5@example.com' })
      .expect(HttpStatus.OK);

    const forgotVerify = await request(httpServer)
      .post('/api/v1/auth/password/forgot/verify')
      .send({ challengeId: forgotRes.body.data.challengeId, otp: lastCode('hradmin-p5@example.com') })
      .expect(HttpStatus.OK);

    expect(forgotVerify.body.data.additionalVerification).toBe('SECOND_CHANNEL');
    expect(forgotVerify.body.data.secondChallenge?.challengeId).toBeTruthy();
    expect(delivered[delivered.length - 1]?.channel).toBe('whatsapp');
    expect(delivered[delivered.length - 1]?.to).toBe('+14155551102');

    await request(httpServer)
      .post('/api/v1/auth/password/reset')
      .send({
        resetToken: forgotVerify.body.data.resetToken,
        newPassword: 'HrAdminNewPass!2026',
        secondChallengeId: forgotVerify.body.data.secondChallenge.challengeId,
        secondOtp: lastCode('+14155551102'),
      })
      .expect(HttpStatus.OK);
  });

  it('SEC-16: activates phone-invited PENDING_ACTIVATION user during email signup and keeps SUSPENDED user blocked', async () => {
    const owner = await prisma.user.findUniqueOrThrow({ where: { phoneNumber: '+14155551101' } });
    const ws = await prisma.workspace.findFirstOrThrow({ where: { ownerId: owner.id, type: 'TEAM' } });
    const memberRole = await prisma.role.findFirstOrThrow({ where: { key: SystemRoleKey.MEMBER } });

    const pendingUser = await prisma.user.create({
      data: {
        phoneNumber: '+14155551104',
        displayName: 'Pending Invitee',
        status: 'PENDING_ACTIVATION',
        accountType: 'INTERNAL',
      },
    });
    await prisma.workspaceMembership.create({
      data: {
        workspaceId: ws.id,
        userId: pendingUser.id,
        roleId: memberRole.id,
        status: 'ACTIVE',
      },
    });

    // Pending invitee completes email + password + WhatsApp verification signup -> claims the SAME user row & flips status ACTIVE
    const activated = await signupWithPhoneAndEmail(
      '+14155551104',
      'pending-activated@example.com',
      'Pending Activated',
      'ActivatedPass!2026',
    );
    expect(activated.user.id).toBe(pendingUser.id);
    const dbUser = await prisma.user.findUniqueOrThrow({ where: { id: pendingUser.id } });
    expect(dbUser.status).toBe('ACTIVE');
    expect(dbUser.email).toBe('pending-activated@example.com');

    // Suspended user attempting OTP or registration stays blocked and unmutated
    const suspendedUser = await prisma.user.create({
      data: {
        phoneNumber: '+14155551105',
        email: 'suspended-p5@example.com',
        emailVerifiedAt: new Date(),
        displayName: 'Suspended User',
        status: 'SUSPENDED',
      },
    });
    limiter.memoryStore.clear();
    const otpStart = await request(httpServer)
      .post('/api/v1/auth/otp/send')
      .send({ phoneNumber: '+14155551105' })
      .expect(HttpStatus.OK);
    await request(httpServer)
      .post('/api/v1/auth/otp/verify')
      .send({
        phoneNumber: '+14155551105',
        challengeId: otpStart.body.data.challengeId,
        otp: lastCode('+14155551105'),
      })
      .expect(HttpStatus.UNAUTHORIZED);

    const dbSuspended = await prisma.user.findUniqueOrThrow({ where: { id: suspendedUser.id } });
    expect(dbSuspended.status).toBe('SUSPENDED');
    expect(dbSuspended.phoneVerifiedAt).toBeNull();
  });

  it('SEC-17: rejects conflicting workspace IDs, denies expired memberships, exempts PROJECT_COLLABORATOR phone gate, and returns user in /auth/refresh', async () => {
    const owner = await prisma.user.findUniqueOrThrow({ where: { phoneNumber: '+14155551101' } });
    const ws = await prisma.workspace.findFirstOrThrow({ where: { ownerId: owner.id, type: 'TEAM' } });
    const collabRole = await prisma.role.findFirstOrThrow({ where: { key: SystemRoleKey.MEMBER } });

    // Create phone-less PROJECT_COLLABORATOR and verify refresh + body workspace context + expiry
    const collabUser = await prisma.user.create({
      data: {
        email: 'collab-p5@example.com',
        emailVerifiedAt: new Date(),
        displayName: 'Collab P5',
        accountType: 'PROJECT_COLLABORATOR',
        status: 'ACTIVE',
        onboardingCompletedAt: new Date(),
      },
    });
    await prisma.workspaceMembership.create({
      data: {
        workspaceId: ws.id,
        userId: collabUser.id,
        roleId: collabRole.id,
        memberType: 'PROJECT_COLLABORATOR',
        status: 'ACTIVE',
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    limiter.memoryStore.clear();
    const sendCode = await request(httpServer)
      .post('/api/v1/auth/email-otp/send')
      .send({ email: 'collab-p5@example.com' })
      .expect(HttpStatus.OK);

    const loginRes = await request(httpServer)
      .post('/api/v1/auth/verify-otp')
      .send({
        challengeId: sendCode.body.data.challengeId,
        otp: lastCode('collab-p5@example.com'),
        clientPlatform: 'ANDROID',
      })
      .expect(HttpStatus.OK);

    const collabAccess = loginRes.body.data.tokens.accessToken;
    const collabRefresh = loginRes.body.data.tokens.refreshToken;
    expect(loginRes.body.data.user.id).toBe(collabUser.id);

    // Refresh returns user.id so Mobile restoreSession() never resets userId to ''
    const refreshRes = await request(httpServer)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: collabRefresh })
      .expect(HttpStatus.OK);
    expect(refreshRes.body.data.user.id).toBe(collabUser.id);
    const freshAccess = refreshRes.body.data.tokens.accessToken;

    // Conflicting route/header workspaceId vs body.workspaceId rejected with 400
    await request(httpServer)
      .post(`/api/v1/workspaces/${ws.id}/tasks/unified`)
      .set('Authorization', `Bearer ${freshAccess}`)
      .set('x-workspace-id', ws.id)
      .send({ workspaceId: 'ws-other-spoofed', title: 'Test conflict' })
      .expect(HttpStatus.BAD_REQUEST);

    // Conflicting task workspace vs x-workspace-id rejected with 403
    const otherWs = await prisma.workspace.create({
      data: {
        name: 'Other WS',
        slug: `other-ws-${Date.now()}`,
        ownerId: owner.id,
        createdBy: owner.id,
        type: 'TEAM',
        status: 'ACTIVE',
      },
    });
    const statusRow = await prisma.taskStatus.create({
      data: { workspaceId: otherWs.id, name: 'Todo', color: '#888', category: 'NOT_STARTED' },
    });
    const foreignTask = await prisma.task.create({
      data: {
        workspaceId: otherWs.id,
        title: 'Foreign Task',
        statusId: statusRow.id,
        createdBy: owner.id,
        ownerId: owner.id,
        taskNumber: 1,
        taskKey: 'OTH-1',
      },
    });
    await request(httpServer)
      .get(`/api/v1/tasks/${foreignTask.id}`)
      .set('Authorization', `Bearer ${freshAccess}`)
      .set('x-workspace-id', ws.id)
      .expect(HttpStatus.FORBIDDEN);

    // Expire collaborator membership and confirm JwtAuthGuard rejects with 403 immediately
    await prisma.workspaceMembership.update({
      where: { workspaceId_userId: { workspaceId: ws.id, userId: collabUser.id } },
      data: { expiresAt: new Date(Date.now() - 10_000) },
    });
    await request(httpServer)
      .get(`/api/v1/workspaces/${ws.id}/members`)
      .set('Authorization', `Bearer ${freshAccess}`)
      .expect(HttpStatus.FORBIDDEN);
  });
});
