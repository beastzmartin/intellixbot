import { BadRequestException } from '@nestjs/common';
import {
  buildConditionalApprovalDefinition,
  buildIcsCalendar,
  calculateAvailableBalance,
  calculateExpectedAccrualYtd,
  calculateLeaveBreakdown,
  calculateProratedQuota,
  evaluateShiftTiming,
  formatDateKeyInTz,
  localDateTimeInTzToUtc,
  matchLeavePolicy,
} from '../../src/modules/hrms/domain/workforce-calculator';
import { HrmsLeaveService } from '../../src/modules/hrms/services/hrms-leave.service';
import { HrmsShiftsHolidaysService } from '../../src/modules/hrms/services/hrms-shifts-holidays.service';
import { PermissionScope } from '../../src/modules/rbac/constants/permissions.constant';

describe('HRMS Workforce Management Suite (Part 02)', () => {
  describe('Timezone-aware Date, Sandwich, Half-day, Hourly & Blackout Calculations', () => {
    it('formats date keys accurately across IANA timezones', () => {
      const utcMidnight = new Date('2026-06-15T01:30:00.000Z');
      expect(formatDateKeyInTz(utcMidnight, 'Asia/Kolkata')).toBe('2026-06-15');
      expect(formatDateKeyInTz(utcMidnight, 'America/New_York')).toBe('2026-06-14');
      const localUtc = localDateTimeInTzToUtc('2026-06-15', '09:00', 'Asia/Kolkata');
      expect(localUtc.toISOString()).toBe('2026-06-15T03:30:00.000Z');
    });

    it('excludes weekly offs & holidays by default, and activates sandwich rule when enabled', () => {
      // 2026-06-12 is Friday, 13 Sat, 14 Sun, 15 Mon (15th is holiday, 16th Tue is working day)
      const params = {
        startDateKey: '2026-06-12',
        endDateKey: '2026-06-16',
        durationMode: 'FULL_DAY',
        holidayKeys: new Set(['2026-06-15']),
        weeklyOffDays: new Set([6, 7]),
      };

      const standard = calculateLeaveBreakdown({ ...params, sandwichRuleEnabled: false });
      expect(standard.valid).toBe(true);
      expect(standard.workingDaysCount).toBe(2); // Fri + Tue
      expect(standard.holidayDaysCount).toBe(1);
      expect(standard.weeklyOffDaysCount).toBe(2);
      expect(standard.sandwichDaysCount).toBe(0);
      expect(standard.totalDays).toBe(2);

      const sandwiched = calculateLeaveBreakdown({ ...params, sandwichRuleEnabled: true });
      expect(sandwiched.valid).toBe(true);
      expect(sandwiched.sandwichDaysCount).toBe(3); // Sat + Sun + Mon holiday between Fri and Tue
      expect(sandwiched.totalDays).toBe(5);
    });

    it('calculates half-day and hourly leave breakdowns and blocks invalid multi-day half-days', () => {
      const halfOk = calculateLeaveBreakdown({
        startDateKey: '2026-06-16',
        endDateKey: '2026-06-16',
        durationMode: 'HALF_DAY',
        halfDaySlot: 'FIRST_HALF',
        holidayKeys: new Set(),
        weeklyOffDays: new Set([6, 7]),
      });
      expect(halfOk.valid).toBe(true);
      expect(halfOk.totalDays).toBe(0.5);

      const halfMultiFail = calculateLeaveBreakdown({
        startDateKey: '2026-06-16',
        endDateKey: '2026-06-17',
        durationMode: 'HALF_DAY',
        holidayKeys: new Set(),
        weeklyOffDays: new Set([6, 7]),
      });
      expect(halfMultiFail.valid).toBe(false);

      const hourly = calculateLeaveBreakdown({
        startDateKey: '2026-06-16',
        endDateKey: '2026-06-16',
        durationMode: 'HOURLY',
        startTime: '10:00',
        endTime: '12:00',
        dailyWorkHours: 8,
        holidayKeys: new Set(),
        weeklyOffDays: new Set([6, 7]),
      });
      expect(hourly.valid).toBe(true);
      expect(hourly.totalHours).toBe(2);
      expect(hourly.totalDays).toBe(0.25);
    });

    it('blocks hard blackout dates and flags override blackouts', () => {
      const blocked = calculateLeaveBreakdown({
        startDateKey: '2026-12-28',
        endDateKey: '2026-12-30',
        durationMode: 'FULL_DAY',
        holidayKeys: new Set(),
        weeklyOffDays: new Set([6, 7]),
        blackoutRanges: [
          { id: 'b1', name: 'Year-End Freeze', startKey: '2026-12-25', endKey: '2026-12-31', enforcement: 'BLOCK' },
        ],
      });
      expect(blocked.valid).toBe(false);
      expect(blocked.errors[0]).toContain('Year-End Freeze');
    });
  });

  describe('Leave Policy Precedence, Proration, Accruals & Conditional Approval Chains', () => {
    it('picks highest-specificity leave policy (EMPLOYEE > SENIORITY > DEPARTMENT > WORKSPACE)', () => {
      const base = {
        leaveTypeId: 'lt-1',
        accrualFrequency: 'MONTHLY',
        accrualDayOfMonth: 1,
        prorateOnJoin: true,
        probationAllowed: true,
        probationWaitDays: 0,
        carryForwardEnabled: true,
        maxCarryForwardDays: 5,
        encashmentEnabled: false,
        maxEncashmentDays: 0,
        noticeDaysRequired: 0,
        allowCancellation: true,
        allowExtension: true,
        isActive: true,
      };
      const matched = matchLeavePolicy(
        [
          { ...base, id: 'p-ws', name: 'Workspace Default', scopeType: 'WORKSPACE', priority: 100, annualQuotaDays: 12 },
          { ...base, id: 'p-dept', name: 'Eng Dept', scopeType: 'DEPARTMENT', departmentId: 'd-eng', priority: 50, annualQuotaDays: 18 },
          { ...base, id: 'p-emp', name: 'Emp Override', scopeType: 'EMPLOYEE', employeeId: 'e-1', priority: 100, annualQuotaDays: 24 },
        ],
        { id: 'e-1', departmentId: 'd-eng', joiningDate: new Date('2024-01-01') },
        'lt-1',
      );
      expect(matched?.id).toBe('p-emp');
      expect(matched?.annualQuotaDays).toBe(24);
    });

    it('computes prorated quotas and monthly YTD accrual accurately', () => {
      expect(
        calculateProratedQuota({
          annualQuotaDays: 12,
          joinDate: new Date('2026-07-01T00:00:00Z'),
          year: 2026,
          prorateOnJoin: true,
        }),
      ).toBe(6);

      expect(
        calculateExpectedAccrualYtd({
          annualQuotaDays: 12,
          accrualFrequency: 'MONTHLY',
          monthIndex1To12: 9,
          joinDate: new Date('2026-07-01T00:00:00Z'),
          year: 2026,
          prorateOnJoin: true,
        }),
      ).toBe(3);

      expect(
        calculateAvailableBalance({
          allocated: 0,
          accrued: 10,
          carriedForward: 4,
          adjusted: 1,
          encashed: 2,
          used: 3,
          pending: 1.5,
          expired: 0.5,
        }),
      ).toBe(8);
    });

    it('builds conditional multi-level approval chains based on duration and leave type', () => {
      const def = buildConditionalApprovalDefinition({
        leaveTypeCode: 'EARNED',
        totalDays: 6,
        entityType: 'HRMS_LEAVE',
        entityId: 'leave-1',
        chainConfig: {
          defaultChain: ['REPORTING_MANAGER', 'HR_MANAGER'],
          conditionalRules: [
            {
              name: 'Long Earned Leave',
              minDays: 5,
              leaveTypes: ['EARNED'],
              levels: [
                { name: 'Manager', approverType: 'REPORTING_MANAGER', deadlineHours: 24 },
                { name: 'Department Head', approverType: 'DEPARTMENT_HEAD', deadlineHours: 48 },
                { name: 'HR Admin', approverType: 'HR_ADMIN', deadlineHours: 48 },
              ],
            },
          ],
        },
      });
      expect(def.levels).toHaveLength(3);
      expect(def.levels[0].approvers[0].type).toBe('REPORTING_MANAGER');
      expect(def.levels[1].approvers[0].type).toBe('DEPARTMENT_HEAD');
      expect(def.levels[2].approvers[0].type).toBe('ROLE');
    });
  });

  describe('Overnight, Flexible & Split Shift Evaluation + ICS Feed', () => {
    it('evaluates overnight shift late arrival and overtime minutes in branch timezone', () => {
      // Shift 22:00 to 06:00 UTC next day, 30 min break, 15 min grace
      const checkIn = new Date('2026-06-15T22:25:00.000Z'); // 25m after 22:00 -> 10m late beyond grace
      const checkOut = new Date('2026-06-16T07:30:00.000Z'); // 545m elapsed - 30m break = 515m work -> 35m OT over 480
      const res = evaluateShiftTiming(
        {
          shiftType: 'OVERNIGHT',
          startTime: '22:00',
          endTime: '06:00',
          isOvernight: true,
          breakMinutes: 30,
          graceMinutes: 15,
          minWorkMinutes: 480,
          overtimeThresholdMinutes: 480,
          timeZone: 'UTC',
        },
        '2026-06-15',
        checkIn,
        checkOut,
      );
      expect(res.status).toBe('LATE');
      expect(res.lateMinutes).toBe(10);
      expect(res.overtimeMinutes).toBe(35);
    });

    it('respects flexible shift entry window without false late penalties', () => {
      const res = evaluateShiftTiming(
        {
          shiftType: 'FLEXIBLE',
          startTime: '08:00',
          endTime: '19:00',
          flexibleWindowStart: '08:00',
          flexibleWindowEnd: '11:00',
          breakMinutes: 60,
          graceMinutes: 0,
          minWorkMinutes: 480,
          overtimeThresholdMinutes: 480,
          timeZone: 'UTC',
        },
        '2026-06-15',
        new Date('2026-06-15T10:45:00.000Z'),
        new Date('2026-06-15T19:45:00.000Z'),
      );
      expect(res.status).toBe('PRESENT');
      expect(res.lateMinutes).toBe(0);
    });

    it('generates valid RFC 5545 ICS calendar feed', () => {
      const ics = buildIcsCalendar('HRMS Leaves', [
        { uid: 'l-1', title: 'Ada — Casual Leave', startDateKey: '2026-06-15', endDateKeyExclusive: '2026-06-17' },
      ]);
      expect(ics).toContain('BEGIN:VCALENDAR');
      expect(ics).toContain('SUMMARY:Ada — Casual Leave');
      expect(ics).toContain('DTSTART;VALUE=DATE:20260615');
    });
  });

  describe('Leave Service & Attendance Sync Policy Enforcement', () => {
    it('blocks probation leave when policy disables probation eligibility', async () => {
      const prisma: any = {
        hrmsLeaveType: {
          count: jest.fn().mockResolvedValue(1),
          findFirst: jest.fn().mockResolvedValue({
            id: 'lt-earned',
            code: 'EARNED',
            name: 'Earned Leave',
            allowHalfDay: true,
            allowHourly: false,
            requiresDocument: false,
          }),
        },
        employee: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'emp-1',
            userId: 'u-1',
            status: 'PROBATION',
            branchId: null,
            departmentId: null,
            designationId: null,
            employmentType: 'FULL_TIME',
            categoryId: null,
            joiningDate: new Date('2026-06-01'),
          }),
        },
        hrmsLeavePolicy: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'pol-1',
              leaveTypeId: 'lt-earned',
              scopeType: 'WORKSPACE',
              priority: 100,
              annualQuotaDays: 18,
              accrualFrequency: 'MONTHLY',
              prorateOnJoin: true,
              probationAllowed: false,
              probationWaitDays: 90,
              carryForwardEnabled: true,
              maxCarryForwardDays: 15,
              encashmentEnabled: true,
              maxEncashmentDays: 10,
              noticeDaysRequired: 0,
              allowCancellation: true,
              allowExtension: true,
              isActive: true,
            },
          ]),
        },
      };
      const access: any = {
        assertAnyAccess: jest.fn().mockResolvedValue({ scope: PermissionScope.OWN, state: { available: true } }),
      };
      const svc = new HrmsLeaveService(prisma, access, { log: jest.fn() } as any, {} as any, {} as any);
      await expect(
        svc.applyLeave('u-1', 'ws-1', {
          leaveType: 'EARNED',
          startDate: '2026-06-15',
          endDate: '2026-06-16',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects manual attendance import when Attendance module IS subscribed', async () => {
      const access: any = {
        assertAnyAccess: jest.fn().mockResolvedValue({
          scope: PermissionScope.ALL,
          state: { available: true, features: { attendanceModuleSubscribed: true } },
        }),
      };
      const svc = new HrmsShiftsHolidaysService({} as any, access, { log: jest.fn() } as any);
      await expect(
        svc.importManualAttendance('u-1', 'ws-1', {
          rows: [{ employeeId: 'e-1', date: '2026-06-15', status: 'PRESENT', workMinutes: 480 }],
        }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'ATTENDANCE_MODULE_ACTIVE' }),
      });
    });
  });
});
