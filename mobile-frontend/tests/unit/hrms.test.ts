import {evaluateCapability} from '../../src/access/capabilities';
import {apiPaths} from '../../src/config/api';
import {
  HrmsAnalyticsDashboardSchema,
  HrmsAssetItemSchema,
  HrmsAvailabilitySchema,
  HrmsDashboardSchema,
  HrmsDirectorySchema,
  HrmsDocumentSchema,
  HrmsEmployeePortalSchema,
  HrmsExpenseClaimSchema,
  HrmsHelpdeskTicketSchema,
  HrmsManagerHubSchema,
  HrmsOffboardingCaseSchema,
  HrmsOnboardingListSchema,
  HrmsOpenShiftSchema,
  HrmsPayslipListSchema,
  HrmsSchedulingCoverageSchema,
  HrmsSchedulingConflictsSchema,
} from '../../src/features/hrms/api';
import type {ConfirmedScope} from '../../src/features/workspaces/types';

const makeScope = (overrides: Partial<ConfirmedScope> = {}): ConfirmedScope => ({
  accountId: 'user-1',
  workspaceId: 'ws-1',
  workspaceName: 'Acme Corp',
  workspaceType: 'BUSINESS',
  isPersonal: false,
  isOwner: false,
  organizationId: 'org-1',
  organizationName: 'Acme Organization',
  memberType: 'ADMIN',
  roleName: 'HR Admin',
  grants: new Set([
    'hrms.view',
    'hrms.directory.view',
    'hrms.org.view',
    'hrms.documents.view',
    'hrms.confidential.view',
    'hrms.settings.manage',
    'hrms.leave.view',
    'hrms.leave.apply',
    'hrms.leave.approve',
    'hrms.shifts.view',
    'hrms.workforce.request',
    'hrms.workforce.approve',
    'hrms.policies.view',
  ]),
  confirmedAt: Date.now(),
  epoch: 1,
  ...overrides,
});

