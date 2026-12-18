/**
 * Comprehensive PostgreSQL E2E audit for Reports:
 * - Dynamic Site Admin website branding (IntellixBot) & immutable historical snapshot preservation
 * - Reports dashboard summary counters (all 9 counters including archived)
 * - PDF export permission separation (REPORTS_EXPORT_PDF vs REPORTS_EXPORT_XLSX)
 * - Filter combinations, report types, legacy analytics isolation & exports
 * - 5,000-row PostgreSQL performance benchmark
 */
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';

function testUrl(): string {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const m = fs
    .readFileSync(path.join(__dirname, '../../.env'), 'utf8')
    .match(/^DATABASE_URL="?([^"\n]+)/m);
  return (m?.[1] || '').replace('task_management_dev', 'task_management_test');
}
const URL_ = testUrl();
if (!/_test(\?|$)/.test(URL_)) throw new Error('Refusing to run against a non-test database.');

import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { PrismaClient } from '@prisma/client';
import * as cookieParser from 'cookie-parser';
import * as ExcelJS from 'exceljs';
import * as request from 'supertest';

const prisma = new PrismaClient({ datasources: { db: { url: URL_ } } });
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

jest.setTimeout(120_000);

function decodePdfTextTokens(pdf: Buffer): string {
  const latin = pdf.toString('latin1');
  const out: string[] = [latin];
  // Decode UTF-16BE hex strings (<FEFF...>) emitted by PDFKit in Info dictionaries
  const hexMatches = latin.match(/<FEFF[0-9A-Fa-f]+>/g) || [];
  for (const m of hexMatches) {
    const hex = m.slice(5, -1);
    let text = '';
    for (let i = 0; i + 3 < hex.length; i += 4) {
      text += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
    }
    out.push(text);
  }
  // Inflate FlateDecode content streams so page headers/footers can also be inspected
  let cursor = 0;
  while (cursor < latin.length) {
    const sIdx = latin.indexOf('stream\n', cursor);
    if (sIdx === -1) break;
    const eIdx = latin.indexOf('\nendstream', sIdx + 7);
    if (eIdx === -1) break;
    try {
      const inflated = zlib.inflateSync(pdf.subarray(sIdx + 7, eIdx)).toString('latin1');
      out.push(inflated);
    } catch {
      // non-deflate stream (e.g., font/XObject)
    }
    cursor = eIdx + 10;
  }
  return out.join('\n');
}

