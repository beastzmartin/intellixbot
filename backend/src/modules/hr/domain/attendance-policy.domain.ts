import {
  CalculateAttendanceInput,
  CalculatedAttendanceOutcome,
  EffectiveAttendancePolicy,
  calculateAttendanceOutcome,
  buildShiftWindowAnchors,
} from './attendance-calculator';
import {
  DEFAULT_FIELD_POLICY_CONFIG,
  FieldPolicyConfig,
  normalizeFieldPolicyConfig,
} from './field-workforce.domain';
import {
  DEFAULT_RISK_POLICY_CONFIG,
  PolicyRiskAction,
  RiskPolicyConfig,
  VerificationFactorResult,
  VerificationFactorStatus,
  isIpInCidr,
} from './attendance-verification.domain';
import { categorizeOvertimeMinutes } from '../../hrms/domain/hrms-attendance-integration.domain';

/**
 * Attendance 3.0 Part 02 — Pure Attendance Policy Domain Engine
 *
 * Deterministic, side-effect-free types, templates, conflict detection, hierarchical precedence resolution,
 * punch rounding, break categorization, punctuality budgets, overtime categorization & comp-off qualification helpers.
 */

export const POLICY_SCOPE_TYPES = [
  'EMPLOYEE',
  'TEAM',
  'DEPARTMENT',
  'BRANCH',
  'LOCATION',
  'DESIGNATION',
  'EMPLOYMENT_TYPE',
  'WORK_MODE',
  'CATEGORY',
  'WORKSPACE',
] as const;

export type PolicyScopeType = (typeof POLICY_SCOPE_TYPES)[number];

export const DEFAULT_POLICY_SCOPE_PRIORITY: PolicyScopeType[] = [
  'EMPLOYEE',
  'TEAM',
  'DEPARTMENT',
  'BRANCH',
  'LOCATION',
  'DESIGNATION',
  'EMPLOYMENT_TYPE',
  'WORK_MODE',
  'CATEGORY',
  'WORKSPACE',
];

export type PunchRoundingDirection = 'NONE' | 'NEAREST' | 'UP' | 'DOWN' | 'FAVOR_EMPLOYEE';
export type WorkScheduleMode = 'SHIFT_BASED' | 'FIXED_DURATION' | 'FLEXIBLE';
export type CompOffPreference = 'OVERTIME_PAY' | 'COMP_OFF' | 'EMPLOYEE_CHOICE';

export interface PolicyBreakCategoryRule {
  key: string;
  label: string;
  isPaid: boolean;
  minMinutes: number;
  maxMinutes: number;
  maxPerDay: number;
  scheduledWindowStart?: string | null;
  scheduledWindowEnd?: string | null;
  mandatory?: boolean;
}

export interface ProgressiveWarningRule {
  countThreshold: number;
  level: 'VERBAL_REMINDER' | 'WRITTEN_NOTICE' | 'HR_ESCALATION';
  notifyManager: boolean;
}

export interface AttendancePolicyRuleSet {
  // Working hours & rounding
  workModeScheduleType: WorkScheduleMode;
  fixedDailyExpectedMinutes: number | null;
  weeklyTargetMinutes: number | null;
  minFullDayMinutes: number | null;
  halfDayThresholdRatio: number;
  minHalfDayMinutes: number | null;
  minPayableWorkMinutes: number;
  undertimeThresholdMinutes: number;
  punchRoundingIntervalMinutes: 0 | 5 | 10 | 15 | 30 | 60;
  punchRoundingDirection: PunchRoundingDirection;
  flexibleWindowMinutes: number;
  flexCoreStart: string | null;
  flexCoreEnd: string | null;
  maxSessionDurationMinutes: number | null;
  allowMultipleSessionsPerDay: boolean;
  maxDailySessions: number | null;

  // Punctuality & late arrival
  graceMinutes: number;
  earlyDepartureGraceMinutes: number;
  allowedLateOccurrencesPerPeriod: number | null;
  repeatedLateThresholdPerMonth: number | null;
  monthlyLateMinuteAllowance: number | null;
  progressiveWarningLevels: ProgressiveWarningRule[];
  lateDeduction: {
    enabled: boolean;
    thresholdMinutes: number;
    latesPerHalfDay: number;
    latesPerFullDay: number;
    requiresApprovalBeforePayrollDeduction: boolean;
  };

  // Advanced break management
  paidBreakMinutes: number;
  unpaidBreakMaxMinutes: number | null;
  maxBreakCountPerDay: number | null;
  mandatoryBreakMinimumMinutes: number;
  mandatoryBreakAfterMinutes: number | null;
  implicitBreakMinWorkedMinutes: number | null;
  checkoutDuringBreakPolicy: 'AUTO_CLOSE_BREAK' | 'BLOCK';
  breakCategories: PolicyBreakCategoryRule[];

  // Overtime & compensatory off
  overtimeEnabled: boolean;
  overtimeRequiresApproval: boolean;
  overtimePreApprovalRequired: boolean;
  overtimeThresholdMinutes: number | null;
  minOvertimeQualificationMinutes: number;
  maxDailyOvertimeMinutes: number | null;
  maxWeeklyOvertimeMinutes: number | null;
  maxMonthlyOvertimeMinutes: number | null;
  overtimeAutoApproveBelowMinutes: number | null;
  overtimeMultipliers: {
    weekday: number;
    weekend: number;
    holiday: number;
    night: number;
  };
  nightWindowStart: string;
  nightWindowEnd: string;
  compOffEnabled: boolean;
  compOffHalfDayThresholdMinutes: number;
  compOffFullDayThresholdMinutes: number;
  compOffExpiryDays: number | null;
  compOffCompensationPreference: CompOffPreference;

  // Verification & location controls
  allowedMethods: string[];
  allowedWorkModes: string[];
  allowRemoteCheckIn: boolean;
  allowWfh: boolean;
  gpsMode: 'OFF' | 'OPTIONAL' | 'REQUIRED_ON_SITE' | 'REQUIRED_ALL';
  qrVerificationMode: 'OFF' | 'OPTIONAL' | 'REQUIRED_ON_SITE';
  selfieVerificationMode: 'OFF' | 'OPTIONAL' | 'REQUIRED_ON_SITE' | 'REQUIRED_ALL';
  biometricMode: 'OFF' | 'OPTIONAL' | 'REQUIRED_ON_SITE';
  manualEntryMode: 'ALLOWED' | 'APPROVAL_REQUIRED' | 'PROHIBITED';
  /** Per work mode list of acceptable proof combinations (inner array = AND, outer array = OR). */
  verificationCombinations: Record<string, string[][]>;
  geofenceEnforcement: 'WARN' | 'BLOCK' | 'FLAG_DISCREPANCY';
  geofenceBoundaryToleranceMeters: number;
  maxGpsAccuracyMeters: number | null;
  allowedLocationIds: string[];
  allowOfflineCheckIn: boolean;
  offlineMaxAgeHours: number;

  // Part 04 verification, network, device trust, liveness & risk governance
  gpsMaxAgeSeconds: number;
  gpsFutureSkewSeconds: number;
  mockLocationPolicy: 'ALLOW_LOG' | 'WARN' | 'REQUIRE_ADDITIONAL_VERIFICATION' | 'FLAG_REVIEW' | 'BLOCK';
  checkOutVerificationPolicy: 'INHERIT' | 'GPS_ONLY' | 'CUSTOM';
  checkOutVerificationCombinations: Record<string, string[][]>;
  networkVerificationMode: 'OFF' | 'OPTIONAL' | 'REQUIRED_ON_SITE' | 'REQUIRED_ALL';
  allowedNetworkCidrs: string[];
  branchNetworkCidrs: Record<string, string[]>;
  networkVpnExceptionModes: string[];
  networkFailurePolicy: 'ALLOW_LOG' | 'WARN' | 'REQUIRE_ADDITIONAL_VERIFICATION' | 'FLAG_REVIEW' | 'BLOCK';
  deviceTrustMode: 'OFF' | 'OPTIONAL_REGISTER' | 'REQUIRED_EXISTING' | 'REQUIRE_APPROVAL';
  maxRegisteredDevicesPerEmployee: number;
  autoTrustFirstDevice: boolean;
  requireApprovalForNewDevice: boolean;
  deviceTrustExpiryDays: number | null;
  selfieChallengeRequired: boolean;
  selfieChallengeTtlSeconds: number;
  selfieRequireLiveCapture: boolean;
  selfieAllowAccessibilityFallback: boolean;
  selfieRetentionDays: number | null;
  livenessMode: 'OFF' | 'RANDOMIZED_PROMPT' | 'PROVIDER';
  livenessMinConfidence: number;
  livenessInconclusivePolicy: 'FLAG_REVIEW' | 'BLOCK';
  riskPolicy: RiskPolicyConfig;

  // Absence, missing punch & regularization
  absencePolicy: 'AUTO_ABSENT_LOP' | 'FLAG_FOR_REVIEW';
  requireCheckoutAfterHours: number;
  missingPunchGraceHours: number;
  autoCheckoutAfterHours: number | null;
  regularizationSubmissionWindowDays: number | null;
  maxRegularizationRequestsPerMonth: number | null;
  regularizationRequireReason: boolean;
  regularizationRequireEvidence: boolean;
  regularizationRequiresApproval: boolean;
  repeatedViolationThreshold: number;
  repeatedViolationWindowDays: number;
  makerChecker: MakerCheckerPolicyConfig;
  fieldPolicy: FieldPolicyConfig;
}

export type MakerCheckerApproverNode =
  | 'REPORTING_MANAGER'
  | 'BRANCH_HEAD'
  | 'DEPARTMENT_HEAD'
  | 'HR_MANAGER'
  | 'WORKSPACE_OWNER';

export interface MakerCheckerPolicyConfig {
  enabled: boolean;
  manualEntryRequiresApproval: boolean;
  manualEntryRequiresApprovalOnLockedOrClosingPeriod: boolean;
  bulkActionRequiresApproval: boolean;
  bulkThresholdRecords: number | null;
  bulkThresholdEmployees: number | null;
  importRequiresApproval: boolean;
  importThresholdRows: number | null;
  historicalCorrectionRequiresApprovalDays: number | null;
  workMinutesDeltaApprovalThreshold: number | null;
  overtimeMinutesDeltaApprovalThreshold: number | null;
  payableUnitsDeltaApprovalThreshold: number | null;
  blockSelfApproval: boolean;
  requireReasonForManualAndBulk: boolean;
  requireEvidenceForDisputes: boolean;
  slaDeadlineHours: number;
  slaReminderHours: number;
  slaEscalationHours: number;
  escalationTarget: 'MANAGERS_MANAGER' | 'DEPARTMENT_HEAD' | 'HR_ADMIN' | 'WORKSPACE_OWNER';
  defaultChain: MakerCheckerApproverNode[];
}

export const DEFAULT_MAKER_CHECKER_CONFIG: MakerCheckerPolicyConfig = {
  enabled: true,
  manualEntryRequiresApproval: false,
  manualEntryRequiresApprovalOnLockedOrClosingPeriod: true,
  bulkActionRequiresApproval: false,
  bulkThresholdRecords: null,
  bulkThresholdEmployees: null,
  importRequiresApproval: false,
  importThresholdRows: null,
  historicalCorrectionRequiresApprovalDays: null,
  workMinutesDeltaApprovalThreshold: null,
  overtimeMinutesDeltaApprovalThreshold: null,
  payableUnitsDeltaApprovalThreshold: null,
  blockSelfApproval: true,
  requireReasonForManualAndBulk: false,
  requireEvidenceForDisputes: false,
  slaDeadlineHours: 48,
  slaReminderHours: 24,
  slaEscalationHours: 72,
  escalationTarget: 'HR_ADMIN',
  defaultChain: ['REPORTING_MANAGER', 'HR_MANAGER'],
};

const VALID_MC_NODES: MakerCheckerApproverNode[] = [
  'REPORTING_MANAGER',
  'BRANCH_HEAD',
  'DEPARTMENT_HEAD',
  'HR_MANAGER',
  'WORKSPACE_OWNER',
];

export function normalizeMakerCheckerConfig(
  raw: Record<string, any> | null | undefined,
  base: MakerCheckerPolicyConfig = DEFAULT_MAKER_CHECKER_CONFIG,
): MakerCheckerPolicyConfig {
  const m = raw || {};
  const chainRaw = Array.isArray(m.defaultChain)
    ? m.defaultChain
        .map((x: any) => String(x || '').toUpperCase())
        .filter((x: string): x is MakerCheckerApproverNode => VALID_MC_NODES.includes(x as MakerCheckerApproverNode))
    : [];
  const escTarget = ['MANAGERS_MANAGER', 'DEPARTMENT_HEAD', 'HR_ADMIN', 'WORKSPACE_OWNER'].includes(
    String(m.escalationTarget || '').toUpperCase(),
  )
    ? (String(m.escalationTarget).toUpperCase() as MakerCheckerPolicyConfig['escalationTarget'])
    : base.escalationTarget;

  return {
    enabled: m.enabled !== undefined ? Boolean(m.enabled) : base.enabled,
    manualEntryRequiresApproval:
      m.manualEntryRequiresApproval !== undefined
        ? Boolean(m.manualEntryRequiresApproval)
        : base.manualEntryRequiresApproval,
    manualEntryRequiresApprovalOnLockedOrClosingPeriod:
      m.manualEntryRequiresApprovalOnLockedOrClosingPeriod !== undefined
        ? Boolean(m.manualEntryRequiresApprovalOnLockedOrClosingPeriod)
        : base.manualEntryRequiresApprovalOnLockedOrClosingPeriod,
    bulkActionRequiresApproval:
      m.bulkActionRequiresApproval !== undefined
        ? Boolean(m.bulkActionRequiresApproval)
        : base.bulkActionRequiresApproval,
    bulkThresholdRecords: numOrNull(m.bulkThresholdRecords, base.bulkThresholdRecords, 1, 5000),
    bulkThresholdEmployees: numOrNull(m.bulkThresholdEmployees, base.bulkThresholdEmployees, 1, 2000),
    importRequiresApproval:
      m.importRequiresApproval !== undefined ? Boolean(m.importRequiresApproval) : base.importRequiresApproval,
    importThresholdRows: numOrNull(m.importThresholdRows, base.importThresholdRows, 1, 10000),
    historicalCorrectionRequiresApprovalDays: numOrNull(
      m.historicalCorrectionRequiresApprovalDays,
      base.historicalCorrectionRequiresApprovalDays,
      1,
      3650,
    ),
    workMinutesDeltaApprovalThreshold: numOrNull(
      m.workMinutesDeltaApprovalThreshold,
      base.workMinutesDeltaApprovalThreshold,
      1,
      1440,
    ),
    overtimeMinutesDeltaApprovalThreshold: numOrNull(
      m.overtimeMinutesDeltaApprovalThreshold,
      base.overtimeMinutesDeltaApprovalThreshold,
      1,
      1440,
    ),
    payableUnitsDeltaApprovalThreshold:
      m.payableUnitsDeltaApprovalThreshold === null
        ? null
        : m.payableUnitsDeltaApprovalThreshold !== undefined
          ? clampNum(m.payableUnitsDeltaApprovalThreshold, 0.1, 31)
          : base.payableUnitsDeltaApprovalThreshold,
    blockSelfApproval: m.blockSelfApproval !== undefined ? Boolean(m.blockSelfApproval) : base.blockSelfApproval,
    requireReasonForManualAndBulk:
      m.requireReasonForManualAndBulk !== undefined
        ? Boolean(m.requireReasonForManualAndBulk)
        : base.requireReasonForManualAndBulk,
    requireEvidenceForDisputes:
      m.requireEvidenceForDisputes !== undefined
        ? Boolean(m.requireEvidenceForDisputes)
        : base.requireEvidenceForDisputes,
    slaDeadlineHours: Math.max(1, Math.min(720, Math.round(Number(m.slaDeadlineHours ?? base.slaDeadlineHours) || 48))),
    slaReminderHours: Math.max(1, Math.min(720, Math.round(Number(m.slaReminderHours ?? base.slaReminderHours) || 24))),
    slaEscalationHours: Math.max(
      1,
      Math.min(720, Math.round(Number(m.slaEscalationHours ?? base.slaEscalationHours) || 72)),
    ),
    escalationTarget: escTarget,
    defaultChain: chainRaw.length > 0 ? chainRaw : base.defaultChain,
  };
}

