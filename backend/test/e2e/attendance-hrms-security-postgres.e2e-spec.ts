/**
 * Attendance and HRMS security on real PostgreSQL over HTTP, as employee, supervisor, HR administrator and owner:
 * approval bypasses, evidence protection, capability scopes, missing punches, offline sync, policy reading and
 * confidential records.
 */
import * as request from 'supertest';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { AttendanceService } from '../../src/modules/hr/services/attendance.service';
import { AttendanceVerificationService } from '../../src/modules/hr/services/attendance-verification.service';
import { ENTITLEMENT_CATALOG } from '../../src/modules/saas/core/catalog';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';
import { decideAsAssignedApprovers } from '../fixtures/assigned-approvers';

jest.setTimeout(300000);

const DAY = 86_400_000;
const dayKey = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
const utc = (key: string) => new Date(`${key}T00:00:00.000Z`);

describe('Attendance & HRMS security (PostgreSQL E2E)', () => {
  let fx: HierarchyRbacFixture;
  let ws: string;
  let employee: { id: string; token: string; employeeId?: string };
  let peer: { id: string; token: string; employeeId?: string };
  let supervisor: { id: string; token: string; employeeId?: string };
  let hrAdmin: { id: string; token: string; employeeId?: string };
  let owner: { id: string; token: string; employeeId?: string };
  let opsPerson: { id: string; token: string; employeeId?: string };

  const code = (res: request.Response) => res.body?.error?.code || res.body?.code;
  const data = (res: request.Response) => res.body?.data ?? res.body;
  const call = (who: { token: string }, method: 'get' | 'post' | 'put', path: string, body?: object) => {
    const r = request(fx.app.getHttpServer())[method](`/api/v1/workspaces/${ws}${path}`).set('Authorization', `Bearer ${who.token}`);
    return body ? r.send(body) : r;
  };
  const refresh = () => fx.app.get(AuthorizationService).invalidatePermissionCache(ws);

  const setRules = async (rules: Record<string, unknown>) => {
    const res = await call(owner, 'put', '/attendance/settings', {
      gpsMode: 'OPTIONAL',
      qrVerificationMode: 'OFF',
      selfieVerificationMode: 'OFF',
      networkVerificationMode: 'OFF',
      deviceTrustMode: 'OFF',
      ...rules,
    });
    expect(res.status).toBe(200);
  };

  const clearDay = async (employeeId: string, key: string) => {
    await fx.prisma.hrmsWorkforceRequest.deleteMany({ where: { workspaceId: ws, employeeId, targetDate: utc(key) } });
    await fx.prisma.attendanceRecord.deleteMany({ where: { workspaceId: ws, employeeId, date: utc(key) } });
  };

  const seedRecord = async (who: { id: string; employeeId?: string }, key: string, over: Record<string, unknown> = {}) => {
    await clearDay(who.employeeId!, key);
    return fx.prisma.attendanceRecord.create({
      data: {
        workspaceId: ws,
        employeeId: who.employeeId!,
        userId: who.id,
        date: utc(key),
        status: 'PRESENT',
        workMode: 'ON_SITE',
        source: 'TRACKER',
        checkInAt: new Date(`${key}T04:00:00.000Z`),
        checkOutAt: new Date(`${key}T12:30:00.000Z`),
        ...over,
      } as any,
    });
  };

  const seedReview = async (who: { id: string; employeeId?: string }, key: string) => {
    const record = await seedRecord(who, key, { verificationStatus: 'REVIEW_REQUIRED' });
    const review = await fx.prisma.attendanceVerificationReview.create({
      data: {
        workspaceId: ws,
        employeeId: who.employeeId!,
        attendanceRecordId: record.id,
        dateKey: key,
        queueCategory: 'LOCATION_DISCREPANCY',
        status: 'PENDING',
        riskLevel: 'HIGH',
        riskScore: 80,
      } as any,
    });
    return { record, review };
  };

  /** A real engine request with two levels: the supervisor first, the owner second. */
  const linkTwoLevels = async (entityType: string, entityId: string, requestedBy: string, first: string, second: string) => {
    const { ApprovalEngineService } = await import('../../src/modules/approvals/services/approval-engine.service');
    const { normalizeDefinition } = await import('../../src/modules/approvals/engine/definition');
    const level = (id: string, userId: string) => ({
      id,
      name: id,
      approvers: [{ type: 'MEMBER', userIds: [userId] }],
      mode: 'FIRST_RESPONSE',
    });
    const definition = normalizeDefinition({
      builder: 'BASIC',
      trigger: { type: 'STATUS' },
      method: 'APPROVAL',
      chain: 'SEQUENTIAL',
      levels: [level('first', first), level('second', second)],
      actions: { approved: [], rejected: [], changes: [], timeout: [], cancelled: [] },
    } as any);
    const req = await fx.app.get(ApprovalEngineService).submit(requestedBy, {
      workspaceId: ws,
      checkpoint: 'STATUS',
      checkpointKey: `test:${entityId}`,
      module: 'ATTENDANCE',
      entityType,
      entityId,
      title: 'Two levels',
      skipReadiness: true,
      selection: { definition, name: 'Two levels', workflowId: null, versionId: null, version: 1, outcome: 'DEFAULT', reason: 'test', evaluations: [] },
    } as any);
    return req!;
  };

  const customRole = async (who: { id: string }, name: string, grants: Array<[string, string]>) => {
    const res = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${ws}/roles`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        name,
        description: name,
        permissionConfigs: [['workspace.read', 'ALL'], ...grants].map(([key, scope]) => ({ key, granted: true, scope })),
      });
    expect([200, 201]).toContain(res.status);
    const before = await fx.prisma.workspaceMembership.findUniqueOrThrow({ where: { workspaceId_userId: { workspaceId: ws, userId: who.id } } });
    await fx.prisma.workspaceMembership.update({ where: { id: before.id }, data: { roleId: data(res).id } });
    refresh();
    return async () => {
      await fx.prisma.workspaceMembership.update({ where: { id: before.id }, data: { roleId: before.roleId } });
      refresh();
    };
  };

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    ws = fx.wsA1Id;
    employee = fx.actors.level4Employee;
    peer = fx.actors.level3Lead;
    supervisor = fx.actors.level2Manager;
    hrAdmin = fx.actors.privateCreator;
    owner = fx.actors.orgAOwner;
    opsPerson = fx.actors.wsAdmin;

    const keys = ENTITLEMENT_CATALOG.filter((e) => e.kind !== 'LIMIT').map((e) => e.key);
    const modules = JSON.stringify(['tasks', 'projects', 'employees', 'departments', 'attendance', 'leave', 'hrms', 'approvals', 'reports']);
    await fx.prisma.workspace.update({ where: { id: ws }, data: { enabledModules: modules, timezone: 'Asia/Kolkata' } });
    const overrides = JSON.stringify({ grant: keys, revoke: [], limits: { hrms_employees_max: 200, attendance_devices: 10 } });
    await fx.prisma.workspaceSubscription.upsert({
      where: { workspaceId: ws },
      create: { workspaceId: ws, billingMode: 'PLAN', status: 'ACTIVE', billingCycle: 'MONTHLY', features: JSON.stringify(keys), overrides },
      update: { billingMode: 'PLAN', status: 'ACTIVE', features: JSON.stringify(keys), overrides },
    });
    const hrRole = await fx.prisma.role.findFirstOrThrow({ where: { key: 'HR_ADMIN', scope: 'WORKSPACE', workspaceId: null } });
    await fx.prisma.workspaceMembership.update({
      where: { workspaceId_userId: { workspaceId: ws, userId: hrAdmin.id } },
      data: { roleId: hrRole.id },
    });
    const ownerEmployee = await fx.prisma.employee.upsert({
      where: { workspaceId_userId: { workspaceId: ws, userId: owner.id } },
      create: { workspaceId: ws, userId: owner.id, employeeCode: 'SEC-OWN', fullName: 'Owner', status: 'ACTIVE' },
      update: {},
    });
    owner.employeeId = ownerEmployee.id;
    fx.app.get(EntitlementsService).invalidate(ws);
    refresh();
    await setRules({ makerChecker: { enabled: true, manualEntryRequiresApproval: true, blockSelfApproval: true } });
  });

  afterAll(async () => {
    if (!fx) return;
    const { badQueries, serverErrors } = fx;
    await fx.teardown();
    expect(badQueries).toEqual([]);
    expect(serverErrors).toEqual([]);
  });

  // ------------------------------------------------------------------ 1. approvals

  describe('approval bypasses', () => {
    it('keeps a verification review undecided when the engine refuses the person, and never writes the approval itself', async () => {
      const { review, record } = await seedReview(employee, dayKey(-3));
      const ar = await linkTwoLevels('ATTENDANCE_VERIFICATION_REVIEW', review.id, employee.id, supervisor.id, owner.id);
      await fx.prisma.attendanceVerificationReview.update({ where: { id: review.id }, data: { approvalRequestId: ar.id } });

      // HR manages attendance but has no seat on this approval. This used to be forced through.
      for (const path of ['decide', 'unified'] as const) {
        const res =
          path === 'decide'
            ? await call(hrAdmin, 'post', `/attendance/verification-reviews/${review.id}/decide`, { decision: 'APPROVE', reason: 'Looks fine' })
            : await call(hrAdmin, 'post', `/attendance/approvals/unified/${review.id}/decide`, {
                decision: 'APPROVE',
                entityKind: 'VERIFICATION_REVIEW',
                comment: 'Looks fine',
              });
        expect(res.status).toBe(403);
        expect(code(res)).toBe('APPROVER_NOT_ELIGIBLE');
      }
      expect((await fx.prisma.approvalRequest.findUniqueOrThrow({ where: { id: ar.id } })).status).not.toBe('APPROVED');
      expect((await fx.prisma.attendanceVerificationReview.findUniqueOrThrow({ where: { id: review.id } })).status).toBe('PENDING');

      // First level approves: still not final
      const first = await call(supervisor, 'post', `/attendance/verification-reviews/${review.id}/decide`, { decision: 'APPROVE', reason: 'Saw them' });
      expect(first.status).toBe(200);
      expect(data(first).status).toBe('PENDING');
      expect((await fx.prisma.attendanceRecord.findUniqueOrThrow({ where: { id: record.id } })).verificationStatus).toBe('REVIEW_REQUIRED');

      const final = await call(owner, 'post', `/attendance/verification-reviews/${review.id}/decide`, { decision: 'APPROVE', reason: 'Confirmed' });
      expect(final.status).toBe(200);
      expect(data(final).status).toBe('APPROVED');
      expect((await fx.prisma.attendanceRecord.findUniqueOrThrow({ where: { id: record.id } })).verificationStatus).toBe('VERIFIED');

      const again = await call(owner, 'post', `/attendance/verification-reviews/${review.id}/decide`, { decision: 'REJECT', reason: 'Changed my mind' });
      expect(again.status).toBe(409);
      expect(code(again)).toBe('VERIFICATION_REVIEW_ALREADY_DECIDED');
    });

    it('refuses deciding about yourself on every route, also for HR', async () => {
      const { review, record } = await seedReview(hrAdmin, dayKey(-3));
      const review1 = await call(hrAdmin, 'post', `/attendance/verification-reviews/${review.id}/decide`, { decision: 'APPROVE', reason: 'Me' });
      expect(review1.status).toBe(403);
      expect(code(review1)).toBe('SELF_APPROVAL_DISALLOWED');

      const own = await seedReview(owner, dayKey(-3));
      const approve = await call(owner, 'post', `/attendance/${own.record.id}/approve`);
      expect(approve.status).toBe(403);
      expect(code(approve)).toBe('SELF_APPROVAL_DISALLOWED');
      expect((await fx.prisma.attendanceRecord.findUniqueOrThrow({ where: { id: record.id } })).verificationStatus).toBe('REVIEW_REQUIRED');
    });

    it.each([[false], [undefined]])('supervisor marks go to approval under the policy when the client sends submitForApproval=%s', async (flag) => {
      const key = dayKey(-4);
      await clearDay(employee.employeeId!, key);
      const res = await call(supervisor, 'post', '/attendance/supervisor/mark', {
        employeeIds: [employee.employeeId],
        date: key,
        action: 'CHECK_IN',
        occurredAt: `${key}T04:00:00.000Z`,
        reason: 'Roll call',
        ...(flag === undefined ? {} : { submitForApproval: flag }),
      });
      expect(res.status).toBe(200);
      const row = data(res).results[0];
      expect(row.status).toBe('PENDING_APPROVAL');
      expect(await fx.prisma.attendanceRecord.count({ where: { workspaceId: ws, employeeId: employee.employeeId!, date: utc(key) } })).toBe(0);

      // The person who entered it cannot confirm it
      const self = await call(supervisor, 'post', `/attendance/approvals/unified/${row.workforceRequestId}/decide`, { decision: 'APPROVE', comment: 'ok' });
      expect(self.status).toBe(403);
      expect(code(self)).toBe('SELF_APPROVAL_DISALLOWED');
      expect(await fx.prisma.attendanceRecord.count({ where: { workspaceId: ws, employeeId: employee.employeeId!, date: utc(key) } })).toBe(0);
    });

    it('applies the same policy on the older manual and bulk endpoints', async () => {
      const key = dayKey(-5);
      await clearDay(employee.employeeId!, key);
      const manual = await call(owner, 'post', '/attendance/manual', {
        employeeId: employee.employeeId,
        date: key,
        status: 'PRESENT',
        checkInAt: `${key}T04:00:00.000Z`,
        checkOutAt: `${key}T12:00:00.000Z`,
      });
      expect(data(manual).status).toBe('PENDING_APPROVAL');
      expect(await fx.prisma.attendanceRecord.count({ where: { workspaceId: ws, employeeId: employee.employeeId!, date: utc(key) } })).toBe(0);

      await setRules({ makerChecker: { enabled: true, manualEntryRequiresApproval: false, bulkActionRequiresApproval: true, blockSelfApproval: true } });
      const bulk = await call(owner, 'post', '/attendance/bulk-correct', {
        reason: 'Bulk',
        items: [{ employeeId: employee.employeeId, date: key, status: 'PRESENT', checkInAt: `${key}T04:00:00.000Z`, checkOutAt: `${key}T12:00:00.000Z` }],
      });
      expect(data(bulk).status).toBe('PENDING_APPROVAL');
      expect(await fx.prisma.attendanceRecord.count({ where: { workspaceId: ws, employeeId: employee.employeeId!, date: utc(key) } })).toBe(0);
      await setRules({ makerChecker: { enabled: true, manualEntryRequiresApproval: true, blockSelfApproval: true } });
    });

    it('routes a change to your own attendance to somebody else even when manual entries need no approval', async () => {
      await setRules({ makerChecker: { enabled: true, manualEntryRequiresApproval: false, blockSelfApproval: true } });
      const key = dayKey(-6);
      await clearDay(owner.employeeId!, key);
      const entry = { date: key, status: 'PRESENT', checkInAt: `${key}T04:00:00.000Z`, checkOutAt: `${key}T12:00:00.000Z`, notes: 'fix' };
      const own = await call(owner, 'post', '/attendance/manual/v3', { employeeId: owner.employeeId, ...entry });
      expect(data(own).status).toBe('PENDING_APPROVAL');
      await clearDay(peer.employeeId!, key);
      const other = await call(owner, 'post', '/attendance/manual/v3', { employeeId: peer.employeeId, ...entry });
      expect(data(other).status).toBe('APPLIED');

      // Undoing it needs approval because the policy says so, whatever the client leaves out
      const reverse = await call(owner, 'post', `/attendance/adjustments/${data(other).adjustmentEntry.id}/reverse`, { reason: 'Wrong person' });
      expect(data(reverse).status).toBe('PENDING_APPROVAL');
      const twice = await call(owner, 'post', `/attendance/adjustments/${data(other).adjustmentEntry.id}/reverse`, { reason: 'Wrong person' });
      expect(code(twice)).toBe('REVERSAL_AWAITING_APPROVAL');
      await setRules({ makerChecker: { enabled: true, manualEntryRequiresApproval: true, blockSelfApproval: true } });
    });

    it('does not let a request that was sent back be approved, and applies an approved one exactly once', async () => {
      const key = dayKey(-7);
      await clearDay(employee.employeeId!, key);
      const made = await fx.prisma.hrmsWorkforceRequest.create({
        data: {
          workspaceId: ws,
          employeeId: employee.employeeId!,
          userId: employee.id,
          requestType: 'ATTENDANCE_MANUAL',
          title: 'Manual',
          targetDate: utc(key),
          status: 'CHANGES_REQUESTED',
          payload: { status: 'PRESENT', checkInAt: `${key}T04:00:00.000Z`, checkOutAt: `${key}T12:00:00.000Z` },
        },
      });
      const sentBack = await call(owner, 'post', `/attendance/approvals/unified/${made.id}/decide`, { decision: 'APPROVE', comment: 'ok' });
      expect(sentBack.status).toBe(409);
      expect(code(sentBack)).toBe('APPROVAL_AWAITING_RESUBMISSION');

      await fx.prisma.hrmsWorkforceRequest.update({ where: { id: made.id }, data: { status: 'PENDING' } });
      const both = await Promise.all(
        [1, 2].map(() => call(owner, 'post', `/attendance/approvals/unified/${made.id}/decide`, { decision: 'APPROVE', comment: 'ok' })),
      );
      expect(both.some((r) => r.status === 200)).toBe(true);
      expect(both.every((r) => [200, 409].includes(r.status))).toBe(true);
      expect(await (fx.prisma as any).attendanceAdjustmentEntry.count({ where: { workforceRequestId: made.id } })).toBe(1);
    });
  });

  // ------------------------------------------------------------------ 2 + 3. evidence and capabilities

  describe('evidence and capabilities', () => {
    it('lets only evidence managers purge selfies and GPS data', async () => {
      for (const path of ['purge-expired-selfies', 'purge-expired-locations']) {
        for (const who of [employee, supervisor]) expect((await call(who, 'post', `/attendance/${path}`)).status).toBe(403);
        for (const who of [hrAdmin, owner]) expect([200, 201]).toContain((await call(who, 'post', `/attendance/${path}`)).status);
      }
    });

    it('does not open other people’s evidence with attendance.view alone', async () => {
      const { record } = await seedReview(employee, dayKey(-8));
      await fx.prisma.attendanceTrustedDevice.create({
        data: { workspaceId: ws, employeeId: employee.employeeId!, userId: employee.id, deviceLabel: 'Phone', platform: 'IOS', installationIdHash: `h-${Date.now()}`, status: 'TRUSTED' } as any,
      });
      const restore = await customRole(opsPerson, `Attendance viewer ${Date.now()}`, [[PermissionKey.ATTENDANCE_VIEW, 'ALL']]);
      try {
        expect((await call(opsPerson, 'get', '/attendance')).status).toBe(200);
        const timeline = await call(opsPerson, 'get', `/attendance/${record.id}/verification-timeline`);
        expect(timeline.status).toBe(403);
        expect(data(await call(opsPerson, 'get', '/attendance/trusted-devices'))).toEqual([]);
        expect(data(await call(opsPerson, 'get', '/attendance/verification-reviews'))).toEqual([]);
        const row = data(await call(opsPerson, 'get', `/attendance?employeeId=${employee.employeeId}`)).find((r: any) => r.id === record.id);
        expect(row).toMatchObject({ selfieAssetId: null, riskScore: null, verificationSummary: null });
        expect((await call(opsPerson, 'post', '/attendance/purge-expired-selfies')).status).toBe(403);
      } finally {
        await restore();
      }
      expect((await call(employee, 'get', `/attendance/${record.id}/verification-timeline`)).status).toBe(200);
      expect((await call(supervisor, 'get', `/attendance/${record.id}/verification-timeline`)).status).toBe(200);
      expect((await call(hrAdmin, 'get', `/attendance/${record.id}/verification-timeline`)).status).toBe(200);
    });

    it('describes each role by its own capabilities', async () => {
      const caps = async (who: { token: string }) => data(await call(who, 'get', '/attendance/capabilities'));
      expect(await caps(employee)).toMatchObject({
        personal: { allowed: true, canPunch: true },
        team: { allowed: false },
        workspace: { allowed: false },
        reports: { allowed: false },
        operations: { allowed: false },
        approvals: { allowed: false },
        evidenceManage: { allowed: false },
        devices: { allowed: false },
        settings: { allowed: false },
      });
      expect(await caps(supervisor)).toMatchObject({
        team: { allowed: true },
        workspace: { allowed: false },
        approvals: { allowed: true, scope: 'TEAM' },
        settings: { allowed: false },
        devices: { allowed: false },
        evidenceManage: { allowed: false },
      });
      for (const who of [hrAdmin, owner]) {
        expect(await caps(who)).toMatchObject({ workspace: { allowed: true }, settings: { allowed: true }, devices: { allowed: true }, evidenceManage: { allowed: true, scope: 'ALL' } });
      }
    });

    it('a device manager gets devices and nothing else', async () => {
      const restore = await customRole(opsPerson, `Device manager ${Date.now()}`, [
        [PermissionKey.ATTENDANCE_VIEW, 'OWN'],
        [PermissionKey.ATTENDANCE_DEVICES_MANAGE, 'ALL'],
      ]);
      try {
        expect((await call(opsPerson, 'get', '/attendance/qr-terminals')).status).toBe(200);
        expect((await call(opsPerson, 'put', '/attendance/settings', { graceMinutes: 1 })).status).toBe(403);
        expect((await call(opsPerson, 'post', '/attendance/purge-expired-selfies')).status).toBe(403);
        expect((await call(opsPerson, 'get', '/attendance/operations/overview')).status).toBe(403);
      } finally {
        await restore();
      }
    });

    it('gives employees no workspace-wide numbers and keeps managers inside their team', async () => {
      await seedRecord(opsPerson, dayKey(-1), { discrepancyStatus: 'OPEN', discrepancyCode: 'GEOFENCE_OUTSIDE' });
      for (const path of ['/attendance/operations/overview', '/attendance/bulk/jobs', '/attendance/import/batches', '/attendance/qr-terminals', '/attendance/automation/overview', '/attendance/policies'])
        expect([path, (await call(employee, 'get', path)).status]).toEqual([path, 403]);

      const sourcesOf = async (who: { token: string }) => data(await call(who, 'get', '/attendance/sources')).openDiscrepancies as number;
      const mine = await fx.prisma.attendanceRecord.count({ where: { workspaceId: ws, employeeId: employee.employeeId!, discrepancyStatus: 'OPEN' } });
      expect(await sourcesOf(employee)).toBe(mine);
      expect(await sourcesOf(owner)).toBeGreaterThan(mine);

      const overview = data(await call(employee, 'get', '/attendance/command-center/overview'));
      expect(overview.deviceAndPayrollHealth).toBeNull();
      expect(overview.liveBoardSummary.totalRows).toBeLessThanOrEqual(1);

      const board = data(await call(supervisor, 'get', '/attendance/command-center/live-board?pageSize=100'));
      const shown = board.items.map((i: any) => i.employeeId ?? i.employee?.id);
      expect(shown).toContain(employee.employeeId);
      expect(shown).not.toContain(opsPerson.employeeId);

      const field = data(await call(employee, 'get', '/attendance/field/board'));
      const rows = (field.items ?? field.rows ?? field.employees ?? []).map((r: any) => r.employeeId ?? r.id);
      expect(rows.filter((id: string) => id !== employee.employeeId)).toEqual([]);
      const privacy = data(await call(employee, 'get', '/attendance/privacy'));
      expect(privacy.unpurgedCoordinatesCount).toBeNull();
    });
  });

  // ------------------------------------------------------------------ 4. missing punches

  describe('missing punches', () => {
    const yesterday = dayKey(-2);
    const forget = () =>
      seedRecord(employee, yesterday, { checkOutAt: null, discrepancyCode: 'MISSING_PUNCH', discrepancyStatus: 'OPEN' });

    it('never fills in a check-out, and follows the workspace policy for the next check-in', async () => {
      const record = await forget();
      const open = data(await call(employee, 'get', '/attendance/my/unresolved-punches'));
      expect(open.timezone).toBe('Asia/Kolkata');
      expect(open.items).toEqual(expect.arrayContaining([expect.objectContaining({ recordId: record.id, missing: 'CHECK_OUT', checkOutAt: null })]));

      await setRules({ unresolvedPunchPolicy: 'BLOCK_UNTIL_SUBMITTED', makerChecker: { enabled: true, manualEntryRequiresApproval: true, blockSelfApproval: true } });
      const blocked = await call(employee, 'post', '/attendance/check-in', { workMode: 'ON_SITE' });
      expect(blocked.status).toBe(409);
      expect(code(blocked)).toBe('MISSING_PUNCH_UNRESOLVED');

      const without = await call(employee, 'post', '/attendance/corrections', { targetDate: yesterday, reason: 'I forgot to check out' });
      expect(code(without)).toBe('PUNCH_TIME_REQUIRED');

      const at = `${yesterday}T12:45:00.000Z`;
      const sent = await call(employee, 'post', '/attendance/corrections', { targetDate: yesterday, requestedCheckOutAt: at, reason: 'I left at 18:15' });
      expect([200, 201]).toContain(sent.status);
      expect((await fx.prisma.attendanceRecord.findUniqueOrThrow({ where: { id: record.id } })).checkOutAt).toBeNull();

      const allowed = await call(employee, 'post', '/attendance/check-in', { workMode: 'ON_SITE' });
      expect([allowed.status, code(allowed)]).toEqual([200, undefined]);
      const duplicate = await call(employee, 'post', '/attendance/check-in', { workMode: 'ON_SITE' });
      expect(code(duplicate)).toBe('ALREADY_CHECKED_IN');

      const own = await call(employee, 'post', `/attendance/corrections/${data(sent).id}/decide`, { decision: 'APPROVE' });
      expect(own.status).toBe(403);
      await clearDay(employee.employeeId!, yesterday);
      await setRules({ unresolvedPunchPolicy: 'BLOCK_SAME_DAY', makerChecker: { enabled: true, manualEntryRequiresApproval: true, blockSelfApproval: true } });
    });

    it('stays open for the next approver, and changes attendance only after the last level', async () => {
      const record = await forget();
      const at = `${yesterday}T12:45:00.000Z`;
      const sent = data(await call(employee, 'post', '/attendance/corrections', { targetDate: yesterday, requestedCheckOutAt: at, reason: 'I left at 18:15' }));
      const decide = `/workspaces/${ws}/attendance/corrections/${sent.id}/decide`;
      const request = () => fx.prisma.hrmsWorkforceRequest.findUniqueOrThrow({ where: { id: sent.id } });
      const checkOut = async () => (await fx.prisma.attendanceRecord.findUniqueOrThrow({ where: { id: record.id } })).checkOutAt;

      const [seat] = await fx.prisma.approvalStageApprover.findMany({
        where: { status: 'PENDING', stage: { requestId: sent.approvalRequestId, status: 'ACTIVE' } },
      });
      const first = Object.values(fx.actors).find((actor) => actor.id === seat.userId)!;
      const afterFirst = await fx.ok(first.token, 'post', decide, { decision: 'APPROVE' });
      expect(afterFirst.status).toBe('IN_REVIEW');
      // Month closing, payroll checks and both apps look for PENDING
      expect((await request()).status).toBe('PENDING');
      expect(await checkOut()).toBeNull();

      await decideAsAssignedApprovers(fx, sent.approvalRequestId, decide, { decision: 'APPROVE' });
      expect((await request()).status).toBe('APPROVED');
      expect((await checkOut())?.toISOString()).toBe(at);
      await clearDay(employee.employeeId!, yesterday);
    });

    it('asks for the real time, suggests shift hours in the workspace timezone and sends the fix to approval', async () => {
      const record = await forget();
      const queue = data(await call(supervisor, 'get', `/attendance/missing-punches/queue?from=${yesterday}&to=${yesterday}`));
      const item = queue.items.find((i: any) => i.recordId === record.id);
      expect(item.timezone).toBe('Asia/Kolkata');
      expect(item.suggestion.suggestedCheckOutAt).toBe(`${yesterday}T12:30:00.000Z`); // 18:00 in Kolkata

      const blank = await call(supervisor, 'post', `/attendance/missing-punches/${record.id}/resolve`, { action: 'APPLY_FIX', note: 'Fix' });
      expect(blank.status).toBe(400);
      expect(code(blank)).toBe('PUNCH_TIME_REQUIRED');

      const fix = await call(supervisor, 'post', `/attendance/missing-punches/${record.id}/resolve`, {
        action: 'APPLY_FIX',
        checkOutAt: `${yesterday}T12:40:00.000Z`,
        note: 'Saw them leave',
      });
      expect(data(fix).status).toBe('PENDING_APPROVAL');
      expect((await fx.prisma.attendanceRecord.findUniqueOrThrow({ where: { id: record.id } })).checkOutAt).toBeNull();
      await clearDay(employee.employeeId!, yesterday);
    });
  });

  // ------------------------------------------------------------------ 5. offline

  describe('offline sync', () => {
    it('accepts the lower-case platform of older apps, survives repeated delivery and keeps keys personal', async () => {
      const today = new Date();
      await fx.prisma.attendanceRecord.deleteMany({ where: { workspaceId: ws, employeeId: peer.employeeId! } });
      const event = (eventType: string, minutesAgo: number, key: string) => ({
        eventType,
        occurredAt: new Date(today.getTime() - minutesAgo * 60_000).toISOString(),
        idempotencyKey: key,
        platform: 'ios',
        workMode: 'ON_SITE',
      });
      const stamp = Date.now();
      const events = [event('CHECK_IN', 30, `in-${stamp}`), event('BREAK_START', 20, `bs-${stamp}`), event('BREAK_END', 10, `be-${stamp}`)];
      const first = await call(peer, 'post', '/attendance/offline-sync', { events });
      expect(first.status).toBe(200);
      expect(data(first).outcomes.map((o: any) => o.outcome)).toEqual(['SYNCED', 'SYNCED', 'SYNCED']);

      const [again, parallel] = await Promise.all([1, 2].map(() => call(peer, 'post', '/attendance/offline-sync', { events })));
      for (const res of [again, parallel]) expect(new Set(data(res).outcomes.map((o: any) => o.outcome))).toEqual(new Set(['DUPLICATE_IDEMPOTENT']));
      expect(await fx.prisma.attendanceSession.count({ where: { workspaceId: ws, employeeId: peer.employeeId!, sessionType: 'BREAK' } })).toBe(1);

      const stolen = await call(supervisor, 'post', '/attendance/offline-sync', { events: [event('CHECK_IN', 30, `in-${stamp}`)] });
      expect(data(stolen).outcomes[0]).toMatchObject({ outcome: 'REJECTED', code: 'IDEMPOTENCY_KEY_REUSED' });
    });

    it('asks the device to resend when the server fails instead of losing the punch', async () => {
      const service = fx.app.get(AttendanceService) as any;
      const spy = jest.spyOn(service, 'runWithEmployeeLock').mockRejectedValueOnce(new Error('connection lost'));
      const key = `retry-${Date.now()}`;
      const events = [{ eventType: 'CHECK_OUT', occurredAt: new Date(Date.now() - 60_000).toISOString(), idempotencyKey: key, platform: 'ANDROID', workMode: 'ON_SITE' }];
      expect(data(await call(peer, 'post', '/attendance/offline-sync', { events })).outcomes[0].outcome).toBe('RETRY');
      spy.mockRestore();
      expect(data(await call(peer, 'post', '/attendance/offline-sync', { events })).outcomes[0].outcome).toBe('SYNCED');
    });
  });

  // ------------------------------------------------------------------ 6. policies

  describe('policy acknowledgment', () => {
    it('shows the full text and records the acknowledgment for exactly the version that was read', async () => {
      const restore = await customRole(employee, `Employee with policies ${Date.now()}`, [
        ['hrms.view', 'OWN'],
        ['hrms.policies.view', 'OWN'],
      ]);
      try {
        const publish = (over: object) =>
          call(owner, 'post', '/hrms/policies', {
            code: 'CONDUCT-1',
            title: 'Code of conduct',
            category: 'CONDUCT',
            summary: 'How we work',
            content: 'Section 1. Be kind.\nSection 2. Be on time.',
            effectiveFrom: dayKey(-1),
            ...over,
          });
        expect(code(await publish({ content: '   ' }))).toBe('POLICY_CONTENT_REQUIRED');
        const v1 = data(await publish({}));
        const draft = data(await publish({ code: 'DRAFT-1', title: 'Draft', status: 'DRAFT' }));

        const list = data(await call(employee, 'get', '/hrms/policies'));
        expect(list.map((p: any) => p.id)).toContain(v1.id);
        expect(list.map((p: any) => p.id)).not.toContain(draft.id);
        expect((await call(employee, 'get', `/hrms/policies/${draft.id}`)).status).toBe(404);

        const read = data(await call(employee, 'get', `/hrms/policies/${v1.id}`));
        expect(read).toMatchObject({ title: 'Code of conduct', version: 1, summary: 'How we work', content: v1.content, canAcknowledge: true });

        const ack = (id: string, body: object) => call(employee, 'post', `/hrms/policies/${id}/acknowledge`, body);
        expect((await ack(v1.id, {})).status).toBe(400);
        expect(code(await ack(v1.id, { policyVersion: 1, contentHash: 'a'.repeat(64) }))).toBe('POLICY_READ_REQUIRED');

        const v2 = data(await publish({ policyGroupId: v1.policyGroupId, content: 'Section 3. New rule.' }));
        expect(code(await ack(v1.id, { policyVersion: 1, contentHash: read.contentHash }))).toBe('POLICY_VERSION_SUPERSEDED');

        const read2 = data(await call(employee, 'get', `/hrms/policies/${v2.id}`));
        const saved = await ack(v2.id, { policyVersion: 2, contentHash: read2.contentHash });
        expect([200, 201]).toContain(saved.status);
        expect(data(saved)).toMatchObject({ policyId: v2.id, policyVersion: 2 });
        const repeated = data(await ack(v2.id, { policyVersion: 2, contentHash: read2.contentHash }));
        expect(repeated.acknowledgedAt).toBe(data(saved).acknowledgedAt);
      } finally {
        await restore();
      }
    });
  });

  // ------------------------------------------------------------------ 7. confidential HR

  describe('confidential HR records', () => {
    it('general HRMS visibility opens none of them', async () => {
      const restore = await customRole(opsPerson, `HRMS viewer ${Date.now()}`, [
        ['hrms.view', 'ALL'],
        ['hrms.directory.view', 'ALL'],
      ]);
      try {
        const target = employee.employeeId!;
        for (const path of [
          '/hrms/payroll/runs',
          '/hrms/payroll/payslips',
          '/hrms/payroll/compensations',
          `/hrms/payroll/employees/${target}/compensation`,
          '/hrms/lifecycle/grievances',
          '/hrms/lifecycle/performance/reviews',
          '/hrms/documents',
          '/hrms/payroll/benefits',
          `/hrms/employees/${target}/attendance-summary`,
        ]) {
          const res = await call(opsPerson, 'get', path);
          expect([path, res.status]).toEqual([path, 403]);
        }
        const profile = await call(opsPerson, 'get', `/hrms/employees/${target}`);
        if (profile.status === 200) expect(data(profile)).toMatchObject({ bankDetails: null, confidentialInfo: null });
      } finally {
        await restore();
      }
    });

    it('keeps pay within the scope of the permission, and reviews with the person they are about', async () => {
      const restore = await customRole(supervisor, `Team pay viewer ${Date.now()}`, [
        ['hrms.view', 'TEAM'],
        ['hrms.compensation.view', 'TEAM'],
        ['hrms.performance.view', 'TEAM'],
      ]);
      try {
        const svc = fx.app.get((await import('../../src/modules/hrms/services/hrms-compensation.service')).HrmsCompensationService);
        const visible = (await svc.listEmployeeCompensations(supervisor.id, ws)).items.map((i: any) => i.employee.id);
        expect(visible).toContain(employee.employeeId);
        expect(visible).not.toContain(opsPerson.employeeId);
        await expect(svc.getEmployeeCompensationDetail(supervisor.id, ws, opsPerson.employeeId!)).rejects.toMatchObject({
          response: { code: 'COMPENSATION_ACCESS_DENIED' },
        });

        const cycle = await fx.prisma.hrmsPerformanceCycle.create({
          data: { workspaceId: ws, code: `C${Date.now()}`, name: 'Cycle', periodStart: utc(dayKey(-30)), periodEnd: utc(dayKey(0)), ratingScaleJson: {}, criteriaTemplateJson: [], createdById: owner.id } as any,
        });
        const review = await fx.prisma.hrmsPerformanceReview.create({
          data: { workspaceId: ws, cycleId: cycle.id, employeeId: employee.employeeId!, status: 'PUBLISHED' } as any,
        });
        const perf = fx.app.get((await import('../../src/modules/hrms/services/hrms-performance.service')).HrmsPerformanceService);
        await expect(perf.acknowledgeReview(supervisor.id, ws, review.id, {} as any)).rejects.toMatchObject({ response: { code: 'REVIEW_NOT_YOURS' } });
      } finally {
        await restore();
      }
    });
  });

  it('keeps the purge of the trusted worker available without a signed-in user', async () => {
    await expect(fx.app.get(AttendanceVerificationService).purgeExpiredSelfieEvidence(ws)).resolves.toMatchObject({ purgedCount: expect.any(Number) });
  });
});