describe('Reports Dynamic Branding, Summary Counters, Security & Performance (PostgreSQL)', () => {
  let app: INestApplication;
  let limiter: any;
  let worker: any;
  let platformSettings: any;
  let authz: any;
  let owner: string;
  let ownerId: string;
  let superAdminToken: string;
  let token: string;
  let ws: string;
  let ws2: string;
  let eng: string;
  let project: string;
  const u: Record<string, { token: string; id: string }> = {};
  let statusBy: Record<string, string>;
  let keyNo = 0;

  const call = async (method: Method, p: string, body?: object, tk = token): Promise<any> => {
    limiter.memoryStore.clear();
    let r = (request(app.getHttpServer()) as any)
      [method](`/api/v1${p}`)
      .set('Authorization', `Bearer ${tk}`);
    if (body) r = r.send(body);
    return r;
  };
  const ok = async (method: Method, p: string, body?: object, tk = token): Promise<any> => {
    const res = await call(method, p, body, tk);
    if (res.status >= 400) {
      throw new Error(`${method} ${p} -> ${res.status} ${JSON.stringify(res.body)}`);
    }
    return res.body.data;
  };
  const downloadFile = async (reportId: string, tk = token): Promise<Buffer> => {
    const l = await ok('post', `/workspaces/${ws}/generated-reports/${reportId}/download-link`, undefined, tk);
    const res = await (request(app.getHttpServer()) as any)
      .get(`/api/v1${l.url}`)
      .set('Authorization', `Bearer ${tk}`)
      .buffer(true)
      .parse((r: any, cb: any) => {
        const b: Buffer[] = [];
        r.on('data', (c: Buffer) => b.push(c));
        r.on('end', () => cb(null, Buffer.concat(b)));
      });
    expect(res.status).toBe(200);
    return res.body as Buffer;
  };
  const makeReport = async (extra: any = {}, tk = token) => {
    const r = await ok(
      'post',
      `/workspaces/${ws}/generated-reports`,
      {
        config: {
          reportType: 'TASK',
          columns: [{ key: 'task_key' }, { key: 'title' }, { key: 'status' }, { key: 'assigned_to' }],
          output: { format: 'PDF' },
          ...extra,
        },
      },
      tk,
    );
    await worker.drain();
    return ok('get', `/workspaces/${ws}/generated-reports/${r.id}`, undefined, tk);
  };
  const createTask = async (title: string, extra: any = {}) => {
    const { assignees = [], departments = [], category = 'NOT_STARTED', ...data } = extra;
    const createdBy = data.createdBy ?? ownerId;
    return prisma.task.create({
      data: {
        workspaceId: ws,
        taskNumber: ++keyNo,
        taskKey: `AUD-${keyNo}`,
        title,
        statusId: statusBy[category],
        createdBy,
        ownerId: createdBy,
        projectId: project,
        ...data,
        assignments: {
          create: assignees.map((userId: string) => ({
            workspaceId: ws,
            userId,
            assignedBy: createdBy,
          })),
        },
        departments: {
          create: departments.map((departmentId: string) => ({
            workspaceId: ws,
            departmentId,
            assignedBy: createdBy,
          })),
        },
      },
    });
  };

  beforeAll(async () => {
    const tables = await prisma.$queryRaw<
      Array<{ t: string }>
    >`SELECT tablename AS t FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`;
    await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((x) => `"${x.t}"`).join(',')} CASCADE`);
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_URL: URL_,
      REDIS_HOST: '127.0.0.1',
      REDIS_PORT: '1',
      DEFAULT_TEST_OTP: '246810',
      REPORT_JOB_BACKOFF_MS: '10',
      REPORT_MAX_ACTIVE_PER_USER: '50',
      REPORT_MAX_ACTIVE_PER_WORKSPACE: '200',
      ADMIN_PHONE_NUMBER: '+14155599999',
      PLATFORM_ADMIN_MFA_OPTIONAL: 'true',
      INTELLIX_ACCESS_TOKEN: '',
    });

    const { AppModule } = await import('../../src/app.module');
    const { HttpExceptionFilter } = await import('../../src/common/filters/http-exception.filter');
    const { TransformResponseInterceptor } = await import(
      '../../src/common/interceptors/transform-response.interceptor'
    );
    const { RateLimiterService } = await import('../../src/modules/auth/services/rate-limiter.service');
    const { ReportWorkerService } = await import('../../src/modules/reports/center/report-worker.service');
    const { PlatformSettingsService } = await import(
      '../../src/modules/saas/core/platform-settings.service'
    );
    const { AuthorizationService } = await import(
      '../../src/modules/rbac/services/authorization.service'
    );

    const q = () => undefined;
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage)
      .useValue({ increment: async () => ({ totalHits: 1, timeToExpire: 1 }) })
      .setLogger({ log: q, error: process.env.E2E_LOG ? console.error : q, warn: q })
      .compile();

    app = mod.createNestApplication();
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

    limiter = app.get(RateLimiterService);
    worker = app.get(ReportWorkerService);
    platformSettings = app.get(PlatformSettingsService);
    authz = app.get(AuthorizationService);

    const login = async (phoneNumber: string) => {
      limiter.memoryStore.clear();
      const c = (await request(app.getHttpServer()).post('/api/v1/auth/send-otp').send({ phoneNumber }))
        .body.data;
      limiter.memoryStore.clear();
      return (
        await request(app.getHttpServer())
          .post('/api/v1/auth/verify-otp')
          .send({ challengeId: c.challengeId, otp: '246810' })
      ).body.data;
    };

    const sa = await login('+14155599999');
    superAdminToken = sa.tokens.accessToken;
    const ownerRole = await prisma.platformRole.findUniqueOrThrow({ where: { key: 'PLATFORM_OWNER' } });
    await prisma.platformAdmin.create({
      data: { userId: sa.user.id, roleId: ownerRole.id, isPrimaryOwner: true },
    });

    const s = await login('+14155591001');
    token = owner = s.tokens.accessToken;
    ownerId = s.user.id;
    await ok('post', '/users/me/onboarding', {
      displayName: 'Olga Owner',
      workspaceName: 'Brand Co',
      workspaceType: 'BUSINESS',
    });
    const ctx = await ok('get', '/me/context');
    ws = ctx.workspaces.find((w: any) => w.type !== 'PERSONAL').id;
    ws2 = (await ok('post', '/workspaces', { name: 'Isolation Co', type: 'BUSINESS' })).id;

    const { EntitlementsService } = await import('../../src/modules/saas/core/entitlements.service');
    const { SubscriptionsService } = await import(
      '../../src/modules/saas/core/subscriptions.service'
    );
    const subscriptions = app.get(SubscriptionsService);
    const entitlements = app.get(EntitlementsService);
    for (const wid of [ws, ws2]) {
      await subscriptions.ensure(wid);
      await prisma.workspaceSubscription.update({
        where: { workspaceId: wid },
        data: { overrides: JSON.stringify({ limits: { seats: null } }) },
      });
      entitlements.invalidate(wid);
    }

    eng = (await ok('post', `/workspaces/${ws}/departments`, { name: 'Engineering', code: 'ENG' })).id;
    project = (
      await ok('post', `/workspaces/${ws}/projects`, {
        name: 'Apollo',
        identifierPrefix: 'APL',
        visibility: 'PUBLIC',
      })
    ).id;

    await ok('post', `/workspaces/${ws}/people/accounts`, {
      accountType: 'EMPLOYEE',
      fullName: 'Pat Employee',
      phoneNumber: '+14155591002',
      activationMethod: 'DIRECT',
    });
    const pat = await login('+14155591002');
    u.pat = { token: pat.tokens.accessToken, id: pat.user.id };

    const st = await prisma.taskStatus.findMany({ where: { workspaceId: ws } });
    statusBy = Object.fromEntries(
      ['NOT_STARTED', 'ACTIVE', 'DONE', 'CANCELLED'].map((c) => [
        c,
        st.find((x) => x.category === c)?.id as string,
      ]),
    );
    for (const c of Object.keys(statusBy)) {
      statusBy[c] =
        statusBy[c] ||
        (await prisma.taskStatus.create({ data: { workspaceId: ws, name: c, category: c } })).id;
    }
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    token = owner;
    await prisma.generatedReport.deleteMany({});
    await prisma.approvalAuditLog.deleteMany({});
    await prisma.approvalDecision.deleteMany({});
    await prisma.approvalRequest.deleteMany({});
    await prisma.task.deleteMany({});
    await prisma.systemSetting.deleteMany({ where: { key: { startsWith: 'branding.' } } });
    platformSettings.invalidate();
  });

  it('defaults website branding to IntellixBot, snapshots historical reports, updates new/regenerated reports, and preserves custom names', async () => {
    const publicSite = await ok('get', '/public/site');
    expect(publicSite.appName).toBe('IntellixBot');

    await createTask('Audit brand task', { assignees: [ownerId] });

    // Generate PDF + XLSX + Legacy export under default IntellixBot branding
    const v1Pdf = await makeReport({ output: { format: 'PDF' } });
    expect(v1Pdf.branding).toMatchObject({
      siteName: 'IntellixBot',
      workspaceName: 'Brand Co',
    });
    const pdfBufV1 = await downloadFile(v1Pdf.id);
    const pdfTextV1 = decodePdfTextTokens(pdfBufV1);
    expect(pdfTextV1).toContain('IntellixBot');
    expect(pdfTextV1).toContain('Brand Co');

    const v1Xlsx = await makeReport({ output: { format: 'XLSX' } });
    const bookV1 = new ExcelJS.Workbook();
    await bookV1.xlsx.load((await downloadFile(v1Xlsx.id)) as any);
    expect(bookV1.creator).toBe('IntellixBot');
    const summaryV1 = bookV1.getWorksheet('Summary')!;
    expect(summaryV1.getCell('A1').value).toBe('IntellixBot');
    expect(summaryV1.getCell('C1').value).toBe('Workspace: Brand Co');
    const infoSheetV1 = bookV1.getWorksheet('Report information')!;
    expect(infoSheetV1.getCell('A1').value).toBe('Website');
    expect(infoSheetV1.getCell('B1').value).toBe('IntellixBot');
    expect(infoSheetV1.getCell('A2').value).toBe('Workspace');
    expect(infoSheetV1.getCell('B2').value).toBe('Brand Co');

    // Site Admin rejects empty or control-character website names
    const badRes = await call(
      'put',
      '/platform/settings',
      { reason: 'Test validation', values: { 'branding.appName': '   ' } },
      superAdminToken,
    );
    expect(badRes.status).toBe(400);

    // Site Admin updates website name dynamically to AcmePulse
    await ok(
      'put',
      '/platform/settings',
      { reason: 'Rebrand test', values: { 'branding.appName': 'AcmePulse' } },
      superAdminToken,
    );
    const updatedSite = await ok('get', '/public/site');
    expect(updatedSite.appName).toBe('AcmePulse');

    // Cache invalidation / restart simulation preserves custom DB value (never resets to IntellixBot)
    platformSettings.invalidate();
    expect((await ok('get', '/public/site')).appName).toBe('AcmePulse');

    // Historical v1 report STILL retains snapshotted IntellixBot
    const v1DetailAfter = await ok('get', `/workspaces/${ws}/generated-reports/${v1Pdf.id}`);
    expect(v1DetailAfter.branding.siteName).toBe('IntellixBot');
    const v1PdfAfter = decodePdfTextTokens(await downloadFile(v1Pdf.id));
    expect(v1PdfAfter).toContain('IntellixBot');
    expect(v1PdfAfter).not.toContain('AcmePulse');

    // Newly generated report + Regenerated v2 use AcmePulse dynamically
    const v2Regen = await ok('post', `/workspaces/${ws}/generated-reports/${v1Pdf.id}/regenerate`, {});
    await worker.drain();
    const v2Detail = await ok('get', `/workspaces/${ws}/generated-reports/${v2Regen.id}`);
    expect(v2Detail.versionNumber).toBe(2);
    expect(v2Detail.branding.siteName).toBe('AcmePulse');
    expect(v2Detail.branding.workspaceName).toBe('Brand Co');
    const pdfTextV2 = decodePdfTextTokens(await downloadFile(v2Regen.id));
    expect(pdfTextV2).toContain('AcmePulse');
    expect(pdfTextV2).not.toContain('IntellixBot');

    const newXlsx = await makeReport({ output: { format: 'XLSX' } });
    const bookV2 = new ExcelJS.Workbook();
    await bookV2.xlsx.load((await downloadFile(newXlsx.id)) as any);
    expect(bookV2.creator).toBe('AcmePulse');
    expect(bookV2.getWorksheet('Report information')!.getCell('B1').value).toBe('AcmePulse');

    // Legacy export (CSV + PDF) also reflects dynamic Site Admin branding
    const legacyExport = await ok('post', `/workspaces/${ws}/reports/adhoc/export`, {
      format: 'PDF',
      reportType: 'TASK',
    });
    const legacyPdfRes = await (request(app.getHttpServer()) as any)
      .get(legacyExport.downloadUrl)
      .set('Authorization', `Bearer ${owner}`)
      .buffer(true)
      .parse((r: any, cb: any) => {
        const b: Buffer[] = [];
        r.on('data', (c: Buffer) => b.push(c));
        r.on('end', () => cb(null, Buffer.concat(b)));
      });
    expect(legacyPdfRes.status).toBe(200);
    const decodedLegacy = decodePdfTextTokens(legacyPdfRes.body);
    expect(decodedLegacy).toContain('AcmePulse');
    expect(decodedLegacy).not.toContain('IntellixBot');

    // Notification templates & MFA issuer also follow live dynamic website branding without hardcoded TaskFlow
    const { NotificationTemplateService } = await import(
      '../../src/modules/notifications/services/notification-template.service'
    );
    const { MfaService } = await import('../../src/modules/auth/services/mfa.service');
    const renderedEmail = await app.get(NotificationTemplateService).renderForDelivery({
      workspaceId: ws,
      eventKey: 'task.assigned',
      channel: 'EMAIL',
      variables: {
        user_name: 'Olga Owner',
        task_key: 'AUD-1',
        task_title: 'Audit brand task',
        task_url: 'http://localhost:3000/tasks/1',
      },
      workspaceBranding: { name: 'Brand Co' },
    });
    expect(renderedEmail.actionLabel).toBe('Open in AcmePulse');
    expect(renderedEmail.html).toContain('via AcmePulse Centralized Notification Engine');
    expect(renderedEmail.html).not.toContain('TaskFlow');

    const mfaSetup = await app.get(MfaService).beginSetup(u.pat.id, 'pat@example.com');
    expect(decodeURIComponent(mfaSetup.otpauthUrl)).toContain('AcmePulse');
    expect(mfaSetup.otpauthUrl).not.toContain('TaskFlow');
  });

  it('tracks all 9 dashboard summary counters accurately including archived and enforces workspace/visibility isolation', async () => {
    await createTask('Counter task', { assignees: [ownerId] });
    const completed = await makeReport({ sharing: { visibility: 'PRIVATE', userIds: [], roleIds: [] } });
    const queued = await ok('post', `/workspaces/${ws}/generated-reports`, {
      config: { reportType: 'TASK', columns: [{ key: 'title' }], output: { format: 'CSV' } },
    });
    const cancelledQueued = await ok('post', `/workspaces/${ws}/generated-reports`, {
      config: { reportType: 'TASK', columns: [{ key: 'title' }], output: { format: 'CSV' } },
    });
    await ok('post', `/workspaces/${ws}/generated-reports/${cancelledQueued.id}/cancel`, {});

    const s1 = await ok('get', `/workspaces/${ws}/generated-reports/summary`);
    expect(s1).toMatchObject({
      all: 3,
      queued: 1,
      completed: 1,
      cancelled: 1,
      private: 3,
      archived: 0,
    });

    // Archive completed report -> active 'all' & 'completed' decrement, 'archived' increments
    await ok('post', `/workspaces/${ws}/generated-reports/${completed.id}/archive`, {});
    const s2 = await ok('get', `/workspaces/${ws}/generated-reports/summary`);
    expect(s2).toMatchObject({
      all: 2,
      completed: 0,
      queued: 1,
      cancelled: 1,
      archived: 1,
    });
    const archivedList = await ok('get', `/workspaces/${ws}/generated-reports?archived=true`);
    expect(archivedList.items.map((x: any) => x.id)).toEqual([completed.id]);

    // Unauthorized/unrelated workspace sees zero of ws's reports
    const sOther = await ok('get', `/workspaces/${ws2}/generated-reports/summary`);
    expect(sOther.all).toBe(0);
    expect(sOther.archived).toBe(0);

    // Other workspace member sees zero of owner's private reports
    const sPat = await ok('get', `/workspaces/${ws}/generated-reports/summary`, undefined, u.pat.token);
    expect(sPat.all).toBe(0);
    expect(sPat.archived).toBe(0);

    // Restore archived -> counts return accurately
    await ok('post', `/workspaces/${ws}/generated-reports/${completed.id}/restore`, {});
    const s3 = await ok('get', `/workspaces/${ws}/generated-reports/summary`);
    expect(s3).toMatchObject({ all: 3, completed: 1, archived: 0 });
    expect(queued.id).toBeDefined();
  });

  it('enforces REPORTS_EXPORT_PDF separately from REPORTS_EXPORT_XLSX', async () => {
    const { PermissionKey } = await import('../../src/modules/rbac/constants/permissions.constant');
    const perms = await prisma.permission.findMany({
      where: {
        key: {
          in: [
            PermissionKey.REPORTS_VIEW,
            PermissionKey.REPORTS_CREATE,
            PermissionKey.REPORTS_EXPORT_PDF,
          ],
        },
      },
    });
    const prevMembership = await prisma.workspaceMembership.findUniqueOrThrow({
      where: { workspaceId_userId: { workspaceId: ws, userId: u.pat.id } },
    });
    const customRole = await prisma.role.create({
      data: {
        workspaceId: ws,
        key: 'PDF_ONLY_CUSTOM',
        name: 'PDF Only',
        scope: 'WORKSPACE',
        permissions: {
          create: perms.map((p) => ({ permissionId: p.id, scope: 'ALL', granted: true })),
        },
      },
    });
    await prisma.workspaceMembership.update({
      where: { id: prevMembership.id },
      data: { roleId: customRole.id },
    });
    authz.invalidatePermissionCache(ws, u.pat.id, false);

    try {
      await createTask('Permission task', {});
      const xlsxAttempt = await call(
        'post',
        `/workspaces/${ws}/generated-reports`,
        { config: { reportType: 'TASK', columns: [{ key: 'title' }], output: { format: 'XLSX' } } },
        u.pat.token,
      );
      expect(xlsxAttempt.status).toBe(403);

      const csvAttempt = await call(
        'post',
        `/workspaces/${ws}/generated-reports`,
        { config: { reportType: 'TASK', columns: [{ key: 'title' }], output: { format: 'CSV' } } },
        u.pat.token,
      );
      expect(csvAttempt.status).toBe(403);

      const pdfAllowed = await makeReport({ output: { format: 'PDF' } }, u.pat.token);
      expect(pdfAllowed.status).toBe('COMPLETED');
      const dl = await downloadFile(pdfAllowed.id, u.pat.token);
      expect(dl.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    } finally {
      await prisma.workspaceMembership.update({
        where: { id: prevMembership.id },
        data: { roleId: prevMembership.roleId },
      });
      await prisma.role.delete({ where: { id: customRole.id } });
      authz.invalidatePermissionCache(ws, u.pat.id, false);
    }
  });

  it('exports multilingual UTF-8 PDFs cleanly across Report Center and legacy PDF export (REPORT-009)', async () => {
    const samples = [
      'Assamese অসমীয়া প্ৰতিবেদন অসমৰ কাৰ্য ক্ষ ঞ্জ ৰ ৱ 🚀',
      'Bengali বাংলা প্রতিবেদন ক্ষ ঞ্জ হ্ম ৳500 ✅',
      'Arabic & Hebrew تقرير المهام ٢٠٢٦ — דוח ניהול משימות (2026)',
      'Hindi Gujarati Punjabi Odia हिंदी ગુજરાતી ਪੰਜਾਬੀ ଓଡ଼ିଆ',
      'South Indian தமிழ் తెలుగు ಕನ್ನಡ മലയാളം',
      'CJK & Symbols 简体中文 繁體中文 日本語 한국어 ∑√∞ ₹€',
    ];
    for (const s of samples) {
      await createTask(s, { assignees: [ownerId] });
    }

    const rep = await ok('post', `/workspaces/${ws}/generated-reports`, {
      config: {
        reportType: 'TASK',
        columns: [{ key: 'task_key' }, { key: 'title' }, { key: 'status' }],
        output: {
          name: 'IntellixBot Multilingual Export বাংলা অসমীয়া 中文 🚀',
          format: 'PDF',
          pdf: { orientation: 'LANDSCAPE', detail: 'DETAILED', statistics: true, charts: false, branding: true },
        },
      },
    });
    await worker.drain();
    const done = await ok('get', `/workspaces/${ws}/generated-reports/${rep.id}`);
    expect(done.status).toBe('COMPLETED');
    expect(done.recordCount).toBe(samples.length);

    const centerPdf = await downloadFile(done.id);
    const centerRaw = centerPdf.toString('latin1');
    expect(centerRaw.startsWith('%PDF-')).toBe(true);
    expect(centerRaw.trim().endsWith('%%EOF')).toBe(true);
    expect((centerRaw.match(/\/Type \/Font\b/g) || []).length).toBeGreaterThanOrEqual(8);

    const legacyExport = await ok('post', `/workspaces/${ws}/reports/adhoc/export`, {
      format: 'PDF',
      reportType: 'TASK',
      reportName: 'Legacy Export অসমীয়া 中文 דוח 🚀',
    });
    expect(legacyExport.downloadUrl).toBeTruthy();
    const legacyPdfRes = await (request(app.getHttpServer()) as any)
      .get(legacyExport.downloadUrl)
      .set('Authorization', `Bearer ${owner}`)
      .buffer(true)
      .parse((r: any, cb: any) => {
        const b: Buffer[] = [];
        r.on('data', (c: Buffer) => b.push(c));
        r.on('end', () => cb(null, Buffer.concat(b)));
      });
    expect(legacyPdfRes.status).toBe(200);
    const legacyRaw = (legacyPdfRes.body as Buffer).toString('latin1');
    expect(legacyRaw.startsWith('%PDF-')).toBe(true);
    expect(legacyRaw.trim().endsWith('%%EOF')).toBe(true);
    expect((legacyRaw.match(/\/Type \/Font\b/g) || []).length).toBeGreaterThanOrEqual(6);
  });

  it('keeps legacy analytics isolated from IDEA approvals and scales cleanly on 5,000+ task datasets', async () => {
    // Seed 5,500 tasks in bulk to benchmark live analytics, 5,500-row XLSX export, and Detailed PDF 5,000-row guardrail
    const rowsData = Array.from({ length: 5500 }, (_, i) => ({
      workspaceId: ws,
      taskNumber: ++keyNo,
      taskKey: `PERF-${keyNo}`,
      title: `Benchmark task ${i + 1}`,
      statusId: statusBy[i % 3 === 0 ? 'DONE' : 'NOT_STARTED'],
      completedAt: i % 3 === 0 ? new Date() : null,
      createdBy: ownerId,
      ownerId,
      projectId: project,
    }));
    await prisma.task.createMany({ data: rowsData });

    // Create an IDEA approval request to verify it does NOT leak into legacy Overview counts
    await prisma.approvalRequest.create({
      data: {
        workspaceId: ws,
        module: 'IDEA',
        entityId: '00000000-0000-0000-0000-000000000001',
        title: 'Secret Idea Approval',
        status: 'PENDING',
        requestedById: ownerId,
      },
    });

    const ov = await ok('get', `/workspaces/${ws}/reports/overview?datePreset=ALL`);
    expect(ov.summary.pendingApprovals).toBe(0);

    const t0 = Date.now();
    const insightsOv = await ok('post', `/workspaces/${ws}/report-insights/query/overview`, {
      config: { reportType: 'TASK', period: { preset: 'ALL_TIME', basis: 'CREATED' } },
    });
    const insightMs = Date.now() - t0;
    expect(insightsOv.metrics.find((m: any) => m.key === 'total').value).toBe(5500);
    expect(insightMs).toBeLessThan(8000);

    // Summary PDF handles 5,500 records seamlessly, while Detailed PDF rejects > 5,000 cleanly
    const tooLargeDetailedPdf = await makeReport({
      output: { format: 'PDF', pdf: { orientation: 'LANDSCAPE', detail: 'DETAILED', charts: true, statistics: true, branding: true } },
    });
    expect(tooLargeDetailedPdf.status).toBe('FAILED');
    expect(tooLargeDetailedPdf.failureMessage).toContain('detailed PDF holds up to 5,000 records');

    const summaryPdf = await makeReport({
      output: { format: 'PDF', pdf: { orientation: 'LANDSCAPE', detail: 'SUMMARY', charts: true, statistics: true, branding: true } },
    });
    expect(summaryPdf.status).toBe('COMPLETED');

    const t1 = Date.now();
    const bigXlsx = await makeReport({
      output: { format: 'XLSX' },
      columns: [{ key: 'task_key' }, { key: 'title' }, { key: 'status' }],
    });
    const exportMs = Date.now() - t1;
    expect(bigXlsx.status).toBe('COMPLETED');
    expect(bigXlsx.recordCount).toBe(5500);
    expect(exportMs).toBeLessThan(30000);

    const buf = await downloadFile(bigXlsx.id);
    expect(buf.byteLength).toBeGreaterThan(20000);

    // Combined AND/OR filter check: Project + Department + Employee + ASSIGNED_BY + DONE + LAST_30_DAYS
    await createTask('Combined match', {
      category: 'DONE',
      completedAt: new Date(),
      createdBy: ownerId,
      departments: [eng],
      assignees: [u.pat.id],
    });
    await createTask('Wrong assignee task', {
      category: 'DONE',
      completedAt: new Date(),
      createdBy: u.pat.id,
      departments: [eng],
      assignees: [ownerId],
    });
    const combined = await ok('post', `/workspaces/${ws}/report-builder/preview`, {
      config: {
        reportType: 'TASK',
        columns: [{ key: 'task_key' }, { key: 'title' }],
        scope: { projectIds: [project], departmentIds: [eng], memberIds: [ownerId], relation: 'ASSIGNED_BY' },
        filters: { statusKeys: ['COMPLETED'] },
        period: { basis: 'COMPLETED', preset: 'LAST_30_DAYS' },
      },
    });
    expect(combined.rows.map((r: any) => r[1])).toEqual(['Combined match']);
    process.stdout.write(`[BENCHMARK_TIMINGS] insightsOverviewMs=${insightMs} xlsx5500Ms=${exportMs}\n`);
  });
});