export const DEFAULT_BREAK_CATEGORIES: PolicyBreakCategoryRule[] = [
  {
    key: 'LUNCH',
    label: 'Lunch Break',
    isPaid: false,
    minMinutes: 15,
    maxMinutes: 90,
    maxPerDay: 1,
    scheduledWindowStart: null,
    scheduledWindowEnd: null,
    mandatory: false,
  },
  {
    key: 'TEA',
    label: 'Tea / Coffee Break',
    isPaid: true,
    minMinutes: 5,
    maxMinutes: 25,
    maxPerDay: 2,
    scheduledWindowStart: null,
    scheduledWindowEnd: null,
    mandatory: false,
  },
  {
    key: 'PERSONAL',
    label: 'Personal Break',
    isPaid: false,
    minMinutes: 1,
    maxMinutes: 45,
    maxPerDay: 2,
    scheduledWindowStart: null,
    scheduledWindowEnd: null,
    mandatory: false,
  },
  {
    key: 'REST',
    label: 'Rest Break',
    isPaid: true,
    minMinutes: 5,
    maxMinutes: 30,
    maxPerDay: 2,
    scheduledWindowStart: null,
    scheduledWindowEnd: null,
    mandatory: false,
  },
];

export const DEFAULT_ATTENDANCE_POLICY_RULESET: AttendancePolicyRuleSet = {
  workModeScheduleType: 'SHIFT_BASED',
  fixedDailyExpectedMinutes: null,
  weeklyTargetMinutes: null,
  minFullDayMinutes: null,
  halfDayThresholdRatio: 0.55,
  minHalfDayMinutes: null,
  minPayableWorkMinutes: 0,
  undertimeThresholdMinutes: 0,
  punchRoundingIntervalMinutes: 0,
  punchRoundingDirection: 'NONE',
  flexibleWindowMinutes: 0,
  flexCoreStart: null,
  flexCoreEnd: null,
  maxSessionDurationMinutes: null,
  allowMultipleSessionsPerDay: true,
  maxDailySessions: null,

  graceMinutes: 15,
  earlyDepartureGraceMinutes: 0,
  allowedLateOccurrencesPerPeriod: null,
  repeatedLateThresholdPerMonth: null,
  monthlyLateMinuteAllowance: null,
  progressiveWarningLevels: [],
  lateDeduction: {
    enabled: false,
    thresholdMinutes: 15,
    latesPerHalfDay: 3,
    latesPerFullDay: 6,
    requiresApprovalBeforePayrollDeduction: true,
  },

  paidBreakMinutes: 0,
  unpaidBreakMaxMinutes: null,
  maxBreakCountPerDay: null,
  mandatoryBreakMinimumMinutes: 0,
  mandatoryBreakAfterMinutes: null,
  implicitBreakMinWorkedMinutes: null,
  checkoutDuringBreakPolicy: 'AUTO_CLOSE_BREAK',
  breakCategories: DEFAULT_BREAK_CATEGORIES,

  overtimeEnabled: true,
  overtimeRequiresApproval: true,
  overtimePreApprovalRequired: false,
  overtimeThresholdMinutes: null,
  minOvertimeQualificationMinutes: 15,
  maxDailyOvertimeMinutes: null,
  maxWeeklyOvertimeMinutes: null,
  maxMonthlyOvertimeMinutes: null,
  overtimeAutoApproveBelowMinutes: null,
  overtimeMultipliers: {
    weekday: 1.5,
    weekend: 2.0,
    holiday: 2.5,
    night: 1.75,
  },
  nightWindowStart: '22:00',
  nightWindowEnd: '06:00',
  compOffEnabled: true,
  compOffHalfDayThresholdMinutes: 180,
  compOffFullDayThresholdMinutes: 360,
  compOffExpiryDays: 90,
  compOffCompensationPreference: 'EMPLOYEE_CHOICE',

  allowedMethods: ['WEB', 'MOBILE', 'GPS', 'QR', 'SELFIE', 'OFFLINE_SYNC', 'MANUAL', 'BIOMETRIC_WEBHOOK'],
  allowedWorkModes: ['ON_SITE', 'REMOTE', 'HYBRID', 'FIELD'],
  allowRemoteCheckIn: true,
  allowWfh: true,
  gpsMode: 'OPTIONAL',
  qrVerificationMode: 'OFF',
  selfieVerificationMode: 'OFF',
  biometricMode: 'OFF',
  manualEntryMode: 'APPROVAL_REQUIRED',
  verificationCombinations: {},
  geofenceEnforcement: 'FLAG_DISCREPANCY',
  geofenceBoundaryToleranceMeters: 0,
  maxGpsAccuracyMeters: null,
  allowedLocationIds: [],
  allowOfflineCheckIn: true,
  offlineMaxAgeHours: 72,

  gpsMaxAgeSeconds: 900,
  gpsFutureSkewSeconds: 300,
  mockLocationPolicy: 'BLOCK',
  checkOutVerificationPolicy: 'GPS_ONLY',
  checkOutVerificationCombinations: {},
  networkVerificationMode: 'OFF',
  allowedNetworkCidrs: [],
  branchNetworkCidrs: {},
  networkVpnExceptionModes: ['REMOTE', 'WFH', 'FIELD'],
  networkFailurePolicy: 'REQUIRE_ADDITIONAL_VERIFICATION',
  deviceTrustMode: 'OFF',
  maxRegisteredDevicesPerEmployee: 3,
  autoTrustFirstDevice: true,
  requireApprovalForNewDevice: false,
  deviceTrustExpiryDays: null,
  selfieChallengeRequired: false,
  selfieChallengeTtlSeconds: 180,
  selfieRequireLiveCapture: false,
  selfieAllowAccessibilityFallback: true,
  selfieRetentionDays: 90,
  livenessMode: 'OFF',
  livenessMinConfidence: 0.8,
  livenessInconclusivePolicy: 'FLAG_REVIEW',
  riskPolicy: DEFAULT_RISK_POLICY_CONFIG,

  absencePolicy: 'AUTO_ABSENT_LOP',
  requireCheckoutAfterHours: 14,
  missingPunchGraceHours: 4,
  autoCheckoutAfterHours: null,
  regularizationSubmissionWindowDays: null,
  maxRegularizationRequestsPerMonth: null,
  regularizationRequireReason: true,
  regularizationRequireEvidence: false,
  regularizationRequiresApproval: true,
  repeatedViolationThreshold: 3,
  repeatedViolationWindowDays: 7,
  makerChecker: DEFAULT_MAKER_CHECKER_CONFIG,
  fieldPolicy: DEFAULT_FIELD_POLICY_CONFIG,
};

export interface PolicyTemplateDescriptor {
  key: string;
  name: string;
  description: string;
  color: string;
  rules: AttendancePolicyRuleSet;
}