describe('Mobile HRMS capabilities, paths & schemas', () => {
  it('denies all HRMS capabilities in personal workspaces even with grants', () => {
    const personal = makeScope({workspaceType: 'PERSONAL', isPersonal: true});
    const emptyOrg = new Map();
    expect(evaluateCapability('hrms.view', personal, emptyOrg)).toBe('denied');
    expect(evaluateCapability('hrms.directory', personal, emptyOrg)).toBe('denied');
    expect(evaluateCapability('hrms.org', personal, emptyOrg)).toBe('denied');
    expect(evaluateCapability('hrms.documents', personal, emptyOrg)).toBe('denied');
    expect(evaluateCapability('hrms.confidential', personal, emptyOrg)).toBe('denied');
    expect(evaluateCapability('hrms.leave', personal, emptyOrg)).toBe('denied');
    expect(evaluateCapability('hrms.shifts', personal, emptyOrg)).toBe('denied');
    expect(evaluateCapability('hrms.policies', personal, emptyOrg)).toBe('denied');
    expect(evaluateCapability('hrms.payroll', personal, emptyOrg)).toBe('denied');
    expect(evaluateCapability('hrms.payslipsSelf', personal, emptyOrg)).toBe('denied');
    expect(evaluateCapability('hrms.expensesApply', personal, emptyOrg)).toBe('denied');
    expect(evaluateCapability('hrms.expensesApprove', personal, emptyOrg)).toBe('denied');
    expect(evaluateCapability('hrms.recruitment', personal, emptyOrg)).toBe('denied');
    expect(evaluateCapability('hrms.onboarding', personal, emptyOrg)).toBe('denied');
    expect(evaluateCapability('hrms.performance', personal, emptyOrg)).toBe('denied');
    expect(evaluateCapability('hrms.learning', personal, emptyOrg)).toBe('denied');
    expect(evaluateCapability('hrms.assets', personal, emptyOrg)).toBe('denied');
    expect(evaluateCapability('hrms.helpdesk', personal, emptyOrg)).toBe('denied');
    expect(evaluateCapability('hrms.grievancesSubmit', personal, emptyOrg)).toBe('denied');
    expect(evaluateCapability('hrms.grievancesManage', personal, emptyOrg)).toBe('denied');
    expect(evaluateCapability('hrms.offboarding', personal, emptyOrg)).toBe('denied');
    expect(evaluateCapability('hrms.selfService', personal, emptyOrg)).toBe('denied');
    expect(evaluateCapability('hrms.managerHub', personal, emptyOrg)).toBe('denied');
    expect(evaluateCapability('hrms.analytics', personal, emptyOrg)).toBe('denied');
  });

  it('validates Part 05 self-service, manager hub, and analytics capabilities, paths and schemas', () => {
    const emptyOrg = new Map();
    const mgrScope = makeScope({
      grants: new Set(['hrms.view', 'hrms.leave.approve', 'hrms.analytics.view']),
    });
    expect(evaluateCapability('hrms.selfService', mgrScope, emptyOrg)).toBe('allowed');
    expect(evaluateCapability('hrms.managerHub', mgrScope, emptyOrg)).toBe('allowed');
    expect(evaluateCapability('hrms.analytics', mgrScope, emptyOrg)).toBe('allowed');

    const empScope = makeScope({grants: new Set(['hrms.view'])});
    expect(evaluateCapability('hrms.selfService', empScope, emptyOrg)).toBe('allowed');
    expect(evaluateCapability('hrms.managerHub', empScope, emptyOrg)).toBe('denied');
    expect(evaluateCapability('hrms.analytics', empScope, emptyOrg)).toBe('denied');

    expect(apiPaths.workspaceHrmsMePortal('ws-1')).toBe('/workspaces/ws-1/hrms/me/portal');
    expect(apiPaths.workspaceHrmsMeCorrections('ws-1')).toBe('/workspaces/ws-1/hrms/me/correction-requests');
    expect(apiPaths.workspaceHrmsTaxDeclarations('ws-1')).toBe('/workspaces/ws-1/hrms/tax-declarations');
    expect(apiPaths.workspaceHrmsManagerHub('ws-1')).toBe('/workspaces/ws-1/hrms/manager/hub');
    expect(apiPaths.workspaceHrmsManagerTransfers('ws-1')).toBe('/workspaces/ws-1/hrms/manager/transfer-requests');
    expect(apiPaths.workspaceHrmsAnalyticsDashboard('ws-1')).toBe('/workspaces/ws-1/hrms/analytics/dashboard');

    expect(
      HrmsEmployeePortalSchema.parse({
        fiscalYear: '2026-27',
        linkedEmployee: {id: 'e1', employeeCode: 'EMP-0001', fullName: 'Asha Rao', status: 'ACTIVE'},
      }).linkedEmployee?.employeeCode,
    ).toBe('EMP-0001');
    expect(
      HrmsManagerHubSchema.parse({
        summary: {teamSize: 5, presentToday: 4, onLeaveToday: 1, wfhToday: 0},
        availability: [],
      }).summary?.teamSize,
    ).toBe(5);
    expect(
      HrmsAnalyticsDashboardSchema.parse({
        workforce: {activeHeadcount: 12, retentionRatePct: 95, departmentDistribution: [{name: 'Engineering', count: 7}]},
        payroll: {restricted: true, reason: 'RBAC'},
      }).payroll?.restricted,
    ).toBe(true);
  });

  it('isolates grievance investigation capability unless hrms.grievances.manage is explicitly granted', () => {
    const standard = makeScope();
    const emptyOrg = new Map();
    expect(evaluateCapability('hrms.grievancesManage', standard, emptyOrg)).toBe('denied');

    const investigator = makeScope({
      grants: new Set([...standard.grants, 'hrms.grievances.manage', 'hrms.grievances.submit', 'hrms.onboarding.view']),
    });
    expect(evaluateCapability('hrms.grievancesManage', investigator, emptyOrg)).toBe('allowed');
    expect(evaluateCapability('hrms.grievancesSubmit', investigator, emptyOrg)).toBe('allowed');
    expect(evaluateCapability('hrms.onboarding', investigator, emptyOrg)).toBe('allowed');
  });

  it('isolates payroll capability from ordinary HR Admin unless explicitly granted', () => {
    const hrAdmin = makeScope();
    const emptyOrg = new Map();
    expect(evaluateCapability('hrms.payroll', hrAdmin, emptyOrg)).toBe('denied');

    const payrollScope = makeScope({
      grants: new Set([
        ...hrAdmin.grants,
        'hrms.payroll.view',
        'hrms.payslips.self',
        'hrms.expenses.apply',
        'hrms.expenses.approve',
      ]),
    });
    expect(evaluateCapability('hrms.payroll', payrollScope, emptyOrg)).toBe('allowed');
    expect(evaluateCapability('hrms.payslipsSelf', payrollScope, emptyOrg)).toBe('allowed');
    expect(evaluateCapability('hrms.expensesApply', payrollScope, emptyOrg)).toBe('allowed');
    expect(evaluateCapability('hrms.expensesApprove', payrollScope, emptyOrg)).toBe('allowed');
  });

  it('allows HRMS capabilities in subscribed organizational workspaces when granted', () => {
    const orgScope = makeScope();
    const emptyOrg = new Map();
    expect(evaluateCapability('hrms.view', orgScope, emptyOrg)).toBe('allowed');
    expect(evaluateCapability('hrms.directory', orgScope, emptyOrg)).toBe('allowed');
    expect(evaluateCapability('hrms.org', orgScope, emptyOrg)).toBe('allowed');
    expect(evaluateCapability('hrms.documents', orgScope, emptyOrg)).toBe('allowed');
    expect(evaluateCapability('hrms.confidential', orgScope, emptyOrg)).toBe('allowed');
    expect(evaluateCapability('hrms.leave', orgScope, emptyOrg)).toBe('allowed');
    expect(evaluateCapability('hrms.shifts', orgScope, emptyOrg)).toBe('allowed');
    expect(evaluateCapability('hrms.policies', orgScope, emptyOrg)).toBe('allowed');
    expect(evaluateCapability('hrms.leaveApprove', orgScope, emptyOrg)).toBe('allowed');
  });

  it('builds canonical HRMS API paths and validates response schemas', () => {
    expect(apiPaths.workspaceHrmsDashboard('ws-1')).toBe('/workspaces/ws-1/hrms/dashboard');
    expect(apiPaths.workspaceHrmsEmployee('ws-1', 'emp-1')).toBe('/workspaces/ws-1/hrms/employees/emp-1');
    expect(apiPaths.workspaceHrmsDocumentAcknowledge('ws-1', 'doc-1')).toBe(
      '/workspaces/ws-1/hrms/documents/doc-1/acknowledge',
    );
    expect(apiPaths.workspaceHrmsLeaveDashboard('ws-1')).toBe('/workspaces/ws-1/hrms/leave/dashboard');
    expect(apiPaths.workspaceHrmsRoster('ws-1')).toBe('/workspaces/ws-1/hrms/roster');
    expect(apiPaths.workspaceHrmsPolicies('ws-1')).toBe('/workspaces/ws-1/hrms/policies');
    expect(apiPaths.workspaceHrmsPayslips('ws-1')).toBe('/workspaces/ws-1/hrms/payroll/payslips');
    expect(apiPaths.workspaceHrmsExpenses('ws-1')).toBe('/workspaces/ws-1/hrms/payroll/expenses');
    expect(apiPaths.workspaceHrmsLoans('ws-1')).toBe('/workspaces/ws-1/hrms/payroll/loans');
    expect(apiPaths.workspaceHrmsOnboardingPlans('ws-1')).toBe('/workspaces/ws-1/hrms/lifecycle/onboarding/plans');
    expect(apiPaths.workspaceHrmsReviews('ws-1')).toBe('/workspaces/ws-1/hrms/lifecycle/performance/reviews');
    expect(apiPaths.workspaceHrmsLearningPrograms('ws-1')).toBe('/workspaces/ws-1/hrms/lifecycle/learning/programs');
    expect(apiPaths.workspaceHrmsAssets('ws-1')).toBe('/workspaces/ws-1/hrms/lifecycle/assets');
    expect(apiPaths.workspaceHrmsHelpdeskTickets('ws-1')).toBe('/workspaces/ws-1/hrms/lifecycle/helpdesk/tickets');
    expect(apiPaths.workspaceHrmsGrievances('ws-1')).toBe('/workspaces/ws-1/hrms/lifecycle/grievances');
    expect(apiPaths.workspaceHrmsOffboarding('ws-1')).toBe('/workspaces/ws-1/hrms/lifecycle/offboarding/cases');

    const dash = HrmsDashboardSchema.parse({
      subscription: {available: true, isPersonal: false, status: 'ACTIVE', access: 'FULL', seatLimit: 20, seatsUsed: 4},
      summary: {
        totalHeadcount: 4,
        activeCount: 3,
        probationCount: 1,
        internshipCount: 0,
        contractualCount: 0,
        withLoginAccount: 2,
        withoutLoginAccount: 2,
        departmentsCount: 2,
        branchesCount: 1,
        expiringDocumentsCount: 1,
        pendingAcknowledgmentsCount: 1,
      },
      departmentBreakdown: [{id: 'd1', name: 'Engineering', count: 4}],
      expiringDocuments: [],
    });
    expect(dash.summary.totalHeadcount).toBe(4);

    const dir = HrmsDirectorySchema.parse({
      items: [
        {
          id: 'emp-1',
          employeeCode: 'EMP-0001',
          fullName: 'Aarav Mehta',
          employmentType: 'FULL_TIME',
          status: 'ACTIVE',
          hasLoginAccount: false,
        },
      ],
      total: 1,
      page: 1,
      pageSize: 25,
      totalPages: 1,
    });
    expect(dir.items[0]?.employeeCode).toBe('EMP-0001');

    const doc = HrmsDocumentSchema.parse({
      id: 'doc-1',
      employeeId: 'emp-1',
      title: 'Offer Letter',
      category: 'OFFER_LETTER',
      currentVersion: 1,
      isConfidential: false,
      requiresAcknowledgment: true,
    });
    expect(doc.title).toBe('Offer Letter');

    const payslips = HrmsPayslipListSchema.parse({
      selfOnly: true,
      items: [
        {
          id: 'ps-1',
          payslipNumber: 'PS-2026-06-0001',
          periodKey: '2026-06',
          status: 'PUBLISHED',
          currency: 'INR',
          downloadCount: 1,
          runItem: {grossPay: '100000.00', totalDeductions: '12000.00', netPay: '88000.00'},
        },
      ],
    });
    expect(payslips.items[0]?.payslipNumber).toBe('PS-2026-06-0001');

    const claim = HrmsExpenseClaimSchema.parse({
      id: 'exp-1',
      claimNumber: 'EXP-2026-0001',
      title: 'Airport taxi',
      expenseDate: '2026-06-15T00:00:00.000Z',
      currency: 'INR',
      amount: '850.00',
      status: 'PENDING_APPROVAL',
    });
    expect(claim.claimNumber).toBe('EXP-2026-0001');

    const onboarding = HrmsOnboardingListSchema.parse({
      tasksModuleSubscribed: true,
      items: [
        {
          id: 'plan-1',
          status: 'IN_PROGRESS',
          progressPct: 40,
          probationStatus: 'IN_PROBATION',
          tasks: [{id: 't1', title: 'IT Provisioning', phase: 'PRE_JOINING', assigneeRole: 'IT', status: 'PENDING', linkedTaskId: 'task-1'}],
        },
      ],
    });
    expect(onboarding.items[0]?.tasks[0]?.linkedTaskId).toBe('task-1');

    const asset = HrmsAssetItemSchema.parse({
      id: 'asset-1',
      assetTag: 'AST-001',
      name: 'MacBook Pro 14',
      category: 'LAPTOP',
      condition: 'GOOD',
      status: 'ASSIGNED',
      assignments: [{id: 'asgn-1', acknowledgedAt: null}],
    });
    expect(asset.assetTag).toBe('AST-001');

    const ticket = HrmsHelpdeskTicketSchema.parse({
      id: 'tkt-1',
      ticketNumber: 'HRD-2026-0001',
      category: 'HR_QUERY',
      subject: 'Address update',
      priority: 'MEDIUM',
      status: 'OPEN',
      isConfidential: false,
    });
    expect(ticket.ticketNumber).toBe('HRD-2026-0001');

    const offboarding = HrmsOffboardingCaseSchema.parse({
      id: 'off-1',
      caseNumber: 'OFF-2026-0001',
      separationType: 'RESIGNATION',
      status: 'CLEARANCE_IN_PROGRESS',
      requestedLastWorkingDate: '2026-08-31T00:00:00.000Z',
    });
    expect(offboarding.caseNumber).toBe('OFF-2026-0001');
  });

  it('validates Attendance 3.0 Part 03 scheduling schemas, paths and manager capability gating', () => {
    const emptyOrg = new Map();
    // DEC-337: every HRMS capability also needs hrms.view.
    const empScope = makeScope({grants: new Set(['hrms.view', 'hrms.shifts.view', 'hrms.workforce.request'])});
    expect(evaluateCapability('hrms.shifts', empScope, emptyOrg)).toBe('allowed');
    expect(evaluateCapability('hrms.shiftsManage', empScope, emptyOrg)).toBe('denied');

    const mgrScope = makeScope({grants: new Set(['hrms.view', 'hrms.shifts.view', 'hrms.shifts.manage'])});
    expect(evaluateCapability('hrms.shiftsManage', mgrScope, emptyOrg)).toBe('allowed');

    expect(apiPaths.workspaceHrmsRosterAcknowledge('ws-1')).toBe('/workspaces/ws-1/hrms/roster/acknowledge');
    expect(apiPaths.workspaceHrmsOpenShifts('ws-1')).toBe('/workspaces/ws-1/hrms/scheduling/open-shifts');
    expect(apiPaths.workspaceHrmsOpenShiftClaim('ws-1', 'os-1')).toBe('/workspaces/ws-1/hrms/scheduling/open-shifts/os-1/claim');
    expect(apiPaths.workspaceHrmsAvailabilityMe('ws-1')).toBe('/workspaces/ws-1/hrms/scheduling/availability/me');
    expect(apiPaths.workspaceHrmsWorkforcePeerRespond('ws-1', 'req-1')).toBe(
      '/workspaces/ws-1/hrms/workforce-requests/req-1/peer-respond',
    );

    const openShift = HrmsOpenShiftSchema.parse({
      id: 'os-1',
      shiftId: 'sh-1',
      date: '2026-10-23T00:00:00.000Z',
      slotsRequired: 2,
      slotsFilled: 0,
      status: 'OPEN',
      isEmergency: true,
      claimMode: 'INSTANT',
    });
    expect(openShift.claimMode).toBe('INSTANT');

    const avail = HrmsAvailabilitySchema.parse({
      employeeId: 'emp-1',
      availableDays: [1, 2, 3, 4, 5],
      overtimeOptIn: true,
    });
    expect(avail.overtimeOptIn).toBe(true);

    const cov = HrmsSchedulingCoverageSchema.parse({avgCoveragePercent: 85, understaffedCount: 1});
    const conf = HrmsSchedulingConflictsSchema.parse({counts: {total: 1, blocking: 1, warnings: 0}});
    expect(cov.avgCoveragePercent).toBe(85);
    expect(conf.counts?.blocking).toBe(1);
  });
});
