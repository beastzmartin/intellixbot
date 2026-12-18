import * as crypto from 'crypto';
import { Prisma } from '@prisma/client';
import * as ExcelJS from 'exceljs';
import { dec, decToNum, roundDec } from '../../../common/utils/decimal.util';
import { localDateTimeInTzToUtc } from '../../hrms/domain/workforce-calculator';
import {
  DEFAULT_MAKER_CHECKER_CONFIG,
  MakerCheckerPolicyConfig,
  normalizeMakerCheckerConfig,
} from './attendance-policy.domain';

/**
 * Attendance 3.0 Part 07 — Pure Domain Engine for Workforce Operations, CSV/XLSX Import,
 * Before/After Snapshot Diffing, Missing Punch Classification, and Maker-Checker Gating.
 */

export const FORMULA_PREFIXES = ['=', '+', '-', '@', '\t', '\r'];

/** Neutralizes spreadsheet formula injection (CSV/XLSX export protection). */
export function sanitizeSpreadsheetCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }
  const str = String(value);
  if (!str) return '';
  if (FORMULA_PREFIXES.some((prefix) => str.startsWith(prefix))) {
    return `'${str}`;
  }
  return str;
}

/** Strips dangerous leading formula markers on import if present while keeping legitimate negative numbers/ISO dates safe. */
export function sanitizeImportedText(value: unknown): string {
  if (value === null || value === undefined) return '';
  const trimmed = String(value).replace(/\u0000/g, '').trim();
  if (/^[=@\t\r]/.test(trimmed)) {
    return trimmed.replace(/^[=@\t\r]+/, '').trim();
  }
  return trimmed;
}

export function toCsvCell(value: unknown): string {
  const safe = sanitizeSpreadsheetCell(value);
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function toCsvString(headers: string[], rows: Array<Array<unknown>>): string {
  const headerLine = headers.map(toCsvCell).join(',');
  const bodyLines = rows.map((row) => row.map(toCsvCell).join(','));
  return [headerLine, ...bodyLines].join('\r\n');
}

/** RFC 4180 compliant CSV parser supporting UTF-8 BOM, quoted fields, escaped quotes, and multiline quoted values. */
export function parseCsvText(csvText: string): { headers: string[]; rows: Array<Record<string, string>> } {
  const cleaned = csvText.replace(/^\uFEFF/, '');
  const table: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (cleaned[i + 1] === '\n') i += 1;
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) {
        table.push(row);
      }
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) {
        table.push(row);
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell.length > 0)) {
      table.push(row);
    }
  }

  if (table.length === 0) {
    return { headers: [], rows: [] };
  }
  const headers = table[0].map((h, idx) => sanitizeImportedText(h) || `column_${idx + 1}`);
  const rows: Array<Record<string, string>> = [];
  for (let r = 1; r < table.length; r += 1) {
    const rec: Record<string, string> = {};
    for (let c = 0; c < headers.length; c += 1) {
      rec[headers[c]] = sanitizeImportedText(table[r][c] ?? '');
    }
    rows.push(rec);
  }
  return { headers, rows };
}

export async function parseXlsxBuffer(
  buffer: Buffer,
): Promise<{ sheetName: string; headers: string[]; rows: Array<Record<string, string>> }> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as any);
  const sheet = workbook.worksheets[0];
  if (!sheet || sheet.rowCount < 1) {
    return { sheetName: sheet?.name || 'Attendance', headers: [], rows: [] };
  }

  const normalizeCellValue = (val: ExcelJS.CellValue): string => {
    if (val === null || val === undefined) return '';
    if (val instanceof Date) return val.toISOString();
    if (typeof val === 'object') {
      if ('text' in val && typeof (val as any).text === 'string') return String((val as any).text);
      if ('richText' in val && Array.isArray((val as any).richText)) {
        return (val as any).richText.map((rt: any) => rt.text || '').join('');
      }
      if ('result' in val && (val as any).result !== undefined) {
        return normalizeCellValue((val as any).result as ExcelJS.CellValue);
      }
      return JSON.stringify(val);
    }
    return String(val);
  };

  const headerRow = sheet.getRow(1);
  const colCount = headerRow.cellCount || sheet.columnCount || 0;
  const headers: string[] = [];
  for (let c = 1; c <= colCount; c += 1) {
    const rawH = normalizeCellValue(headerRow.getCell(c).value);
    const cleaned = sanitizeImportedText(rawH);
    if (cleaned) headers.push(cleaned);
    else if (c <= headerRow.actualCellCount) headers.push(`column_${c}`);
  }
  if (headers.length === 0) {
    return { sheetName: sheet.name, headers: [], rows: [] };
  }

  const rows: Array<Record<string, string>> = [];
  for (let r = 2; r <= sheet.rowCount; r += 1) {
    const excelRow = sheet.getRow(r);
    if (!excelRow.hasValues) continue;
    const rec: Record<string, string> = {};
    let hasNonEmpty = false;
    for (let c = 1; c <= headers.length; c += 1) {
      const val = sanitizeImportedText(normalizeCellValue(excelRow.getCell(c).value));
      if (val) hasNonEmpty = true;
      rec[headers[c - 1]] = val;
    }
    if (hasNonEmpty) rows.push(rec);
  }
  return { sheetName: sheet.name, headers, rows };
}