export function normalizePolicyRuleSet(
  raw: Record<string, any> | null | undefined,
  base: AttendancePolicyRuleSet = DEFAULT_ATTENDANCE_POLICY_RULESET,
): AttendancePolicyRuleSet {
  const r = raw || {};
  const roundInterval = [0, 5, 10, 15, 30, 60].includes(Number(r.punchRoundingIntervalMinutes))
    ? (Number(r.punchRoundingIntervalMinutes) as 0 | 5 | 10 | 15 | 30 | 60)
    : base.punchRoundingIntervalMinutes;
  const roundingDir = ['NONE', 'NEAREST', 'UP', 'DOWN', 'FAVOR_EMPLOYEE'].includes(String(r.punchRoundingDirection || '').toUpperCase())
    ? (String(r.punchRoundingDirection).toUpperCase() as PunchRoundingDirection)
    : base.punchRoundingDirection;

  const mult = r.overtimeMultipliers || {};
  const late = r.lateDeduction || {};

  return {
    workModeScheduleType: ['SHIFT_BASED', 'FIXED_DURATION', 'FLEXIBLE'].includes(String(r.workModeScheduleType || '').toUpperCase())
      ? (String(r.workModeScheduleType).toUpperCase() as WorkScheduleMode)
      : base.workModeScheduleType,
    fixedDailyExpectedMinutes: numOrNull(r.fixedDailyExpectedMinutes, base.fixedDailyExpectedMinutes, 60, 1440),
    weeklyTargetMinutes: numOrNull(r.weeklyTargetMinutes, base.weeklyTargetMinutes, 60, 10080),
    minFullDayMinutes: numOrNull(r.minFullDayMinutes, base.minFullDayMinutes, 30, 1440),
    halfDayThresholdRatio: clampNum(r.halfDayThresholdRatio ?? base.halfDayThresholdRatio, 0.2, 0.9),
    minHalfDayMinutes: numOrNull(r.minHalfDayMinutes, base.minHalfDayMinutes, 30, 720),
    minPayableWorkMinutes: Math.max(0, Math.min(720, Math.round(Number(r.minPayableWorkMinutes ?? base.minPayableWorkMinutes) || 0))),
    undertimeThresholdMinutes: Math.max(0, Math.min(240, Math.round(Number(r.undertimeThresholdMinutes ?? base.undertimeThresholdMinutes) || 0))),
    punchRoundingIntervalMinutes: roundInterval,
    punchRoundingDirection: roundInterval === 0 ? 'NONE' : roundingDir === 'NONE' ? 'NEAREST' : roundingDir,
    flexibleWindowMinutes: Math.max(0, Math.min(480, Math.round(Number(r.flexibleWindowMinutes ?? base.flexibleWindowMinutes) || 0))),
    flexCoreStart: typeof r.flexCoreStart === 'string' && r.flexCoreStart ? r.flexCoreStart : base.flexCoreStart,
    flexCoreEnd: typeof r.flexCoreEnd === 'string' && r.flexCoreEnd ? r.flexCoreEnd : base.flexCoreEnd,
    maxSessionDurationMinutes: numOrNull(r.maxSessionDurationMinutes, base.maxSessionDurationMinutes, 60, 1440),
    allowMultipleSessionsPerDay: r.allowMultipleSessionsPerDay !== undefined ? Boolean(r.allowMultipleSessionsPerDay) : base.allowMultipleSessionsPerDay,
    maxDailySessions: numOrNull(r.maxDailySessions, base.maxDailySessions, 1, 20),

    graceMinutes: Math.max(0, Math.min(240, Math.round(Number(r.graceMinutes ?? base.graceMinutes) || 0))),
    earlyDepartureGraceMinutes: Math.max(0, Math.min(180, Math.round(Number(r.earlyDepartureGraceMinutes ?? base.earlyDepartureGraceMinutes) || 0))),
    allowedLateOccurrencesPerPeriod: numOrNull(r.allowedLateOccurrencesPerPeriod, base.allowedLateOccurrencesPerPeriod, 0, 31),
    repeatedLateThresholdPerMonth: numOrNull(r.repeatedLateThresholdPerMonth, base.repeatedLateThresholdPerMonth, 1, 31),
    monthlyLateMinuteAllowance: numOrNull(r.monthlyLateMinuteAllowance, base.monthlyLateMinuteAllowance, 0, 1200),
    progressiveWarningLevels: Array.isArray(r.progressiveWarningLevels)
      ? r.progressiveWarningLevels
          .filter((x: any) => x && Number.isFinite(Number(x.countThreshold)))
          .map((x: any) => ({
            countThreshold: Math.max(1, Math.round(Number(x.countThreshold))),
            level: (['VERBAL_REMINDER', 'WRITTEN_NOTICE', 'HR_ESCALATION'].includes(String(x.level || '').toUpperCase())
              ? String(x.level).toUpperCase()
              : 'VERBAL_REMINDER') as ProgressiveWarningRule['level'],
            notifyManager: x.notifyManager !== false,
          }))
          .sort((a: ProgressiveWarningRule, b: ProgressiveWarningRule) => a.countThreshold - b.countThreshold)
      : base.progressiveWarningLevels,
    lateDeduction: {
      enabled: late.enabled !== undefined ? Boolean(late.enabled) : base.lateDeduction.enabled,
      thresholdMinutes: Math.max(1, Math.min(240, Math.round(Number(late.thresholdMinutes ?? base.lateDeduction.thresholdMinutes) || 15))),
      latesPerHalfDay: Math.max(1, Math.min(30, Math.round(Number(late.latesPerHalfDay ?? base.lateDeduction.latesPerHalfDay) || 3))),
      latesPerFullDay: Math.max(1, Math.min(60, Math.round(Number(late.latesPerFullDay ?? base.lateDeduction.latesPerFullDay) || 6))),
      requiresApprovalBeforePayrollDeduction:
        late.requiresApprovalBeforePayrollDeduction !== undefined
          ? Boolean(late.requiresApprovalBeforePayrollDeduction)
          : base.lateDeduction.requiresApprovalBeforePayrollDeduction,
    },

    paidBreakMinutes: Math.max(0, Math.min(240, Math.round(Number(r.paidBreakMinutes ?? base.paidBreakMinutes) || 0))),
    unpaidBreakMaxMinutes: numOrNull(r.unpaidBreakMaxMinutes, base.unpaidBreakMaxMinutes, 0, 360),
    maxBreakCountPerDay: numOrNull(r.maxBreakCountPerDay, base.maxBreakCountPerDay, 0, 20),
    mandatoryBreakMinimumMinutes: Math.max(0, Math.min(180, Math.round(Number(r.mandatoryBreakMinimumMinutes ?? base.mandatoryBreakMinimumMinutes) || 0))),
    mandatoryBreakAfterMinutes: numOrNull(r.mandatoryBreakAfterMinutes, base.mandatoryBreakAfterMinutes, 60, 720),
    implicitBreakMinWorkedMinutes: numOrNull(r.implicitBreakMinWorkedMinutes, base.implicitBreakMinWorkedMinutes, 60, 720),
    checkoutDuringBreakPolicy:
      r.checkoutDuringBreakPolicy === 'BLOCK' ? 'BLOCK' : r.checkoutDuringBreakPolicy === 'AUTO_CLOSE_BREAK' ? 'AUTO_CLOSE_BREAK' : base.checkoutDuringBreakPolicy,
    breakCategories: Array.isArray(r.breakCategories) && r.breakCategories.length > 0
      ? r.breakCategories.map((c: any) => ({
          key: String(c.key || 'CUSTOM').toUpperCase().replace(/[^A-Z0-9_]/g, '_'),
          label: String(c.label || c.key || 'Break'),
          isPaid: Boolean(c.isPaid),
          minMinutes: Math.max(0, Math.round(Number(c.minMinutes ?? 0))),
          maxMinutes: Math.max(1, Math.round(Number(c.maxMinutes ?? 60))),
          maxPerDay: Math.max(1, Math.round(Number(c.maxPerDay ?? 1))),
          scheduledWindowStart: c.scheduledWindowStart || null,
          scheduledWindowEnd: c.scheduledWindowEnd || null,
          mandatory: Boolean(c.mandatory),
        }))
      : base.breakCategories,

    overtimeEnabled: r.overtimeEnabled !== undefined ? Boolean(r.overtimeEnabled) : base.overtimeEnabled,
    overtimeRequiresApproval: r.overtimeRequiresApproval !== undefined ? Boolean(r.overtimeRequiresApproval) : base.overtimeRequiresApproval,
    overtimePreApprovalRequired: r.overtimePreApprovalRequired !== undefined ? Boolean(r.overtimePreApprovalRequired) : base.overtimePreApprovalRequired,
    overtimeThresholdMinutes: numOrNull(r.overtimeThresholdMinutes, base.overtimeThresholdMinutes, 30, 1440),
    minOvertimeQualificationMinutes: Math.max(0, Math.min(240, Math.round(Number(r.minOvertimeQualificationMinutes ?? base.minOvertimeQualificationMinutes) || 0))),
    maxDailyOvertimeMinutes: numOrNull(r.maxDailyOvertimeMinutes, base.maxDailyOvertimeMinutes, 15, 720),
    maxWeeklyOvertimeMinutes: numOrNull(r.maxWeeklyOvertimeMinutes, base.maxWeeklyOvertimeMinutes, 30, 3600),
    maxMonthlyOvertimeMinutes: numOrNull(r.maxMonthlyOvertimeMinutes, base.maxMonthlyOvertimeMinutes, 30, 12000),
    overtimeAutoApproveBelowMinutes: numOrNull(r.overtimeAutoApproveBelowMinutes, base.overtimeAutoApproveBelowMinutes, 1, 480),
    overtimeMultipliers: {
      weekday: clampNum(mult.weekday ?? base.overtimeMultipliers.weekday, 1, 5),
      weekend: clampNum(mult.weekend ?? base.overtimeMultipliers.weekend, 1, 5),
      holiday: clampNum(mult.holiday ?? base.overtimeMultipliers.holiday, 1, 5),
      night: clampNum(mult.night ?? base.overtimeMultipliers.night, 1, 5),
    },
    nightWindowStart: typeof r.nightWindowStart === 'string' && r.nightWindowStart ? r.nightWindowStart : base.nightWindowStart,
    nightWindowEnd: typeof r.nightWindowEnd === 'string' && r.nightWindowEnd ? r.nightWindowEnd : base.nightWindowEnd,
    compOffEnabled: r.compOffEnabled !== undefined ? Boolean(r.compOffEnabled) : base.compOffEnabled,
    compOffHalfDayThresholdMinutes: Math.max(60, Math.min(480, Math.round(Number(r.compOffHalfDayThresholdMinutes ?? base.compOffHalfDayThresholdMinutes) || 180))),
    compOffFullDayThresholdMinutes: Math.max(120, Math.min(720, Math.round(Number(r.compOffFullDayThresholdMinutes ?? base.compOffFullDayThresholdMinutes) || 360))),
    compOffExpiryDays: numOrNull(r.compOffExpiryDays, base.compOffExpiryDays, 7, 730),
    compOffCompensationPreference: ['OVERTIME_PAY', 'COMP_OFF', 'EMPLOYEE_CHOICE'].includes(String(r.compOffCompensationPreference || '').toUpperCase())
      ? (String(r.compOffCompensationPreference).toUpperCase() as CompOffPreference)
      : base.compOffCompensationPreference,

    allowedMethods: Array.isArray(r.allowedMethods) && r.allowedMethods.length
      ? Array.from(new Set(r.allowedMethods.map((m: any) => String(m).toUpperCase())))
      : base.allowedMethods,
    allowedWorkModes: Array.isArray(r.allowedWorkModes) && r.allowedWorkModes.length
      ? Array.from(new Set(r.allowedWorkModes.map((m: any) => String(m).toUpperCase())))
      : base.allowedWorkModes,
    allowRemoteCheckIn: r.allowRemoteCheckIn !== undefined ? Boolean(r.allowRemoteCheckIn) : base.allowRemoteCheckIn,
    allowWfh: r.allowWfh !== undefined ? Boolean(r.allowWfh) : base.allowWfh,
    gpsMode: ['OFF', 'OPTIONAL', 'REQUIRED_ON_SITE', 'REQUIRED_ALL'].includes(String(r.gpsMode || '').toUpperCase())
      ? (String(r.gpsMode).toUpperCase() as AttendancePolicyRuleSet['gpsMode'])
      : base.gpsMode,
    qrVerificationMode: ['OFF', 'OPTIONAL', 'REQUIRED_ON_SITE'].includes(String(r.qrVerificationMode || '').toUpperCase())
      ? (String(r.qrVerificationMode).toUpperCase() as AttendancePolicyRuleSet['qrVerificationMode'])
      : base.qrVerificationMode,
    selfieVerificationMode: ['OFF', 'OPTIONAL', 'REQUIRED_ON_SITE', 'REQUIRED_ALL'].includes(String(r.selfieVerificationMode || '').toUpperCase())
      ? (String(r.selfieVerificationMode).toUpperCase() as AttendancePolicyRuleSet['selfieVerificationMode'])
      : base.selfieVerificationMode,
    biometricMode: ['OFF', 'OPTIONAL', 'REQUIRED_ON_SITE'].includes(String(r.biometricMode || '').toUpperCase())
      ? (String(r.biometricMode).toUpperCase() as AttendancePolicyRuleSet['biometricMode'])
      : base.biometricMode,
    manualEntryMode: ['ALLOWED', 'APPROVAL_REQUIRED', 'PROHIBITED'].includes(String(r.manualEntryMode || '').toUpperCase())
      ? (String(r.manualEntryMode).toUpperCase() as AttendancePolicyRuleSet['manualEntryMode'])
      : base.manualEntryMode,
    verificationCombinations: normalizeCombinations(r.verificationCombinations, base.verificationCombinations),
    geofenceEnforcement: ['WARN', 'BLOCK', 'FLAG_DISCREPANCY'].includes(String(r.geofenceEnforcement || '').toUpperCase())
      ? (String(r.geofenceEnforcement).toUpperCase() as AttendancePolicyRuleSet['geofenceEnforcement'])
      : base.geofenceEnforcement,
    geofenceBoundaryToleranceMeters: Math.max(
      0,
      Math.min(250, Math.round(Number(r.geofenceBoundaryToleranceMeters ?? base.geofenceBoundaryToleranceMeters) || 0)),
    ),
    maxGpsAccuracyMeters: numOrNull(r.maxGpsAccuracyMeters, base.maxGpsAccuracyMeters, 10, 5000),
    allowedLocationIds: Array.isArray(r.allowedLocationIds)
      ? Array.from(new Set(r.allowedLocationIds.map(String).filter(Boolean)))
      : base.allowedLocationIds,
    allowOfflineCheckIn: r.allowOfflineCheckIn !== undefined ? Boolean(r.allowOfflineCheckIn) : base.allowOfflineCheckIn,
    offlineMaxAgeHours: Math.max(1, Math.min(336, Math.round(Number(r.offlineMaxAgeHours ?? base.offlineMaxAgeHours) || 72))),

    gpsMaxAgeSeconds: Math.max(30, Math.min(3600, Math.round(Number(r.gpsMaxAgeSeconds ?? base.gpsMaxAgeSeconds) || 900))),
    gpsFutureSkewSeconds: Math.max(30, Math.min(900, Math.round(Number(r.gpsFutureSkewSeconds ?? base.gpsFutureSkewSeconds) || 300))),
    mockLocationPolicy: (['ALLOW_LOG', 'WARN', 'REQUIRE_ADDITIONAL_VERIFICATION', 'FLAG_REVIEW', 'BLOCK'].includes(
      String(r.mockLocationPolicy || '').toUpperCase(),
    )
      ? String(r.mockLocationPolicy).toUpperCase()
      : base.mockLocationPolicy) as AttendancePolicyRuleSet['mockLocationPolicy'],
    checkOutVerificationPolicy: (['INHERIT', 'GPS_ONLY', 'CUSTOM'].includes(
      String(r.checkOutVerificationPolicy || '').toUpperCase(),
    )
      ? String(r.checkOutVerificationPolicy).toUpperCase()
      : base.checkOutVerificationPolicy) as AttendancePolicyRuleSet['checkOutVerificationPolicy'],
    checkOutVerificationCombinations: normalizeCombinations(
      r.checkOutVerificationCombinations,
      base.checkOutVerificationCombinations,
    ),
    networkVerificationMode: (['OFF', 'OPTIONAL', 'REQUIRED_ON_SITE', 'REQUIRED_ALL'].includes(
      String(r.networkVerificationMode || '').toUpperCase(),
    )
      ? String(r.networkVerificationMode).toUpperCase()
      : base.networkVerificationMode) as AttendancePolicyRuleSet['networkVerificationMode'],
    allowedNetworkCidrs: Array.isArray(r.allowedNetworkCidrs)
      ? Array.from(new Set(r.allowedNetworkCidrs.map((s: any) => String(s).trim()).filter(Boolean)))
      : base.allowedNetworkCidrs,
    branchNetworkCidrs: normalizeBranchCidrMap(r.branchNetworkCidrs, base.branchNetworkCidrs),
    networkVpnExceptionModes: Array.isArray(r.networkVpnExceptionModes)
      ? Array.from(new Set(r.networkVpnExceptionModes.map((m: any) => String(m).toUpperCase()).filter(Boolean)))
      : base.networkVpnExceptionModes,
    networkFailurePolicy: (['ALLOW_LOG', 'WARN', 'REQUIRE_ADDITIONAL_VERIFICATION', 'FLAG_REVIEW', 'BLOCK'].includes(
      String(r.networkFailurePolicy || '').toUpperCase(),
    )
      ? String(r.networkFailurePolicy).toUpperCase()
      : base.networkFailurePolicy) as AttendancePolicyRuleSet['networkFailurePolicy'],
    deviceTrustMode: (['OFF', 'OPTIONAL_REGISTER', 'REQUIRED_EXISTING', 'REQUIRE_APPROVAL'].includes(
      String(r.deviceTrustMode || '').toUpperCase(),
    )
      ? String(r.deviceTrustMode).toUpperCase()
      : base.deviceTrustMode) as AttendancePolicyRuleSet['deviceTrustMode'],
    maxRegisteredDevicesPerEmployee: Math.max(
      1,
      Math.min(20, Math.round(Number(r.maxRegisteredDevicesPerEmployee ?? base.maxRegisteredDevicesPerEmployee) || 3)),
    ),
    autoTrustFirstDevice: r.autoTrustFirstDevice !== undefined ? Boolean(r.autoTrustFirstDevice) : base.autoTrustFirstDevice,
    requireApprovalForNewDevice:
      r.requireApprovalForNewDevice !== undefined ? Boolean(r.requireApprovalForNewDevice) : base.requireApprovalForNewDevice,
    deviceTrustExpiryDays: numOrNull(r.deviceTrustExpiryDays, base.deviceTrustExpiryDays, 1, 365),
    selfieChallengeRequired:
      r.selfieChallengeRequired !== undefined ? Boolean(r.selfieChallengeRequired) : base.selfieChallengeRequired,
    selfieChallengeTtlSeconds: Math.max(
      30,
      Math.min(900, Math.round(Number(r.selfieChallengeTtlSeconds ?? base.selfieChallengeTtlSeconds) || 180)),
    ),
    selfieRequireLiveCapture:
      r.selfieRequireLiveCapture !== undefined ? Boolean(r.selfieRequireLiveCapture) : base.selfieRequireLiveCapture,
    selfieAllowAccessibilityFallback:
      r.selfieAllowAccessibilityFallback !== undefined
        ? Boolean(r.selfieAllowAccessibilityFallback)
        : base.selfieAllowAccessibilityFallback,
    selfieRetentionDays: numOrNull(r.selfieRetentionDays, base.selfieRetentionDays, 1, 365),
    livenessMode: (['OFF', 'RANDOMIZED_PROMPT', 'PROVIDER'].includes(String(r.livenessMode || '').toUpperCase())
      ? String(r.livenessMode).toUpperCase()
      : base.livenessMode) as AttendancePolicyRuleSet['livenessMode'],
    livenessMinConfidence: clampNum(r.livenessMinConfidence ?? base.livenessMinConfidence, 0.1, 1.0),
    livenessInconclusivePolicy:
      String(r.livenessInconclusivePolicy || '').toUpperCase() === 'BLOCK'
        ? 'BLOCK'
        : String(r.livenessInconclusivePolicy || '').toUpperCase() === 'FLAG_REVIEW'
          ? 'FLAG_REVIEW'
          : base.livenessInconclusivePolicy,
    riskPolicy: normalizeRiskPolicy(r.riskPolicy, base.riskPolicy),

    absencePolicy: r.absencePolicy === 'FLAG_FOR_REVIEW' ? 'FLAG_FOR_REVIEW' : r.absencePolicy === 'AUTO_ABSENT_LOP' ? 'AUTO_ABSENT_LOP' : base.absencePolicy,
    requireCheckoutAfterHours: Math.max(4, Math.min(24, Math.round(Number(r.requireCheckoutAfterHours ?? base.requireCheckoutAfterHours) || 14))),
    missingPunchGraceHours: Math.max(0, Math.min(24, Math.round(Number(r.missingPunchGraceHours ?? base.missingPunchGraceHours) || 4))),
    autoCheckoutAfterHours: numOrNull(r.autoCheckoutAfterHours, base.autoCheckoutAfterHours, 6, 36),
    regularizationSubmissionWindowDays: numOrNull(r.regularizationSubmissionWindowDays, base.regularizationSubmissionWindowDays, 1, 365),
    maxRegularizationRequestsPerMonth: numOrNull(r.maxRegularizationRequestsPerMonth, base.maxRegularizationRequestsPerMonth, 0, 50),
    regularizationRequireReason: r.regularizationRequireReason !== undefined ? Boolean(r.regularizationRequireReason) : base.regularizationRequireReason,
    regularizationRequireEvidence: r.regularizationRequireEvidence !== undefined ? Boolean(r.regularizationRequireEvidence) : base.regularizationRequireEvidence,
    regularizationRequiresApproval: r.regularizationRequiresApproval !== undefined ? Boolean(r.regularizationRequiresApproval) : base.regularizationRequiresApproval,
    repeatedViolationThreshold: Math.max(2, Math.min(30, Math.round(Number(r.repeatedViolationThreshold ?? base.repeatedViolationThreshold) || 3))),
    repeatedViolationWindowDays: Math.max(3, Math.min(31, Math.round(Number(r.repeatedViolationWindowDays ?? base.repeatedViolationWindowDays) || 7))),
    makerChecker: normalizeMakerCheckerConfig(r.makerChecker, base.makerChecker),
    fieldPolicy: normalizeFieldPolicyConfig(r.fieldPolicy, base.fieldPolicy),
  };
}

