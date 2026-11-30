export type ConfigOriginLevel =
  | 'PLATFORM_DEFAULT'
  | 'WORKSPACE'
  | 'DEPARTMENT'
  | 'PROJECT'
  | 'TEMPLATE'
  | 'PERSONAL'
  | 'TASK'
  | 'RESTRICTED_BY_ADMIN';

export const REMINDER_PRESET_INTERVALS = [
  { key: '15m', label: '15 minutes before', minutes: 15 },
  { key: '30m', label: '30 minutes before', minutes: 30 },
  { key: '1h', label: '1 hour before', minutes: 60 },
  { key: '3h', label: '3 hours before', minutes: 180 },
  { key: '1d', label: '1 day before', minutes: 1440 },
  { key: '2d', label: '2 days before', minutes: 2880 },
  { key: '1w', label: '1 week before', minutes: 10080 },
] as const;

export const DEFAULT_DUE_TIME_PRESETS: Record<string, string> = {
  '9AM': '09:00',
  '12PM': '12:00',
  '3PM': '15:00',
  '5PM': '17:00',
  '7PM': '19:00',
};

export const PREDEFINED_TASK_FILTER_DEFINITIONS = [
  { key: 'PENDING_WORK', label: 'Pending Work', description: 'All open, uncompleted, non-cancelled tasks in workspace' },
  { key: 'DUE_TODAY', label: 'Due Today', description: 'Open tasks due today in workspace timezone' },
  { key: 'OVERDUE', label: 'Overdue', description: 'Open tasks past their scheduled due date and time' },
  { key: 'MY_OPEN', label: 'My Open Tasks', description: 'Active tasks assigned to you directly or via department' },
  { key: 'URGENT_OPEN', label: 'Urgent Open', description: 'High and urgent priority tasks not yet completed' },
  { key: 'UPCOMING_TASKS', label: 'Upcoming Tasks', description: 'Tasks due within the next 7 days' },
  { key: 'UNASSIGNED_TASKS', label: 'Unassigned Tasks', description: 'Open tasks with no assigned employees or departments' },
  { key: 'AWAITING_APPROVAL', label: 'Awaiting Approval', description: 'Tasks waiting for internal or client sign-off' },
  { key: 'CHANGES_REQUESTED', label: 'Changes Requested', description: 'Tasks or checklist items returned for revisions' },
  { key: 'COMPLETED_TODAY', label: 'Completed Today', description: 'Tasks marked Done today in workspace timezone' },
  { key: 'RECURRING_TASKS', label: 'Recurring Tasks', description: 'Recurring series templates and generated occurrences' },
  { key: 'DEPARTMENT_TASKS', label: 'Department Tasks', description: 'Open tasks assigned across workspace departments' },
] as const;

export const VALID_WORKLOAD_MODES = [
  'TASK_COUNT',
  'ESTIMATED_HOURS',
  'REMAINING_HOURS',
  'PRIORITY_WEIGHTED',
  'CAPACITY_BASED',
] as const;

export const VALID_PROOF_TYPES = [
  'NO_PROOF',
  'COMMENT',
  'PHOTO',
  'VIDEO',
  'DOCUMENT',
  'MULTI',
  'CUSTOM',
] as const;

export interface ResolvedTaskPolicyState {
  // Reminders
  maxRemindersPerTask: number;
  defaultReminderMode: 'REMINDERS' | 'NO_REMINDER';
  defaultReminderIntervals: number[];
  allowCreatorReminderOverride: boolean;
  reminderSmartSuggestEnabled: boolean;
  reminderChannels: string[];

  // Approval
  approvalMasterEnabled: boolean;
  defaultApprovalWorkflowId: string | null;
  requireCommentOnApprove: boolean;
  requireCommentOnReject: boolean;
  blockCompletionOnPendingApproval: boolean;

  // Checklists
  checklistShowPage: boolean;
  checklistAutoCompleteTask: 'OFF' | 'RECURRING_ONLY' | 'ALL_TASKS';
  checklistBlockCompletionOpen: boolean;
  checklistRequireApprovalItem: boolean;
  checklistReviewerStrategy: string;
  checklistDefaultReviewerUserId: string | null;
  checklistAllowSelfApproval: boolean;
  checklistRequireProof: boolean;
  checklistAllowedProofTypes: string[];
  checklistProofCustomSchema: any | null;
  checklistAllowItemOverride: boolean;

  // Filters & Defaults
  defaultDueTime: string; // HH:mm
  defaultDueTimePreset: string;
  allowPersonalDueTimeOverride: boolean;
  defaultTaskViewFilter: string;

  // Workload
  workloadFreeMax: number;
  workloadBalancedMin: number;
  workloadBalancedMax: number;
  workloadBusyMin: number;
  workloadBusyMax: number;
  workloadOverloadedMin: number;
  workloadCalculationMode: (typeof VALID_WORKLOAD_MODES)[number];
  workloadIncludedCategories: string[];
  workloadIncludedStatusIds: string[];
  workloadIncludeSubtasks: boolean;
  workloadPriorityWeights: Record<string, number>;
  workloadOverloadAction: 'WARN' | 'CONFIRM' | 'BLOCK';

