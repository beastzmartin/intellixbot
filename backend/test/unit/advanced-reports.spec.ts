import { ConfigService } from '@nestjs/config';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import { PermissionKey, PermissionScope } from '../../src/modules/rbac/constants/permissions.constant';
import { ReportQueryEngineService } from '../../src/modules/reports/services/report-query-engine.service';
import { ReportsService } from '../../src/modules/reports/services/reports.service';
import {
  generateSanitizedCsv,
  generateSanitizedExcel,
  generateStructuredPdf,
  generateStructuredPdfUnicode,
  sanitizeSpreadsheetCell,
} from '../../src/modules/reports/services/report-export.helper';
import { ReportCategory, ReportExportFormat } from '../../src/modules/reports/dto/report.dto';
import { IntellixService } from '../../src/modules/auth/providers/intellix/intellix.service';

describe('Advanced Reports & Analytics Module', () => {
  describe('ReportQueryEngineService - Scope Security, Metrics & Cross-Module Integration', () => {
    const now = new Date();
    const pastDate = new Date(now.getTime() - 48 * 3600_000);
    const futureDate = new Date(now.getTime() + 72 * 3600_000);

    function createBaseMocks(overrides: Partial<any> = {}) {
      const mockTasks = overrides.tasks ?? [
        {
          id: 't1',
          workspaceId: 'ws-1',
          taskKey: 'DEV-1',
          taskNumber: 1,
          title: 'Build Reporting API',
          statusId: 's-done',
          status: { id: 's-done', name: 'Done', category: 'DONE', color: '#10b981' },
          priority: 'HIGH',
          projectId: 'p1',
          project: { id: 'p1', name: 'Platform Core', identifierPrefix: 'DEV', status: 'ACTIVE' },
          departmentId: 'd1',
          department: { id: 'd1', name: 'Engineering', code: 'ENG' },
          departments: [{ departmentId: 'd1', department: { id: 'd1', name: 'Engineering' } }],
          assignments: [{ userId: 'u-emp1', user: { id: 'u-emp1', displayName: 'Alice' } }],
          labels: [{ label: { id: 'l1', name: 'Backend' } }],
          checklists: [
            {
              items: [
                { id: 'c1', isCompleted: true },
                { id: 'c2', isCompleted: true },
              ],
            },
          ],
          customValues: [{ customFieldId: 'cf1', value: 'Enterprise' }],
          timeEntries: [{ durationSeconds: 5400, approvalStatus: 'APPROVED', entryType: 'AUTO' }],
          approvalRequests: [],
          approvalStatus: 'APPROVED',
          recurrenceSeriesId: null,
          isRecurrenceOccurrence: false,
          estimatedMinutes: 60,
          dueDate: futureDate,
          completedAt: now,
          createdAt: pastDate,
        },
        {
          id: 't2',
          workspaceId: 'ws-1',
          taskKey: 'DEV-2',
          taskNumber: 2,
          title: 'Overdue Security Audit',
          statusId: 's-prog',
          status: { id: 's-prog', name: 'In Progress', category: 'ACTIVE', color: '#6366f1' },
          priority: 'URGENT',
          projectId: 'p1',
          project: { id: 'p1', name: 'Platform Core', identifierPrefix: 'DEV', status: 'ACTIVE' },
          departmentId: 'd1',
          department: { id: 'd1', name: 'Engineering', code: 'ENG' },
          departments: [{ departmentId: 'd1', department: { id: 'd1', name: 'Engineering' } }],
          assignments: [{ userId: 'u-emp1', user: { id: 'u-emp1', displayName: 'Alice' } }],
          labels: [],
          checklists: [
            {
              items: [
                { id: 'c3', isCompleted: true },
                { id: 'c4', isCompleted: false },
              ],
            },
          ],
          customValues: [],
          timeEntries: [{ durationSeconds: 1800, approvalStatus: 'PENDING_APPROVAL', entryType: 'MANUAL' }],
          approvalRequests: [{ id: 'ar1', status: 'PENDING' }],
          approvalStatus: 'PENDING',
          recurrenceSeriesId: 'rec-1',
          isRecurrenceOccurrence: true,
          estimatedMinutes: 60,
          dueDate: pastDate, // Overdue
          completedAt: null,
          createdAt: new Date(now.getTime() - 96 * 3600_000),
        },
        {
          id: 't3',
          workspaceId: 'ws-1',
          taskKey: 'DEV-3',
          taskNumber: 3,
          title: 'Delayed Completed Task',
          statusId: 's-done',
          status: { id: 's-done', name: 'Done', category: 'DONE', color: '#10b981' },
          priority: 'LOW',
          projectId: 'p1',
          project: { id: 'p1', name: 'Platform Core', identifierPrefix: 'DEV', status: 'ACTIVE' },
          departmentId: 'd1',
          department: { id: 'd1', name: 'Engineering', code: 'ENG' },
          departments: [],
          assignments: [{ userId: 'u-emp2', user: { id: 'u-emp2', displayName: 'Bob' } }],
          labels: [],
          checklists: [],
          customValues: [],
          timeEntries: [],
          approvalRequests: [],
          approvalStatus: 'NONE',
          recurrenceSeriesId: null,
          isRecurrenceOccurrence: false,
          estimatedMinutes: 30,
          dueDate: new Date(now.getTime() - 72 * 3600_000),
          completedAt: now, // completed AFTER due date -> delayed!
          createdAt: new Date(now.getTime() - 96 * 3600_000),
        },
      ];

      const mockPrisma: any = {
        workspace: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'ws-1',
            name: 'Acme Engineering',
            timezone: 'Asia/Kolkata',
            ownerId: 'u-owner',
          }),
        },
        user: {
          findUnique: jest.fn().mockResolvedValue({
            id: overrides.actorId || 'u-owner',
            displayName: 'Workspace Owner',
            accountType: overrides.accountType || 'INTERNAL',
          }),
        },
        departmentMember: {
          findMany: jest.fn().mockResolvedValue([{ departmentId: 'd1', userId: 'u-emp1' }]),
        },
        projectMember: {
          findMany: jest.fn().mockResolvedValue([{ projectId: 'p1' }]),
        },
        workspaceMembership: {
          findMany: jest.fn().mockResolvedValue([
            {
              userId: 'u-emp1',
              user: {
                id: 'u-emp1',
                displayName: 'Alice',
                email: 'alice@acme.com',
                accountType: 'INTERNAL',
                departmentMemberships: [{ departmentId: 'd1', department: { id: 'd1', name: 'Engineering' } }],
              },
              role: { key: 'MEMBER', name: 'Member' },
            },
            {
              userId: 'u-emp2',
              user: {
                id: 'u-emp2',
                displayName: 'Bob',
                email: 'bob@acme.com',
                accountType: 'INTERNAL',
                departmentMemberships: [],
              },
              role: { key: 'MEMBER', name: 'Member' },
            },
            {
              userId: 'u-client',
              user: {
                id: 'u-client',
                displayName: 'External Client',
                accountType: 'EXTERNAL_CLIENT',
                departmentMemberships: [],
              },
              role: { key: 'GUEST', name: 'Guest' },
            },
          ]),
        },
        task: {
          findMany: jest.fn().mockResolvedValue(mockTasks),
        },
        timeEntry: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'te1',
              workspaceId: 'ws-1',
              taskId: 't1',
              userId: 'u-emp1',
              durationSeconds: 5400, // 90 mins (> 60m estimate!)
              entryType: 'AUTO',
              approvalStatus: 'APPROVED',
              isBillable: true,
              startedAt: pastDate,
              endedAt: now,
              user: { id: 'u-emp1', displayName: 'Alice' },
              task: {
                id: 't1',
                taskKey: 'DEV-1',
                title: 'Build Reporting API',
                estimatedMinutes: 60,
                project: { id: 'p1', name: 'Platform Core' },
                department: { id: 'd1', name: 'Engineering' },
              },
            },
            {
              id: 'te2',
              workspaceId: 'ws-1',
              taskId: 't2',
              userId: 'u-emp1',
              durationSeconds: 1800,
              entryType: 'MANUAL',
              approvalStatus: 'PENDING_APPROVAL',
              isBillable: false,
              startedAt: pastDate,
              endedAt: now,
              user: { id: 'u-emp1', displayName: 'Alice' },
              task: {
                id: 't2',
                taskKey: 'DEV-2',
                title: 'Overdue Security Audit',
                estimatedMinutes: 60,
                project: { id: 'p1', name: 'Platform Core' },
                department: { id: 'd1', name: 'Engineering' },
              },
            },
          ]),
        },
        department: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'd1',
              name: 'Engineering',
              code: 'ENG',
              color: '#4f46e5',
              manager: { id: 'u-emp1', displayName: 'Alice' },
              members: [{ userId: 'u-emp1', user: { id: 'u-emp1', displayName: 'Alice' } }],
            },
          ]),
        },
        project: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'p1',
              name: 'Platform Core',
              identifierPrefix: 'DEV',
              status: 'ACTIVE',
              progressStatus: 'AT_RISK',
              progressCalculationMode: 'AUTOMATIC',
              progress: 67,
              estimatedHours: 2,
              owner: { id: 'u-owner', displayName: 'Owner' },
              members: [{ userId: 'u-emp1', user: { id: 'u-emp1', displayName: 'Alice' } }],
              departments: [{ department: { id: 'd1', name: 'Engineering' } }],
              milestones: [
                { id: 'm1', title: 'Alpha', status: 'COMPLETED', targetDate: futureDate },
                { id: 'm2', title: 'GA', status: 'IN_PROGRESS', targetDate: futureDate },
              ],
              clientApprovals: [{ id: 'ca1', status: 'AWAITING_CLIENT_APPROVAL', title: 'Signoff' }],
              projectClients: [{ id: 'pc1', status: 'ACTIVE' }],
              tasks: mockTasks,
            },
          ]),
        },
        taskStatus: { findMany: jest.fn().mockResolvedValue([]) },
        label: { findMany: jest.fn().mockResolvedValue([]) },
        customField: { findMany: jest.fn().mockResolvedValue([]) },
        approvalDecision: {
          findMany: jest.fn().mockResolvedValue([
            {
              approverId: 'u-emp1',
              decision: 'APPROVE',
              decidedAt: now,
              request: { requestedAt: pastDate },
            },
          ]),
        },
        approvalRequest: {
          count: jest.fn().mockResolvedValue(1),
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'ar1-full-uuid',
              module: 'TASK',
              priority: 'URGENT',
              status: 'PENDING',
              currentStage: 1,
              totalStages: 2,
              isOverdue: true,
              requestedAt: pastDate,
              resolvedAt: null,
              requester: { id: 'u-emp1', displayName: 'Alice' },
              workflow: { id: 'wf1', name: 'Security Gate' },
              task: {
                id: 't2',
                taskKey: 'DEV-2',
                title: 'Overdue Security Audit',
                project: { name: 'Platform Core' },
                department: { name: 'Engineering' },
              },
              decisions: [],
            },
          ]),
        },
        checklistItem: {
          findMany: jest.fn().mockResolvedValue([
            { assignedUserId: 'u-emp1', isCompleted: true },
            { assignedUserId: 'u-emp1', isCompleted: false },
          ]),
        },
      };

      const mockAuthz: any = {
        can: jest.fn().mockResolvedValue(overrides.can ?? true),
        getEffectiveScope: jest.fn().mockResolvedValue(overrides.scope ?? PermissionScope.ALL),
      };

      const engine = new ReportQueryEngineService(mockPrisma, mockAuthz);
      return { engine, mockPrisma, mockAuthz };
    }

    it('blocks external client accounts and users without REPORT_READ permissions', async () => {
      const denied = createBaseMocks({ can: false });
      await expect(
        denied.engine.resolveUserReportScope('ws-1', 'u-none'),
      ).rejects.toThrow(ForbiddenException);

      const ext = createBaseMocks({ can: true, actorId: 'u-client', accountType: 'EXTERNAL_CLIENT' });
      await expect(
        ext.engine.resolveUserReportScope('ws-1', 'u-client'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('computes all 11 Task Report metrics accurately, supports clickable drilldowns, and groups cleanly', async () => {
      const { engine } = createBaseMocks();

      const full = await engine.getTaskReport('ws-1', 'u-owner', {
        datePreset: 'ALL',
        groupBy: 'department',
      });

      expect(full.summary.totalTasks).toBe(3);
      expect(full.summary.completedTasks).toBe(2);
      expect(full.summary.inProgressTasks).toBe(1);
      expect(full.summary.overdueTasks).toBe(1);
      expect(full.summary.recurringTasks).toBe(1);
      expect(full.summary.awaitingApprovalTasks).toBe(1);
      // t1 on-time, t3 delayed => 50% on-time, 50% delayed
      expect(full.summary.onTimeCompletionPct).toBe(50);
      expect(full.summary.delayedCompletionPct).toBe(50);
      // Checklists: 3 of 4 completed => 75%
      expect(full.summary.checklistCompletionPct).toBe(75);
      expect(full.summary.avgCompletionDurationHours).toBeGreaterThan(0);
      expect(full.groups.length).toBe(1);
      expect(full.groups[0].label).toBe('Engineering');

      // Clickable metric drilldown
      const overdueDrilldown = await engine.getTaskReport('ws-1', 'u-owner', {
        datePreset: 'ALL',
        metricFilter: 'OVERDUE',
      });
      expect(overdueDrilldown.rows.length).toBe(1);
      expect(overdueDrilldown.rows[0].taskKey).toBe('DEV-2');
    });

    it('computes transparent Employee Performance metrics excluding External Clients and deduplicating dept+direct tasks', async () => {
      const { engine } = createBaseMocks();
      const empReport = await engine.getEmployeePerformance('ws-1', 'u-owner', {
        datePreset: 'ALL',
      });

      // Only Alice & Bob, NOT External Client
      expect(empReport.rows.map((r: any) => r.displayName).sort()).toEqual(['Alice', 'Bob']);

      const alice = empReport.rows.find((r: any) => r.userId === 'u-emp1');
      if (!alice) throw new Error('Expected Alice employee analytics row');
      // Assigned directly to t1, t2 (and via dept d1 to t1, t2, t3! Wait t3 has empty dept[] and deptId 'd1')
      // Because t3 has departmentId='d1' and Alice is in d1, unique dedup yields 3 tasks (each counted once, not duplicated!)
      expect(alice.assignedTasks).toBe(3);
      expect(alice.completedTasks).toBe(2);
      expect(alice.overdueTasks).toBe(1);
      expect(alice.recordedHours).toBe(2); // 5400s + 1800s = 7200s = 2h
      expect(alice.approvalsDecided).toBe(1);
      expect(alice.checklistCompletionPct).toBe(50); // 1 of 2 items done
      expect(['FREE', 'BALANCED', 'BUSY', 'OVERLOADED']).toContain(alice.workloadTier);
    });

    it('computes Project Analytics, Time Log Reports (separate from HR Attendance), and Approval SLA reports', async () => {
      const { engine } = createBaseMocks();

      const projReport = await engine.getProjectAnalyticsReport('ws-1', 'u-owner', { datePreset: 'ALL' });
      expect(projReport.rows[0].milestoneCompleted).toBe(1);
      expect(projReport.rows[0].milestoneProgressPct).toBe(50);
      expect(projReport.rows[0].clientApprovalStatus).toBe('Awaiting (1)');
      expect(projReport.rows[0].actualHours).toBe(2);

      const timeReport = await engine.getTimeLogAnalyticsReport('ws-1', 'u-owner', { datePreset: 'ALL' });
      expect(timeReport.attendanceIsolated).toBe(true);
      expect(timeReport.summary.totalRecordedHours).toBe(2);
      expect(timeReport.summary.totalApprovedHours).toBe(1.5);
      expect(timeReport.summary.pendingApprovalHours).toBe(0.5);
      expect(timeReport.summary.autoHours).toBe(1.5);
      expect(timeReport.summary.manualHours).toBe(0.5);
      expect(timeReport.rows.some((r: any) => r.taskKey === 'DEV-1' && r.exceedsEstimate)).toBe(true);

      const approvalReport = await engine.getApprovalAnalyticsReport('ws-1', 'u-owner', { datePreset: 'ALL' });
      expect(approvalReport.summary.totalRequests).toBe(1);
      expect(approvalReport.summary.overdueCount).toBe(1);
    });
  });

  describe('Exports (PDF, XLSX, CSV), Tenant Token Isolation & Scheduled Reports', () => {
    it('generates valid PDF (%PDF-1.4), ExcelJS XLSX, and sanitized CSV with formula injection defense and metadata', async () => {
      const headers = [
        { key: 'title', label: 'Task Title', type: 'string' as const },
        { key: 'hours', label: 'Hours', type: 'number' as const },
      ];
      const rows = [
        { title: '=CMD("calc")', hours: 4.5 },
        { title: 'Normal Delivery', hours: 2 },
      ];
      const meta = {
        reportName: 'Executive Delivery',
        reportType: 'TASK',
        workspaceName: 'Acme Corp',
        dateRangeLabel: 'This Month',
        appliedFiltersSummary: 'Priorities: HIGH',
        generatedAt: '2026-11-28T12:00:00.000Z',
        generatedBy: 'Muzammil',
        totalRows: 2,
      };

      expect(sanitizeSpreadsheetCell('=CMD("calc")')).toBe('\'=CMD("calc")');

      const csvBuf = generateSanitizedCsv(headers, rows, meta);
      const csvText = csvBuf.toString('utf8');
      expect(csvText).toContain('Acme Corp');
      expect(csvText).toContain('This Month');
      expect(csvText).toContain("'=CMD");

      const xlsxBuf = await generateSanitizedExcel('Delivery', headers, rows, meta);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(xlsxBuf as any);
      const ws = wb.worksheets[0];
      expect(String(ws.getRow(1).getCell(1).value)).toContain('Executive Delivery');
      expect(String(ws.getRow(6).getCell(1).value)).toBe('\'=CMD("calc")');

      const pdfBuf = generateStructuredPdf(headers, rows, meta);
      const pdfText = pdfBuf.toString('latin1');
      expect(pdfText.startsWith('%PDF-1.4')).toBe(true);
      expect(pdfText).toContain('Executive Delivery');
      expect(pdfText).toContain('Acme Corp');
      expect(pdfText.trim().endsWith('%%EOF')).toBe(true);

      const unicodePdfBuf = await generateStructuredPdfUnicode(
        headers,
        [
          {
            title: 'অসমীয়া প্ৰতিবেদন • বাংলা ক্ষ • தமிழ் • മലയാളം • 日本語 • دוח • تقرير 🚀',
            assignee: 'Muzammil — অৰ্ণৱ',
          },
        ],
        meta,
      );
      const unicodeText = unicodePdfBuf.toString('latin1');
      expect(unicodeText.startsWith('%PDF-')).toBe(true);
      expect(unicodeText.trim().endsWith('%%EOF')).toBe(true);
      expect((unicodeText.match(/\/Type \/Font\b/g) || []).length).toBeGreaterThanOrEqual(6);
    });

    it('enforces export permissions and prevents cross-workspace download token hijacking', async () => {
      const mockPrisma: any = {
        reportExport: { findUnique: jest.fn().mockResolvedValue(null) },
      };
      const deniedAuthz: any = {
        can: jest.fn().mockResolvedValue(false),
        getEffectiveScope: jest.fn().mockResolvedValue(PermissionScope.NO_ACCESS),
      };
      const svc = new ReportsService(
        mockPrisma,
        { logEvent: jest.fn() } as any,
        deniedAuthz,
      );

      await expect(
        svc.exportReport('ws-1', 'std-task-summary', 'u-member', {
          format: ReportExportFormat.PDF,
        }),
      ).rejects.toThrow(ForbiddenException);

      // Simulate valid token cached in ws-1, verify ws-2 is rejected!
      (svc as any).exportCache.set('tok-1', {
        workspaceId: 'ws-1',
        buffer: Buffer.from('ok'),
        mimeType: 'application/pdf',
        fileName: 'r.pdf',
        expiresAt: new Date(Date.now() + 60_000),
      });

      await expect(svc.getExportDownload('tok-1', 'ws-2')).rejects.toThrow(ForbiddenException);
      const ok = await svc.getExportDownload('tok-1', 'ws-1');
      expect(ok.fileName).toBe('r.pdf');
    });

    it('dispatches scheduled reports cleanly via IN_APP, reports CONFIGURATION_ERROR on unset Email/WhatsApp without misusing OTP templates', async () => {
      const mockConfig = {
        get: jest.fn((key: string, defaultValue: unknown) => {
          if (key === 'intellix.apiUrl') return 'https://crmapi.intellixapi.com/api/meta';
          if (key === 'intellix.apiVersion') return 'v19.0';
          if (key === 'intellix.phoneNumberId') return '1394502523753822';
          if (key === 'intellix.accessToken') return 'tok';
          if (key === 'intellix.authTemplate') return 'authentication_template';
          if (key === 'intellix.reportTemplate') return '';
          return defaultValue;
        }),
      } as unknown as ConfigService;

      const intellix = new IntellixService(mockConfig);
      const waResult = await intellix.sendScheduledReportTemplate({
        recipientPhoneNumber: '919876543210',
        recipientName: 'Muzammil',
        workspaceName: 'Acme',
        reportName: 'Weekly Tasks',
        dateRangeLabel: 'This Week',
        summaryText: '10 tasks done',
        reportUrl: 'http://localhost:3000/reports',
      });
      expect(waResult.success).toBe(false);
      expect(waResult.status).toBe('CONFIGURATION_ERROR');
      expect(waResult.errorCode).toBe('REPORT_TEMPLATE_NOT_CONFIGURED');

      const mockPrisma: any = {
        reportSchedule: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'sch-1',
            reportId: 'rep-1',
            workspaceId: 'ws-1',
            createdById: 'u-1',
            name: 'Weekly Digest',
            frequency: 'WEEKLY',
            hour: 9,
            minute: 0,
            dayOfWeek: 1,
            recipients: '["u-1"]',
            channels: '["IN_APP","WHATSAPP"]',
            format: 'PDF',
            filterConfig: null,
            report: { id: 'rep-1', name: 'Weekly Summary', category: 'TASK', reportType: 'TASK' },
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        reportDefinition: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'rep-1',
            workspaceId: 'ws-1',
            ownerId: 'u-1',
            name: 'Weekly Summary',
            category: 'TASK',
            reportType: 'TASK',
            visibility: 'WORKSPACE',
            queryConfig: '{}',
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        reportRun: { create: jest.fn().mockResolvedValue({ id: 'run-1' }) },
        reportExport: { create: jest.fn().mockResolvedValue({ id: 'exp-1' }) },
        reportScheduleDelivery: {
          create: jest.fn().mockImplementation(async ({ data }) => data),
        },
        workspace: { findUnique: jest.fn().mockResolvedValue({ id: 'ws-1', name: 'Acme', timezone: 'UTC', ownerId: 'u-1' }) },
        user: { findUnique: jest.fn().mockResolvedValue({ id: 'u-1', displayName: 'Muzammil', accountType: 'INTERNAL' }) },
        workspaceMembership: {
          findMany: jest.fn().mockResolvedValue([
            { userId: 'u-1', user: { id: 'u-1', displayName: 'Muzammil', email: 'm@acme.com', phoneNumber: '+919876543210' } },
          ]),
        },
        task: { findMany: jest.fn().mockResolvedValue([]) },
      };

      const mockAuthz: any = {
        can: jest.fn().mockResolvedValue(true),
        getEffectiveScope: jest.fn().mockResolvedValue(PermissionScope.ALL),
      };
      const mockNotifications: any = {
        createNotification: jest.fn().mockResolvedValue({ id: 'n-1' }),
      };

      const svc = new ReportsService(
        mockPrisma,
        { logEvent: jest.fn() } as any,
        mockAuthz,
        undefined,
        undefined,
        mockNotifications,
        undefined,
        undefined,
        undefined,
        intellix,
      );

      const runRes = await svc.runScheduleNow('ws-1', 'sch-1', 'u-1');
      expect(mockNotifications.createNotification).toHaveBeenCalledTimes(1);
      expect(runRes.status).toBe('PARTIAL'); // IN_APP sent, WHATSAPP config error
      expect(runRes.deliveries.find((d: any) => d.channel === 'IN_APP').status).toBe('SENT');
      expect(runRes.deliveries.find((d: any) => d.channel === 'WHATSAPP').status).toBe(
        'CONFIGURATION_ERROR',
      );
    });
  });
});
