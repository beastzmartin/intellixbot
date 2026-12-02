import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PermissionKey, PermissionScope } from '../../src/modules/rbac/constants/permissions.constant';
import { REPORT_DATE_PRESETS, ReportExportFormat } from '../../src/modules/reports/dto/report.dto';
import { ReportQueryEngineService } from '../../src/modules/reports/services/report-query-engine.service';
import { ReportsService } from '../../src/modules/reports/services/reports.service';
import { resolvePeriod } from '../../src/modules/reports/center/report-period';
import { parseReportConfig } from '../../src/modules/reports/center/report-config';
import { ReportInsightsService } from '../../src/modules/reports/center/report-insights.service';
import { sumTime } from '../../src/modules/reports/center/report-time';
import { sanitizeSpreadsheetCell } from '../../src/modules/reports/services/report-export.helper';

describe('Part 02 Phase 07 & 08: Analytics Accuracy, 15 Presets, DST/Leap Timezones & Export Security', () => {
  const fixedNow = new Date('2026-06-15T12:00:00Z');

  describe('Synthetic Verification Dataset — Metric Accuracy & Time Deduplication', () => {
    function buildEngineWithDataset() {
      const tDueFuture = new Date('2026-06-20T00:00:00Z');
      const tDuePast = new Date('2026-06-10T00:00:00Z');

      // Hand-computed ground-truth dataset:
      // 4 tasks:
      //  - t1: DONE, due tDueFuture, completed 2026-06-14 (ON-TIME), 1 TIMER 3600s + 1 overlapping AUTO 1800s same user -> 3600s! + 1 running (endedAt:null, 900s IGNORED) + 1 REJECTED (900s IGNORED)
      //  - t2: DONE, NO dueDate (excluded from onTime/delayed denominator!), 1 MANUAL 1800s
      //  - t3: CANCELLED (excluded from completionRatePct denominator & overdue!)
      //  - t4: NOT_STARTED, overdue (due tDuePast < now), multi-assignee ["Doe, Jane", "Smith, Bob"] -> 1 task in totals, 1 task each in employee groups!
      // Expected summary:
      //  totalTasks = 4, cancelledTasks = 1, eligible = 3
      //  completedTasks = 2 => completionRatePct = round((2/3)*1000)/10 = 66.7
      //  completedWithDue = 1 (t1), onTime = 1 => onTimeCompletionPct = 100, delayedCompletionPct = 0
      //  overdueTasks = 1 (t4)
      //  checklist: 1 of 2 = 50%
      //  deduplicated timeEntries total: t1(3600s) + t2(1800s) = 5400s = 1.5h
      const tasks = [
        {
          id: 't1',
          workspaceId: 'ws-syn',
          taskKey: 'SYN-1',
          taskNumber: 1,
          title: 'On-time Task with Overlapping Timers',
          statusId: 'st-done',
          status: { id: 'st-done', name: 'Done', category: 'DONE', color: '#10b981' },
          priority: 'HIGH',
          projectId: 'p1',
          project: { id: 'p1', name: 'Alpha', identifierPrefix: 'SYN', status: 'ACTIVE' },
          departmentId: 'd1',
          department: { id: 'd1', name: 'Core', code: 'CORE' },
          departments: [],
          assignments: [{ userId: 'u1', user: { id: 'u1', displayName: 'Doe, Jane' } }],
          labels: [],
          checklists: [{ items: [{ id: 'c1', isCompleted: true }, { id: 'c2', isCompleted: false }] }],
          customValues: [],
          timeEntries: [
            {
              id: 'te1',
              taskId: 't1',
              userId: 'u1',
              entryType: 'TIMER',
              approvalStatus: 'APPROVED',
              isBillable: true,
              startedAt: new Date('2026-06-14T09:00:00Z'),
              endedAt: new Date('2026-06-14T10:00:00Z'),
              durationSeconds: 3600,
            },
            {
              id: 'te2',
              taskId: 't1',
              userId: 'u1',
              entryType: 'AUTO',
              approvalStatus: 'APPROVED',
              isBillable: false,
              // Completely inside te1 [09:00..10:00) -> MUST NOT double count!
              startedAt: new Date('2026-06-14T09:15:00Z'),
              endedAt: new Date('2026-06-14T09:45:00Z'),
              durationSeconds: 1800,
            },
            {
              id: 'te3',
              taskId: 't1',
              userId: 'u1',
              entryType: 'TIMER',
              approvalStatus: 'APPROVED',
              isBillable: true,
              startedAt: new Date('2026-06-14T11:00:00Z'),
              endedAt: null, // Still running -> MUST BE EXCLUDED!
              durationSeconds: 900,
            },
            {
              id: 'te4',
              taskId: 't1',
              userId: 'u1',
              entryType: 'MANUAL',
              approvalStatus: 'REJECTED', // Rejected -> MUST BE EXCLUDED!
              isBillable: false,
              startedAt: new Date('2026-06-14T12:00:00Z'),
              endedAt: new Date('2026-06-14T12:15:00Z'),
              durationSeconds: 900,
            },
          ],
          approvalRequests: [],
          approvalStatus: 'NONE',
          dueDate: tDueFuture,
          completedAt: new Date('2026-06-14T10:00:00Z'),
          createdAt: new Date('2026-06-12T08:00:00Z'),
        },
        {
          id: 't2',
          workspaceId: 'ws-syn',
          taskKey: 'SYN-2',
          taskNumber: 2,
          title: 'Completed Without Due Date',
          statusId: 'st-done',
          status: { id: 'st-done', name: 'Done', category: 'DONE', color: '#10b981' },
          priority: 'MEDIUM',
          projectId: 'p1',
          project: { id: 'p1', name: 'Alpha', identifierPrefix: 'SYN', status: 'ACTIVE' },
          departmentId: 'd1',
          department: { id: 'd1', name: 'Core', code: 'CORE' },
          departments: [],
          assignments: [{ userId: 'u2', user: { id: 'u2', displayName: 'Smith, Bob' } }],
          labels: [],
          checklists: [],
          customValues: [],
          timeEntries: [
            {
              id: 'te5',
              taskId: 't2',
              userId: 'u2',
              entryType: 'MANUAL',
              approvalStatus: 'APPROVED',
              isBillable: false,
              startedAt: new Date('2026-06-13T10:00:00Z'),
              endedAt: new Date('2026-06-13T10:30:00Z'),
              durationSeconds: 1800,
            },
          ],
          approvalRequests: [],
          approvalStatus: 'NONE',
          dueDate: null,
          completedAt: new Date('2026-06-13T12:00:00Z'),
          createdAt: new Date('2026-06-11T08:00:00Z'),
        },
        {
          id: 't3',
          workspaceId: 'ws-syn',
          taskKey: 'SYN-3',
          taskNumber: 3,
          title: 'Cancelled Scope Task',
          statusId: 'st-cancel',
          status: { id: 'st-cancel', name: 'Cancelled', category: 'CANCELLED', color: '#94a3b8' },
          priority: 'LOW',
          projectId: 'p1',
          project: { id: 'p1', name: 'Alpha', identifierPrefix: 'SYN', status: 'ACTIVE' },
          departmentId: 'd1',
          department: { id: 'd1', name: 'Core', code: 'CORE' },
          departments: [],
          assignments: [{ userId: 'u1', user: { id: 'u1', displayName: 'Doe, Jane' } }],
          labels: [],
          checklists: [],
          customValues: [],
          timeEntries: [],
          approvalRequests: [],
          approvalStatus: 'NONE',
          dueDate: tDuePast, // Cancelled past due is NOT overdue!
          completedAt: null,
          createdAt: new Date('2026-06-10T08:00:00Z'),
        },
        {
          id: 't4',
          workspaceId: 'ws-syn',
          taskKey: 'SYN-4',
          taskNumber: 4,
          title: 'Multi-Assignee Overdue Task',
          statusId: 'st-open',
          status: { id: 'st-open', name: 'Open', category: 'NOT_STARTED', color: '#64748b' },
          priority: 'URGENT',
          projectId: 'p1',
          project: { id: 'p1', name: 'Alpha', identifierPrefix: 'SYN', status: 'ACTIVE' },
          departmentId: 'd1',
          department: { id: 'd1', name: 'Core', code: 'CORE' },
          departments: [],
          assignments: [
            { userId: 'u1', user: { id: 'u1', displayName: 'Doe, Jane' } },
            { userId: 'u2', user: { id: 'u2', displayName: 'Smith, Bob' } },
          ],
          labels: [],
          checklists: [],
          customValues: [],
          timeEntries: [],
          approvalRequests: [],
          approvalStatus: 'NONE',
          dueDate: tDuePast,
          completedAt: null,
          createdAt: new Date('2026-06-05T08:00:00Z'),
        },
      ];

      const mockPrisma: any = {
        workspace: { findUnique: jest.fn().mockResolvedValue({ id: 'ws-syn', name: 'Synth', timezone: 'UTC', ownerId: 'u-owner' }) },
        user: { findUnique: jest.fn().mockResolvedValue({ id: 'u-owner', displayName: 'Owner', accountType: 'INTERNAL' }) },
        workspaceMembership: { findMany: jest.fn().mockResolvedValue([]) },
        departmentMember: { findMany: jest.fn().mockResolvedValue([]) },
        projectMember: { findMany: jest.fn().mockResolvedValue([]) },
        department: { findMany: jest.fn().mockResolvedValue([]) },
        project: { findMany: jest.fn().mockResolvedValue([]) },
        taskStatus: { findMany: jest.fn().mockResolvedValue([]) },
        label: { findMany: jest.fn().mockResolvedValue([]) },
        customField: { findMany: jest.fn().mockResolvedValue([]) },
        task: { findMany: jest.fn().mockResolvedValue(tasks) },
        timeEntry: {
          findMany: jest.fn().mockImplementation(async ({ where }: any) => {
            const all = tasks.flatMap((t) =>
              t.timeEntries.map((te) => ({
                ...te,
                user: { id: te.userId, displayName: te.userId === 'u1' ? 'Doe, Jane' : 'Smith, Bob' },
                task: { id: t.id, taskKey: t.taskKey, title: t.title, estimatedMinutes: 60, project: t.project, department: t.department },
              })),
            );
            // Respect Prisma query filters as real Postgres would
            return all.filter((e) => {
              if (where?.endedAt?.not === null && e.endedAt === null) return false;
              if (where?.approvalStatus?.not && e.approvalStatus === where.approvalStatus.not) return false;
              return true;
            });
          }),
        },
        approvalDecision: { findMany: jest.fn().mockResolvedValue([]) },
        approvalRequest: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
        checklistItem: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const authz: any = {
        can: jest.fn().mockResolvedValue(true),
        getEffectiveScope: jest.fn().mockResolvedValue(PermissionScope.ALL),
      };
      return { engine: new ReportQueryEngineService(mockPrisma, authz), mockPrisma };
    }

    it('excludes CANCELLED from completionRatePct denominator, deduplicates overlapping timers, and preserves commas in employee group names', async () => {
      const { engine } = buildEngineWithDataset();
      const rep = await engine.getTaskReport('ws-syn', 'u-owner', {
        datePreset: 'ALL_TIME',
        groupBy: 'employee',
      });

      expect(rep.summary.totalTasks).toBe(4);
      expect(rep.summary.cancelledTasks).toBe(1);
      expect(rep.summary.completedTasks).toBe(2);
      expect(rep.summary.completionRatePct).toBe(66.7); // 2 done / 3 eligible (NOT 2/4 = 50%!)
      expect(rep.summary.onTimeCompletionPct).toBe(100);
      expect(rep.summary.delayedCompletionPct).toBe(0);
      expect(rep.summary.overdueTasks).toBe(1);
      expect(rep.summary.checklistCompletionPct).toBe(50);

      // Comma in displayName ("Doe, Jane", "Smith, Bob") must NOT split into 4 broken strings!
      expect(rep.groups.map((g: any) => g.label).sort()).toEqual(['Doe, Jane', 'Smith, Bob']);
      const jane = rep.groups.find((g: any) => g.label === 'Doe, Jane')!;
      const bob = rep.groups.find((g: any) => g.label === 'Smith, Bob')!;
      expect(jane.totalTasks).toBe(3); // t1, t3, t4
      expect(jane.completionPct).toBe(50); // 1 DONE / 2 eligible (t3 CANCELLED excluded!)
      expect(jane.loggedMinutes).toBe(60); // 3600s deduplicated!
      expect(bob.totalTasks).toBe(2); // t2, t4
      expect(bob.loggedMinutes).toBe(30); // 1800s MANUAL

      // Time log report excludes running + REJECTED and deduplicates overlap
      const timeRep = await engine.getTimeLogAnalyticsReport('ws-syn', 'u-owner', { datePreset: 'ALL_TIME' });
      expect(timeRep.summary.totalRecordedHours).toBe(1.5); // (3600 + 1800) / 3600 = 1.5h!
      expect(sumTime([
        {
          userId: 'u1',
          startedAt: new Date('2026-06-14T09:00:00Z'),
          endedAt: new Date('2026-06-14T10:00:00Z'),
          durationSeconds: 3600,
          entryType: 'TIMER',
          isBillable: true,
          approvalStatus: 'APPROVED',
        },
        {
          userId: 'u1',
          startedAt: new Date('2026-06-14T09:15:00Z'),
          endedAt: new Date('2026-06-14T09:45:00Z'),
          durationSeconds: 1800,
          entryType: 'AUTO',
          isBillable: false,
          approvalStatus: 'APPROVED',
        },
      ]).total).toBe(3600);
    });

    it('returns null (never fabricated 100% or 0%) when metric denominator is zero', async () => {
      const { engine, mockPrisma } = buildEngineWithDataset();
      // Completed task with NO dueDate only => completedWithDue.length === 0!
      mockPrisma.task.findMany.mockResolvedValue([
        {
          id: 't-nodue',
          title: 'Done No Due',
          status: { name: 'Done', category: 'DONE', color: '#10b981' },
          priority: 'NONE',
          assignments: [],
          checklists: [],
          timeEntries: [],
          approvalRequests: [],
          dueDate: null,
          completedAt: new Date('2026-06-14T10:00:00Z'),
          createdAt: new Date('2026-06-14T09:00:00Z'),
        },
      ]);
      const rep = await engine.getTaskReport('ws-syn', 'u-owner', { datePreset: 'ALL_TIME' });
      expect(rep.summary.onTimeCompletionPct).toBeNull();
      expect(rep.summary.delayedCompletionPct).toBeNull();
      expect(rep.summary.checklistCompletionPct).toBeNull();
      expect(rep.summary.completionRatePct).toBe(100);

      // Empty dataset => completionRatePct = null, avgCompletionDurationHours = null
      mockPrisma.task.findMany.mockResolvedValue([]);
      const emptyRep = await engine.getTaskReport('ws-syn', 'u-owner', { datePreset: 'ALL_TIME' });
      expect(emptyRep.summary.completionRatePct).toBeNull();
      expect(emptyRep.summary.onTimeCompletionPct).toBeNull();
      expect(emptyRep.summary.avgCompletionDurationHours).toBeNull();
    });

    it('includes nested child & grandchild departments cleanly in ReportInsightsService.isBelow', () => {
      const insights: any = new ReportInsightsService({} as any, {} as any, {} as any, {} as any);
      const map = new Map<string, any>([
        ['root', { id: 'root', label: 'Engineering', values: { parentId: null } }],
        ['child', { id: 'child', label: 'Backend', values: { parentId: 'root' } }],
        ['grand', { id: 'grand', label: 'API Platform', values: { parentId: 'child' } }],
        ['other', { id: 'other', label: 'Sales', values: { parentId: null } }],
      ]);
      expect(insights.isBelow(map.get('child'), map, ['root'], true)).toBe(true);
      expect(insights.isBelow(map.get('grand'), map, ['root'], true)).toBe(true);
      expect(insights.isBelow(map.get('other'), map, ['root'], true)).toBe(false);
      expect(insights.isBelow(map.get('child'), map, ['root'], false)).toBe(false);
    });
  });

  describe('Phase 08 — All 15 Date Presets, Half-Open Intervals, DST 23h/25h & Leap Years', () => {
    const engine = new ReportQueryEngineService({} as any, {} as any);

    it('supports all 15 canonical presets with aligned Report Center & Legacy bounds in Asia/Kolkata & UTC', () => {
      for (const preset of REPORT_DATE_PRESETS) {
        const w = engine.resolveDateWindow(
          {
            datePreset: preset,
            ...(preset === 'CUSTOM' ? { startDate: '2026-06-01', endDate: '2026-06-15' } : {}),
          },
          'Asia/Kolkata',
          1,
          fixedNow,
        );
        if (preset === 'ALL' || preset === 'ALL_TIME') {
          expect(w.startDate).toBeNull();
          expect(w.endDate).toBeNull();
        } else {
          expect(w.startDate).toBeInstanceOf(Date);
          expect(w.endDate).toBeInstanceOf(Date);
          expect(w.endDate!.getTime()).toBeGreaterThan(w.startDate!.getTime());
        }
      }

      // Cross-check every Report Center preset matches Legacy resolveDateWindow bounds verbatim!
      const centerPresets = [
        'TODAY',
        'YESTERDAY',
        'LAST_7_DAYS',
        'LAST_14_DAYS',
        'LAST_30_DAYS',
        'THIS_WEEK',
        'LAST_WEEK',
        'THIS_MONTH',
        'LAST_MONTH',
        'THIS_QUARTER',
        'LAST_QUARTER',
        'THIS_YEAR',
        'LAST_YEAR',
      ] as const;
      for (const tz of ['Asia/Kolkata', 'UTC', 'America/New_York', 'Europe/London']) {
        for (const p of centerPresets) {
          const cfg = parseReportConfig({ reportType: 'TASK', period: { preset: p } });
          const cRes = resolvePeriod(cfg.period, tz, 1, fixedNow);
          const lRes = engine.resolveDateWindow({ datePreset: p }, tz, 1, fixedNow);
          expect(lRes.startDate?.toISOString()).toBe(cRes.start?.toISOString());
          expect(lRes.endDate?.toISOString()).toBe(cRes.end?.toISOString());
        }
      }
    });

    it('handles DST spring-forward (23h day) & fall-back (25h day) in New York & London + leap years', () => {
      // America/New_York Spring-Forward: 2026-03-08 (EST -5 -> EDT -4) => 23h local day!
      const nySpring = engine.resolveDateWindow(
        { datePreset: 'TODAY' },
        'America/New_York',
        1,
        new Date('2026-03-08T15:00:00Z'),
      );
      expect(nySpring.endDate!.getTime() - nySpring.startDate!.getTime()).toBe(23 * 3600_000);

      // America/New_York Fall-Back: 2026-11-01 (EDT -4 -> EST -5) => 25h local day!
      const nyFall = engine.resolveDateWindow(
        { datePreset: 'TODAY' },
        'America/New_York',
        1,
        new Date('2026-11-01T15:00:00Z'),
      );
      expect(nyFall.endDate!.getTime() - nyFall.startDate!.getTime()).toBe(25 * 3600_000);

      // Europe/London Spring-Forward: 2026-03-29 (23h) & Fall-Back: 2026-10-25 (25h)
      const lonSpring = engine.resolveDateWindow(
        { datePreset: 'TODAY' },
        'Europe/London',
        1,
        new Date('2026-03-29T12:00:00Z'),
      );
      expect(lonSpring.endDate!.getTime() - lonSpring.startDate!.getTime()).toBe(23 * 3600_000);
      const lonFall = engine.resolveDateWindow(
        { datePreset: 'TODAY' },
        'Europe/London',
        1,
        new Date('2026-10-25T12:00:00Z'),
      );
      expect(lonFall.endDate!.getTime() - lonFall.startDate!.getTime()).toBe(25 * 3600_000);

      // Leap year Feb 2024 vs non-leap invalid 2025-02-29
      const leapMonth = engine.resolveDateWindow(
        { datePreset: 'THIS_MONTH' },
        'Asia/Kolkata',
        1,
        new Date('2024-02-29T10:00:00Z'),
      );
      expect(leapMonth.startDate?.toISOString()).toBe('2024-01-31T18:30:00.000Z');
      expect(leapMonth.endDate?.toISOString()).toBe('2024-02-29T18:30:00.000Z');

      expect(() =>
        engine.resolveDateWindow({ datePreset: 'CUSTOM', startDate: '2025-02-29', endDate: '2025-03-01' }),
      ).toThrow(BadRequestException);
      expect(() =>
        engine.resolveDateWindow({ datePreset: 'CUSTOM', startDate: '2026-06-20', endDate: '2026-06-10' }),
      ).toThrow(BadRequestException);
      expect(() => engine.resolveDateWindow({ datePreset: 'CUSTOM' })).toThrow(BadRequestException);
    });
  });

  describe('Phase 09 — Scheduled Report Scoping (REPORT-003), Format Permissions (REPORT-008) & Scope Intersections', () => {
    it('REPORT-003: delivers per-recipient scoped scheduled reports and blocks unauthorized/external targets without deleting userId', async () => {
      const mockPrisma: any = {
        reportSchedule: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'sch-sec',
            reportId: 'rep-1',
            workspaceId: 'ws-1',
            createdById: 'u-owner',
            name: 'Multi-Recipient Security Schedule',
            frequency: 'WEEKLY',
            hour: 9,
            minute: 0,
            dayOfWeek: 1,
            recipients: JSON.stringify(['u-owner', 'u-member', 'u-denied', 'outsider@evil.test']),
            channels: JSON.stringify(['IN_APP']),
            format: 'PDF',
            filterConfig: null,
            report: { id: 'rep-1', name: 'Org Tasks', category: 'TASK', reportType: 'TASK' },
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        reportDefinition: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'rep-1',
            workspaceId: 'ws-1',
            ownerId: 'u-owner',
            name: 'Org Tasks',
            category: 'TASK',
            reportType: 'TASK',
            visibility: 'WORKSPACE',
            queryConfig: '{}',
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        reportRun: { create: jest.fn().mockResolvedValue({ id: 'run-x' }) },
        reportExport: { create: jest.fn().mockResolvedValue({ id: 'exp-x' }) },
        reportScheduleDelivery: {
          create: jest.fn().mockImplementation(async ({ data }) => data),
        },
        workspace: { findUnique: jest.fn().mockResolvedValue({ id: 'ws-1', name: 'Acme', timezone: 'UTC', ownerId: 'u-owner' }) },
        user: {
          findUnique: jest.fn().mockImplementation(async ({ where }: any) => ({
            id: where.id,
            displayName: where.id,
            accountType: 'INTERNAL',
          })),
        },
        workspaceMembership: {
          findMany: jest.fn().mockResolvedValue([
            { userId: 'u-owner', user: { id: 'u-owner', displayName: 'Owner', email: 'o@acme.com' } },
            { userId: 'u-member', user: { id: 'u-member', displayName: 'Member', email: 'm@acme.com' } },
            { userId: 'u-denied', user: { id: 'u-denied', displayName: 'Denied', email: 'd@acme.com' } },
          ]),
        },
        departmentMember: { findMany: jest.fn().mockResolvedValue([]) },
        projectMember: { findMany: jest.fn().mockResolvedValue([]) },
        task: {
          findMany: jest.fn().mockImplementation(async ({ where }: any) => {
            const ownerTask = {
              id: 't-owner',
              taskKey: 'OWN-1',
              title: 'Executive Strategy',
              status: { name: 'Open', category: 'NOT_STARTED' },
              priority: 'HIGH',
              assignments: [{ userId: 'u-owner', user: { id: 'u-owner', displayName: 'Owner' } }],
              checklists: [],
              timeEntries: [],
              createdAt: new Date(),
            };
            const memberTask = {
              id: 't-mem',
              taskKey: 'MEM-1',
              title: 'Member Task',
              status: { name: 'Open', category: 'NOT_STARTED' },
              priority: 'MEDIUM',
              assignments: [{ userId: 'u-member', user: { id: 'u-member', displayName: 'Member' } }],
              checklists: [],
              timeEntries: [],
              createdAt: new Date(),
            };
            const raw = JSON.stringify(where);
            if (raw.includes('u-member') && !raw.includes('u-owner')) return [memberTask];
            return [ownerTask, memberTask];
          }),
        },
        timeEntry: { findMany: jest.fn().mockResolvedValue([]) },
        approvalRequest: { findMany: jest.fn().mockResolvedValue([]) },
      };

      const authz: any = {
        can: jest.fn().mockImplementation(async (uid: string) => uid !== 'u-denied'),
        getEffectiveScope: jest.fn().mockImplementation(async (uid: string) =>
          uid === 'u-owner' ? PermissionScope.ALL : uid === 'u-member' ? PermissionScope.OWN : PermissionScope.NO_ACCESS,
        ),
      };
      const notifs: any[] = [];
      const notifications: any = {
        createNotification: jest.fn().mockImplementation(async (p: any) => {
          notifs.push(p);
          return { id: `n-${notifs.length}` };
        }),
      };

      const svc = new ReportsService(
        mockPrisma,
        { logEvent: jest.fn() } as any,
        authz,
        undefined,
        undefined,
        notifications,
      );

      const res = await svc.runScheduleNow('ws-1', 'sch-sec', 'u-owner');
      expect(res.status).toBe('PARTIAL');

      // Unauthorized user & external recipient MUST fail cleanly without notifications
      expect(res.deliveries.find((d: any) => d.recipientUserId === 'u-denied')?.status).toBe('FAILED');
      expect(res.deliveries.find((d: any) => d.recipientLabel === 'outsider@evil.test')?.status).toBe('FAILED');
      expect(notifs).toHaveLength(2);

      const ownerNotif = notifs.find((n) => n.recipientUserId === 'u-owner');
      const memberNotif = notifs.find((n) => n.recipientUserId === 'u-member');
      expect(ownerNotif.body).toContain('2 rows');
      expect(memberNotif.body).toContain('1 rows'); // Scoped strictly to u-member's 1 task!

      // Member CANNOT collect Owner's download token, and Owner CANNOT collect Member's token!
      const ownerToken = String(ownerNotif.metadata.downloadUrl).match(/exports\/([^/]+)\/download/)![1];
      const memberToken = String(memberNotif.metadata.downloadUrl).match(/exports\/([^/]+)\/download/)![1];
      await expect(svc.getExportDownload(ownerToken, 'ws-1', 'u-member')).rejects.toThrow(NotFoundException);
      await expect(svc.getExportDownload(memberToken, 'ws-1', 'u-owner')).rejects.toThrow(NotFoundException);
      await expect(svc.getExportDownload(ownerToken, 'ws-2', 'u-owner')).rejects.toThrow(ForbiddenException);
      expect((await svc.getExportDownload(memberToken, 'ws-1', 'u-member')).fileName).toContain('.pdf');
    });

    it('REPORT-008: denies PDF/XLSX export when actor only holds TASK_EXPORT + REPORTS_EXPORT_CSV', async () => {
      const authz: any = {
        can: jest.fn().mockImplementation(async (_uid: string, perm: PermissionKey) =>
          perm === PermissionKey.REPORT_READ ||
          perm === PermissionKey.REPORTS_EXPORT_CSV ||
          perm === PermissionKey.TASK_EXPORT ||
          perm === PermissionKey.REPORT_MANAGE,
        ),
        getEffectiveScope: jest.fn().mockResolvedValue(PermissionScope.ALL),
      };
      const svc = new ReportsService({} as any, { logEvent: jest.fn() } as any, authz);
      await expect(
        svc.exportReport('ws-1', 'std-task-summary', 'u-csv-only', {
          format: ReportExportFormat.PDF,
        }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        svc.exportReport('ws-1', 'std-task-summary', 'u-csv-only', {
          format: ReportExportFormat.XLSX,
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('blocks scoped employee from overriding employeeIds/departmentIds in legacy analytics queries', async () => {
      const capturedQueries: any[] = [];
      const mockPrisma: any = {
        workspace: { findUnique: jest.fn().mockResolvedValue({ id: 'ws-1', name: 'W', timezone: 'UTC', ownerId: 'u-owner' }) },
        user: { findUnique: jest.fn().mockResolvedValue({ id: 'u-emp1', accountType: 'INTERNAL' }) },
        departmentMember: { findMany: jest.fn().mockResolvedValue([]) },
        projectMember: { findMany: jest.fn().mockResolvedValue([]) },
        timeEntry: {
          findMany: jest.fn().mockImplementation(async ({ where }: any) => {
            capturedQueries.push(where);
            return [];
          }),
        },
        workspaceMembership: {
          findMany: jest.fn().mockImplementation(async ({ where }: any) => {
            capturedQueries.push(where);
            return [];
          }),
        },
        task: { findMany: jest.fn().mockResolvedValue([]) },
        approvalDecision: { findMany: jest.fn().mockResolvedValue([]) },
        approvalRequest: { findMany: jest.fn().mockResolvedValue([]) },
        checklistItem: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const authz: any = {
        can: jest.fn().mockResolvedValue(true),
        getEffectiveScope: jest.fn().mockResolvedValue(PermissionScope.OWN),
      };
      const engine = new ReportQueryEngineService(mockPrisma, authz);

      await engine.getTimeLogAnalyticsReport('ws-1', 'u-emp1', { employeeIds: ['u-ceo'], datePreset: 'ALL_TIME' });
      const teWhere = capturedQueries[0];
      // Must preserve actor's OWN userId constraint inside AND, never overwritten by ['u-ceo']!
      expect(JSON.stringify(teWhere.AND)).toContain('u-emp1');
      expect(JSON.stringify(teWhere.userId || '')).not.toContain('u-ceo');

      capturedQueries.length = 0;
      await engine.getEmployeePerformance('ws-1', 'u-emp1', { employeeIds: ['u-ceo'], datePreset: 'ALL_TIME' });
      // Intersection of ['u-emp1'] and ['u-ceo'] must yield empty userId list!
      expect(capturedQueries[0].userId).toEqual({ in: [] });
    });

    it('neutralises leading-whitespace, newline, and full-width formula payloads in legacy spreadsheet helper', () => {
      expect(sanitizeSpreadsheetCell(' =SUM(1,2)')).toBe("' =SUM(1,2)");
      expect(sanitizeSpreadsheetCell('\t+CMD')).toBe("'\t+CMD");
      expect(sanitizeSpreadsheetCell('＝1+2')).toBe("'＝1+2");
      expect(sanitizeSpreadsheetCell('  benign text  ')).toBe('benign text');
      expect(sanitizeSpreadsheetCell(42)).toBe(42);
      expect(sanitizeSpreadsheetCell(null)).toBe('');
    });
  });
});