  // Time Tracking
  timeTrackingEnabled: boolean;
  autoStartTimerOnInProgress: boolean;
  allowSimultaneousTimers: boolean;
  autoPauseRunningTimers: boolean;
  requireEstimateForAutoTrack: boolean;
  requireApprovalForManualEdits: boolean;
  timeAlertPercent1: number;
  timeAlertPercent2: number;
  timeAlertOnExceeded: boolean;
  trackingRulePriorityStrategy: string;
}

export const PLATFORM_DEFAULT_TASK_POLICY: ResolvedTaskPolicyState = {
  maxRemindersPerTask: 2,
  defaultReminderMode: 'REMINDERS',
  defaultReminderIntervals: [60, 1440],
  allowCreatorReminderOverride: true,
  reminderSmartSuggestEnabled: true,
  reminderChannels: ['WHATSAPP', 'IN_APP'],

  approvalMasterEnabled: false,
  defaultApprovalWorkflowId: null,
  requireCommentOnApprove: false,
  requireCommentOnReject: true,
  blockCompletionOnPendingApproval: true,

  checklistShowPage: true,
  checklistAutoCompleteTask: 'OFF',
  checklistBlockCompletionOpen: true,
  checklistRequireApprovalItem: false,
  checklistReviewerStrategy: 'TASK_CREATOR',
  checklistDefaultReviewerUserId: null,
  checklistAllowSelfApproval: false,
  checklistRequireProof: false,
  checklistAllowedProofTypes: ['COMMENT', 'PHOTO', 'DOCUMENT'],
  checklistProofCustomSchema: null,
  checklistAllowItemOverride: true,

  defaultDueTime: '19:00',
  defaultDueTimePreset: '7PM',
  allowPersonalDueTimeOverride: true,
  defaultTaskViewFilter: 'MY_OPEN',

  workloadFreeMax: 0,
  workloadBalancedMin: 1,
  workloadBalancedMax: 5,
  workloadBusyMin: 6,
  workloadBusyMax: 9,
  workloadOverloadedMin: 10,
  workloadCalculationMode: 'TASK_COUNT',
  workloadIncludedCategories: ['NOT_STARTED', 'ACTIVE'],
  workloadIncludedStatusIds: [],
  workloadIncludeSubtasks: false,
  workloadPriorityWeights: { URGENT: 3, HIGH: 2, MEDIUM: 1, LOW: 0.5, NONE: 0.5 },
  workloadOverloadAction: 'WARN',

  timeTrackingEnabled: true,
  autoStartTimerOnInProgress: true,
  allowSimultaneousTimers: false,
  autoPauseRunningTimers: true,
  requireEstimateForAutoTrack: false,
  requireApprovalForManualEdits: false,
  timeAlertPercent1: 75,
  timeAlertPercent2: 100,
  timeAlertOnExceeded: true,
  trackingRulePriorityStrategy: 'SPECIFICITY',
};

/**
 * Formats integer interval minutes into human-readable WhatsApp / UI label.
 */
export function formatReminderOffsetLabel(offsetMinutes: number): string {
  if (offsetMinutes === 0) return 'At due time';
  if (offsetMinutes % 10080 === 0) {
    const w = offsetMinutes / 10080;
    return `${w} ${w === 1 ? 'week' : 'weeks'} before`;
  }
  if (offsetMinutes % 1440 === 0) {
    const d = offsetMinutes / 1440;
    return `${d} ${d === 1 ? 'day' : 'days'} before`;
  }
  if (offsetMinutes % 60 === 0) {
    const h = offsetMinutes / 60;
    return `${h} ${h === 1 ? 'hour' : 'hours'} before`;
  }
  return `${offsetMinutes} minutes before`;
}

/**
 * Normalizes and caps reminder offset intervals while retaining those closest to the due deadline.
 */
export function normalizeAndCapReminderIntervals(
  intervals: number[],
  maxAllowed: number,
): { intervals: number[]; truncated: boolean; removedDuplicates: boolean } {
  if (maxAllowed <= 0) {
    return {
      intervals: [],
      truncated: intervals.length > 0,
      removedDuplicates: false,
    };
  }
  const cleanPositive = intervals
    .map((n) => Math.round(Number(n)))
    .filter((n) => Number.isFinite(n) && n >= 0 && n <= 43200);
  const uniqueSet = new Set(cleanPositive);
  const removedDuplicates = uniqueSet.size !== cleanPositive.length;
  // Sort ascending by offsetMinutes => smallest offsets are closest to the task deadline!
  const sortedUnique = Array.from(uniqueSet).sort((a, b) => a - b);
  const truncated = sortedUnique.length > maxAllowed;
  return {
    intervals: sortedUnique.slice(0, maxAllowed),
    truncated,
    removedDuplicates,
  };
}