export const IMPORT_CANONICAL_FIELDS = [
  'employeeCode',
  'employeeId',
  'externalBadgeId',
  'date',
  'checkInAt',
  'checkOutAt',
  'status',
  'workMode',
  'breakMinutes',
  'shiftCode',
  'notes',
] as const;

export type ImportCanonicalField = (typeof IMPORT_CANONICAL_FIELDS)[number];

const HEADER_ALIASES: Record<ImportCanonicalField, string[]> = {
  employeeCode: ['employeecode', 'employee_code', 'empcode', 'emp_code', 'staffcode', 'staff_code', 'code'],
  employeeId: ['employeeid', 'employee_id', 'empid', 'emp_id', 'worker_id'],
  externalBadgeId: ['externalbadgeid', 'external_badge_id', 'badgeid', 'badge_id', 'biometric_id', 'card_no'],
  date: ['date', 'attendance_date', 'work_date', 'datekey', 'date_key', 'shift_date'],
  checkInAt: ['checkinat', 'check_in_at', 'checkin', 'check_in', 'in_time', 'clock_in', 'punch_in'],
  checkOutAt: ['checkoutat', 'check_out_at', 'checkout', 'check_out', 'out_time', 'clock_out', 'punch_out'],
  status: ['status', 'attendance_status', 'day_status', 'state'],
  workMode: ['workmode', 'work_mode', 'mode', 'location_mode'],
  breakMinutes: ['breakminutes', 'break_minutes', 'break_mins', 'break'],
  shiftCode: ['shiftcode', 'shift_code', 'shift', 'shift_name'],
  notes: ['notes', 'note', 'reason', 'remarks', 'comment'],
};

export function suggestColumnMapping(headers: string[]): Partial<Record<ImportCanonicalField, string>> {
  const mapping: Partial<Record<ImportCanonicalField, string>> = {};
  const normalizedHeaders = headers.map((h) => ({
    raw: h,
    key: h.toLowerCase().replace(/[^a-z0-9_]/g, '').replace(/_+/g, '_'),
    flat: h.toLowerCase().replace(/[^a-z0-9]/g, ''),
  }));

  for (const canonical of IMPORT_CANONICAL_FIELDS) {
    const aliases = HEADER_ALIASES[canonical];
    const match = normalizedHeaders.find(
      (h) => aliases.includes(h.key) || aliases.includes(h.flat),
    );
    if (match) {
      mapping[canonical] = match.raw;
    }
  }
  return mapping;
}

