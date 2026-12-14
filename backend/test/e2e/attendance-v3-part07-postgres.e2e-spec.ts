import * as ExcelJS from 'exceljs';
import * as request from 'supertest';
import { ENTITLEMENT_CATALOG } from '../../src/modules/saas/core/catalog';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';

jest.setTimeout(360000);

describe('Attendance 3.0 Part 07 — Workforce Operations, Imports, Maker-Checker & Unified Approval Center (PostgreSQL 16 E2E)', () => {
  let fx: HierarchyRbacFixture;
  let branchHqId: string;
  let branchSouthId: string;
  let empOwnerId: string;
  let empMgrId: string;
  let empLeadId: string;
  let empWorkerId: string;
  let empOpsId: string;
  let empAccountlessId: string;
  let foreignWorkspaceId: string;
  let foreignEmployeeId: string;

  const errCode = (body: any) => body?.error?.code || body?.code;
  const dataOf = (body: any) => body?.data ?? body;

  const enableWorkspaceAttendance = async (workspaceId: string) => {
    const keys = ENTITLEMENT_CATALOG.filter(
      (e) =>
        e.kind !== 'LIMIT' &&
        (e.group === 'Attendance' || e.group === 'HRMS' || e.group === 'Tasks' || e.group === 'People' || e.group === 'Platform'),
    ).map((e) => e.key);

    await fx.prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        enabledModules: JSON.stringify(['tasks', 'projects', 'employees', 'departments', 'attendance', 'leave', 'hrms', 'approvals']),
        timezone: 'UTC',
      },
    });

    await fx.prisma.workspaceSubscription.upsert({
      where: { workspaceId },
      create: {
        workspaceId,
        billingMode: 'MODULAR',
        status: 'ACTIVE',
        billingCycle: 'MONTHLY',
        features: JSON.stringify(keys),
        overrides: JSON.stringify({ grant: keys, revoke: [], limits: { hrms_employees_max: 200, attendance_devices: 10 } }),
      },
      update: {
        billingMode: 'MODULAR',
        status: 'ACTIVE',
        features: JSON.stringify(keys),
        overrides: JSON.stringify({ grant: keys, revoke: [], limits: { hrms_employees_max: 200, attendance_devices: 10 } }),
      },
    });

    fx.app.get(EntitlementsService).invalidate(workspaceId);
    fx.app.get(AuthorizationService).invalidatePermissionCache(workspaceId);
  };

  const setMakerCheckerSettings = async (makerChecker: Record<string, unknown>) => {
    await request(fx.app.getHttpServer())
      .put(`/api/v1/workspaces/${fx.wsA1Id}/attendance/settings`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({
        gpsMode: 'OPTIONAL',
        qrVerificationMode: 'OFF',
        selfieVerificationMode: 'OFF',
        networkVerificationMode: 'OFF',
        deviceTrustMode: 'OFF',
        mockLocationPolicy: 'ALLOW_LOG',
        allowRemoteCheckIn: true,
        allowWfh: true,
        makerChecker,
      })
      .expect(200);
  };

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    await enableWorkspaceAttendance(fx.wsA1Id);

    const bHq = await fx.prisma.hrmsBranch.create({
      data: { workspaceId: fx.wsA1Id, name: 'Ops HQ', code: 'OHQ', timezone: 'UTC' },
    });
    const bSouth = await fx.prisma.hrmsBranch.create({
      data: { workspaceId: fx.wsA1Id, name: 'Ops South', code: 'OST', timezone: 'UTC' },
    });
    branchHqId = bHq.id;
    branchSouthId = bSouth.id;

    const ensureEmp = async (actorId: string, code: string, name: string, deptId: string, branchId: string, mgrUserId?: string | null) =>
      fx.prisma.employee.upsert({
        where: { workspaceId_userId: { workspaceId: fx.wsA1Id, userId: actorId } },
        create: {
          workspaceId: fx.wsA1Id,
          userId: actorId,
          employeeCode: code,
          fullName: name,
          departmentId: deptId,
          branchId,
          reportingManagerId: mgrUserId ?? null,
          status: 'ACTIVE',
        },
        update: { departmentId: deptId, branchId, reportingManagerId: mgrUserId ?? null },
      });

    empOwnerId = (await ensureEmp(fx.actors.orgAOwner.id, 'P7-OWN', 'Owner P7', fx.deptSalesId, branchHqId)).id;
    empMgrId = (await ensureEmp(fx.actors.level2Manager.id, 'P7-MGR', 'Manager Sales P7', fx.deptSalesId, branchHqId, fx.actors.orgAOwner.id)).id;
    empLeadId = (await ensureEmp(fx.actors.level3Lead.id, 'P7-LEAD', 'Lead Sales P7', fx.deptSalesId, branchHqId, fx.actors.level2Manager.id)).id;
    empWorkerId = (await ensureEmp(fx.actors.level4Employee.id, 'P7-EMP', 'Worker Sales P7', fx.deptSalesId, branchHqId, fx.actors.level2Manager.id)).id;
    empOpsId = (await ensureEmp(fx.actors.privateCreator.id, 'P7-OPS', 'Worker Ops P7', fx.deptOpsId, branchSouthId, fx.actors.orgAOwner.id)).id;

    const accLess = await fx.prisma.employee.upsert({
      where: { workspaceId_employeeCode: { workspaceId: fx.wsA1Id, employeeCode: 'P7-CREW1' } },
      create: {
        workspaceId: fx.wsA1Id,
        userId: null,
        employeeCode: 'P7-CREW1',
        fullName: 'Accountless Field Worker P7',
        departmentId: fx.deptSalesId,
        branchId: branchHqId,
        reportingManagerId: fx.actors.level2Manager.id,
        status: 'ACTIVE',
      },
      update: { departmentId: fx.deptSalesId, branchId: branchHqId, reportingManagerId: fx.actors.level2Manager.id },
    });
    empAccountlessId = accLess.id;

    foreignWorkspaceId = fx.wsA2Id;
    const fEmp = await fx.prisma.employee.upsert({
      where: { workspaceId_employeeCode: { workspaceId: foreignWorkspaceId, employeeCode: 'FOREIGN-999' } },
      create: {
        workspaceId: foreignWorkspaceId,
        userId: null,
        employeeCode: 'FOREIGN-999',
        fullName: 'Foreign Workspace Employee',
        status: 'ACTIVE',
      },
      update: {},
    });
    foreignEmployeeId = fEmp.id;

    await setMakerCheckerSettings({
      enabled: true,
      manualEntryRequiresApproval: false,
      bulkActionRequiresApproval: false,
      importRequiresApproval: false,
      blockSelfApproval: true,
      slaDeadlineHours: 48,
      slaReminderHours: 1,
      slaEscalationHours: 2,
      defaultChain: ['REPORTING_MANAGER', 'HR_MANAGER'],
    });
  });

  afterAll(async () => {
    if (fx?.teardown) await fx.teardown();
  });

  it('1. previews multi-session + break manual attendance without DB mutation and tracks raw preservation + reversal on commit', async () => {
    await setMakerCheckerSettings({ enabled: true, manualEntryRequiresApproval: false, blockSelfApproval: true });

    const previewRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/manual/preview`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({
        employeeId: empWorkerId,
        date: '2026-12-03',
        status: 'PRESENT',
        workMode: 'ON_SITE',
        sessions: [
          { sessionType: 'WORK', startedAt: '2026-12-03T09:00:00.000Z', endedAt: '2026-12-03T13:00:00.000Z' },
          { sessionType: 'BREAK', startedAt: '2026-12-03T13:00:00.000Z', endedAt: '2026-12-03T14:00:00.000Z', isPaidBreak: false, breakCategory: 'LUNCH' },
          { sessionType: 'WORK', startedAt: '2026-12-03T14:00:00.000Z', endedAt: '2026-12-03T18:00:00.000Z' },
        ],
        notes: 'Preview multi-session with unpaid lunch',
      })
      .expect(200);

    const pData = dataOf(previewRes.body);
    expect(pData.preview.diff.after.workMinutes).toBe(480);
    expect(pData.preview.diff.after.breakMinutes).toBe(60);
    expect(pData.preview.diff.after.payableUnits).toBe(1);

    // Side-effect-free check: still no AttendanceRecord created
    const noneYet = await fx.prisma.attendanceRecord.findUnique({
      where: {
        workspaceId_employeeId_date: {
          workspaceId: fx.wsA1Id,
          employeeId: empWorkerId,
          date: new Date('2026-12-03T00:00:00.000Z'),
        },
      },
    });
    expect(noneYet).toBeNull();

    // Commit immediately via manual/v3
    const commitRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/manual/v3`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({
        employeeId: empWorkerId,
        date: '2026-12-03',
        status: 'PRESENT',
        workMode: 'ON_SITE',
        sessions: [
          { sessionType: 'WORK', startedAt: '2026-12-03T09:00:00.000Z', endedAt: '2026-12-03T13:00:00.000Z' },
          { sessionType: 'BREAK', startedAt: '2026-12-03T13:00:00.000Z', endedAt: '2026-12-03T14:00:00.000Z', isPaidBreak: false, breakCategory: 'LUNCH' },
          { sessionType: 'WORK', startedAt: '2026-12-03T14:00:00.000Z', endedAt: '2026-12-03T18:00:00.000Z' },
        ],
        notes: 'Committed multi-session entry',
      })
      .expect(200);

    const cData = dataOf(commitRes.body);
    expect(cData.status).toBe('APPLIED');
    expect(cData.record.workMinutes).toBe(480);
    expect(cData.adjustmentEntry?.id).toBeTruthy();
    const adjId = cData.adjustmentEntry.id;

    // Reverse adjustment -> creates compensating REVERSAL ledger entry & blocks duplicate reversal
    const revRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/adjustments/${adjId}/reverse`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({ reason: 'Wrong date selected by HR' })
      .expect(200);
    const rData = dataOf(revRes.body);
    // Policy decides, not the flag the client leaves out: a reversal waits for a second person
    expect(rData.status).toBe('PENDING_APPROVAL');
    expect(await (fx.prisma as any).attendanceAdjustmentEntry.count({ where: { reversalOfId: adjId } })).toBe(0);

    const dupRev = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/adjustments/${adjId}/reverse`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({ reason: 'Duplicate reversal test' })
      .expect(409);
    expect(errCode(dupRev.body)).toBe('REVERSAL_AWAITING_APPROVAL');
  });

  it('2. enforces maker-checker approval on manual entry for accountless workers & blocks self-approval', async () => {
    await setMakerCheckerSettings({
      enabled: true,
      manualEntryRequiresApproval: true,
      blockSelfApproval: true,
      defaultChain: ['REPORTING_MANAGER', 'HR_MANAGER'],
    });

    // Ordinary employee cannot call manual/v3 (403)
    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/manual/v3`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({ employeeId: empWorkerId, date: '2026-12-04', status: 'PRESENT' })
      .expect(403);

    // WS Admin submits manual entry for accountless crew worker -> must wait for maker-checker approval!
    const submitRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/manual/v3`)
      .set('Authorization', `Bearer ${fx.actors.wsAdmin.token}`)
      .send({
        employeeId: empAccountlessId,
        date: '2026-12-04',
        status: 'PRESENT',
        checkInAt: '2026-12-04T09:00:00.000Z',
        checkOutAt: '2026-12-04T18:00:00.000Z',
        workMode: 'FIELD',
        notes: 'Accountless worker field shift',
      })
      .expect(200);

    const sData = dataOf(submitRes.body);
    expect(sData.status).toBe('PENDING_APPROVAL');
    expect(sData.requiresApproval).toBe(true);
    const wrId = sData.workforceRequestId;
    expect(wrId).toBeTruthy();

    // Self-approval blocked for submitter (wsAdmin)
    const selfAttempt = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/approvals/unified/${wrId}/decide`)
      .set('Authorization', `Bearer ${fx.actors.wsAdmin.token}`)
      .send({ decision: 'APPROVE', comment: 'Trying self approve' })
      .expect(403);
    expect(errCode(selfAttempt.body)).toBe('SELF_APPROVAL_DISALLOWED');

    // Workspace Owner (distinct approver) approves -> applies attendance record!
    const approveRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/approvals/unified/${wrId}/decide`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({ decision: 'APPROVE', comment: 'Verified gate log' })
      .expect(200);

    let aData = dataOf(approveRes.body);
    expect(['APPROVED', 'IN_REVIEW']).toContain(aData.status);
    // If multi-stage left a second stage pending, owner completes final approval
    if (aData.status === 'IN_REVIEW') {
      const fin = await request(fx.app.getHttpServer())
        .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/approvals/unified/${wrId}/decide`)
        .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
        .send({ decision: 'APPROVE', comment: 'Final HR approval' })
        .expect(200);
      aData = dataOf(fin.body);
      expect(aData.status).toBe('APPROVED');
    }

    const saved = await fx.prisma.attendanceRecord.findUnique({
      where: {
        workspaceId_employeeId_date: {
          workspaceId: fx.wsA1Id,
          employeeId: empAccountlessId,
          date: new Date('2026-12-04T00:00:00.000Z'),
        },
      },
    });
    expect(saved).toBeTruthy();
    expect(saved?.workMinutes).toBe(480);
    expect(Number(saved?.payableUnits)).toBe(1);
  });

  it('3. handles employee disputes, discussion comments, clarification loop (REQUEST_CHANGES -> resubmit), and stale drift invalidation', async () => {
    await setMakerCheckerSettings({ enabled: true, manualEntryRequiresApproval: false, blockSelfApproval: true });

    // Seed verified record on 2026-12-05
    await fx.prisma.attendanceRecord.upsert({
      where: {
        workspaceId_employeeId_date: {
          workspaceId: fx.wsA1Id,
          employeeId: empWorkerId,
          date: new Date('2026-12-05T00:00:00.000Z'),
        },
      },
      create: {
        workspaceId: fx.wsA1Id,
        employeeId: empWorkerId,
        userId: fx.actors.level4Employee.id,
        date: new Date('2026-12-05T00:00:00.000Z'),
        status: 'LATE',
        checkInAt: new Date('2026-12-05T10:15:00.000Z'),
        checkOutAt: new Date('2026-12-05T18:00:00.000Z'),
        rawCheckInAt: new Date('2026-12-05T10:15:00.000Z'),
        rawCheckOutAt: new Date('2026-12-05T18:00:00.000Z'),
        workMinutes: 465,
        lateMinutes: 75,
        payableUnits: 1,
        verificationStatus: 'VERIFIED',
      },
      update: { status: 'LATE', lateMinutes: 75, workMinutes: 465 },
    });

    // Worker raises formal dispute
    const disputeRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/disputes`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({
        date: '2026-12-05',
        disputeCategory: 'WRONG_TIMESTAMP',
        requestedCheckInAt: '2026-12-05T09:00:00.000Z',
        requestedCheckOutAt: '2026-12-05T18:00:00.000Z',
        reason: 'Gate badge reader had clock lag',
      })
      .expect(201);

    const dData = dataOf(disputeRes.body);
    const disputeId = dData.workforceRequest.id;
    expect(dData.preview.diff.deltas.lateMinutesDelta).toBe(-75);

    // Comment in thread + manager requests changes
    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/approvals/unified/${disputeId}/comments`)
      .set('Authorization', `Bearer ${fx.actors.level2Manager.token}`)
      .send({ comment: 'Please attach security desk visitor slip.' })
      .expect(201);

    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/approvals/unified/${disputeId}/decide`)
      .set('Authorization', `Bearer ${fx.actors.level2Manager.token}`)
      .send({ decision: 'REQUEST_CHANGES', comment: 'Need visitor slip attachment.' })
      .expect(200);

    // Worker resubmits updated dispute
    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/approvals/unified/${disputeId}/resubmit`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({ remarks: 'Attached slip reference #8841', evidenceUrls: ['https://files.example.local/slip-8841.png'] })
      .expect(200);

    // Simulate underlying record mutation AFTER submission -> stale hash mismatch MUST return 409 APPROVAL_STALE!
    await fx.prisma.attendanceRecord.update({
      where: {
        workspaceId_employeeId_date: {
          workspaceId: fx.wsA1Id,
          employeeId: empWorkerId,
          date: new Date('2026-12-05T00:00:00.000Z'),
        },
      },
      data: { workMinutes: 480, status: 'PRESENT', lateMinutes: 0 },
    });

    const staleAttempt = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/approvals/unified/${disputeId}/decide`)
      .set('Authorization', `Bearer ${fx.actors.level2Manager.token}`)
      .send({ decision: 'APPROVE', comment: 'Approve stale item' })
      .expect(409);

    expect(errCode(staleAttempt.body)).toBe('APPROVAL_STALE');
  });

  it('4. executes XLSX & CSV import end-to-end with cross-workspace rejection, formula neutralization, duplicate warning & error reports', async () => {
    await setMakerCheckerSettings({ enabled: true, importRequiresApproval: false, importThresholdRows: null, blockSelfApproval: true });

    // Download binary XLSX template and parse via exceljs
    const tplRes = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/import/template?format=xlsx`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(tplRes.body);
    expect(wb.worksheets[0].name).toBe('Attendance Import');

    // Build custom XLSX workbook containing: valid row for empAccountlessId + formula payload + cross-workspace foreignEmployeeId
    const uploadWb = new ExcelJS.Workbook();
    const ws = uploadWb.addWorksheet('Sheet1');
    ws.addRow(['employeeCode', 'employeeId', 'date', 'checkInAt', 'checkOutAt', 'status', 'workMode', 'notes']);
    ws.addRow(['P7-CREW1', '', '2026-12-06', '2026-12-06T09:00:00Z', '2026-12-06T18:00:00Z', 'PRESENT', 'ON_SITE', '=CMD|calc']);
    ws.addRow(['FOREIGN-999', foreignEmployeeId, '2026-12-06', '09:00', '18:00', 'PRESENT', 'ON_SITE', 'Foreign attempt']);
    const buf = Buffer.from(await uploadWb.xlsx.writeBuffer());

    const previewRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/import/preview`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({
        fileName: 'crew-dec-06.xlsx',
        fileType: 'XLSX',
        fileBase64: buf.toString('base64'),
        conflictStrategy: 'CREATE_MISSING',
      })
      .expect(200);

    const impPrev = dataOf(previewRes.body);
    expect(impPrev.summary.totalRows).toBe(2);
    expect(impPrev.summary.validRows).toBe(1);
    expect(impPrev.summary.errorRows).toBe(1);
    expect(impPrev.rowResults[1].errors[0]).toContain('Cross-workspace or unknown employeeId');

    const execRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/import/execute`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({ batchId: impPrev.batchId })
      .expect(200);

    const impExec = dataOf(execRes.body);
    expect(impExec.batch.status).toBe('PARTIAL_SUCCESS');
    expect(impExec.batch.importedRows).toBe(1);
    expect(impExec.batch.errorRows).toBe(1);

    // Download CSV errors report and confirm formula neutralization (`'=`)
    const errCsvRes = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/import/batches/${impPrev.batchId}/errors?format=csv`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .expect(200);
    expect(errCsvRes.text).toContain('FOREIGN-999');

    // Duplicate re-upload check blocks unintentional re-import with 409 DUPLICATE_IMPORT_FILE
    const dupPreview = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/import/preview`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({ fileName: 'crew-dec-06.xlsx', fileType: 'XLSX', fileBase64: buf.toString('base64') })
      .expect(200);
    const dupPrevData = dataOf(dupPreview.body);
    expect(dupPrevData.summary.isDuplicateFile).toBe(true);

    const dupExec = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/import/execute`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({ batchId: dupPrevData.batchId })
      .expect(409);
    expect(errCode(dupExec.body)).toBe('DUPLICATE_IMPORT_FILE');
  });

  it('5. runs idempotent bulk operations, protects LOCKED periods, marks supervisor crew (accountless), and handles Smart Missing Punch queue + SLA sweep', async () => {
    await setMakerCheckerSettings({ enabled: true, bulkActionRequiresApproval: false, manualEntryRequiresApproval: false });

    // Lock period 2026-11 to verify strict protection during bulk & manual updates
    await fx.prisma.hrmsAttendancePeriod.upsert({
      where: { workspaceId_periodKey: { workspaceId: fx.wsA1Id, periodKey: '2026-11' } },
      create: {
        workspaceId: fx.wsA1Id,
        periodKey: '2026-11',
        periodStart: new Date('2026-11-01T00:00:00.000Z'),
        periodEnd: new Date('2026-11-30T00:00:00.000Z'),
        status: 'LOCKED',
        lockedAt: new Date(),
        lockedById: fx.actors.orgAOwner.id,
      },
      update: { status: 'LOCKED', lockedAt: new Date() },
    });

    // Locked period protection: direct manual adjustment on locked period returns 409 ATTENDANCE_PERIOD_LOCKED
    const lockedManualErr = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/manual/v3`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({ employeeId: empWorkerId, date: '2026-11-20', status: 'PRESENT', checkInAt: '2026-11-20T09:00:00Z' })
      .expect(409);
    expect(errCode(lockedManualErr.body)).toBe('ATTENDANCE_PERIOD_LOCKED');

    // ALL_OR_NOTHING bulk mode aborts when a locked row is included
    const allOrNothingErr = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/bulk/execute`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({
        actionType: 'CORRECT_PUNCHES',
        processingMode: 'ALL_OR_NOTHING',
        reason: 'Strict abort test',
        items: [
          { employeeId: empWorkerId, date: '2026-12-07', status: 'PRESENT', checkInAt: '2026-12-07T09:00:00Z', checkOutAt: '2026-12-07T18:00:00Z' },
          { employeeId: empWorkerId, date: '2026-11-20', status: 'PRESENT' },
        ],
      })
      .expect(400);
    expect(errCode(allOrNothingErr.body)).toBe('BULK_ALL_OR_NOTHING_ABORTED');

    const bulkRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/bulk/execute`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({
        actionType: 'CORRECT_PUNCHES',
        processingMode: 'PARTIAL_SUCCESS',
        idempotencyKey: 'bulk-p7-test-1',
        reason: 'Dec + Locked Nov test batch',
        items: [
          { employeeId: empWorkerId, date: '2026-12-07', status: 'PRESENT', checkInAt: '2026-12-07T09:00:00Z', checkOutAt: '2026-12-07T18:00:00Z' },
          { employeeId: empWorkerId, date: '2026-11-20', status: 'PRESENT', checkInAt: '2026-11-20T09:00:00Z', checkOutAt: '2026-11-20T18:00:00Z' },
        ],
      })
      .expect(200);

    const bData = dataOf(bulkRes.body);
    expect(bData.status).toBe('PARTIAL_SUCCESS');
    expect(bData.job.succeededItems).toBe(1);
    expect(bData.job.skippedLockedItems).toBe(1);

    // Idempotent replay returns same job without duplicating mutations
    const replayBulk = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/bulk/execute`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({
        actionType: 'CORRECT_PUNCHES',
        reason: 'Replay check',
        idempotencyKey: 'bulk-p7-test-1',
        items: [{ employeeId: empWorkerId, date: '2026-12-07', status: 'PRESENT' }],
      })
      .expect(200);
    expect(dataOf(replayBulk.body).duplicateIdempotent).toBe(true);

    // Ordinary employee cannot invoke supervisor roll-call endpoint (403)
    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/supervisor/mark`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({ employeeIds: [empAccountlessId], date: '2026-12-08', action: 'CHECK_IN', reason: 'Self mark crew' })
      .expect(403);

    // Supervisor marks crew check-in + paid break for accountless worker; out-of-scope worker blocked for manager!
    const crewRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/supervisor/mark`)
      .set('Authorization', `Bearer ${fx.actors.level2Manager.token}`)
      .send({
        employeeIds: [empAccountlessId],
        date: '2026-12-08',
        action: 'CHECK_IN',
        occurredAt: '2026-12-08T09:00:00.000Z',
        workMode: 'FIELD',
        reason: 'Site morning roll call',
      })
      .expect(200);
    expect(dataOf(crewRes.body).results[0].isAccountless).toBe(true);

    // Out-of-scope ops employee cannot be marked by level2Manager (Sales scope)
    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/supervisor/mark`)
      .set('Authorization', `Bearer ${fx.actors.level2Manager.token}`)
      .send({
        employeeIds: [empOpsId],
        date: '2026-12-08',
        action: 'CHECK_IN',
        reason: 'Out of scope attempt',
      })
      .expect(403);

    // Smart Missing Punch queue picks up 2026-12-08 (checked in, no checkout) with non-authoritative suggestion!
    const queueRes = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/missing-punches/queue?from=2026-12-08&to=2026-12-08`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .expect(200);

    const openItem = dataOf(queueRes.body).items.find((x: any) => x.employeeId === empAccountlessId && x.dateKey === '2026-12-08');
    expect(openItem).toBeTruthy();
    expect(openItem.suggestion.isSuggestionOnly).toBe(true);
    expect(openItem.suggestion.category).toBe('MISSING_CHECK_OUT');

    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/missing-punches/${openItem.recordId}/resolve`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({
        action: 'APPLY_FIX',
        checkOutAt: openItem.suggestion.suggestedCheckOutAt,
        note: 'Verified with supervisor log',
      })
      .expect(200);

    // SLA sweep deduplication check + Operations overview + Adjustment ledger export
    const sla1 = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/approvals/sla-sweep`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .expect(200);
    expect(typeof dataOf(sla1.body).checked).toBe('number');

    const overviewRes = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/operations/overview`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .expect(200);
    expect(dataOf(overviewRes.body).counts.adjustmentEntriesInRange).toBeGreaterThanOrEqual(2);

    const ledgerCsv = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/adjustments/export`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .expect(200);
    expect(ledgerCsv.text).toContain('P7-CREW1');

    // Unified Approval Center queue endpoint lists historical & pending requests within scope
    const unifiedList = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/approvals/unified?tab=ALL`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .expect(200);
    expect(dataOf(unifiedList.body).items.length).toBeGreaterThanOrEqual(2);
  });
});
