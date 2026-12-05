import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import {
  D,
  amountInWords,
  buildLoanSchedule,
  calculateEsi,
  calculatePayrollItem,
  calculatePf,
  calculatePt,
  calculateRetroactiveArrears,
  calculateTds,
  computeRunVariance,
  computeSnapshotHash,
  evaluatePayrollFormula,
  maskCurrency,
  matchSalaryTemplate,
  sortComponentsByFormulaDependencies,
  toMoneyString,
  validatePayrollFormula,
  type CompensationComponentSpec,
} from '../../src/modules/hrms/domain/payroll-calculator';
import { defaultDocumentPermissions } from '../../src/modules/hrms/constants/hrms.constants';
import {
  HrmsStatutoryService,
  INDIAN_STARTER_STATUTORY_TEMPLATES,
} from '../../src/modules/hrms/services/hrms-statutory.service';
import { HrmsPayrollRunsService } from '../../src/modules/hrms/services/hrms-payroll-runs.service';
import {
  PermissionKey,
  PermissionScope,
  WORKSPACE_ROLE_PERMISSIONS,
  getDefaultRolePermissionScope,
} from '../../src/modules/rbac/constants/permissions.constant';

const starterRule = (ruleType: string) =>
  INDIAN_STARTER_STATUTORY_TEMPLATES.find((t) => t.ruleType === ruleType)!.config as any;

const baseMonthlyComponents = (): CompensationComponentSpec[] => [
  {
    code: 'BASIC',
    name: 'Basic Salary',
    componentType: 'EARNING',
    subCategory: 'BASIC',
    payNature: 'FIXED',
    calcMethod: 'FIXED_AMOUNT',
    value: 50000,
    isTaxable: true,
    isPfWageEligible: true,
    isEsiWageEligible: true,
    isPtWageEligible: true,
    isProratedOnLop: true,
    includeInCtc: true,
    includeInGross: true,
    includeInNet: true,
    showOnPayslip: true,
  },
  {
    code: 'HRA',
    name: 'House Rent Allowance',
    componentType: 'EARNING',
    subCategory: 'ALLOWANCE',
    payNature: 'FIXED',
    calcMethod: 'FORMULA',
    value: 0,
    formulaExpression: 'BASIC * 0.40',
    isTaxable: true,
    isPfWageEligible: false,
    isEsiWageEligible: true,
    isPtWageEligible: true,
    isProratedOnLop: true,
    includeInCtc: true,
    includeInGross: true,
    includeInNet: true,
    showOnPayslip: true,
  },
  {
    code: 'SPECIAL',
    name: 'Special Allowance',
    componentType: 'EARNING',
    subCategory: 'ALLOWANCE',
    payNature: 'FIXED',
    calcMethod: 'FIXED_AMOUNT',
    value: 30000,
    isTaxable: true,
    isPfWageEligible: false,
    isEsiWageEligible: true,
    isPtWageEligible: true,
    isProratedOnLop: true,
    includeInCtc: true,
    includeInGross: true,
    includeInNet: true,
    showOnPayslip: true,
  },
];