export async function generateImportTemplateXlsx(includeSampleRow = true): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Attendance Import');
  sheet.columns = [
    { header: 'employeeCode', key: 'employeeCode', width: 16 },
    { header: 'externalBadgeId', key: 'externalBadgeId', width: 16 },
    { header: 'date', key: 'date', width: 14 },
    { header: 'checkInAt', key: 'checkInAt', width: 24 },
    { header: 'checkOutAt', key: 'checkOutAt', width: 24 },
    { header: 'status', key: 'status', width: 14 },
    { header: 'workMode', key: 'workMode', width: 12 },
    { header: 'breakMinutes', key: 'breakMinutes', width: 14 },
    { header: 'shiftCode', key: 'shiftCode', width: 14 },
    { header: 'notes', key: 'notes', width: 28 },
  ];
  sheet.getRow(1).font = { bold: true };
  if (includeSampleRow) {
    sheet.addRow({
      employeeCode: 'EMP-001',
      externalBadgeId: '',
      date: '2026-12-01',
      checkInAt: '2026-12-01T09:00:00Z',
      checkOutAt: '2026-12-01T18:00:00Z',
      status: 'PRESENT',
      workMode: 'ON_SITE',
      breakMinutes: 60,
      shiftCode: 'DAY',
      notes: 'Regular biometric sync batch',
    });
  }
  const instructions = workbook.addWorksheet('Instructions');
  instructions.columns = [
    { header: 'Field', key: 'field', width: 20 },
    { header: 'Requirement', key: 'req', width: 18 },
    { header: 'Accepted Format / Notes', key: 'notes', width: 64 },
  ];
  instructions.addRows([
    { field: 'employeeCode', req: 'One ID Required', notes: 'Workspace employee code (or supply employeeId / externalBadgeId)' },
    { field: 'date', req: 'Required', notes: 'ISO date YYYY-MM-DD (UTC/workspace calendar date)' },
    { field: 'checkInAt', req: 'Optional', notes: 'ISO datetime (YYYY-MM-DDTHH:mm:ssZ) or HH:mm (resolved on row date)' },
    { field: 'checkOutAt', req: 'Optional', notes: 'ISO datetime or HH:mm (overnight checkout automatically handles +1 day if HH:mm <= checkIn HH:mm)' },
    { field: 'status', req: 'Optional', notes: 'PRESENT, LATE, HALF_DAY, ABSENT, ON_LEAVE, HOLIDAY, WEEKLY_OFF, REMOTE, ON_DUTY' },
    { field: 'workMode', req: 'Optional', notes: 'ON_SITE, REMOTE, HYBRID, FIELD' },
    { field: 'breakMinutes', req: 'Optional', notes: 'Non-negative integer minutes (0-480)' },
    { field: 'shiftCode', req: 'Optional', notes: 'Optional HRMS shift code override for validation/preview' },
    { field: 'notes', req: 'Optional', notes: 'Audit reason or import remark (formula characters neutralized automatically)' },
  ]);
  const arr = await workbook.xlsx.writeBuffer();
  return Buffer.isBuffer(arr) ? arr : Buffer.from(arr);
}

export async function generateImportErrorsXlsx(
  rowResults: Array<{
    rowNumber: number;
    employeeCode?: string | null;
    dateKey?: string | null;
    outcome: string;
    errors?: string[];
    warnings?: string[];
  }>,
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Import Row Report');
  sheet.columns = [
    { header: 'rowNumber', key: 'rowNumber', width: 12 },
    { header: 'employeeCode', key: 'employeeCode', width: 18 },
    { header: 'dateKey', key: 'dateKey', width: 14 },
    { header: 'outcome', key: 'outcome', width: 20 },
    { header: 'errors', key: 'errors', width: 48 },
    { header: 'warnings', key: 'warnings', width: 40 },
  ];
  sheet.getRow(1).font = { bold: true };
  for (const r of rowResults) {
    sheet.addRow({
      rowNumber: r.rowNumber,
      employeeCode: sanitizeSpreadsheetCell(r.employeeCode || ''),
      dateKey: sanitizeSpreadsheetCell(r.dateKey || ''),
      outcome: sanitizeSpreadsheetCell(r.outcome),
      errors: sanitizeSpreadsheetCell((r.errors || []).join('; ')),
      warnings: sanitizeSpreadsheetCell((r.warnings || []).join('; ')),
    });
  }
  const arr = await workbook.xlsx.writeBuffer();
  return Buffer.isBuffer(arr) ? arr : Buffer.from(arr);
}

/** A bare HH:mm is wall-clock time in the workspace's attendance timezone, never UTC. Full timestamps keep their own offset. */
export function parseRowTimeOnDate(dateKey: string, rawTime: string, timeZone?: string | null): Date | null {
  const val = rawTime.trim();
  if (!val) return null;
  if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(val)) {
    const [hh, mm, ss = '00'] = val.split(':');
    if (Number(hh) > 23 || Number(mm) > 59 || Number(ss) > 59) return null;
    const dt = localDateTimeInTzToUtc(dateKey, `${String(Number(hh)).padStart(2, '0')}:${mm}`, timeZone);
    return Number.isFinite(dt.getTime()) ? new Date(dt.getTime() + Number(ss) * 1000) : null;
  }
  const dt = new Date(val);
  return Number.isFinite(dt.getTime()) ? dt : null;
}