export const ATTENDANCE_POLICY_TEMPLATES: PolicyTemplateDescriptor[] = [
  {
    key: 'STANDARD_OFFICE',
    name: 'Standard Office Policy',
    description: '9-hour shift-based office schedule with 15-minute grace, GPS/QR on-site verification, and 60-minute lunch.',
    color: '#2563EB',
    rules: normalizePolicyRuleSet({
      workModeScheduleType: 'SHIFT_BASED',
      graceMinutes: 15,
      paidBreakMinutes: 30,
      geofenceEnforcement: 'FLAG_DISCREPANCY',
      gpsMode: 'OPTIONAL',
      qrVerificationMode: 'OPTIONAL',
      allowRemoteCheckIn: true,
      allowWfh: true,
      regularizationSubmissionWindowDays: 15,
    }),
  },
  {
    key: 'HYBRID_FLEX',
    name: 'Hybrid & Flexible Core Hours',
    description: 'Flexible start/end window (+/- 90m) around core collaboration hours, monthly 60-minute late budget.',
    color: '#0D9488',
    rules: normalizePolicyRuleSet({
      workModeScheduleType: 'FLEXIBLE',
      fixedDailyExpectedMinutes: 480,
      flexibleWindowMinutes: 90,
      flexCoreStart: '11:00',
      flexCoreEnd: '15:30',
      graceMinutes: 20,
      allowedLateOccurrencesPerPeriod: 5,
      monthlyLateMinuteAllowance: 60,
      allowedWorkModes: ['ON_SITE', 'HYBRID', 'REMOTE'],
      allowRemoteCheckIn: true,
      allowWfh: true,
      absencePolicy: 'FLAG_FOR_REVIEW',
    }),
  },
  {
    key: 'FIELD_FORCE',
    name: 'Field Operations & GPS + Selfie',
    description: 'Enforces GPS + Selfie combination check-ins, 120m GPS accuracy cap, 72h offline sync, and holiday comp-off.',
    color: '#D97706',
    rules: normalizePolicyRuleSet({
      workModeScheduleType: 'FIXED_DURATION',
      fixedDailyExpectedMinutes: 480,
      allowedWorkModes: ['FIELD', 'ON_SITE', 'REMOTE'],
      gpsMode: 'REQUIRED_ALL',
      selfieVerificationMode: 'REQUIRED_ALL',
      verificationCombinations: {
        FIELD: [['GPS', 'SELFIE']],
        ON_SITE: [['GPS', 'SELFIE'], ['QR', 'GPS']],
      },
      geofenceEnforcement: 'FLAG_DISCREPANCY',
      maxGpsAccuracyMeters: 120,
      allowOfflineCheckIn: true,
      offlineMaxAgeHours: 72,
      compOffEnabled: true,
      compOffHalfDayThresholdMinutes: 180,
      compOffFullDayThresholdMinutes: 360,
      fieldPolicy: {
        travelTimePayableMode: 'BETWEEN_SITES_ONLY',
        maxDailyTravelMinutes: 180,
        autoExcludeCommute: true,
        waitingTimePayable: true,
        travelOvertimeEligible: false,
        requireClientVisitCheckIn: true,
        requireVisitOutcomeOnComplete: true,
        requireSelfieOnFieldCheckIn: true,
        allowEmployeeTempGeofenceRequest: true,
        tempGeofenceRequireApproval: true,
        remoteTrackingRequired: false,
        hybridOfficeDaysRequiredPerWeek: 1,
        offlineFieldMaxAgeHours: 72,
        clientSiteDwellAlertMinutes: 240,
      },
    }),
  },
  {
    key: 'SHIFT_MANUFACTURING',
    name: 'Strict Shift & Plant Operations',
    description: '15-minute punch rounding, 5-minute grace, mandatory break, QR + GPS gate, and strict pre-approved overtime caps.',
    color: '#DC2626',
    rules: normalizePolicyRuleSet({
      workModeScheduleType: 'SHIFT_BASED',
      punchRoundingIntervalMinutes: 15,
      punchRoundingDirection: 'NEAREST',
      graceMinutes: 5,
      mandatoryBreakMinimumMinutes: 30,
      mandatoryBreakAfterMinutes: 300,
      checkoutDuringBreakPolicy: 'BLOCK',
      allowMultipleSessionsPerDay: false,
      allowedWorkModes: ['ON_SITE'],
      allowRemoteCheckIn: false,
      allowWfh: false,
      gpsMode: 'REQUIRED_ON_SITE',
      qrVerificationMode: 'REQUIRED_ON_SITE',
      verificationCombinations: {
        ON_SITE: [['QR', 'GPS']],
      },
      geofenceEnforcement: 'BLOCK',
      overtimeEnabled: true,
      overtimeRequiresApproval: true,
      overtimePreApprovalRequired: true,
      maxDailyOvertimeMinutes: 240,
      maxWeeklyOvertimeMinutes: 720,
    }),
  },
];

/**
 * Computes a derived rounded timestamp for punch calculations without mutating raw evidence.
 */
export function roundTimestampByPolicy(
  timestamp: Date,
  intervalMinutes: number,
  direction: PunchRoundingDirection,
  phase: 'CHECK_IN' | 'CHECK_OUT',
): Date {
  if (!intervalMinutes || intervalMinutes <= 0 || direction === 'NONE') {
    return timestamp;
  }
  const stepMs = intervalMinutes * 60_000;
  const ms = timestamp.getTime();
  const rem = ms % stepMs;
  if (rem === 0) return timestamp;

  if (direction === 'UP') {
    return new Date(ms + (stepMs - rem));
  }
  if (direction === 'DOWN') {
    return new Date(ms - rem);
  }
  if (direction === 'FAVOR_EMPLOYEE') {
    // Check-in favors employee by rounding DOWN (earlier start); Check-out rounds UP (later finish)
    return phase === 'CHECK_IN' ? new Date(ms - rem) : new Date(ms + (stepMs - rem));
  }
  // NEAREST
  return rem >= stepMs / 2 ? new Date(ms + (stepMs - rem)) : new Date(ms - rem);
}

export interface PolicyAssignmentCandidate {
  id: string;
  policyId: string;
  policyName: string;
  policyCode: string;
  policyStatus: string;
  isDefault: boolean;
  versionId: string | null;
  versionNumber: number | null;
  scopeType: PolicyScopeType | string;
  scopeTargetId: string | null;
  scopeTargetLabel?: string | null;
  priority: number;
  effectiveFrom: Date | string | null;
  effectiveTo: Date | string | null;
  rules: Record<string, any>;
}

export interface EmployeeMatchProfile {
  id: string;
  departmentId?: string | null;
  branchId?: string | null;
  teamId?: string | null;
  designation?: string | null;
  designationId?: string | null;
  categoryId?: string | null;
  employmentType?: string | null;
  workMode?: string | null;
  workLocation?: string | null;
}

export function doesAssignmentMatchEmployee(
  assignment: Pick<PolicyAssignmentCandidate, 'scopeType' | 'scopeTargetId' | 'effectiveFrom' | 'effectiveTo'>,
  employee: EmployeeMatchProfile,
  refDate: Date,
): boolean {
  const refDayStartMs = Date.UTC(refDate.getUTCFullYear(), refDate.getUTCMonth(), refDate.getUTCDate(), 0, 0, 0, 0);
  const refDayEndMs = Date.UTC(refDate.getUTCFullYear(), refDate.getUTCMonth(), refDate.getUTCDate(), 23, 59, 59, 999);
  if (assignment.effectiveFrom && new Date(assignment.effectiveFrom).getTime() > refDayEndMs) return false;
  if (assignment.effectiveTo && new Date(assignment.effectiveTo).getTime() < refDayStartMs) return false;

  const scope = String(assignment.scopeType).toUpperCase();
  const target = assignment.scopeTargetId ? String(assignment.scopeTargetId).trim() : null;

  switch (scope) {
    case 'EMPLOYEE':
      return Boolean(target && target === employee.id);
    case 'TEAM':
      return Boolean(target && employee.teamId && target === employee.teamId);
    case 'DEPARTMENT':
      return Boolean(target && employee.departmentId && target === employee.departmentId);
    case 'BRANCH':
      return Boolean(target && employee.branchId && target === employee.branchId);
    case 'LOCATION':
      return Boolean(target && employee.workLocation && target === employee.workLocation);
    case 'DESIGNATION':
      return Boolean(
        target &&
          ((employee.designationId && target === employee.designationId) ||
            (employee.designation && target.toLowerCase() === employee.designation.toLowerCase())),
      );
    case 'EMPLOYMENT_TYPE':
      return Boolean(target && employee.employmentType && target.toUpperCase() === employee.employmentType.toUpperCase());
    case 'WORK_MODE':
      return Boolean(target && employee.workMode && target.toUpperCase() === employee.workMode.toUpperCase());
    case 'CATEGORY':
      return Boolean(target && employee.categoryId && target === employee.categoryId);
    case 'WORKSPACE':
      return !target || target === 'DEFAULT' || target === 'WORKSPACE';
    default:
      return false;
  }
}

export function rankPolicyAssignment(
  a: Pick<PolicyAssignmentCandidate, 'scopeType' | 'priority' | 'isDefault' | 'effectiveFrom'>,
  b: Pick<PolicyAssignmentCandidate, 'scopeType' | 'priority' | 'isDefault' | 'effectiveFrom'>,
  scopePriorityOrder: PolicyScopeType[] = DEFAULT_POLICY_SCOPE_PRIORITY,
): number {
  const rankOf = (s: string) => {
    const idx = scopePriorityOrder.indexOf(s.toUpperCase() as PolicyScopeType);
    return idx >= 0 ? idx : scopePriorityOrder.length + 1;
  };
  const ra = rankOf(a.scopeType);
  const rb = rankOf(b.scopeType);
  if (ra !== rb) return ra - rb;
  if (a.priority !== b.priority) return a.priority - b.priority;
  if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
  const effA = a.effectiveFrom ? new Date(a.effectiveFrom).getTime() : 0;
  const effB = b.effectiveFrom ? new Date(b.effectiveFrom).getTime() : 0;
  return effB - effA;
}

export interface PolicyConflictIssue {
  severity: 'ERROR' | 'WARNING';
  code: string;
  message: string;
  assignmentIds: string[];
  policyIds: string[];
  scopeType: string;
  scopeTargetId: string | null;
}

/**
 * Detects overlapping same-scope same-target assignments and ambiguous equal-priority conflicts before activation.
 */
export function detectAssignmentConflicts(
  assignments: Array<{
    id: string;
    policyId: string;
    policyName?: string;
    scopeType: string;
    scopeTargetId: string | null;
    priority: number;
    effectiveFrom: Date | string | null;
    effectiveTo: Date | string | null;
    isActive?: boolean;
  }>,
): PolicyConflictIssue[] {
  const issues: PolicyConflictIssue[] = [];
  const activeList = assignments.filter((a) => a.isActive !== false);

  const dateRangesOverlap = (
    f1: Date | string | null,
    t1: Date | string | null,
    f2: Date | string | null,
    t2: Date | string | null,
  ) => {
    const s1 = f1 ? new Date(f1).getTime() : -8640000000000000;
    const e1 = t1 ? new Date(t1).getTime() : 8640000000000000;
    const s2 = f2 ? new Date(f2).getTime() : -8640000000000000;
    const e2 = t2 ? new Date(t2).getTime() : 8640000000000000;
    return s1 <= e2 && s2 <= e1;
  };

  for (let i = 0; i < activeList.length; i++) {
    for (let j = i + 1; j < activeList.length; j++) {
      const a = activeList[i];
      const b = activeList[j];
      if (String(a.scopeType).toUpperCase() !== String(b.scopeType).toUpperCase()) continue;
      const tA = (a.scopeTargetId || 'DEFAULT').toUpperCase();
      const tB = (b.scopeTargetId || 'DEFAULT').toUpperCase();
      if (tA !== tB) continue;
      if (!dateRangesOverlap(a.effectiveFrom, a.effectiveTo, b.effectiveFrom, b.effectiveTo)) continue;

      if (a.policyId === b.policyId) {
        issues.push({
          severity: 'WARNING',
          code: 'DUPLICATE_POLICY_ASSIGNMENT',
          message: `Duplicate overlapping assignment for scope ${a.scopeType} (${a.scopeTargetId || 'Workspace'}).`,
          assignmentIds: [a.id, b.id],
          policyIds: [a.policyId],
          scopeType: a.scopeType,
          scopeTargetId: a.scopeTargetId,
        });
      } else if (a.priority === b.priority) {
        issues.push({
          severity: 'ERROR',
          code: 'AMBIGUOUS_PRIORITY_OVERLAP',
          message: `Overlapping policies (${a.policyName || a.policyId} and ${b.policyName || b.policyId}) share equal priority ${a.priority} on ${a.scopeType} (${a.scopeTargetId || 'Workspace'}). Adjust priority or effective dates.`,
          assignmentIds: [a.id, b.id],
          policyIds: [a.policyId, b.policyId],
          scopeType: a.scopeType,
          scopeTargetId: a.scopeTargetId,
        });
      } else {
        issues.push({
          severity: 'WARNING',
          code: 'SHADOWED_ASSIGNMENT_OVERLAP',
          message: `Multiple policies assigned to ${a.scopeType} (${a.scopeTargetId || 'Workspace'}) with different priorities (${a.priority} vs ${b.priority}). Higher-priority assignment will win.`,
          assignmentIds: [a.id, b.id],
          policyIds: [a.policyId, b.policyId],
          scopeType: a.scopeType,
          scopeTargetId: a.scopeTargetId,
        });
      }
    }
  }
  return issues;
}

/** Validates internal rule consistency before draft/activation. */
export function validatePolicyRuleSet(rules: AttendancePolicyRuleSet): string[] {
  const errors: string[] = [];
  if (rules.halfDayThresholdRatio < 0.2 || rules.halfDayThresholdRatio > 0.9) {
    errors.push('halfDayThresholdRatio must be between 0.20 and 0.90.');
  }
  if (
    rules.minHalfDayMinutes !== null &&
    rules.minFullDayMinutes !== null &&
    rules.minHalfDayMinutes >= rules.minFullDayMinutes
  ) {
    errors.push('minHalfDayMinutes must be less than minFullDayMinutes.');
  }
  if (
    rules.compOffFullDayThresholdMinutes <= rules.compOffHalfDayThresholdMinutes
  ) {
    errors.push('compOffFullDayThresholdMinutes must exceed compOffHalfDayThresholdMinutes.');
  }
  if (
    rules.maxDailyOvertimeMinutes !== null &&
    rules.maxWeeklyOvertimeMinutes !== null &&
    rules.maxWeeklyOvertimeMinutes < rules.maxDailyOvertimeMinutes
  ) {
    errors.push('maxWeeklyOvertimeMinutes cannot be smaller than maxDailyOvertimeMinutes.');
  }
  if (
    rules.maxWeeklyOvertimeMinutes !== null &&
    rules.maxMonthlyOvertimeMinutes !== null &&
    rules.maxMonthlyOvertimeMinutes < rules.maxWeeklyOvertimeMinutes
  ) {
    errors.push('maxMonthlyOvertimeMinutes cannot be smaller than maxWeeklyOvertimeMinutes.');
  }
  if (rules.flexCoreStart && rules.flexCoreEnd && rules.flexCoreStart >= rules.flexCoreEnd) {
    errors.push('flexCoreStart must precede flexCoreEnd.');
  }
  if (rules.lateDeduction.enabled && rules.lateDeduction.latesPerFullDay < rules.lateDeduction.latesPerHalfDay) {
    errors.push('latesPerFullDay must be greater than or equal to latesPerHalfDay.');
  }
  for (const cidr of rules.allowedNetworkCidrs || []) {
    if (!isValidCidrToken(cidr)) {
      errors.push(`Invalid IPv4/IPv6 CIDR entry: "${cidr}".`);
    }
  }
  for (const [branchId, cidrs] of Object.entries(rules.branchNetworkCidrs || {})) {
    for (const cidr of cidrs || []) {
      if (!isValidCidrToken(cidr)) {
        errors.push(`Invalid branch (${branchId}) IPv4/IPv6 CIDR entry: "${cidr}".`);
      }
    }
  }
  if (rules.riskPolicy) {
    if (rules.riskPolicy.lowMaxScore >= rules.riskPolicy.mediumMaxScore || rules.riskPolicy.mediumMaxScore >= rules.riskPolicy.highMaxScore) {
      errors.push('Risk thresholds must satisfy lowMaxScore < mediumMaxScore < highMaxScore.');
    }
  }
  return errors;
}

