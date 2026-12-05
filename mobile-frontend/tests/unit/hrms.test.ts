import {evaluateCapability} from '../../src/access/capabilities';
import {apiPaths} from '../../src/config/api';
import {
  HrmsDashboardSchema,
  HrmsDirectorySchema,
  HrmsDocumentSchema,
  HrmsExpenseClaimSchema,
  HrmsPayslipListSchema,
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
  });
});