export interface AttendanceComparisonState {
  status: string;
  workMode: string;
  checkInAt: string | null;
  checkOutAt: string | null;
  workMinutes: number;
  expectedMinutes: number;
  breakMinutes: number;
  paidBreakMinutes: number;
  unpaidBreakMinutes: number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  undertimeMinutes: number;
  overtimeMinutes: number;
  approvedOvertimeMinutes: number;
  payableUnits: number;
  discrepancyCode: string | null;
  discrepancyStatus: string;
  verificationStatus: string;
  shiftId: string | null;
  shiftName?: string | null;
  shiftVersion?: number | null;
  policyId?: string | null;
  policyVersion?: number | null;
  payrollImpactEstimate?: {
    currency: string;
    dailyRate: number;
    estimatedPay: number;
    source: string;
  } | null;
}

export interface BeforeAfterDiffResult {
  before: AttendanceComparisonState;
  after: AttendanceComparisonState;
  deltas: {
    statusChanged: boolean;
    workModeChanged: boolean;
    checkInChanged: boolean;
    checkOutChanged: boolean;
    workMinutesDelta: number;
    breakMinutesDelta: number;
    lateMinutesDelta: number;
    earlyLeaveMinutesDelta: number;
    undertimeMinutesDelta: number;
    overtimeMinutesDelta: number;
    payableUnitsDelta: number;
    payrollImpactDelta: number | null;
  };
}

export function buildBeforeAfterDiff(
  before: AttendanceComparisonState,
  after: AttendanceComparisonState,
): BeforeAfterDiffResult {
  const round2 = (n: number) => roundDec(n, 2).toNumber();
  const payrollDelta =
    before.payrollImpactEstimate && after.payrollImpactEstimate
      ? round2(after.payrollImpactEstimate.estimatedPay - before.payrollImpactEstimate.estimatedPay)
      : null;

  return {
    before,
    after,
    deltas: {
      statusChanged: before.status !== after.status,
      workModeChanged: before.workMode !== after.workMode,
      checkInChanged: before.checkInAt !== after.checkInAt,
      checkOutChanged: before.checkOutAt !== after.checkOutAt,
      workMinutesDelta: after.workMinutes - before.workMinutes,
      breakMinutesDelta: after.breakMinutes - before.breakMinutes,
      lateMinutesDelta: after.lateMinutes - before.lateMinutes,
      earlyLeaveMinutesDelta: after.earlyLeaveMinutes - before.earlyLeaveMinutes,
      undertimeMinutesDelta: after.undertimeMinutes - before.undertimeMinutes,
      overtimeMinutesDelta: after.overtimeMinutes - before.overtimeMinutes,
      payableUnitsDelta: roundDec(dec(after.payableUnits).minus(dec(before.payableUnits)), 4).toNumber(),
      payrollImpactDelta: payrollDelta,
    },
  };
}

export function computeAttendanceStateHash(record: {
  status?: string | null;
  workMode?: string | null;
  checkInAt?: Date | string | null;
  checkOutAt?: Date | string | null;
  workMinutes?: number | null;
  overtimeMinutes?: number | null;
  payableUnits?: Prisma.Decimal.Value | number | null;
  discrepancyStatus?: string | null;
  discrepancyCode?: string | null;
  periodLockedAt?: Date | string | null;
  payrollLockedAt?: Date | string | null;
  updatedAt?: Date | string | null;
} | null): string {
  const normDate = (v: Date | string | null | undefined) => {
    if (!v) return null;
    const d = v instanceof Date ? v : new Date(v);
    return Number.isFinite(d.getTime()) ? d.toISOString() : null;
  };
  const canonical = record
    ? {
        exists: true,
        status: record.status || 'NONE',
        workMode: record.workMode || 'ON_SITE',
        checkInAt: normDate(record.checkInAt),
        checkOutAt: normDate(record.checkOutAt),
        workMinutes: Number(record.workMinutes || 0),
        overtimeMinutes: Number(record.overtimeMinutes || 0),
        payableUnits: decToNum(record.payableUnits, 4),
        discrepancyStatus: record.discrepancyStatus || 'NONE',
        discrepancyCode: record.discrepancyCode || null,
        periodLockedAt: normDate(record.periodLockedAt),
        payrollLockedAt: normDate(record.payrollLockedAt),
      }
    : { exists: false };

  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex').slice(0, 32);
}