/**
 * Suggests intelligent default reminder intervals based on deadline horizon (in minutes from now).
 */
export function suggestSmartReminderIntervals(
  minutesUntilDue: number,
  maxAllowed: number,
): number[] {
  if (maxAllowed <= 0) return [];
  const candidates =
    minutesUntilDue <= 120
      ? [15, 30, 60]
      : minutesUntilDue <= 1440
        ? [60, 180, 30, 15]
        : minutesUntilDue <= 4320
          ? [1440, 180, 60, 30]
          : [1440, 2880, 180, 10080, 60];
  const valid = candidates.filter((offset) => offset < minutesUntilDue);
  const fallback = valid.length > 0 ? valid : [15];
  return normalizeAndCapReminderIntervals(fallback, maxAllowed).intervals;
}

/**
 * Classifies a workload load metric against configured workspace criteria tiers.
 */
export function classifyWorkloadTier(
  loadValue: number,
  policy: Pick<
    ResolvedTaskPolicyState,
    | 'workloadFreeMax'
    | 'workloadBalancedMin'
    | 'workloadBalancedMax'
    | 'workloadBusyMin'
    | 'workloadBusyMax'
    | 'workloadOverloadedMin'
  >,
): 'FREE' | 'BALANCED' | 'BUSY' | 'OVERLOADED' {
  if (loadValue <= policy.workloadFreeMax) return 'FREE';
  if (loadValue >= policy.workloadOverloadedMin) return 'OVERLOADED';
  if (loadValue >= policy.workloadBusyMin) return 'BUSY';
  if (loadValue >= policy.workloadBalancedMin) return 'BALANCED';
  return 'FREE';
}

/**
 * Resolves a date-only string ("YYYY-MM-DD") or midnight ISO timestamp with a default HH:mm time
 * inside the target IANA timezone, converting cleanly to UTC Date.
 */
export function resolveDueDateWithDefaultTime(
  dueDateInput: string | Date | null | undefined,
  defaultDueTimeHHmm: string,
  timeZone: string,
  hasExplicitTime?: boolean,
): { date: Date | null; appliedDefaultTime: boolean } {
  if (!dueDateInput) return { date: null, appliedDefaultTime: false };

  const rawStr = typeof dueDateInput === 'string' ? dueDateInput.trim() : dueDateInput.toISOString();
  const isDateOnlyString = /^\d{4}-\d{2}-\d{2}$/.test(rawStr);
  const parsed = new Date(rawStr);
  if (Number.isNaN(parsed.getTime())) {
    return { date: null, appliedDefaultTime: false };
  }

  // Detect midnight UTC placeholder sent from HTML <input type="date"> (`YYYY-MM-DDT00:00:00.000Z`)
  const isMidnightIso = /^\d{4}-\d{2}-\d{2}T00:00:00(\.000)?Z$/.test(rawStr);
  const shouldApplyDefault =
    hasExplicitTime === false || (hasExplicitTime === undefined && (isDateOnlyString || isMidnightIso));

  if (!shouldApplyDefault) {
    return { date: parsed, appliedDefaultTime: false };
  }

  const [hhStr, mmStr] = (defaultDueTimeHHmm || '19:00').split(':');
  const hour = Math.min(23, Math.max(0, parseInt(hhStr || '19', 10) || 0));
  const minute = Math.min(59, Math.max(0, parseInt(mmStr || '0', 10) || 0));

  const datePart = rawStr.slice(0, 10); // YYYY-MM-DD
  const [y, m, d] = datePart.split('-').map((v) => parseInt(v, 10));
  const tz = validateIanaTimezone(timeZone) ? timeZone : 'UTC';

  const resolvedUtc = zonedLocalDateTimeToUtc(y, m, d, hour, minute, tz);
  return { date: resolvedUtc, appliedDefaultTime: true };
}

export function validateIanaTimezone(tz: string | undefined | null): boolean {
  if (!tz) return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function zonedLocalDateTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  // Initial guess in UTC
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  const parts = formatter.formatToParts(new Date(utcGuess));
  const get = (type: string) => parseInt(parts.find((p) => p.type === type)?.value || '0', 10);
  const renderedAsUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour') === 24 ? 0 : get('hour'),
    get('minute'),
    get('second'),
  );
  const offsetMs = renderedAsUtc - utcGuess;
  return new Date(utcGuess - offsetMs);
}

export function getTimezoneDayBoundsUtc(
  referenceDate: Date,
  timeZone: string,
): { startUtc: Date; endUtc: Date; dateKey: string } {
  const tz = validateIanaTimezone(timeZone) ? timeZone : 'UTC';
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const dateKey = formatter.format(referenceDate); // YYYY-MM-DD
  const [y, m, d] = dateKey.split('-').map((n) => parseInt(n, 10));
  const startUtc = zonedLocalDateTimeToUtc(y, m, d, 0, 0, tz);
  const endUtc = new Date(startUtc.getTime() + 24 * 60 * 60 * 1000 - 1);
  return { startUtc, endUtc, dateKey };
}