function isValidCidrToken(cidr: string): boolean {
  const [ipPart, prefixPart] = String(cidr || '').trim().split('/');
  if (!ipPart) return false;
  if (!isIpInCidr(ipPart, cidr)) return false;
  if (prefixPart !== undefined && !/^\d+$/.test(prefixPart)) return false;
  return true;
}

function normalizeBranchCidrMap(
  raw: unknown,
  fallback: Record<string, string[]>,
): Record<string, string[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallback;
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!k.trim() || !Array.isArray(v)) continue;
    const cleaned = Array.from(new Set(v.map((x) => String(x).trim()).filter(Boolean)));
    if (cleaned.length > 0) out[k.trim()] = cleaned;
  }
  return out;
}

function normalizeRiskPolicy(raw: unknown, fallback: RiskPolicyConfig): RiskPolicyConfig {
  const validActions: PolicyRiskAction[] = [
    'PERMIT_AND_LOG',
    'WARN_EMPLOYEE',
    'REQUIRE_ADDITIONAL_VERIFICATION',
    'FLAG_FOR_REVIEW',
    'BLOCK_BY_POLICY',
  ];
  const r = raw && typeof raw === 'object' ? (raw as Record<string, any>) : {};
  const pickAction = (v: unknown, def: PolicyRiskAction): PolicyRiskAction => {
    const s = String(v || '').toUpperCase() as PolicyRiskAction;
    return validActions.includes(s) ? s : def;
  };
  return {
    enabled: r.enabled !== undefined ? Boolean(r.enabled) : fallback.enabled,
    lowMaxScore: Math.max(5, Math.min(50, Math.round(Number(r.lowMaxScore ?? fallback.lowMaxScore) || 19))),
    mediumMaxScore: Math.max(15, Math.min(75, Math.round(Number(r.mediumMaxScore ?? fallback.mediumMaxScore) || 44))),
    highMaxScore: Math.max(25, Math.min(95, Math.round(Number(r.highMaxScore ?? fallback.highMaxScore) || 69))),
    impossibleTravelSpeedKmh: Math.max(50, Math.min(1500, Math.round(Number(r.impossibleTravelSpeedKmh ?? fallback.impossibleTravelSpeedKmh) || 250))),
    impossibleTravelMinDistanceMeters: Math.max(
      500,
      Math.min(500_000, Math.round(Number(r.impossibleTravelMinDistanceMeters ?? fallback.impossibleTravelMinDistanceMeters) || 10_000)),
    ),
    repeatedCoordThreshold: Math.max(2, Math.min(30, Math.round(Number(r.repeatedCoordThreshold ?? fallback.repeatedCoordThreshold) || 5))),
    deviceChangeWindowDays: Math.max(1, Math.min(90, Math.round(Number(r.deviceChangeWindowDays ?? fallback.deviceChangeWindowDays) || 14))),
    deviceChangeAlertThreshold: Math.max(2, Math.min(20, Math.round(Number(r.deviceChangeAlertThreshold ?? fallback.deviceChangeAlertThreshold) || 3))),
    lowAction: pickAction(r.lowAction, fallback.lowAction),
    mediumAction: pickAction(r.mediumAction, fallback.mediumAction),
    highAction: pickAction(r.highAction, fallback.highAction),
    criticalAction: pickAction(r.criticalAction, fallback.criticalAction),
  };
}

function numOrNull(v: unknown, fallback: number | null, min: number, max: number): number | null {
  if (v === null) return null;
  if (v === undefined || v === '') return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function clampNum(v: unknown, min: number, max: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, Number(n.toFixed(4))));
}

function normalizeCombinations(
  raw: unknown,
  fallback: Record<string, string[][]>,
): Record<string, string[][]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallback;
  const out: Record<string, string[][]> = {};
  for (const [mode, combos] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(combos)) continue;
    const cleaned = combos
      .filter((c) => Array.isArray(c) && c.length > 0)
      .map((c) => Array.from(new Set((c as unknown[]).map((m) => String(m).toUpperCase()).filter(Boolean))));
    if (cleaned.length) out[mode.toUpperCase()] = cleaned;
  }
  return out;
}

export interface PolicyWaiverInput {
  id: string;
  policyId?: string | null;
  employeeId: string;
  waiverType?: string;
  overrideRules: Record<string, any>;
  effectiveFrom: Date | string;
  effectiveTo: Date | string | null;
  reason: string;
  status: string;
}

export interface HrmsExceptionInput {
  id: string;
  scopeType: string;
  scopeTargetId: string | null;
  overrideRulesJson: any;
  effectiveFrom: Date | string;
  effectiveTo: Date | string | null;
  reason?: string | null;
}

/**
 * Resolves the deterministic single EffectiveAttendancePolicy for an employee on `refDate` across:
 * Platform constraints -> Active Waivers & Policy Exceptions -> Hierarchical Policy Assignments -> Legacy HRMS Policies -> Workspace Defaults.
 */
export function resolveUnifiedAttendancePolicy(params: {
  basePolicy: EffectiveAttendancePolicy;
  workspaceRulesRaw?: Record<string, any> | null;
  employee: EmployeeMatchProfile;
  refDate: Date;
  v3Assignments?: Array<PolicyAssignmentCandidate & { isSystemFallback?: boolean }>;
  waivers?: PolicyWaiverInput[];
  hrmsExceptions?: HrmsExceptionInput[];
  scopePriorityOrder?: PolicyScopeType[];
  platformPolicy?: {
    allowedMethods?: string[];
    defaultOfflineMaxHours?: number | null;
    locationConsentRequired?: boolean;
    maxLocationRetentionDays?: number | null;
    maxSelfieRetentionDays?: number | null;
  } | null;
  explicitOverride?: {
    policyId: string;
    policyName: string;
    policyCode: string;
    versionId: string | null;
    versionNumber: number | null;
    rules: Record<string, any>;
    reason?: string;
  } | null;
}): EffectiveAttendancePolicy {
  const priorityOrder =
    params.scopePriorityOrder && params.scopePriorityOrder.length
      ? sanitizePriorityOrder(params.scopePriorityOrder)
      : DEFAULT_POLICY_SCOPE_PRIORITY;

  const trace: NonNullable<EffectiveAttendancePolicy['resolutionTrace']> = [];
  const wsRuleBase = normalizePolicyRuleSet(params.workspaceRulesRaw || {});

  // Convert legacy basePolicy values onto workspace base when basePolicy came from HrmsWorkforcePolicy
  const legacyHrmsBase = normalizePolicyRuleSet(
    {
      graceMinutes: params.basePolicy.graceMinutes,
      halfDayThresholdRatio: params.basePolicy.halfDayThresholdRatio,
      paidBreakMinutes: params.basePolicy.paidBreakMinutes ?? wsRuleBase.paidBreakMinutes,
      overtimeEnabled: params.basePolicy.overtimeEnabled,
      overtimeRequiresApproval: params.basePolicy.overtimeRequiresApproval,
      overtimeThresholdMinutes: params.basePolicy.overtimeThresholdMinutes,
      requireCheckoutAfterHours: params.basePolicy.requireCheckoutAfterHours,
      geofenceEnforcement: params.basePolicy.geofenceEnforcement,
      allowRemoteCheckIn: params.basePolicy.allowRemoteCheckIn,
      allowWfh: params.basePolicy.allowWfh,
      selfieVerificationMode: params.basePolicy.selfieVerificationMode ?? wsRuleBase.selfieVerificationMode,
      qrVerificationMode: params.basePolicy.qrVerificationMode ?? wsRuleBase.qrVerificationMode,
      gpsMode: params.basePolicy.gpsMode ?? wsRuleBase.gpsMode,
      allowedWorkModes: params.basePolicy.allowedWorkModes ?? wsRuleBase.allowedWorkModes,
      allowOfflineCheckIn: params.basePolicy.allowOfflineCheckIn ?? wsRuleBase.allowOfflineCheckIn,
      offlineMaxAgeHours: params.basePolicy.offlineMaxAgeHours ?? wsRuleBase.offlineMaxAgeHours,
      absencePolicy: params.basePolicy.absencePolicy ?? wsRuleBase.absencePolicy,
      checkoutDuringBreakPolicy: params.basePolicy.checkoutDuringBreakPolicy ?? wsRuleBase.checkoutDuringBreakPolicy,
      allowMultipleSessionsPerDay: params.basePolicy.allowMultipleSessionsPerDay ?? wsRuleBase.allowMultipleSessionsPerDay,
      implicitBreakMinWorkedMinutes:
        params.basePolicy.implicitBreakMinWorkedMinutes !== undefined
          ? params.basePolicy.implicitBreakMinWorkedMinutes
          : wsRuleBase.implicitBreakMinWorkedMinutes,
      lateDeduction: {
        ...wsRuleBase.lateDeduction,
        ...params.basePolicy.lateDeduction,
      },
    },
    wsRuleBase,
  );

  let policyId = params.basePolicy.policyId;
  let policyCode = params.basePolicy.policyCode;
  let policyVersion = params.basePolicy.policyVersion;
  let policyVersionId: string | null = params.basePolicy.policyVersionId ?? null;
  let policyName: string | null = params.basePolicy.policyName ?? null;
  let assignmentId: string | null = null;
  let winningScopeType = params.basePolicy.scopeType || 'WORKSPACE_FALLBACK';
  let mergedRules = legacyHrmsBase;

  if (params.explicitOverride) {
    policyId = params.explicitOverride.policyId;
    policyCode = params.explicitOverride.policyCode;
    policyName = params.explicitOverride.policyName;
    policyVersionId = params.explicitOverride.versionId;
    policyVersion = params.explicitOverride.versionNumber;
    winningScopeType = 'SIMULATION_OR_PINNED';
    mergedRules = normalizePolicyRuleSet(params.explicitOverride.rules, wsRuleBase);
    trace.push({
      layer: 'EXPLICIT_VERSION_OR_SIMULATION',
      scopeType: 'EXPLICIT',
      policyId,
      policyName,
      version: policyVersion,
      matched: true,
      reason: params.explicitOverride.reason || `Applied explicit policy ${policyName} (v${policyVersion ?? 1})`,
    });
  } else {
    const candidates = (params.v3Assignments || [])
      .filter((a) => a.policyStatus === 'ACTIVE' && doesAssignmentMatchEmployee(a, params.employee, params.refDate))
      .sort((a, b) => rankPolicyAssignment(a, b, priorityOrder));

    const bestV3 = candidates[0] || null;
    const legacyRank =
      params.basePolicy.policyId && params.basePolicy.scopeType !== 'WORKSPACE_FALLBACK'
        ? priorityOrder.indexOf(params.basePolicy.scopeType.toUpperCase() as PolicyScopeType)
        : 999;
    const v3Rank = bestV3
      ? priorityOrder.indexOf(String(bestV3.scopeType).toUpperCase() as PolicyScopeType)
      : 999;

    const useV3Winner = Boolean(
      bestV3 &&
        (!params.basePolicy.policyId ||
          params.basePolicy.scopeType === 'WORKSPACE_FALLBACK' ||
          (!bestV3.isSystemFallback && (v3Rank <= legacyRank || legacyRank === -1))),
    );

    if (useV3Winner && bestV3) {
      policyId = bestV3.policyId;
      policyCode = bestV3.policyCode;
      policyName = bestV3.policyName;
      policyVersionId = bestV3.versionId;
      policyVersion = bestV3.versionNumber;
      assignmentId = bestV3.id;
      winningScopeType = String(bestV3.scopeType).toUpperCase();
      mergedRules = normalizePolicyRuleSet(bestV3.rules, wsRuleBase);
      trace.push({
        layer: 'POLICY_ASSIGNMENT',
        scopeType: winningScopeType,
        policyId,
        policyName,
        version: policyVersion,
        matched: true,
        reason: `Matched ${bestV3.policyName} (v${bestV3.versionNumber ?? 1}) on scope ${winningScopeType}${bestV3.scopeTargetLabel ? ` (${bestV3.scopeTargetLabel})` : ''} at priority ${bestV3.priority}`,
      });
    } else if (params.basePolicy.policyId) {
      trace.push({
        layer: 'HRMS_WORKFORCE_POLICY',
        scopeType: winningScopeType,
        policyId: params.basePolicy.policyId,
        policyName: params.basePolicy.policyCode,
        version: params.basePolicy.policyVersion,
        matched: true,
        reason: `Matched HRMS Workforce Policy (${params.basePolicy.policyCode || params.basePolicy.policyId}) on scope ${winningScopeType}`,
      });
    } else {
      trace.push({
        layer: 'WORKSPACE_DEFAULT',
        scopeType: 'WORKSPACE_FALLBACK',
        policyId: bestV3?.policyId ?? null,
        policyName: bestV3?.policyName ?? 'Workspace Default Rules',
        version: bestV3?.versionNumber ?? null,
        matched: true,
        reason: 'Using Workspace Default Attendance Policy configuration.',
      });
    }
  }

  // Apply authorized time-bounded waivers & HRMS exceptions
  const refDayStartMs = Date.UTC(params.refDate.getUTCFullYear(), params.refDate.getUTCMonth(), params.refDate.getUTCDate(), 0, 0, 0, 0);
  const refDayEndMs = Date.UTC(params.refDate.getUTCFullYear(), params.refDate.getUTCMonth(), params.refDate.getUTCDate(), 23, 59, 59, 999);
  const waiverIds: string[] = [];
  const activeWaivers = (params.waivers || []).filter((w) => {
    if (w.status !== 'ACTIVE' || w.employeeId !== params.employee.id) return false;
    if (w.policyId && policyId && w.policyId !== policyId) return false;
    const fromMs = new Date(w.effectiveFrom).getTime();
    const toMs = w.effectiveTo ? new Date(w.effectiveTo).getTime() : Number.POSITIVE_INFINITY;
    return refDayEndMs >= fromMs && refDayStartMs <= toMs;
  });
  for (const w of activeWaivers) {
    waiverIds.push(w.id);
    mergedRules = normalizePolicyRuleSet({ ...mergedRules, ...sanitizeWaiverOverrides(w.overrideRules) }, mergedRules);
    trace.push({
      layer: 'EMPLOYEE_WAIVER',
      scopeType: 'EMPLOYEE',
      policyId: w.policyId ?? null,
      policyName: w.waiverType || 'Waiver',
      version: null,
      matched: true,
      reason: `Applied active employee waiver: ${w.reason}`,
    });
  }

  const activeHrmsExceptions = (params.hrmsExceptions || []).filter((ex) => {
    const fromMs = new Date(ex.effectiveFrom).getTime();
    const toMs = ex.effectiveTo ? new Date(ex.effectiveTo).getTime() : Number.POSITIVE_INFINITY;
    if (refDayEndMs < fromMs || refDayStartMs > toMs) return false;
    if (ex.scopeType === 'EMPLOYEE' && ex.scopeTargetId === params.employee.id) return true;
    if (ex.scopeType === 'DEPARTMENT' && params.employee.departmentId && ex.scopeTargetId === params.employee.departmentId) return true;
    return false;
  });
  for (const ex of activeHrmsExceptions) {
    waiverIds.push(ex.id);
    if (ex.overrideRulesJson && typeof ex.overrideRulesJson === 'object') {
      mergedRules = normalizePolicyRuleSet(
        { ...mergedRules, ...sanitizeWaiverOverrides(ex.overrideRulesJson as Record<string, any>) },
        mergedRules,
      );
      trace.push({
        layer: 'HRMS_POLICY_EXCEPTION',
        scopeType: ex.scopeType,
        policyId: ex.id,
        policyName: 'HRMS Exception',
        version: null,
        matched: true,
        reason: ex.reason || `Applied ${ex.scopeType} exception`,
      });
    }
  }

  // Non-overridable Platform Ceiling Clamps
  const platformAllowed = Array.isArray(params.platformPolicy?.allowedMethods)
    ? params.platformPolicy!.allowedMethods!.map((m) => String(m).toUpperCase())
    : [];
  const finalAllowedMethods =
    platformAllowed.length > 0
      ? mergedRules.allowedMethods.filter((m) => platformAllowed.includes(m))
      : mergedRules.allowedMethods;
  const maxPlatformOffline = params.platformPolicy?.defaultOfflineMaxHours ?? null;
  const finalOfflineMax =
    maxPlatformOffline != null && maxPlatformOffline > 0
      ? Math.min(mergedRules.offlineMaxAgeHours, maxPlatformOffline)
      : mergedRules.offlineMaxAgeHours;
  const maxPlatformSelfieDays = params.platformPolicy?.maxSelfieRetentionDays ?? null;
  const finalSelfieRetentionDays =
    maxPlatformSelfieDays != null && maxPlatformSelfieDays > 0
      ? mergedRules.selfieRetentionDays != null
        ? Math.min(mergedRules.selfieRetentionDays, maxPlatformSelfieDays)
        : maxPlatformSelfieDays
      : mergedRules.selfieRetentionDays;

  if (platformAllowed.length > 0 || maxPlatformOffline != null || maxPlatformSelfieDays != null) {
    trace.push({
      layer: 'PLATFORM_GUARD',
      scopeType: 'PLATFORM',
      policyId: null,
      policyName: 'Platform Governance',
      version: null,
      matched: true,
      reason: 'Enforced non-overridable platform method, retention, and offline window limits.',
    });
  }

  return {
    policyId,
    policyCode,
    policyVersion,
    policyVersionId,
    policyName,
    assignmentId,
    scopeType: winningScopeType,
    graceMinutes: mergedRules.graceMinutes,
    earlyDepartureGraceMinutes: mergedRules.earlyDepartureGraceMinutes,
    halfDayThresholdRatio: mergedRules.halfDayThresholdRatio,
    minFullDayMinutes: mergedRules.minFullDayMinutes,
    minHalfDayMinutes: mergedRules.minHalfDayMinutes,
    minPayableWorkMinutes: mergedRules.minPayableWorkMinutes,
    undertimeThresholdMinutes: mergedRules.undertimeThresholdMinutes,
    workModeScheduleType: mergedRules.workModeScheduleType,
    fixedDailyExpectedMinutes: mergedRules.fixedDailyExpectedMinutes,
    weeklyTargetMinutes: mergedRules.weeklyTargetMinutes,
    punchRoundingIntervalMinutes: mergedRules.punchRoundingIntervalMinutes,
    punchRoundingDirection: mergedRules.punchRoundingDirection,
    flexibleWindowMinutes: mergedRules.flexibleWindowMinutes,
    flexCoreStart: mergedRules.flexCoreStart,
    flexCoreEnd: mergedRules.flexCoreEnd,
    maxSessionDurationMinutes: mergedRules.maxSessionDurationMinutes,
    maxDailySessions: mergedRules.maxDailySessions,
    paidBreakMinutes: mergedRules.paidBreakMinutes,
    unpaidBreakMaxMinutes: mergedRules.unpaidBreakMaxMinutes,
    maxBreakCountPerDay: mergedRules.maxBreakCountPerDay,
    mandatoryBreakMinimumMinutes: mergedRules.mandatoryBreakMinimumMinutes,
    mandatoryBreakAfterMinutes: mergedRules.mandatoryBreakAfterMinutes,
    overtimeEnabled: mergedRules.overtimeEnabled,
    overtimeRequiresApproval: mergedRules.overtimeRequiresApproval,
    overtimePreApprovalRequired: mergedRules.overtimePreApprovalRequired,
    overtimeThresholdMinutes: mergedRules.overtimeThresholdMinutes,
    minOvertimeQualificationMinutes: mergedRules.minOvertimeQualificationMinutes,
    maxDailyOvertimeMinutes: mergedRules.maxDailyOvertimeMinutes,
    maxWeeklyOvertimeMinutes: mergedRules.maxWeeklyOvertimeMinutes,
    maxMonthlyOvertimeMinutes: mergedRules.maxMonthlyOvertimeMinutes,
    overtimeAutoApproveBelowMinutes: mergedRules.overtimeAutoApproveBelowMinutes,
    overtimeMultipliers: mergedRules.overtimeMultipliers,
    nightWindowStart: mergedRules.nightWindowStart,
    nightWindowEnd: mergedRules.nightWindowEnd,
    compOffEnabled: mergedRules.compOffEnabled,
    compOffHalfDayThresholdMinutes: mergedRules.compOffHalfDayThresholdMinutes,
    compOffFullDayThresholdMinutes: mergedRules.compOffFullDayThresholdMinutes,
    compOffExpiryDays: mergedRules.compOffExpiryDays,
    compOffCompensationPreference: mergedRules.compOffCompensationPreference,
    requireCheckoutAfterHours: mergedRules.requireCheckoutAfterHours,
    missingPunchGraceHours: mergedRules.missingPunchGraceHours,
    autoCheckoutAfterHours: mergedRules.autoCheckoutAfterHours,
    geofenceEnforcement: mergedRules.geofenceEnforcement,
    geofenceBoundaryToleranceMeters: mergedRules.geofenceBoundaryToleranceMeters,
    maxGpsAccuracyMeters: mergedRules.maxGpsAccuracyMeters,
    allowedLocationIds: mergedRules.allowedLocationIds,
    allowRemoteCheckIn: mergedRules.allowRemoteCheckIn,
    allowWfh: mergedRules.allowWfh,
    selfieVerificationMode: mergedRules.selfieVerificationMode,
    qrVerificationMode: mergedRules.qrVerificationMode,
    gpsMode: mergedRules.gpsMode,
    biometricMode: mergedRules.biometricMode,
    manualEntryMode: mergedRules.manualEntryMode,
    verificationCombinations: mergedRules.verificationCombinations,
    gpsMaxAgeSeconds: mergedRules.gpsMaxAgeSeconds,
    gpsFutureSkewSeconds: mergedRules.gpsFutureSkewSeconds,
    mockLocationPolicy: mergedRules.mockLocationPolicy,
    checkOutVerificationPolicy: mergedRules.checkOutVerificationPolicy,
    checkOutVerificationCombinations: mergedRules.checkOutVerificationCombinations,
    networkVerificationMode: mergedRules.networkVerificationMode,
    allowedNetworkCidrs: mergedRules.allowedNetworkCidrs,
    branchNetworkCidrs: mergedRules.branchNetworkCidrs,
    networkVpnExceptionModes: mergedRules.networkVpnExceptionModes,
    networkFailurePolicy: mergedRules.networkFailurePolicy,
    deviceTrustMode: mergedRules.deviceTrustMode,
    maxRegisteredDevicesPerEmployee: mergedRules.maxRegisteredDevicesPerEmployee,
    autoTrustFirstDevice: mergedRules.autoTrustFirstDevice,
    requireApprovalForNewDevice: mergedRules.requireApprovalForNewDevice,
    deviceTrustExpiryDays: mergedRules.deviceTrustExpiryDays,
    selfieChallengeRequired: mergedRules.selfieChallengeRequired,
    selfieChallengeTtlSeconds: mergedRules.selfieChallengeTtlSeconds,
    selfieRequireLiveCapture: mergedRules.selfieRequireLiveCapture,
    selfieAllowAccessibilityFallback: mergedRules.selfieAllowAccessibilityFallback,
    selfieRetentionDays: finalSelfieRetentionDays,
    livenessMode: mergedRules.livenessMode,
    livenessMinConfidence: mergedRules.livenessMinConfidence,
    livenessInconclusivePolicy: mergedRules.livenessInconclusivePolicy,
    riskPolicy: mergedRules.riskPolicy,
    platformRestrictions: {
      allowedMethods: platformAllowed.length > 0 ? platformAllowed : undefined,
      locationConsentRequired: params.platformPolicy?.locationConsentRequired,
      maxLocationRetentionDays: params.platformPolicy?.maxLocationRetentionDays ?? null,
      maxSelfieRetentionDays: maxPlatformSelfieDays,
      defaultOfflineMaxHours: maxPlatformOffline,
    },
    allowedWorkModes: mergedRules.allowedWorkModes,
    allowedMethods: finalAllowedMethods,
    allowOfflineCheckIn: mergedRules.allowOfflineCheckIn,
    offlineMaxAgeHours: finalOfflineMax,
    absencePolicy: mergedRules.absencePolicy,
    checkoutDuringBreakPolicy: mergedRules.checkoutDuringBreakPolicy,
    allowMultipleSessionsPerDay: mergedRules.allowMultipleSessionsPerDay,
    implicitBreakMinWorkedMinutes: mergedRules.implicitBreakMinWorkedMinutes,
    allowedLateOccurrencesPerPeriod: mergedRules.allowedLateOccurrencesPerPeriod,
    repeatedLateThresholdPerMonth: mergedRules.repeatedLateThresholdPerMonth,
    monthlyLateMinuteAllowance: mergedRules.monthlyLateMinuteAllowance,
    progressiveWarningLevels: mergedRules.progressiveWarningLevels,
    regularizationSubmissionWindowDays: mergedRules.regularizationSubmissionWindowDays,
    maxRegularizationRequestsPerMonth: mergedRules.maxRegularizationRequestsPerMonth,
    regularizationRequireReason: mergedRules.regularizationRequireReason,
    regularizationRequireEvidence: mergedRules.regularizationRequireEvidence,
    regularizationRequiresApproval: mergedRules.regularizationRequiresApproval,
    repeatedViolationThreshold: mergedRules.repeatedViolationThreshold,
    repeatedViolationWindowDays: mergedRules.repeatedViolationWindowDays,
    makerChecker: mergedRules.makerChecker,
    fieldPolicy: mergedRules.fieldPolicy,
    waiverIds,
    resolutionTrace: trace,
    rulesSnapshot: mergedRules as unknown as Record<string, unknown>,
    lateDeduction: mergedRules.lateDeduction,
  };
}

