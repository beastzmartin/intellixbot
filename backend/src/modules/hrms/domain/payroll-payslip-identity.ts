export const MAX_PAYSLIP_NUMBER_ATTEMPTS = 16;

export type PayslipUniqueConstraintKind = 'SAME_ISSUANCE' | 'VISIBLE_NUMBER_COLLISION' | 'OTHER';

export function sanitizePayslipToken(raw: string | null | undefined, fallback = 'UNKNOWN'): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^A-Za-z0-9._-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned.length > 0 ? cleaned : fallback;
}

/**
 * Builds a deterministic visible payslip number anchored to the immutable payroll run identity
 * (`runNumber`, and on visible-number collision fallback `runId`) plus the employee code snapshot
 * at finalization time. Historical published payslips are never renumbered.
 */
export function buildCandidatePayslipNumber(params: {
  runNumber: string;
  employeeCode: string;
  runId: string;
  attempt?: number;
}): string {
  const attempt = Math.max(0, Math.floor(params.attempt ?? 0));
  const cleanRunNumber = sanitizePayslipToken(params.runNumber, 'RUN');
  const cleanEmpCode = sanitizePayslipToken(params.employeeCode, 'EMP');
  const base = `PS-${cleanRunNumber}-${cleanEmpCode}`;

  if (attempt === 0) {
    return base;
  }

  const runToken =
    String(params.runId ?? '')
      .replace(/[^A-Za-z0-9]/g, '')
      .slice(0, 6)
      .toUpperCase() || 'RUNID';

  if (attempt === 1) {
    return `${base}-${runToken}`;
  }

  return `${base}-${runToken}-${attempt}`;
}

/**
 * Classifies Prisma P2002 / PostgreSQL 23505 unique-constraint failures on `hrms_payslips`
 * so same-issuance races can safely recover the committed row while visible-number collisions
 * with an unrelated run NEVER recover another run's payslip.
 */
interface PrismaUniqueErrorLike {
  code?: unknown;
  constraint?: unknown;
  message?: unknown;
  cause?: { code?: unknown };
  meta?: { target?: unknown; constraint?: unknown };
}

export function classifyPayslipUniqueConstraintError(err: unknown): PayslipUniqueConstraintKind {
  const e: PrismaUniqueErrorLike =
    typeof err === 'object' && err !== null ? (err as PrismaUniqueErrorLike) : {};
  const code = e.code ?? e.cause?.code;
  if (code !== 'P2002' && code !== '23505') {
    return 'OTHER';
  }

  const metaTarget = e.meta?.target;
  const targetTokens: string[] = Array.isArray(metaTarget)
    ? metaTarget.map((t: unknown) => String(t).toLowerCase())
    : typeof metaTarget === 'string'
      ? [metaTarget.toLowerCase()]
      : [];
  const constraintName = String(
    e.meta?.constraint || e.constraint || e.message || '',
  ).toLowerCase();

  const hasField = (snake: string, camel: string) =>
    targetTokens.some((t) => t === snake || t === camel || t.includes(snake)) ||
    constraintName.includes(snake);

  if (
    hasField('payslip_number', 'payslipNumber') ||
    constraintName.includes('hrms_payslips_workspace_id_payslip_number_key')
  ) {
    return 'VISIBLE_NUMBER_COLLISION';
  }

  if (
    hasField('run_item_id', 'runItemId') ||
    (hasField('payroll_run_id', 'payrollRunId') && hasField('employee_id', 'employeeId')) ||
    constraintName.includes('hrms_payslips_run_item_id_key') ||
    constraintName.includes('hrms_payslips_workspace_id_payroll_run_id_employee_id_key')
  ) {
    return 'SAME_ISSUANCE';
  }

  return 'OTHER';
}

export function sanitizePayslipPdfFilename(payslipNumber: string): string {
  const safe = sanitizePayslipToken(payslipNumber, 'payslip')
    .replace(/\.{2,}/g, '')
    .replace(/^\.+/, '');
  return `${safe || 'payslip'}.pdf`;
}
