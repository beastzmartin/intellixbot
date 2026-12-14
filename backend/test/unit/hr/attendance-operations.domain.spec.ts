import {
  buildBeforeAfterDiff,
  computeAttendanceStateHash,
  evaluateMakerCheckerRequirement,
  generateImportErrorsXlsx,
  generateImportTemplateXlsx,
  generateMissingPunchSuggestion,
  parseRowTimeOnDate,
  parseCsvText,
  parseXlsxBuffer,
  sanitizeImportedText,
  sanitizeSpreadsheetCell,
  suggestColumnMapping,
  toCsvString,
} from '../../../src/modules/hr/domain/attendance-operations.domain';
import { normalizeMakerCheckerConfig } from '../../../src/modules/hr/domain/attendance-policy.domain';

describe('Attendance 3.0 Part 07 — Workforce Operations & Maker-Checker Domain', () => {
  describe('Spreadsheet sanitization & RFC 4180 CSV / ExcelJS XLSX handling', () => {
    it('neutralizes formula-injection prefixes on CSV/XLSX export', () => {
      expect(sanitizeSpreadsheetCell('=CMD|"/C calc"!A0')).toBe('\'=CMD|"/C calc"!A0');
      expect(sanitizeSpreadsheetCell('+1+1')).toBe("'+1+1");
      expect(sanitizeSpreadsheetCell('-2+3')).toBe("'-2+3");
      expect(sanitizeSpreadsheetCell('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");
      expect(sanitizeSpreadsheetCell('Regular note')).toBe('Regular note');
      expect(sanitizeImportedText('=HYPERLINK("http://bad")')).toBe('HYPERLINK("http://bad")');
    });

    it('parses UTF-8 BOM RFC 4180 CSV with quoted commas and escapes output cells', () => {
      const csv = '\uFEFFemployee_code,date,check_in,check_out,notes\r\nEMP-01,2026-12-01,09:00,18:00,"Late, traffic delay"';
      const parsed = parseCsvText(csv);
      expect(parsed.headers).toEqual(['employee_code', 'date', 'check_in', 'check_out', 'notes']);
      expect(parsed.rows).toHaveLength(1);
      expect(parsed.rows[0].notes).toBe('Late, traffic delay');

      const mapping = suggestColumnMapping(parsed.headers);
      expect(mapping.employeeCode).toBe('employee_code');
      expect(mapping.date).toBe('date');
      expect(mapping.checkInAt).toBe('check_in');
      expect(mapping.checkOutAt).toBe('check_out');
      expect(mapping.notes).toBe('notes');

      const exported = toCsvString(['employeeCode', 'notes'], [['EMP-01', '=EVIL()']]);
      expect(exported).toContain("'=EVIL()");
    });

    it('generates real multi-sheet XLSX import template and round-trips it cleanly via exceljs', async () => {
      const xlsxBuf = await generateImportTemplateXlsx(true);
      expect(Buffer.isBuffer(xlsxBuf)).toBe(true);
      expect(xlsxBuf.length).toBeGreaterThan(2000);

      const parsed = await parseXlsxBuffer(xlsxBuf);
      expect(parsed.sheetName).toBe('Attendance Import');
      expect(parsed.headers).toContain('employeeCode');
      expect(parsed.headers).toContain('date');
      expect(parsed.rows).toHaveLength(1);
      expect(parsed.rows[0].employeeCode).toBe('EMP-001');
      expect(parsed.rows[0].date).toBe('2026-12-01');
    });

    it('generates sanitized XLSX error report buffer', async () => {
      const errBuf = await generateImportErrorsXlsx([
        { rowNumber: 2, employeeCode: '=EMP', dateKey: '2026-12-01', outcome: 'ERROR', errors: ['=CMD()'] },
      ]);
      const reparsed = await parseXlsxBuffer(errBuf);
      expect(reparsed.rows[0].employeeCode).toBe("'=EMP");
      expect(reparsed.rows[0].errors).toBe("'=CMD()");
    });
  });

  describe('Maker-Checker evaluation rules', () => {
    it('triggers approval on manual policy flag, bulk threshold, historical age, OT delta & locked periods', () => {
      const cfg = normalizeMakerCheckerConfig({
        enabled: true,
        manualEntryRequiresApproval: true,
        bulkThresholdRecords: 10,
        bulkThresholdEmployees: 5,
        historicalCorrectionRequiresApprovalDays: 7,
        workMinutesDeltaApprovalThreshold: 120,
        overtimeMinutesDeltaApprovalThreshold: 60,
        payableUnitsDeltaApprovalThreshold: 0.5,
        importThresholdRows: 20,
        requireReasonForManualAndBulk: true,
        requireEvidenceForDisputes: true,
      });

      const manualRes = evaluateMakerCheckerRequirement({
        operationType: 'MANUAL',
        config: cfg,
        affectedRecordsCount: 1,
        affectedEmployeesCount: 1,
        oldestDateKey: '2026-11-10',
        referenceDateKey: '2026-12-01',
        maxWorkMinutesDelta: 150,
        maxOvertimeMinutesDelta: 90,
        maxPayableUnitsDelta: 1,
        touchesLockedOrClosingPeriod: true,
        reason: 'Missed biometric punch',
      });

      expect(manualRes.requiresApproval).toBe(true);
      expect(manualRes.validationErrors).toHaveLength(0);
      expect(manualRes.reasonCodes).toEqual(
        expect.arrayContaining([
          'POLICY_MANUAL_APPROVAL_REQUIRED',
          'LOCKED_OR_CLOSING_PERIOD',
          'HISTORICAL_AGE_THRESHOLD_EXCEEDED',
          'WORK_MINUTES_DELTA_THRESHOLD_EXCEEDED',
          'OVERTIME_DELTA_THRESHOLD_EXCEEDED',
          'PAYABLE_UNITS_DELTA_THRESHOLD_EXCEEDED',
        ]),
      );

      const bulkRes = evaluateMakerCheckerRequirement({
        operationType: 'BULK',
        config: cfg,
        affectedRecordsCount: 12,
        affectedEmployeesCount: 6,
        reason: '',
      });
      expect(bulkRes.requiresApproval).toBe(true);
      expect(bulkRes.validationErrors).toHaveLength(1);
      expect(bulkRes.reasonCodes).toEqual(
        expect.arrayContaining(['BULK_RECORD_THRESHOLD_EXCEEDED', 'BULK_EMPLOYEE_THRESHOLD_EXCEEDED']),
      );

      const disputeNoEvidence = evaluateMakerCheckerRequirement({
        operationType: 'DISPUTE',
        config: cfg,
        affectedRecordsCount: 1,
        affectedEmployeesCount: 1,
        hasEvidence: false,
      });
      expect(disputeNoEvidence.validationErrors.length).toBeGreaterThan(0);
    });
  });

  describe('Before/After diff, stale hash & missing punch classification', () => {
    it('computes accurate deltas and detects attendance record hash drift', () => {
      const base = {
        status: 'LATE',
        workMode: 'ON_SITE',
        checkInAt: '2026-12-01T10:00:00.000Z',
        checkOutAt: '2026-12-01T17:00:00.000Z',
        workMinutes: 420,
        expectedMinutes: 480,
        breakMinutes: 30,
        paidBreakMinutes: 30,
        unpaidBreakMinutes: 0,
        lateMinutes: 60,
        earlyLeaveMinutes: 0,
        undertimeMinutes: 60,
        overtimeMinutes: 0,
        approvedOvertimeMinutes: 0,
        payableUnits: 1,
        discrepancyCode: null,
        discrepancyStatus: 'NONE',
        verificationStatus: 'VERIFIED',
        shiftId: 's1',
      };
      const next = {
        ...base,
        status: 'PRESENT',
        checkInAt: '2026-12-01T09:00:00.000Z',
        checkOutAt: '2026-12-01T19:00:00.000Z',
        workMinutes: 540,
        lateMinutes: 0,
        undertimeMinutes: 0,
        overtimeMinutes: 60,
        approvedOvertimeMinutes: 60,
      };
      const diff = buildBeforeAfterDiff(base, next);
      expect(diff.deltas.statusChanged).toBe(true);
      expect(diff.deltas.workMinutesDelta).toBe(120);
      expect(diff.deltas.lateMinutesDelta).toBe(-60);
      expect(diff.deltas.overtimeMinutesDelta).toBe(60);

      const h1 = computeAttendanceStateHash(base);
      const h2 = computeAttendanceStateHash(next);
      expect(h1).not.toBe(h2);
      expect(computeAttendanceStateHash(null)).not.toBe(h1);
    });

    it('classifies missing punches and marks suggestions explicitly non-authoritative', () => {
      const outMissing = generateMissingPunchSuggestion({
        dateKey: '2026-12-01',
        checkInAt: '2026-12-01T09:00:00.000Z',
        checkOutAt: null,
        shiftStartTime: '09:00',
        shiftEndTime: '18:00',
      });
      expect(outMissing.isSuggestionOnly).toBe(true);
      expect(outMissing.category).toBe('MISSING_CHECK_OUT');
      expect(outMissing.suggestedCheckOutAt).toBe('2026-12-01T18:00:00.000Z');
      expect(outMissing.suggestedCheckInAt).toBeNull();

      const openBreak = generateMissingPunchSuggestion({
        dateKey: '2026-12-01',
        checkInAt: '2026-12-01T09:00:00.000Z',
        checkOutAt: null,
        hasOpenBreak: true,
      });
      expect(openBreak.category).toBe('UNCLOSED_BREAK');
    });
  });

  describe('Policy cannot be switched off by the client, and local times stay local', () => {
    const policy = { enabled: true, manualEntryRequiresApproval: true, blockSelfApproval: true };
    const base = { affectedRecordsCount: 1, affectedEmployeesCount: 1, reason: 'x' };

    it.each(['MANUAL', 'SUPERVISOR', 'MISSING_PUNCH', 'REVERSAL'] as const)('%s needs approval whatever the client flag says', (operationType) => {
      for (const explicitSubmitForApproval of [true, false, undefined]) {
        expect(evaluateMakerCheckerRequirement({ ...base, operationType, config: policy, explicitSubmitForApproval }).requiresApproval).toBe(true);
      }
    });

    it('sends a change to your own record to somebody else unless the workspace allows self approval', () => {
      const open = { enabled: true, manualEntryRequiresApproval: false };
      const own = { ...base, operationType: 'MANUAL' as const, touchesOwnRecord: true };
      expect(evaluateMakerCheckerRequirement({ ...own, config: { ...open, blockSelfApproval: true } }).reasonCodes).toEqual(['OWN_RECORD_APPROVAL_REQUIRED']);
      expect(evaluateMakerCheckerRequirement({ ...own, config: { ...open, blockSelfApproval: false } }).requiresApproval).toBe(false);
    });

    it('reads HH:mm as workspace time, and leaves full timestamps alone', () => {
      expect(parseRowTimeOnDate('2026-12-10', '18:15', 'Asia/Kolkata')?.toISOString()).toBe('2026-12-10T12:45:00.000Z');
      expect(parseRowTimeOnDate('2026-07-01', '09:00', 'America/New_York')?.toISOString()).toBe('2026-07-01T13:00:00.000Z');
      expect(parseRowTimeOnDate('2026-12-10', '2026-12-10T18:15:00+05:30', 'UTC')?.toISOString()).toBe('2026-12-10T12:45:00.000Z');
      expect(parseRowTimeOnDate('2026-12-10', '25:00', 'UTC')).toBeNull();
    });
  });
});