export type OperationTypeForMakerChecker =
  | 'MANUAL'
  | 'BULK'
  | 'IMPORT'
  | 'REGULARIZATION'
  | 'DISPUTE'
  | 'MISSING_PUNCH'
  | 'SUPERVISOR'
  | 'REVERSAL';

export interface MakerCheckerEvaluationInput {
  operationType: OperationTypeForMakerChecker;
  config?: Partial<MakerCheckerPolicyConfig> | null;
  affectedRecordsCount: number;
  affectedEmployeesCount: number;
  oldestDateKey?: string | null;
  referenceDateKey?: string;
  maxWorkMinutesDelta?: number;
  maxOvertimeMinutesDelta?: number;
  maxPayableUnitsDelta?: number;
  touchesLockedOrClosingPeriod?: boolean;
  explicitSubmitForApproval?: boolean;
  replaceDerivedImport?: boolean;
  /** The change touches the attendance of the person making it. */
  touchesOwnRecord?: boolean;
  reason?: string | null;
  hasEvidence?: boolean;
}

export interface MakerCheckerEvaluationResult {
  requiresApproval: boolean;
  reasons: string[];
  reasonCodes: string[];
  validationErrors: string[];
  effectiveConfig: MakerCheckerPolicyConfig;
}

export function evaluateMakerCheckerRequirement(
  input: MakerCheckerEvaluationInput,
): MakerCheckerEvaluationResult {
  const cfg = normalizeMakerCheckerConfig(input.config || undefined, DEFAULT_MAKER_CHECKER_CONFIG);
  const reasons: string[] = [];
  const reasonCodes: string[] = [];
  const validationErrors: string[] = [];

  if (
    cfg.requireReasonForManualAndBulk &&
    ['MANUAL', 'BULK', 'REVERSAL', 'SUPERVISOR'].includes(input.operationType) &&
    !(input.reason || '').trim()
  ) {
    validationErrors.push('An audit reason is required by the active attendance policy.');
  }
  if (cfg.requireEvidenceForDisputes && input.operationType === 'DISPUTE' && !input.hasEvidence) {
    validationErrors.push('Supporting proof or attachment is required when raising an attendance dispute.');
  }

  if (input.explicitSubmitForApproval) {
    reasons.push('Submitted for maker-checker review by requester.');
    reasonCodes.push('EXPLICIT_SUBMISSION');
  }

  if (cfg.enabled) {
    if (input.operationType === 'MANUAL' && cfg.manualEntryRequiresApproval) {
      reasons.push('Policy mandates maker-checker approval for manual attendance entries.');
      reasonCodes.push('POLICY_MANUAL_APPROVAL_REQUIRED');
    }
    if (input.operationType === 'SUPERVISOR' && cfg.manualEntryRequiresApproval) {
      reasons.push('Policy mandates maker-checker approval for supervisor crew adjustments.');
      reasonCodes.push('POLICY_SUPERVISOR_APPROVAL_REQUIRED');
    }
    if (input.operationType === 'MISSING_PUNCH' && cfg.manualEntryRequiresApproval) {
      reasons.push('Policy mandates maker-checker approval for manually entered punch times.');
      reasonCodes.push('POLICY_MISSING_PUNCH_APPROVAL_REQUIRED');
    }
    if (input.touchesOwnRecord && cfg.blockSelfApproval) {
      reasons.push('You are changing your own attendance, so someone else has to approve it.');
      reasonCodes.push('OWN_RECORD_APPROVAL_REQUIRED');
    }
    if (input.operationType === 'REVERSAL') {
      reasons.push('Reversing a prior approved attendance adjustment requires maker-checker approval.');
      reasonCodes.push('REVERSAL_APPROVAL_REQUIRED');
    }
    if (input.touchesLockedOrClosingPeriod && cfg.manualEntryRequiresApprovalOnLockedOrClosingPeriod) {
      reasons.push('Operation targets a locked or closing payroll/attendance period.');
      reasonCodes.push('LOCKED_OR_CLOSING_PERIOD');
    }
    if (input.operationType === 'BULK') {
      if (cfg.bulkActionRequiresApproval) {
        reasons.push('Policy requires maker-checker approval for bulk attendance operations.');
        reasonCodes.push('POLICY_BULK_APPROVAL_REQUIRED');
      }
      if (cfg.bulkThresholdRecords !== null && input.affectedRecordsCount >= cfg.bulkThresholdRecords) {
        reasons.push(
          `Affected record count (${input.affectedRecordsCount}) reaches threshold (${cfg.bulkThresholdRecords}).`,
        );
        reasonCodes.push('BULK_RECORD_THRESHOLD_EXCEEDED');
      }
      if (cfg.bulkThresholdEmployees !== null && input.affectedEmployeesCount >= cfg.bulkThresholdEmployees) {
        reasons.push(
          `Affected employee count (${input.affectedEmployeesCount}) reaches threshold (${cfg.bulkThresholdEmployees}).`,
        );
        reasonCodes.push('BULK_EMPLOYEE_THRESHOLD_EXCEEDED');
      }
    }
    if (input.operationType === 'IMPORT') {
      if (cfg.importRequiresApproval) {
        reasons.push('Policy requires maker-checker approval before committing attendance imports.');
        reasonCodes.push('POLICY_IMPORT_APPROVAL_REQUIRED');
      }
      if (input.replaceDerivedImport) {
        reasons.push('Import strategy modifies existing attendance records and requires verification approval.');
        reasonCodes.push('IMPORT_REPLACE_APPROVAL_REQUIRED');
      }
      if (cfg.importThresholdRows !== null && input.affectedRecordsCount >= cfg.importThresholdRows) {
        reasons.push(
          `Imported row count (${input.affectedRecordsCount}) reaches threshold (${cfg.importThresholdRows}).`,
        );
        reasonCodes.push('IMPORT_ROW_THRESHOLD_EXCEEDED');
      }
    }
    if (cfg.historicalCorrectionRequiresApprovalDays !== null && input.oldestDateKey) {
      const refKey = input.referenceDateKey || new Date().toISOString().slice(0, 10);
      const refMs = Date.parse(`${refKey}T00:00:00.000Z`);
      const oldMs = Date.parse(`${input.oldestDateKey.slice(0, 10)}T00:00:00.000Z`);
      if (Number.isFinite(refMs) && Number.isFinite(oldMs)) {
        const ageDays = Math.floor((refMs - oldMs) / 86_400_000);
        if (ageDays > cfg.historicalCorrectionRequiresApprovalDays) {
          reasons.push(
            `Historical date ${input.oldestDateKey} is ${ageDays} days old (limit ${cfg.historicalCorrectionRequiresApprovalDays} days).`,
          );
          reasonCodes.push('HISTORICAL_AGE_THRESHOLD_EXCEEDED');
        }
      }
    }
    if (
      cfg.workMinutesDeltaApprovalThreshold !== null &&
      input.maxWorkMinutesDelta !== undefined &&
      Math.abs(input.maxWorkMinutesDelta) >= cfg.workMinutesDeltaApprovalThreshold
    ) {
      reasons.push(
        `Working time change (${Math.abs(input.maxWorkMinutesDelta)}m) reaches policy threshold (${cfg.workMinutesDeltaApprovalThreshold}m).`,
      );
      reasonCodes.push('WORK_MINUTES_DELTA_THRESHOLD_EXCEEDED');
    }
    if (
      cfg.overtimeMinutesDeltaApprovalThreshold !== null &&
      input.maxOvertimeMinutesDelta !== undefined &&
      Math.abs(input.maxOvertimeMinutesDelta) >= cfg.overtimeMinutesDeltaApprovalThreshold
    ) {
      reasons.push(
        `Overtime change (${Math.abs(input.maxOvertimeMinutesDelta)}m) reaches policy threshold (${cfg.overtimeMinutesDeltaApprovalThreshold}m).`,
      );
      reasonCodes.push('OVERTIME_DELTA_THRESHOLD_EXCEEDED');
    }
    if (
      cfg.payableUnitsDeltaApprovalThreshold !== null &&
      input.maxPayableUnitsDelta !== undefined &&
      Math.abs(input.maxPayableUnitsDelta) >= cfg.payableUnitsDeltaApprovalThreshold
    ) {
      reasons.push(
        `Payable unit delta (${Math.abs(input.maxPayableUnitsDelta)}) reaches threshold (${cfg.payableUnitsDeltaApprovalThreshold}).`,
      );
      reasonCodes.push('PAYABLE_UNITS_DELTA_THRESHOLD_EXCEEDED');
    }
  }

  return {
    requiresApproval: reasons.length > 0,
    reasons,
    reasonCodes,
    validationErrors,
    effectiveConfig: cfg,
  };
}