/**
 * Centralized verification orchestrator evaluating multi-factor AND/OR combinations,
 * mandatory methods, platform restrictions (non-bypassable), network, device trust,
 * location, QR, selfie, and optional liveness into structured `VerificationFactorResult[]`.
 */
export function evaluateVerificationRequirements(
  policy: EffectiveAttendancePolicy,
  ctx: {
    phase?: 'CHECK_IN' | 'CHECK_OUT';
    workMode: string;
    method: string;
    hasValidCoords: boolean;
    accuracyMeters?: number | null;
    geofenceInside?: boolean | null;
    hasQr: boolean;
    qrStatus?: VerificationFactorStatus;
    qrEvidenceRef?: string | null;
    hasSelfie: boolean;
    selfieStatus?: VerificationFactorStatus;
    selfieEvidenceRef?: string | null;
    livenessStatus?: VerificationFactorStatus;
    livenessEvidenceRef?: string | null;
    hasBiometric?: boolean;
    networkStatus?: VerificationFactorStatus;
    networkReason?: string;
    networkEvidenceRef?: string | null;
    deviceTrustStatus?: string | null;
    deviceFactorStatus?: VerificationFactorStatus;
    deviceEvidenceRef?: string | null;
    isOffline?: boolean;
    matchedLocationId?: string | null;
    shiftRequiredMethods?: Record<string, unknown> | null;
    nowIso?: string;
  },
):
  | { ok: true; flags: string[]; results: VerificationFactorResult[]; summaryStatus: VerificationFactorStatus }
  | {
      ok: false;
      code: string;
      message: string;
      missingFactors?: string[];
      results: VerificationFactorResult[];
    } {
  const phase = ctx.phase || 'CHECK_IN';
  const mode = ctx.workMode.toUpperCase();
  const method = ctx.method.toUpperCase();
  const flags: string[] = [];
  const nowIso = ctx.nowIso || new Date().toISOString();
  const policyVersionId = policy.policyVersionId ?? null;
  const platformAllowed = Array.isArray(policy.platformRestrictions?.allowedMethods)
    ? policy.platformRestrictions!.allowedMethods!.map((m) => String(m).toUpperCase())
    : [];

  const results: VerificationFactorResult[] = [];
  const pushFactor = (
    factorMethod: VerificationFactorResult['method'],
    status: VerificationFactorStatus,
    reason: string,
    evidenceRef: string | null = null,
    details?: Record<string, unknown>,
  ) => {
    results.push({
      method: factorMethod,
      status,
      reason,
      evidenceRef,
      timestamp: nowIso,
      policyVersionId,
      ...(details ? { details } : {}),
    });
  };

  // Non-bypassable Platform restriction check on submission method
  if (platformAllowed.length > 0 && !platformAllowed.includes(method)) {
    pushFactor(
      method === 'OFFLINE_SYNC' ? 'OFFLINE_SYNC' : method === 'MANUAL' ? 'MANUAL' : 'GPS',
      'FAILED',
      `Capture method ${method} is blocked by Platform Settings.`,
    );
    return {
      ok: false,
      code: 'PLATFORM_METHOD_RESTRICTED',
      message: `Capture method ${method} is restricted at the platform level and cannot be enabled by workspace policy.`,
      results,
    };
  }

  if (Array.isArray(policy.allowedMethods) && policy.allowedMethods.length > 0 && !policy.allowedMethods.includes(method)) {
    pushFactor(
      method === 'OFFLINE_SYNC' ? 'OFFLINE_SYNC' : method === 'MANUAL' ? 'MANUAL' : 'GPS',
      'FAILED',
      `Capture method ${method} is disabled under policy.`,
    );
    return {
      ok: false,
      code: 'ATTENDANCE_METHOD_DISABLED_BY_POLICY',
      message: `Capture method ${method} is not allowed under policy "${policy.policyName || policy.policyCode || 'Default'}".`,
      results,
    };
  }
  if (method === 'MANUAL' && policy.manualEntryMode === 'PROHIBITED') {
    pushFactor('MANUAL', 'FAILED', 'Manual attendance punches are prohibited by policy.');
    return {
      ok: false,
      code: 'MANUAL_ENTRY_PROHIBITED_BY_POLICY',
      message: 'Manual attendance punches are prohibited under your effective attendance policy.',
      results,
    };
  }

  // Record GPS & Geofence structured results
  if (ctx.hasValidCoords) {
    const lowAcc =
      policy.maxGpsAccuracyMeters != null &&
      ctx.accuracyMeters != null &&
      ctx.accuracyMeters > policy.maxGpsAccuracyMeters;
    pushFactor(
      'GPS',
      lowAcc ? (policy.geofenceEnforcement === 'BLOCK' ? 'FAILED' : 'REVIEW_REQUIRED') : 'PASSED',
      lowAcc
        ? `GPS accuracy (${Math.round(ctx.accuracyMeters!)}m) exceeds ${policy.maxGpsAccuracyMeters}m threshold.`
        : 'Validated GPS coordinates within timestamp/accuracy bounds.',
      ctx.matchedLocationId ?? null,
      ctx.accuracyMeters != null ? { accuracyMeters: Math.round(ctx.accuracyMeters) } : undefined,
    );
  } else {
    pushFactor('GPS', 'UNAVAILABLE', 'No valid GPS coordinates submitted.');
  }

  if (ctx.geofenceInside === true) {
    pushFactor('GEOFENCE', 'PASSED', 'Coordinates verified inside permitted workspace geofence.', ctx.matchedLocationId ?? null);
  } else if (ctx.geofenceInside === false) {
    pushFactor(
      'GEOFENCE',
      policy.geofenceEnforcement === 'BLOCK' ? 'FAILED' : 'REVIEW_REQUIRED',
      'Coordinates fell outside permitted workspace geofence.',
      ctx.matchedLocationId ?? null,
    );
  } else {
    pushFactor('GEOFENCE', 'UNAVAILABLE', 'Geofence containment not verified.');
  }

  // Record QR, Selfie, Liveness, Network, Device, Biometric, Offline factors
  if (ctx.hasQr || ctx.qrStatus) {
    pushFactor(
      'QR',
      ctx.qrStatus || (ctx.hasQr ? 'PASSED' : 'UNAVAILABLE'),
      ctx.qrStatus === 'EXPIRED'
        ? 'Dynamic QR token expired.'
        : ctx.qrStatus === 'FAILED'
          ? 'QR verification failed.'
          : ctx.hasQr
            ? 'Dynamic HMAC QR terminal token verified.'
            : 'QR token not provided.',
      ctx.qrEvidenceRef ?? null,
    );
  }
  if (ctx.hasSelfie || ctx.selfieStatus) {
    pushFactor(
      'SELFIE',
      ctx.selfieStatus || (ctx.hasSelfie ? 'PASSED' : 'UNAVAILABLE'),
      ctx.selfieStatus === 'REVIEW_REQUIRED'
        ? 'Selfie/camera accessibility fallback queued for authorized review.'
        : ctx.hasSelfie
          ? 'Private selfie image evidence validated.'
          : 'Selfie evidence not provided.',
      ctx.selfieEvidenceRef ?? null,
    );
  }
  if (ctx.livenessStatus && ctx.livenessStatus !== 'UNAVAILABLE') {
    pushFactor(
      'LIVENESS',
      ctx.livenessStatus,
      ctx.livenessStatus === 'PASSED'
        ? 'Liveness verification threshold satisfied.'
        : ctx.livenessStatus === 'REVIEW_REQUIRED'
          ? 'Liveness verification requires manual review.'
          : 'Liveness verification did not pass.',
      ctx.livenessEvidenceRef ?? null,
    );
  }
  if (ctx.networkStatus && ctx.networkStatus !== 'UNAVAILABLE') {
    pushFactor('NETWORK', ctx.networkStatus, ctx.networkReason || `Network check: ${ctx.networkStatus}.`, ctx.networkEvidenceRef ?? null);
  }
  if (ctx.deviceFactorStatus && ctx.deviceFactorStatus !== 'UNAVAILABLE') {
    pushFactor(
      'DEVICE_TRUST',
      ctx.deviceFactorStatus,
      `Device trust state: ${ctx.deviceTrustStatus || ctx.deviceFactorStatus}.`,
      ctx.deviceEvidenceRef ?? null,
    );
  }
  if (ctx.hasBiometric) {
    pushFactor('BIOMETRIC', 'PASSED', 'Authenticated biometric device webhook event verified.');
  }
  if (ctx.isOffline || method === 'OFFLINE_SYNC') {
    pushFactor(
      'OFFLINE_SYNC',
      'PENDING',
      'Captured offline; server-side real-time proof validation deferred until review/reconciliation.',
    );
  }

  // Permitted location list check
  if (
    mode === 'ON_SITE' &&
    policy.allowedLocationIds &&
    policy.allowedLocationIds.length > 0 &&
    ctx.matchedLocationId &&
    !policy.allowedLocationIds.includes(ctx.matchedLocationId)
  ) {
    if (policy.geofenceEnforcement === 'BLOCK') {
      return {
        ok: false,
        code: 'LOCATION_NOT_PERMITTED_BY_POLICY',
        message: 'Check-in office location is outside the permitted locations assigned to your attendance policy.',
        results,
      };
    }
    flags.push('LOCATION_OUTSIDE_POLICY_LIST');
  }
  if (
    ctx.hasValidCoords &&
    policy.maxGpsAccuracyMeters != null &&
    ctx.accuracyMeters != null &&
    ctx.accuracyMeters > policy.maxGpsAccuracyMeters
  ) {
    if (policy.geofenceEnforcement === 'BLOCK') {
      return {
        ok: false,
        code: 'GPS_ACCURACY_INSUFFICIENT',
        message: `GPS accuracy (${Math.round(ctx.accuracyMeters)}m) exceeds policy threshold (${policy.maxGpsAccuracyMeters}m).`,
        results,
      };
    }
    flags.push('LOW_GPS_ACCURACY');
  }

  // Device trust mandatory gating (never bypassed by combinations)
  if (method !== 'MANUAL' && method !== 'BIOMETRIC_WEBHOOK') {
    if (ctx.deviceTrustStatus === 'REVOKED' || ctx.deviceTrustStatus === 'BLOCKED') {
      return {
        ok: false,
        code: 'TRUSTED_DEVICE_REVOKED',
        message: `Your registered device is ${ctx.deviceTrustStatus.toLowerCase()} and cannot be used for attendance punches.`,
        results,
      };
    }
    const dtMode = policy.deviceTrustMode || 'OFF';
    if (
      (dtMode === 'REQUIRED_EXISTING' || dtMode === 'REQUIRE_APPROVAL') &&
      (ctx.deviceFactorStatus === 'EXPIRED' || ctx.deviceTrustStatus === 'EXPIRED')
    ) {
      return {
        ok: false,
        code: 'TRUSTED_DEVICE_EXPIRED',
        message: 'Device trust approval has expired. Please request trust renewal or re-verify your device.',
        missingFactors: ['DEVICE_TRUST'],
        results,
      };
    }
    if (
      (dtMode === 'REQUIRED_EXISTING' || dtMode === 'REQUIRE_APPROVAL') &&
      ctx.deviceTrustStatus &&
      !['TRUSTED', 'NOT_REQUIRED'].includes(ctx.deviceTrustStatus)
    ) {
      return {
        ok: false,
        code: 'DEVICE_NOT_TRUSTED',
        message:
          ctx.deviceTrustStatus === 'PENDING'
            ? 'This device is awaiting manager/HR approval before attendance can be marked.'
            : 'Attendance requires an approved trusted device.',
        missingFactors: ['DEVICE_TRUST'],
        results,
      };
    }

    // Network IP/CIDR policy enforcement
    const netMode = policy.networkVerificationMode || 'OFF';
    const netExceptions = (policy.networkVpnExceptionModes || ['REMOTE', 'WFH', 'FIELD']).map((m) => m.toUpperCase());
    const netMustRun =
      netMode === 'REQUIRED_ALL' ||
      (netMode === 'REQUIRED_ON_SITE' && mode === 'ON_SITE' && !netExceptions.includes(mode));
    if (netMustRun && ctx.networkStatus !== 'PASSED') {
      const failPolicy = policy.networkFailurePolicy || 'REQUIRE_ADDITIONAL_VERIFICATION';
      if (failPolicy === 'BLOCK') {
        return {
          ok: false,
          code: 'NETWORK_NOT_PERMITTED',
          message: ctx.networkReason || 'Current network IP is not in the approved office network range.',
          missingFactors: ['NETWORK'],
          results,
        };
      }
      if (failPolicy === 'REQUIRE_ADDITIONAL_VERIFICATION' && !(ctx.hasQr || ctx.hasSelfie)) {
        return {
          ok: false,
          code: 'ADDITIONAL_VERIFICATION_REQUIRED',
          message: 'Off-network check-in requires additional verification (QR code or selfie).',
          missingFactors: ['QR', 'SELFIE'],
          results,
        };
      }
      if (failPolicy === 'FLAG_REVIEW' || failPolicy === 'WARN') {
        flags.push('NETWORK_OUTSIDE_ALLOWLIST');
      }
    }
  }

  // Multi-method combinations & shift requiredMethods (checked on CHECK_IN, or on CHECK_OUT when configured)
  const checkOutRule = policy.checkOutVerificationPolicy || 'GPS_ONLY';
  const enforceCombosThisPhase = phase === 'CHECK_IN' || checkOutRule !== 'GPS_ONLY';

  if (enforceCombosThisPhase && method !== 'MANUAL' && method !== 'BIOMETRIC_WEBHOOK') {
    const satisfied = new Set<string>();
    const platformCanUse = (factor: string) =>
      platformAllowed.length === 0 ||
      platformAllowed.includes(factor) ||
      (factor === 'BIOMETRIC' && platformAllowed.includes('BIOMETRIC_WEBHOOK'));

    if (ctx.hasValidCoords && platformCanUse('GPS')) satisfied.add('GPS');
    if ((ctx.hasQr || method === 'QR') && ctx.qrStatus !== 'FAILED' && ctx.qrStatus !== 'EXPIRED' && platformCanUse('QR')) {
      satisfied.add('QR');
    }
    if ((ctx.hasSelfie || method === 'SELFIE') && ctx.selfieStatus !== 'FAILED' && platformCanUse('SELFIE')) {
      satisfied.add('SELFIE');
    }
    if (ctx.hasBiometric && platformCanUse('BIOMETRIC')) satisfied.add('BIOMETRIC');
    if (ctx.networkStatus === 'PASSED') satisfied.add('NETWORK');
    if (ctx.deviceTrustStatus === 'TRUSTED') satisfied.add('DEVICE_TRUST');

    const combosSource =
      phase === 'CHECK_OUT' && checkOutRule === 'CUSTOM'
        ? policy.checkOutVerificationCombinations?.[mode]
        : policy.verificationCombinations?.[mode];

    if (Array.isArray(combosSource) && combosSource.length > 0) {
      // Check if an alternative combination is legally satisfiable under Platform Restrictions
      const validCombinations = combosSource.filter((combo) =>
        combo.every((f) => {
          const upper = f.toUpperCase();
          return ['NETWORK', 'DEVICE_TRUST'].includes(upper) ? true : platformCanUse(upper);
        }),
      );
      if (validCombinations.length === 0) {
        return {
          ok: false,
          code: 'PLATFORM_METHOD_RESTRICTED',
          message: `All verification combinations configured for ${mode} rely on methods restricted by the platform.`,
          results,
        };
      }
      const matched = validCombinations.some((combo) => combo.every((factor) => satisfied.has(factor.toUpperCase())));
      if (!matched) {
        const expectedDesc = validCombinations.map((c) => c.join(' + ')).join(' or ');
        return {
          ok: false,
          code: 'VERIFICATION_COMBINATION_REQUIRED',
          message: `Work mode ${mode} requires verification combination: ${expectedDesc}.`,
          missingFactors: validCombinations[0].filter((f) => !satisfied.has(f.toUpperCase())),
          results,
        };
      }
    }

    if (phase === 'CHECK_IN' && ctx.shiftRequiredMethods && typeof ctx.shiftRequiredMethods === 'object') {
      const rm = ctx.shiftRequiredMethods as Record<string, unknown>;
      const reqList = new Set<string>();
      if (Array.isArray(rm.methods)) {
        rm.methods.forEach((m) => reqList.add(String(m).toUpperCase()));
      }
      if (rm.gpsRequired === true && mode === 'ON_SITE') reqList.add('GPS');
      if (rm.qrRequired === true && mode === 'ON_SITE') reqList.add('QR');
      if (rm.selfieRequired === true) reqList.add('SELFIE');
      const allowedSet = new Set(
        (policy.allowedMethods || ['WEB', 'MOBILE', 'GPS', 'QR', 'SELFIE', 'BIOMETRIC']).map((m) => m.toUpperCase()),
      );
      const missingShiftFactors = Array.from(reqList).filter(
        (f) => allowedSet.has(f) && ['GPS', 'QR', 'SELFIE', 'BIOMETRIC'].includes(f) && !satisfied.has(f),
      );
      if (missingShiftFactors.length > 0) {
        return {
          ok: false,
          code: 'SHIFT_VERIFICATION_METHOD_REQUIRED',
          message: `Assigned shift requires verification method(s): ${missingShiftFactors.join(', ')}.`,
          missingFactors: missingShiftFactors,
          results,
        };
      }
    }
  }

  const hasReview = results.some((r) => r.status === 'REVIEW_REQUIRED');
  const hasPending = results.some((r) => r.status === 'PENDING');
  const summaryStatus: VerificationFactorStatus = hasReview ? 'REVIEW_REQUIRED' : hasPending ? 'PENDING' : 'PASSED';

  return { ok: true, flags, results, summaryStatus };
}

