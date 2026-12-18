/**
 * Mobile Parts 9 & 10: expense receipts (attach + advisory AI reading) and salary advance / loan requests.
 */
import {
  ExpenseReceiptExtractionSchema,
  createHrmsExpenseClaim,
  extractExpenseReceipt,
  nextPayrollPeriod,
  receiptRequiredFor,
  requestHrmsLoan,
  validateLoanRequest,
  withdrawHrmsLoan,
  type HrmsExpenseCategory,
} from '../../src/features/hrms/api';

const mockScopedWrite = jest.fn();
jest.mock('../../src/api/scoped', () => {
  const actual = jest.requireActual('../../src/api/scoped');
  return {...actual, scopedWrite: (...a: unknown[]) => mockScopedWrite(...a)};
});

const scope = {workspaceId: 'ws_1', accountId: 'u_1', epoch: 1} as never;

/** React Native's FormData keeps parts as given ({uri, name, type} file parts); Node's turns them into strings. */
class RnFormData {
  _parts: Array<[string, unknown]> = [];
  append(k: string, v: unknown): void {
    this._parts.push([k, v]);
  }
}
const globals = globalThis as unknown as {FormData: unknown};
const realFormData = globals.FormData;
beforeAll(() => {
  globals.FormData = RnFormData;
});
afterAll(() => {
  globals.FormData = realFormData;
});
const cat = (over: Partial<HrmsExpenseCategory> = {}): HrmsExpenseCategory =>
  ({id: 'c1', code: 'MEALS', name: 'Meals', requiresReceipt: true, receiptRequiredAbove: '200.00', ...over}) as HrmsExpenseCategory;

beforeEach(() => mockScopedWrite.mockReset().mockResolvedValue({stillCurrent: true, result: {ok: true, data: {}}}));

describe('Receipt requirement (C14) mirrors the server rule', () => {
  it('requires a receipt only above the category threshold', () => {
    expect(receiptRequiredFor(cat(), 200)).toBe(false);
    expect(receiptRequiredFor(cat(), 200.01)).toBe(true);
    expect(receiptRequiredFor(cat({receiptRequiredAbove: '0'}), 1)).toBe(true);
    expect(receiptRequiredFor(cat({requiresReceipt: false}), 99999)).toBe(false);
    expect(receiptRequiredFor(null, 500)).toBe(false);
  });
});

describe('Claim submission with a receipt (C14)', () => {
  const receipt = {uri: 'file:///r.jpg', name: 'r.jpg', mimeType: 'image/jpeg', sizeBytes: 1000};
  const body = {categoryId: 'c1', title: 'Lunch', expenseDate: '2026-12-18', amount: 450.5};

  it('stays JSON without a receipt', async () => {
    await createHrmsExpenseClaim(scope, body);
    const opts = mockScopedWrite.mock.calls[0]?.[3] as {body: unknown};
    expect(opts.body).toEqual(body);
  });

  it('sends multipart with the receipt part and text fields', async () => {
    await createHrmsExpenseClaim(scope, {...body, description: 'Client visit'}, receipt);
    const [, path, , opts] = mockScopedWrite.mock.calls[0] as [unknown, string, unknown, {body: FormData; method: string}];
    expect(path).toBe('/workspaces/ws_1/hrms/payroll/expenses');
    expect(opts.method).toBe('POST');
    expect(opts.body).toBeInstanceOf(RnFormData);
    const parts = (opts.body as unknown as {_parts: Array<[string, unknown]>})._parts;
    const map = new Map(parts);
    expect(map.get('amount')).toBe('450.5');
    expect(map.get('description')).toBe('Client visit');
    expect(map.get('receipt')).toEqual({uri: 'file:///r.jpg', name: 'r.jpg', type: 'image/jpeg'});
  });
});

describe('AI receipt reading (C15)', () => {
  it('posts the photo to the advisory extract endpoint', async () => {
    await extractExpenseReceipt(scope, {uri: 'file:///r.png', name: 'r.png', mimeType: 'image/png', sizeBytes: 10});
    const [, path, , opts] = mockScopedWrite.mock.calls[0] as [unknown, string, unknown, {body: FormData}];
    expect(path).toBe('/workspaces/ws_1/hrms/payroll/expenses/ai-extract');
    expect(new Map((opts.body as unknown as {_parts: Array<[string, unknown]>})._parts).has('receipt')).toBe(true);
  });

  it('accepts only an advisory answer that requires human review', () => {
    const answer = {
      advisory: true,
      humanReviewRequired: true,
      notice: 'Read by AI. Check every field.',
      checks: {consistent: false, issues: ['Line items do not add up to the subtotal.']},
      draft: {title: 'Cafe', expenseDate: '2026-12-17', amount: '420.00', currency: 'INR', categoryId: 'c1', needsAttention: true},
    };
    expect(ExpenseReceiptExtractionSchema.safeParse(answer).success).toBe(true);
    expect(ExpenseReceiptExtractionSchema.safeParse({...answer, humanReviewRequired: false}).success).toBe(false);
  });
});

describe('Salary advance / loan requests (C13)', () => {
  it('validates before sending', () => {
    const ok = {title: 'Medical', amount: '5000', installments: '5', period: '2027-01'};
    expect(validateLoanRequest(ok)).toBeNull();
    expect(validateLoanRequest({...ok, amount: '0'})).toMatch(/at least 1/);
    expect(validateLoanRequest({...ok, installments: '2.5'})).toMatch(/whole number/);
    expect(validateLoanRequest({...ok, installments: '121'})).toMatch(/1 to 120/);
    expect(validateLoanRequest({...ok, period: '2027-13'})).toMatch(/YYYY-MM/);
  });

  it('defaults the first deduction to next month, across year end', () => {
    expect(nextPayrollPeriod(new Date(2026, 11, 18))).toBe('2027-01');
    expect(nextPayrollPeriod(new Date(2026, 4, 2))).toBe('2026-06');
  });

  it('requests for oneself only (no employeeId) with an idempotency key, and withdraws by id', async () => {
    await requestHrmsLoan(scope, {loanType: 'SALARY_ADVANCE', title: 'Advance', principalAmount: 5000, installmentCount: 2, repaymentStartPeriod: '2027-01'}, 'key-1');
    const [, path, , opts] = mockScopedWrite.mock.calls[0] as [unknown, string, unknown, {body: Record<string, unknown>; idempotencyKey: string}];
    expect(path).toBe('/workspaces/ws_1/hrms/payroll/loans');
    expect(opts.body.employeeId).toBeUndefined();
    expect(opts.body.idempotencyKey).toBe('key-1');
    expect(opts.idempotencyKey).toBe('key-1');

    await withdrawHrmsLoan(scope, 'loan/1', '  changed my mind ');
    const [, wPath, , wOpts] = mockScopedWrite.mock.calls[1] as [unknown, string, unknown, {body: Record<string, unknown>}];
    expect(wPath).toBe('/workspaces/ws_1/hrms/payroll/loans/loan%2F1/withdraw');
    expect(wOpts.body).toEqual({reason: 'changed my mind'});
  });
});