export type MissingPunchCategory =
  | 'MISSING_CHECK_IN'
  | 'MISSING_CHECK_OUT'
  | 'UNCLOSED_BREAK'
  | 'OVERLAPPING_SESSIONS'
  | 'INCOMPLETE_SPLIT_SEGMENT'
  | 'CONFLICTING_TIMESTAMPS'
  | 'UNSYNCED_OFFLINE'
  | 'BIOMETRIC_MAPPING_FAILURE'
  | 'SHIFT_MISMATCH';

export interface MissingPunchSuggestion {
  isSuggestionOnly: true;
  category: MissingPunchCategory;
  suggestedCheckInAt: string | null;
  suggestedCheckOutAt: string | null;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  basis: string;
}

export function generateMissingPunchSuggestion(params: {
  dateKey: string;
  checkInAt?: Date | string | null;
  checkOutAt?: Date | string | null;
  shiftStartTime?: string | null;
  shiftEndTime?: string | null;
  isOvernightShift?: boolean;
  discrepancyCode?: string | null;
  hasOpenBreak?: boolean;
  hasOverlappingSessions?: boolean;
  hasOfflineConflict?: boolean;
  /** Shift hours are wall-clock times in this timezone. */
  timeZone?: string | null;
}): MissingPunchSuggestion {
  const { dateKey, checkInAt, checkOutAt, shiftStartTime, shiftEndTime, isOvernightShift } = params;
  const startHhMm = shiftStartTime && /^\d{2}:\d{2}/.test(shiftStartTime) ? shiftStartTime.slice(0, 5) : '09:00';
  const endHhMm = shiftEndTime && /^\d{2}:\d{2}/.test(shiftEndTime) ? shiftEndTime.slice(0, 5) : '18:00';

  const shiftStartIso = localDateTimeInTzToUtc(dateKey, startHhMm, params.timeZone).toISOString();
  let endDateKey = dateKey;
  if (isOvernightShift || endHhMm <= startHhMm) {
    const d = new Date(`${dateKey}T00:00:00.000Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    endDateKey = d.toISOString().slice(0, 10);
  }
  const shiftEndIso = localDateTimeInTzToUtc(endDateKey, endHhMm, params.timeZone).toISOString();

  let category: MissingPunchCategory = 'MISSING_CHECK_OUT';
  const code = (params.discrepancyCode || '').toUpperCase();
  if (params.hasOfflineConflict || code.includes('OFFLINE')) category = 'UNSYNCED_OFFLINE';
  else if (code.includes('BIOMETRIC') || code.includes('CREDENTIAL')) category = 'BIOMETRIC_MAPPING_FAILURE';
  else if (params.hasOverlappingSessions || code.includes('OVERLAP')) category = 'OVERLAPPING_SESSIONS';
  else if (params.hasOpenBreak || code.includes('BREAK')) category = 'UNCLOSED_BREAK';
  else if (code.includes('CONFLICT') || code.includes('TIMESTAMP')) category = 'CONFLICTING_TIMESTAMPS';
  else if (code.includes('SPLIT')) category = 'INCOMPLETE_SPLIT_SEGMENT';
  else if (!checkInAt && checkOutAt) category = 'MISSING_CHECK_IN';
  else if (checkInAt && !checkOutAt) category = 'MISSING_CHECK_OUT';
  else category = 'SHIFT_MISMATCH';

  return {
    isSuggestionOnly: true,
    category,
    suggestedCheckInAt: !checkInAt ? shiftStartIso : null,
    suggestedCheckOutAt: !checkOutAt ? shiftEndIso : null,
    confidence: shiftStartTime && shiftEndTime ? 'MEDIUM' : 'LOW',
    basis: shiftStartTime && shiftEndTime
      ? `Suggested from assigned shift window (${startHhMm}–${endHhMm}). Requires human verification before saving.`
      : 'Suggested from workspace baseline hours (09:00–18:00). Requires human verification before saving.',
  };
}