/**
 * Wraps existing `calculateAttendanceOutcome` cleanly: applies punch rounding (derived only),
 * flexible/fixed-hour model, break categories, overtime categorization & caps, and comp-off eligibility.
 */
export function calculateAttendanceOutcomeWithPolicy(
  input: Omit<CalculateAttendanceInput, 'sessions'> & {
    sessions?: Array<{
      id?: string;
      sessionType: string;
      breakCategory?: string | null;
      startedAt: Date;
      endedAt: Date | null;
      workMode?: string | null;
      locationId?: string | null;
      fieldVisitId?: string | null;
      isPayableTravel?: boolean;
      notes?: string | null;
      geofenceStatus?: string | null;
      distanceMeters?: number | null;
      locationFlags?: string | null;
    }>;
  },
): CalculatedAttendanceOutcome {
  const policy = input.policy;
  const evalNow = input.now || new Date();
  const interval = policy.punchRoundingIntervalMinutes ?? 0;
  const direction = policy.punchRoundingDirection ?? 'NONE';

  const baseIn = input.effectiveCheckInAt !== undefined ? input.effectiveCheckInAt : (input.rawCheckInAt ?? null);
  const baseOut = input.effectiveCheckOutAt !== undefined ? input.effectiveCheckOutAt : (input.rawCheckOutAt ?? null);

  // Preserve immutable rawCheckInAt/rawCheckOutAt; derive rounded timestamps when enabled
  const roundedCheckInAt =
    baseIn && interval > 0 && direction !== 'NONE'
      ? roundTimestampByPolicy(baseIn, interval, direction, 'CHECK_IN')
      : baseIn;
  let roundedCheckOutAt =
    baseOut && interval > 0 && direction !== 'NONE'
      ? roundTimestampByPolicy(baseOut, interval, direction, 'CHECK_OUT')
      : baseOut;
  if (roundedCheckInAt && roundedCheckOutAt && roundedCheckOutAt.getTime() < roundedCheckInAt.getTime()) {
    roundedCheckOutAt = roundedCheckInAt;
  }

  const roundedSessions = (input.sessions || []).map((s) => {
    const baseWorkMode = s.workMode ?? undefined;
    if (interval <= 0 || direction === 'NONE' || s.sessionType === 'BREAK') {
      return { ...s, workMode: baseWorkMode };
    }
    const rStart = roundTimestampByPolicy(s.startedAt, interval, direction, 'CHECK_IN');
    let rEnd = s.endedAt ? roundTimestampByPolicy(s.endedAt, interval, direction, 'CHECK_OUT') : null;
    if (rEnd && rEnd.getTime() < rStart.getTime()) rEnd = rStart;
    return { ...s, startedAt: rStart, endedAt: rEnd, workMode: baseWorkMode };
  });

  // Adapt effective shift & grace for FIXED_DURATION / FLEXIBLE policy modes cleanly
  const flexExtraGrace =
    policy.workModeScheduleType === 'FLEXIBLE' || (policy.flexibleWindowMinutes ?? 0) > 0
      ? policy.flexibleWindowMinutes ?? 0
      : 0;

  const adjustedShift = {
    ...input.shift,
    minWorkMinutes:
      policy.workModeScheduleType === 'FIXED_DURATION' && policy.fixedDailyExpectedMinutes
        ? policy.fixedDailyExpectedMinutes
        : input.shift.minWorkMinutes,
    overtimeThresholdMinutes:
      policy.overtimeThresholdMinutes != null ? policy.overtimeThresholdMinutes : input.shift.overtimeThresholdMinutes,
  };
  const adjustedPolicy: EffectiveAttendancePolicy = {
    ...policy,
    graceMinutes: policy.graceMinutes + flexExtraGrace,
  };

  const base = calculateAttendanceOutcome({
    ...input,
    now: evalNow,
    effectiveCheckInAt: roundedCheckInAt,
    effectiveCheckOutAt: roundedCheckOutAt,
    sessions: roundedSessions,
    shift: adjustedShift,
    policy: adjustedPolicy,
  });

  // Restore exact uninflated grace/core check when flexCoreStart / flexCoreEnd is set on shift or policy
  const policyFlags: string[] = [];
  const effectiveFlexCoreStart = policy.flexCoreStart || adjustedShift.flexCoreStart || null;
  const effectiveFlexCoreEnd = policy.flexCoreEnd || adjustedShift.flexCoreEnd || null;
  const isFlexibleMode =
    policy.workModeScheduleType === 'FLEXIBLE' ||
    (adjustedShift.shiftType || '').toUpperCase() === 'FLEXIBLE';

  if (
    roundedCheckInAt &&
    isFlexibleMode &&
    effectiveFlexCoreStart &&
    !input.isHoliday &&
    !input.isWeeklyOff
  ) {
    const coreAnchors = buildShiftWindowAnchors(
      {
        ...adjustedShift,
        shiftType: 'FIXED',
        startTime: effectiveFlexCoreStart,
        endTime: effectiveFlexCoreEnd || adjustedShift.endTime,
      },
      input.dateKey,
    );
    const coreGraceMs = coreAnchors.startAnchor.getTime() + (policy.graceMinutes || 0) * 60_000;
    if (roundedCheckInAt.getTime() > coreGraceMs) {
      const coreLate = Math.max(1, Math.round((roundedCheckInAt.getTime() - coreAnchors.startAnchor.getTime()) / 60_000));
      base.lateMinutes = Math.max(base.lateMinutes, coreLate);
      if (base.status === 'PRESENT') base.status = 'LATE';
      policyFlags.push('CORE_HOURS_BREACH');
    }
  }
  if (
    roundedCheckOutAt &&
    isFlexibleMode &&
    effectiveFlexCoreEnd &&
    !input.isHoliday &&
    !input.isWeeklyOff
  ) {
    const coreEndAnchors = buildShiftWindowAnchors(
      {
        ...adjustedShift,
        shiftType: 'FIXED',
        startTime: effectiveFlexCoreStart || adjustedShift.startTime,
        endTime: effectiveFlexCoreEnd,
      },
      input.dateKey,
    );
    const earlyGraceMs = (Math.max(policy.earlyDepartureGraceMinutes ?? 0, adjustedShift.earlyDepartureGraceMinutes ?? 0)) * 60_000;
    if (roundedCheckOutAt.getTime() < coreEndAnchors.endAnchor.getTime() - earlyGraceMs) {
      const coreEarly = Math.max(1, Math.round((coreEndAnchors.endAnchor.getTime() - roundedCheckOutAt.getTime()) / 60_000));
      base.earlyLeaveMinutes = Math.max(base.earlyLeaveMinutes, coreEarly);
      policyFlags.push('CORE_END_EARLY_EXIT');
    }
  }
  if (
    adjustedShift.maxDailyWorkMinutes != null &&
    adjustedShift.maxDailyWorkMinutes > 0 &&
    base.workMinutes > adjustedShift.maxDailyWorkMinutes
  ) {
    policyFlags.push('EXCEEDED_SHIFT_MAX_DAILY_HOURS');
  }

  // Early departure grace buffer
  if ((policy.earlyDepartureGraceMinutes ?? 0) > 0 && base.earlyLeaveMinutes > 0) {
    if (base.earlyLeaveMinutes <= (policy.earlyDepartureGraceMinutes ?? 0)) {
      base.earlyLeaveMinutes = 0;
    } else {
      base.earlyLeaveMinutes -= policy.earlyDepartureGraceMinutes ?? 0;
    }
  }

  // Undertime buffer threshold
  if ((policy.undertimeThresholdMinutes ?? 0) > 0 && base.undertimeMinutes > 0 && base.undertimeMinutes <= (policy.undertimeThresholdMinutes ?? 0)) {
    base.undertimeMinutes = 0;
  }

  // Min payable work / Min half-day / Min full-day enforcement when employee completed punches without full leave
  if (
    roundedCheckInAt &&
    roundedCheckOutAt &&
    !input.isHoliday &&
    !input.isWeeklyOff &&
    !input.regularized &&
    base.paidLeaveMinutes === 0 &&
    !input.isOutsideEmploymentWindow
  ) {
    if ((policy.minPayableWorkMinutes ?? 0) > 0 && base.workMinutes < (policy.minPayableWorkMinutes ?? 0)) {
      base.status = 'ABSENT';
      base.payableUnits = 0;
      policyFlags.push('BELOW_MIN_PAYABLE_WORK');
      if (!base.discrepancyCode) {
        base.discrepancyCode = 'BELOW_MIN_PAYABLE_WORK';
        base.discrepancyStatus = 'OPEN';
      }
    } else if (
      policy.minHalfDayMinutes != null &&
      base.workMinutes < policy.minHalfDayMinutes &&
      base.status !== 'ABSENT'
    ) {
      base.status = 'ABSENT';
      base.payableUnits = 0;
      policyFlags.push('BELOW_MIN_HALF_DAY');
    } else if (
      policy.minFullDayMinutes != null &&
      base.workMinutes < policy.minFullDayMinutes &&
      (base.status === 'PRESENT' || base.status === 'LATE' || base.status === 'REMOTE')
    ) {
      base.status = 'HALF_DAY';
      base.payableUnits = 0.5;
      policyFlags.push('BELOW_MIN_FULL_DAY');
    }
  }

  // Session duration & daily session count validation
  const workSessions = (input.sessions || []).filter((s) => s.sessionType !== 'BREAK');
  if (policy.maxSessionDurationMinutes != null) {
    const exceeded = workSessions.some((s) => {
      const endMs = s.endedAt ? s.endedAt.getTime() : evalNow.getTime();
      return Math.round((endMs - s.startedAt.getTime()) / 60_000) > policy.maxSessionDurationMinutes!;
    });
    if (exceeded) policyFlags.push('MAX_SESSION_DURATION_EXCEEDED');
  }
  if (policy.maxDailySessions != null && workSessions.length > policy.maxDailySessions) {
    policyFlags.push('MAX_DAILY_SESSIONS_EXCEEDED');
  }

  // Advanced Break Evaluation by category
  const breakSessions = (input.sessions || []).filter((s) => s.sessionType === 'BREAK');
  const breakCountsByCategory: Record<string, { count: number; minutes: number }> = {};
  for (const bs of breakSessions) {
    const cat = String(bs.breakCategory || 'UNSPECIFIED').toUpperCase();
    const endMs = bs.endedAt ? bs.endedAt.getTime() : evalNow.getTime();
    const mins = Math.max(0, Math.round((endMs - bs.startedAt.getTime()) / 60_000));
    if (!breakCountsByCategory[cat]) breakCountsByCategory[cat] = { count: 0, minutes: 0 };
    breakCountsByCategory[cat].count += 1;
    breakCountsByCategory[cat].minutes += mins;
  }
  const excessiveBreakMinutes =
    policy.unpaidBreakMaxMinutes != null ? Math.max(0, base.unpaidBreakMinutes - policy.unpaidBreakMaxMinutes) : 0;
  if (excessiveBreakMinutes > 0) policyFlags.push('EXCESSIVE_UNPAID_BREAK');
  if (policy.maxBreakCountPerDay != null && breakSessions.length > policy.maxBreakCountPerDay) {
    policyFlags.push('EXCESSIVE_BREAK_COUNT');
  }
  const missedMandatoryBreak = Boolean(
    (policy.mandatoryBreakMinimumMinutes ?? 0) > 0 &&
      roundedCheckOutAt &&
      base.workMinutes >= (policy.mandatoryBreakAfterMinutes ?? 300) &&
      base.breakMinutes < (policy.mandatoryBreakMinimumMinutes ?? 0),
  );
  if (missedMandatoryBreak) policyFlags.push('MISSED_MANDATORY_BREAK');

  // Overtime Qualification, Category, Multiplier, Cap & Comp-Off Eligibility
  const uncappedRawOt = base.rawOvertimeMinutes;
  const minOtQual = policy.minOvertimeQualificationMinutes ?? 0;
  let qualifiedRawOt = !policy.overtimeEnabled ? 0 : uncappedRawOt >= minOtQual ? uncappedRawOt : 0;
  if (policy.maxDailyOvertimeMinutes != null) {
    qualifiedRawOt = Math.min(qualifiedRawOt, policy.maxDailyOvertimeMinutes);
  }
  base.rawOvertimeMinutes = qualifiedRawOt;

  let approvedOt = base.approvedOvertimeMinutes;
  if (!policy.overtimeEnabled) {
    approvedOt = 0;
  } else if (policy.overtimePreApprovalRequired && input.approvedOvertimeMinutes == null) {
    approvedOt = 0;
    if (qualifiedRawOt > 0) policyFlags.push('OT_PENDING_PRE_APPROVAL');
  } else if (
    policy.overtimeRequiresApproval &&
    input.approvedOvertimeMinutes == null &&
    policy.overtimeAutoApproveBelowMinutes != null &&
    qualifiedRawOt > 0 &&
    qualifiedRawOt <= policy.overtimeAutoApproveBelowMinutes
  ) {
    approvedOt = qualifiedRawOt;
  } else {
    approvedOt = Math.min(qualifiedRawOt, approvedOt);
  }
  base.approvedOvertimeMinutes = approvedOt;
  base.overtimeMinutes =
    policy.overtimePreApprovalRequired && input.approvedOvertimeMinutes == null ? 0 : qualifiedRawOt;

  const otForBreakdown = base.approvedOvertimeMinutes > 0 ? base.approvedOvertimeMinutes : base.rawOvertimeMinutes;
  const multTable = policy.overtimeMultipliers || { weekday: 1.5, weekend: 2.0, holiday: 2.5, night: 1.75 };
  const categorizedOt = categorizeOvertimeMinutes({
    overtimeMinutes: otForBreakdown,
    workStart: roundedCheckInAt || base.checkInAt,
    workEnd: roundedCheckOutAt || base.checkOutAt,
    isHoliday: input.isHoliday,
    isWeeklyOff: input.isWeeklyOff,
    nightWindowStart: policy.nightWindowStart,
    nightWindowEnd: policy.nightWindowEnd,
    timeZone: input.timeZone,
    multipliers: multTable,
  });
  const otCategory = categorizedOt.category || (input.isHoliday ? 'HOLIDAY' : input.isWeeklyOff ? 'WEEKEND' : 'WEEKDAY');
  const otMultiplier = categorizedOt.effectiveMultiplier;

  base.overtimeCategory = categorizedOt.category;
  base.weekdayOvertimeMinutes = categorizedOt.weekdayMinutes;
  base.weekendOvertimeMinutes = categorizedOt.weekendMinutes;
  base.holidayOvertimeMinutes = categorizedOt.holidayMinutes;
  base.nightOvertimeMinutes = categorizedOt.nightMinutes;
  base.nightWorkMinutes = categorizedOt.nightWorkMinutes;

  const compOffHalf = policy.compOffHalfDayThresholdMinutes ?? 180;
  const compOffFull = policy.compOffFullDayThresholdMinutes ?? 360;
  const compOffEligibleDays =
    policy.compOffEnabled !== false && (input.isHoliday || input.isWeeklyOff || policy.compOffCompensationPreference === 'COMP_OFF') && roundedCheckOutAt
      ? base.workMinutes >= compOffFull
        ? 1.0
        : base.workMinutes >= compOffHalf
          ? 0.5
          : 0
      : 0;

  base.calculationMeta = {
    ...base.calculationMeta,
    policyVersionId: policy.policyVersionId ?? null,
    policyName: policy.policyName ?? null,
    assignmentId: policy.assignmentId ?? null,
    waiverIds: policy.waiverIds ?? [],
    policyFlags,
    rounding:
      interval > 0 && direction !== 'NONE'
        ? {
            intervalMinutes: interval,
            direction,
            rawCheckInAt: input.rawCheckInAt ? input.rawCheckInAt.toISOString() : null,
            roundedCheckInAt: roundedCheckInAt ? roundedCheckInAt.toISOString() : null,
            rawCheckOutAt: input.rawCheckOutAt ? input.rawCheckOutAt.toISOString() : null,
            roundedCheckOutAt: roundedCheckOutAt ? roundedCheckOutAt.toISOString() : null,
          }
        : null,
    breakEvaluation: {
      totalBreakMinutes: base.breakMinutes,
      paidBreakMinutes: base.paidBreakMinutes,
      unpaidBreakMinutes: base.unpaidBreakMinutes,
      excessiveBreakMinutes,
      missedMandatoryBreak,
      categories: breakCountsByCategory,
    },
    overtimeBreakdown: {
      category: otCategory,
      multiplier: otMultiplier,
      uncappedRawMinutes: uncappedRawOt,
      cappedRawMinutes: base.rawOvertimeMinutes,
      approvedMinutes: base.approvedOvertimeMinutes,
      weekdayMinutes: categorizedOt.weekdayMinutes,
      weekendMinutes: categorizedOt.weekendMinutes,
      holidayMinutes: categorizedOt.holidayMinutes,
      nightMinutes: categorizedOt.nightMinutes,
      nightWorkMinutes: categorizedOt.nightWorkMinutes,
      nightWindowStart: policy.nightWindowStart || '22:00',
      nightWindowEnd: policy.nightWindowEnd || '06:00',
      compOffEligibleDays,
      compensationPreference: policy.compOffCompensationPreference || 'EMPLOYEE_CHOICE',
    },
  };

  return base;
}