describe('HRMS Payroll & Compensation Engine (Part 03)', () => {
  describe('Restricted AST Formula Engine (Zero eval)', () => {
    it('evaluates decimal arithmetic accurately without floating-point drift', () => {
      const res = evaluatePayrollFormula('0.1 + 0.2', {});
      expect(toMoneyString(res)).toBe('0.30');

      const complex = evaluatePayrollFormula(
        'ROUND(CLAMP(IF(BASIC >= 15000, MIN(BASIC * 0.12, 1800), MAX(BASIC * 0.12, 500)), 0, 2000), 2)',
        { BASIC: 50000 },
      );
      expect(toMoneyString(complex)).toBe('1800.00');

      const floorCeil = evaluatePayrollFormula('FLOOR(10.9) + CEIL(10.1)', {});
      expect(toMoneyString(floorCeil)).toBe('21.00');
    });

    it('sorts dependent components topologically and detects circular references', () => {
      const sorted = sortComponentsByFormulaDependencies([
        { code: 'SPECIAL', formulaExpression: 'GROSS - BASIC - HRA' },
        { code: 'HRA', formulaExpression: 'BASIC * 0.4' },
        { code: 'BASIC', formulaExpression: 'MONTHLY_CTC * 0.5' },
      ]);
      expect(sorted.map((c) => c.code)).toEqual(['BASIC', 'HRA', 'SPECIAL']);

      expect(() =>
        sortComponentsByFormulaDependencies([
          { code: 'A', formulaExpression: 'B + 10' },
          { code: 'B', formulaExpression: 'A + 10' },
        ]),
      ).toThrow(BadRequestException);
    });

    it('rejects unsafe characters, JS injection, unknown identifiers, and division by zero', () => {
      expect(() => validatePayrollFormula('process.exit(1)')).toThrow(BadRequestException);
      expect(() => validatePayrollFormula('BASIC; 1+1')).toThrow(BadRequestException);
      expect(() => validatePayrollFormula('eval("1+1")')).toThrow(BadRequestException);
      expect(() => validatePayrollFormula('UNKNOWN_VAR * 2')).toThrow(BadRequestException);
      expect(() => evaluatePayrollFormula('BASIC / 0', { BASIC: 10000 })).toThrow(BadRequestException);
    });
  });

  describe('Template Matching, Wage Structures, LOP Proration & Overtime', () => {
    it('matches scoped salary templates by priority: EMPLOYEE > DESIGNATION > JOB_GRADE > DEPARTMENT > EMPLOYMENT_TYPE > WORKSPACE', () => {
      const templates = [
        { id: 'ws', scopeType: 'WORKSPACE', priority: 1, isActive: true },
        { id: 'dept', scopeType: 'DEPARTMENT', departmentId: 'd1', priority: 1, isActive: true },
        { id: 'grade', scopeType: 'JOB_GRADE', jobGradeId: 'g1', priority: 1, isActive: true },
        { id: 'desig', scopeType: 'DESIGNATION', designationId: 'des1', priority: 1, isActive: true },
        { id: 'emp', scopeType: 'EMPLOYEE', employeeId: 'e1', priority: 1, isActive: true },
      ];

      expect(
        matchSalaryTemplate(templates, { id: 'e1', designationId: 'des1', jobGradeId: 'g1', departmentId: 'd1' })?.id,
      ).toBe('emp');
      expect(
        matchSalaryTemplate(templates, { id: 'e2', designationId: 'des1', jobGradeId: 'g1', departmentId: 'd1' })?.id,
      ).toBe('desig');
      expect(
        matchSalaryTemplate(templates, { id: 'e3', jobGradeId: 'g1', departmentId: 'd1' })?.id,
      ).toBe('grade');
      expect(
        matchSalaryTemplate(templates, { id: 'e4', departmentId: 'd1' })?.id,
      ).toBe('dept');
      expect(matchSalaryTemplate(templates, { id: 'e5' })?.id).toBe('ws');
    });

    it('computes MONTHLY LOP proration across FIXED_30_DAYS and preserves zero reconciliation diff', () => {
      const result = calculatePayrollItem({
        wageType: 'MONTHLY',
        annualCtc: 1200000,
        monthlyGrossTarget: 100000,
        lopDayBasis: 'FIXED_30_DAYS',
        roundingMode: 'TWO_DECIMALS',
        calendarDays: 30,
        workingDays: 22,
        payableDays: 27,
        lopDays: 3,
        overtimeHours: 4,
        overtimeHourlyMultiplier: 1.5,
        standardDailyHours: 8,
        components: baseMonthlyComponents(),
        reimbursements: 2500,
        loanRecovery: 5000,
        statutoryEnabled: false,
        calendarMonth: 6,
        empStatutory: {},
      });

      // 27/30 = 0.90 proration on Basic (50000->45000), HRA (40% of 45000=18000), Special (30000->27000)
      expect(toMoneyString(result.basicPay)).toBe('45000.00');
      expect(result.overtimePay.greaterThan(0)).toBe(true);
      expect(toMoneyString(result.reimbursements)).toBe('2500.00');
      expect(toMoneyString(result.loanRecovery)).toBe('5000.00');
      expect(toMoneyString(result.reconciliationDiff)).toBe('0.00');
      const expectedNet = result.totalEarnings.plus(result.reimbursements).minus(result.totalDeductions);
      expect(toMoneyString(result.netPay)).toBe(toMoneyString(expectedNet));
    });

    it('supports HOURLY and DAILY wage structures accurately', () => {
      const hourly = calculatePayrollItem({
        wageType: 'HOURLY',
        annualCtc: 0,
        monthlyGrossTarget: 0,
        hourlyRate: 500,
        overtimeHourlyMultiplier: 2,
        lopDayBasis: 'CALENDAR_DAYS',
        roundingMode: 'TWO_DECIMALS',
        calendarDays: 30,
        workingDays: 22,
        payableDays: 20,
        lopDays: 0,
        paidHours: 160,
        overtimeHours: 10,
        components: [],
        statutoryEnabled: false,
        calendarMonth: 5,
        empStatutory: {},
      });
      // Base: 160 * 500 = 80,000; OT: 10 * 500 * 2 = 10,000 -> Total 90,000
      expect(toMoneyString(hourly.basicPay)).toBe('80000.00');
      expect(toMoneyString(hourly.overtimePay)).toBe('10000.00');
      expect(toMoneyString(hourly.netPay)).toBe('90000.00');
      expect(toMoneyString(hourly.reconciliationDiff)).toBe('0.00');

      const daily = calculatePayrollItem({
        wageType: 'DAILY',
        annualCtc: 0,
        monthlyGrossTarget: 0,
        dailyRate: 1200,
        lopDayBasis: 'WORKING_DAYS',
        roundingMode: 'TWO_DECIMALS',
        calendarDays: 30,
        workingDays: 22,
        payableDays: 18,
        lopDays: 4,
        components: [],
        statutoryEnabled: false,
        calendarMonth: 5,
        empStatutory: {},
      });
      // 18 * 1200 = 21,600
      expect(toMoneyString(daily.basicPay)).toBe('21600.00');
      expect(toMoneyString(daily.netPay)).toBe('21600.00');
      expect(toMoneyString(daily.reconciliationDiff)).toBe('0.00');
    });
  });

  describe('Configurable Indian Statutory Calculators & Verification Gate', () => {
    it('calculates PF with wage ceiling, VPF, opt-out, and EPF/EPS split', () => {
      const pfRule = starterRule('PF');
      const capped = calculatePf(50000, pfRule, { pfApplicable: true, pfRestrictToCeiling: true });
      expect(capped.applicable).toBe(true);
      expect(toMoneyString(capped.pfWageUsed)).toBe('15000.00');
      expect(toMoneyString(capped.employeePf)).toBe('1800.00');
      expect(toMoneyString(capped.employerEps)).toBe('1250.00'); // 8.33% of 15000 = 1249.5 -> 1250
      expect(toMoneyString(capped.employerEpf)).toBe('550.00'); // 1800 - 1250

      const optedOut = calculatePf(50000, pfRule, { pfApplicable: false });
      expect(optedOut.applicable).toBe(false);
      expect(toMoneyString(optedOut.employeePf)).toBe('0.00');

      const withVpf = calculatePf(20000, pfRule, { pfApplicable: true, pfRestrictToCeiling: true, vpfRatePct: 5 });
      expect(toMoneyString(withVpf.vpfEmployee)).toBe('1000.00');
      expect(toMoneyString(withVpf.employeePf)).toBe('2800.00');
    });

    it('calculates ESI within ceiling using CEIL_UNIT rounding and excludes gross above ceiling', () => {
      const esiRule = starterRule('ESI');
      const eligible = calculateEsi(18000, esiRule, { esiApplicable: true });
      expect(eligible.applicable).toBe(true);
      expect(toMoneyString(eligible.employeeEsi)).toBe('135.00'); // 18000 * 0.75% = 135
      expect(toMoneyString(eligible.employerEsi)).toBe('585.00'); // 18000 * 3.25% = 585

      const ceilCase = calculateEsi(18500, esiRule, { esiApplicable: true });
      // 18500 * 0.75% = 138.75 -> CEIL_UNIT = 139.00
      expect(toMoneyString(ceilCase.employeeEsi)).toBe('139.00');

      const ineligible = calculateEsi(25000, esiRule, { esiApplicable: true });
      expect(ineligible.applicable).toBe(false);
      expect(toMoneyString(ineligible.employeeEsi)).toBe('0.00');
    });

    it('calculates state-specific Professional Tax including Maharashtra February override', () => {
      const ptRule = starterRule('PT');
      expect(toMoneyString(calculatePt(30000, 6, 'KA', ptRule, { ptApplicable: true }).ptAmount)).toBe('200.00');
      expect(toMoneyString(calculatePt(20000, 6, 'KA', ptRule, { ptApplicable: true }).ptAmount)).toBe('0.00');
      expect(toMoneyString(calculatePt(25000, 1, 'MH', ptRule, { ptApplicable: true }).ptAmount)).toBe('200.00');
      expect(toMoneyString(calculatePt(25000, 2, 'MH', ptRule, { ptApplicable: true }).ptAmount)).toBe('300.00');
    });

    it('calculates TDS for New vs Old tax regimes with standard deduction, rebate, 80C/HRA, and cess', () => {
      const tdsRule = starterRule('TDS');
      // New regime: 100,000/mo in April (12 remaining) = 1,200,000 - 75,000 std ded = 1,125,000 <= 1,200,000 rebate threshold -> 0 tax
      const newRebate = calculateTds({
        monthlyTaxableIncome: 100000,
        monthlyBasic: 50000,
        monthlyHraReceived: 20000,
        ytdTaxableIncomeBeforePeriod: 0,
        ytdTdsDeductedBeforePeriod: 0,
        calendarMonth: 4,
        rule: tdsRule,
        emp: { tdsApplicable: true, taxRegime: 'NEW' },
      });
      expect(toMoneyString(newRebate.monthlyTds)).toBe('0.00');

      // High earner: 200,000/mo in April = 2,400,000 annual -> taxable 2,325,000 -> positive TDS
      const newHigh = calculateTds({
        monthlyTaxableIncome: 200000,
        monthlyBasic: 100000,
        monthlyHraReceived: 40000,
        ytdTaxableIncomeBeforePeriod: 0,
        ytdTdsDeductedBeforePeriod: 0,
        calendarMonth: 4,
        rule: tdsRule,
        emp: { tdsApplicable: true, taxRegime: 'NEW' },
      });
      expect(newHigh.monthlyTds.greaterThan(0)).toBe(true);

      // Old regime with 80C + HRA exemptions reduces taxable income vs no exemptions
      const oldWithExempt = calculateTds({
        monthlyTaxableIncome: 150000,
        monthlyBasic: 75000,
        monthlyHraReceived: 30000,
        ytdTaxableIncomeBeforePeriod: 0,
        ytdTdsDeductedBeforePeriod: 0,
        calendarMonth: 4,
        rule: tdsRule,
        emp: {
          tdsApplicable: true,
          taxRegime: 'OLD',
          declared80C: 150000,
          declaredHraAnnualRent: 360000,
          isMetroCity: true,
        },
      });
      const oldNoExempt = calculateTds({
        monthlyTaxableIncome: 150000,
        monthlyBasic: 75000,
        monthlyHraReceived: 30000,
        ytdTaxableIncomeBeforePeriod: 0,
        ytdTdsDeductedBeforePeriod: 0,
        calendarMonth: 4,
        rule: tdsRule,
        emp: { tdsApplicable: true, taxRegime: 'OLD' },
      });
      expect(oldWithExempt.annualTaxPayable.lessThan(oldNoExempt.annualTaxPayable)).toBe(true);
    });

    it('blocks production payroll runs with STATUTORY_CONFIG_UNVERIFIED when rules are DRAFT', async () => {
      const draftRule = {
        id: 'rule-1',
        workspaceId: 'ws-1',
        jurisdiction: 'IN',
        ruleType: 'PF',
        code: 'IN_EPF_STANDARD',
        version: 1,
        status: 'DRAFT',
        effectiveFrom: new Date('2026-04-01T00:00:00Z'),
        effectiveTo: null,
        verifiedById: null,
        verifiedAt: null,
        config: starterRule('PF'),
      };
      const settings = {
        workspaceId: 'ws-1',
        jurisdiction: 'IN',
        statutoryEnabled: true,
        requireStatutoryVerification: true,
      };
      const prismaMock: any = {
        hrmsPayrollSettings: { findUnique: jest.fn().mockResolvedValue(settings) },
        hrmsStatutoryRuleSet: { findMany: jest.fn().mockResolvedValue([draftRule]) },
      };
      const svc = new HrmsStatutoryService(prismaMock, {} as any, {} as any);

      await expect(
        svc.resolveEffectiveStatutoryRules('ws-1', new Date('2026-06-30T00:00:00Z'), true),
      ).rejects.toThrow(ConflictException);

      // Once verified, gate passes cleanly
      prismaMock.hrmsStatutoryRuleSet.findMany.mockResolvedValue([
        { ...draftRule, status: 'VERIFIED', verifiedById: 'owner-1', verifiedAt: new Date() },
      ]);
      const resolved = await svc.resolveEffectiveStatutoryRules('ws-1', new Date('2026-06-30T00:00:00Z'), true);
      expect(resolved.readiness.ready).toBe(true);
      expect(resolved.rules.pf?.status).toBe('VERIFIED');
    });
  });

  describe('Arrears, Loan Amortization, Variance, Hashing & Formatting', () => {
    it('reconciles loan schedules exactly to principal across ZERO, SIMPLE, and REDUCING_BALANCE', () => {
      for (const method of ['ZERO', 'SIMPLE', 'REDUCING_BALANCE'] as const) {
        const sched = buildLoanSchedule({
          principalAmount: 100000,
          interestRateAnnualPct: method === 'ZERO' ? 0 : 12,
          interestMethod: method,
          installmentCount: 7,
          startPeriodKey: '2026-07',
        });
        expect(sched.rows).toHaveLength(7);
        const sumPrincipal = sched.rows.reduce((acc, r) => acc.plus(r.principalComponent), D(0));
        expect(toMoneyString(sumPrincipal)).toBe('100000.00');
        expect(toMoneyString(sched.rows[sched.rows.length - 1].balanceAfter)).toBe('0.00');
      }
    });

    it('calculates retroactive arrears with proration and flags joiners/leavers/variance anomalies', () => {
      const arrears = calculateRetroactiveArrears({
        newMonthlyBasic: 60000,
        newMonthlyGross: 120000,
        newMonthlyEmployerContribution: 2160,
        historicalFinalizedItems: [
          {
            periodKey: '2026-04',
            payableDays: 30,
            calendarDays: 30,
            basicPay: 50000,
            grossPay: 100000,
            employerContributions: 1800,
          },
          {
            periodKey: '2026-05',
            payableDays: 15,
            calendarDays: 30,
            basicPay: 25000,
            grossPay: 50000,
            employerContributions: 900,
          },
        ],
      });
      expect(arrears).toHaveLength(2);
      expect(toMoneyString(arrears[0].netArrearAmount)).toBe('20000.00');
      expect(toMoneyString(arrears[1].netArrearAmount)).toBe('10000.00');

      const variance = computeRunVariance(
        [
          { employeeId: 'e1', grossPay: 130000, netPay: 110000, totalDeductions: 20000 },
          { employeeId: 'e3', grossPay: 50000, netPay: 45000, totalDeductions: 5000 },
        ],
        [
          { employeeId: 'e1', grossPay: 100000, netPay: 85000, totalDeductions: 15000 },
          { employeeId: 'e2', grossPay: 60000, netPay: 55000, totalDeductions: 5000 },
        ],
        15,
      );
      expect(variance.anomalies.map((a) => a.changeType).sort()).toEqual(['HIGH_VARIANCE', 'JOINER', 'LEAVER']);
    });

    it('produces deterministic SHA-256 snapshot hashes, INR words, and masked currency', () => {
      const h1 = computeSnapshotHash({ b: 2, a: { y: '1', x: '2' } });
      const h2 = computeSnapshotHash({ a: { x: '2', y: '1' }, b: 2 });
      expect(h1).toBe(h2);
      expect(h1).toHaveLength(64);

      expect(amountInWords('125430.50', 'INR')).toBe(
        'Rupees One Lakh Twenty Five Thousand Four Hundred Thirty and Fifty Paise Only',
      );
      expect(maskCurrency('INR')).toBe('₹ ••••••');
    });
  });

  describe('Payroll RBAC Isolation & Maker-Checker Enforcement', () => {
    const RESTRICTED_SALARY_KEYS: PermissionKey[] = [
      PermissionKey.HRMS_PAYROLL_VIEW,
      PermissionKey.HRMS_COMPENSATION_VIEW,
      PermissionKey.HRMS_COMPENSATION_MANAGE,
      PermissionKey.HRMS_PAYROLL_PREPARE,
      PermissionKey.HRMS_PAYROLL_APPROVE,
      PermissionKey.HRMS_PAYROLL_DISBURSE,
      PermissionKey.HRMS_PAYROLL_SETTINGS_MANAGE,
    ];

    it('prevents ordinary workspace admins, managers, and non-payroll HR roles from viewing salaries by default', () => {
      const isolatedRoles = [
        'ADMIN',
        'MANAGER',
        'DEPARTMENT_HEAD',
        'REPORTING_MANAGER',
        'PROJECT_MANAGER',
        'HR_EXECUTIVE',
        'HR_MANAGER',
        'HR_ADMIN',
        'MEMBER',
      ] as const;

      for (const role of isolatedRoles) {
        const grants = WORKSPACE_ROLE_PERMISSIONS[role] || [];
        for (const key of RESTRICTED_SALARY_KEYS) {
          expect(grants).not.toContain(key);
        }
      }

      // Separate preparation vs approval permissions
      const payrollMgr = WORKSPACE_ROLE_PERMISSIONS.PAYROLL_MANAGER;
      expect(payrollMgr).toContain(PermissionKey.HRMS_PAYROLL_PREPARE);
      expect(payrollMgr).toContain(PermissionKey.HRMS_COMPENSATION_MANAGE);
      expect(payrollMgr).toContain(PermissionKey.HRMS_PAYROLL_DISBURSE);
      expect(payrollMgr).not.toContain(PermissionKey.HRMS_PAYROLL_APPROVE);

      expect(WORKSPACE_ROLE_PERMISSIONS.OWNER).toContain(PermissionKey.HRMS_PAYROLL_APPROVE);

      // Payslip document category excludes ordinary ADMIN
      expect(defaultDocumentPermissions().PAYSLIP.rolesAllowed).toEqual(['OWNER', 'PAYROLL_MANAGER']);

      // Self-service permissions strictly default to OWN scope
      expect(getDefaultRolePermissionScope('ADMIN', PermissionKey.HRMS_PAYSLIPS_SELF_VIEW)).toBe(PermissionScope.OWN);
      expect(getDefaultRolePermissionScope('MANAGER', PermissionKey.HRMS_EXPENSES_APPLY)).toBe(PermissionScope.OWN);
    });

    it('enforces maker-checker separation when a non-owner preparer attempts to self-approve a payroll run', async () => {
      const prismaMock: any = {
        hrmsPayrollRun: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'run-1',
            workspaceId: 'ws-1',
            runNumber: 'PR-2026-06-001',
            periodKey: '2026-06',
            periodEnd: new Date('2026-06-30T00:00:00Z'),
            status: 'PENDING_APPROVAL',
            preparedById: 'payroll-mgr-1',
          }),
        },
      };
      const accessMock: any = {
        assertPayrollAccess: jest.fn().mockResolvedValue({ isOwner: false }),
      };
      const statutoryMock: any = {
        ensureSettings: jest.fn().mockResolvedValue({ requireSeparateApprover: true }),
        resolveEffectiveStatutoryRules: jest.fn(),
      };
      const service = new HrmsPayrollRunsService(
        prismaMock,
        accessMock,
        { log: jest.fn() } as any,
        {} as any,
        statutoryMock,
        {} as any,
      );

      await expect(service.approveRun('payroll-mgr-1', 'ws-1', 'run-1')).rejects.toThrow(ForbiddenException);
    });
  });
});