function sanitizePriorityOrder(input: PolicyScopeType[]): PolicyScopeType[] {
  const valid = input.filter((s) => POLICY_SCOPE_TYPES.includes(s) && s !== 'WORKSPACE');
  const merged = Array.from(new Set([...valid, ...DEFAULT_POLICY_SCOPE_PRIORITY.filter((s) => s !== 'WORKSPACE')]));
  merged.push('WORKSPACE');
  return merged;
}

function sanitizeWaiverOverrides(raw: Record<string, any> | null | undefined): Record<string, any> {
  if (!raw || typeof raw !== 'object') return {};
  const allowed = new Set([
    'graceMinutes',
    'earlyDepartureGraceMinutes',
    'halfDayThresholdRatio',
    'minFullDayMinutes',
    'minHalfDayMinutes',
    'minPayableWorkMinutes',
    'flexibleWindowMinutes',
    'allowRemoteCheckIn',
    'allowWfh',
    'allowedWorkModes',
    'selfieVerificationMode',
    'qrVerificationMode',
    'gpsMode',
    'geofenceEnforcement',
    'geofenceBoundaryToleranceMeters',
    'allowedLocationIds',
    'networkVerificationMode',
    'networkVpnExceptionModes',
    'deviceTrustMode',
    'allowOfflineCheckIn',
    'overtimeEnabled',
    'overtimeRequiresApproval',
    'regularizationRequireEvidence',
    'regularizationSubmissionWindowDays',
    'maxRegularizationRequestsPerMonth',
    'allowedLateOccurrencesPerPeriod',
    'monthlyLateMinuteAllowance',
    'paidBreakMinutes',
    'checkoutDuringBreakPolicy',
  ]);
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (allowed.has(k) && v !== undefined) out[k] = v;
  }
  return out;
}

