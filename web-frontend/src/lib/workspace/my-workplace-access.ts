import type { WorkspaceModuleKey } from './module-visibility';

export const MY_WORKPLACE_FEATURE_KEYS = [
  'profile',
  'attendance',
  'shifts',
  'leave',
  'holidays',
  'payslips',
  'expenses',
  'assets',
  'documents',
  'policies',
  'helpdesk',
  'grievances',
  'onboarding',
  'training',
  'requests',
  'reports',
] as const;

export type MyWorkplaceFeatureKey = (typeof MY_WORKPLACE_FEATURE_KEYS)[number];

export interface MyWorkplaceWorkspaceConfig {
  enabled: boolean;
  features: Record<MyWorkplaceFeatureKey, boolean>;
  allowProfileSelfEdit: boolean;
  requireApprovalForProfileCorrection: boolean;
}

export interface MyWorkplaceFeatureMeta {
  key: MyWorkplaceFeatureKey;
  label: string;
  shortLabel: string;
  description: string;
  section: 'overview' | 'profile' | 'time-leave' | 'pay-expenses' | 'records-support' | 'requests' | 'reports';
  anyPermissions: string[];
  requiredModules: WorkspaceModuleKey[];
}

export const MY_WORKPLACE_FEATURES_META: Record<MyWorkplaceFeatureKey, MyWorkplaceFeatureMeta> = {
  profile: {
    key: 'profile',
    label: 'My Profile',
    shortLabel: 'Profile',
    description: 'Non-confidential employment details, permitted personal edits, and correction requests.',
    section: 'profile',
    anyPermissions: ['workplace.profile.view', 'workplace.profile.edit', 'hrms.view'],
    requiredModules: ['hrms'],
  },
  attendance: {
    key: 'attendance',
    label: 'My Attendance',
    shortLabel: 'Attendance',
    description: 'Daily punch status, history, work schedule, and attendance regularization.',
    section: 'time-leave',
    anyPermissions: ['attendance.view', 'attendance.create'],
    requiredModules: ['attendance'],
  },
  shifts: {
    key: 'shifts',
    label: 'My Shifts & Schedule',
    shortLabel: 'Shifts',
    description: 'Your personal assigned shifts, published roster, and claimable open shifts.',
    section: 'time-leave',
    anyPermissions: ['workplace.shifts.view', 'hrms.shifts.view'],
    requiredModules: ['hrms'],
  },
  leave: {
    key: 'leave',
    label: 'My Leave',
    shortLabel: 'Leave',
    description: 'Leave balances, ledger history, and leave applications.',
    section: 'time-leave',
    anyPermissions: ['hrms.leave.view', 'hrms.leave.apply', 'leave.view', 'leave.create'],
    requiredModules: ['hrms', 'leave'],
  },
  holidays: {
    key: 'holidays',
    label: 'My Holidays',
    shortLabel: 'Holidays',
    description: 'Company and regional holidays applicable to your location and calendar.',
    section: 'time-leave',
    anyPermissions: ['workplace.holidays.view', 'workplace.shifts.view', 'hrms.shifts.view', 'hrms.leave.view', 'leave.view'],
    requiredModules: ['hrms', 'leave', 'attendance'],
  },
  payslips: {
    key: 'payslips',
    label: 'My Payslips',
    shortLabel: 'Payslips',
    description: 'Published monthly pay statements, PDF downloads, and tax declarations.',
    section: 'pay-expenses',
    anyPermissions: ['hrms.payslips.self', 'hrms.payroll.view'],
    requiredModules: ['hrms'],
  },
  expenses: {
    key: 'expenses',
    label: 'My Expenses & Benefits',
    shortLabel: 'Expenses',
    description: 'Expense claims, benefit enrollments, and personal loans/advances.',
    section: 'pay-expenses',
    anyPermissions: ['hrms.expenses.apply'],
    requiredModules: ['hrms'],
  },
  assets: {
    key: 'assets',
    label: 'My Assigned Assets',
    shortLabel: 'Assets',
    description: 'Hardware and equipment issued to you and handover acknowledgments.',
    section: 'records-support',
    anyPermissions: ['workplace.assets.view', 'hrms.assets.view'],
    requiredModules: ['hrms'],
  },
  documents: {
    key: 'documents',
    label: 'My Documents',
    shortLabel: 'Documents',
    description: 'Non-confidential employment documents shared with you for download or acknowledgment.',
    section: 'records-support',
    anyPermissions: ['workplace.documents.view', 'hrms.documents.view'],
    requiredModules: ['hrms'],
  },
  policies: {
    key: 'policies',
    label: 'Company Policies',
    shortLabel: 'Policies',
    description: 'Published company policies, handbooks, and your acknowledgment status.',
    section: 'records-support',
    anyPermissions: ['hrms.policies.view'],
    requiredModules: ['hrms'],
  },
  helpdesk: {
    key: 'helpdesk',
    label: 'HR Helpdesk',
    shortLabel: 'Helpdesk',
    description: 'Raise support or letter requests and reply on your own tickets.',
    section: 'records-support',
    anyPermissions: ['hrms.helpdesk.submit', 'hrms.helpdesk.manage'],
    requiredModules: ['hrms'],
  },
  grievances: {
    key: 'grievances',
    label: 'Confidential Grievances',
    shortLabel: 'Grievances',
    description: 'Submit encrypted confidential or anonymous workplace grievances.',
    section: 'records-support',
    anyPermissions: ['hrms.grievances.submit'],
    requiredModules: ['hrms'],
  },
  onboarding: {
    key: 'onboarding',
    label: 'My Onboarding',
    shortLabel: 'Onboarding',
    description: 'Your personal onboarding checklist tasks and probation milestones.',
    section: 'records-support',
    anyPermissions: ['workplace.onboarding.view', 'hrms.onboarding.view'],
    requiredModules: ['hrms'],
  },
  training: {
    key: 'training',
    label: 'My Training & Skills',
    shortLabel: 'Training',
    description: 'Your enrolled courses, progress, certifications, and self-assessed skills.',
    section: 'records-support',
    anyPermissions: ['workplace.learning.view', 'hrms.learning.view'],
    requiredModules: ['hrms'],
  },
  requests: {
    key: 'requests',
    label: 'My Requests & Approvals',
    shortLabel: 'Requests',
    description: 'Unified status timeline for leave, corrections, WFH/OD/OT, expenses, and tickets.',
    section: 'requests',
    anyPermissions: [
      'approval.read',
      'approval.submit',
      'hrms.workforce.request',
      'hrms.leave.view',
      'hrms.leave.apply',
      'leave.view',
      'leave.create',
      'attendance.view',
      'attendance.create',
      'hrms.expenses.apply',
      'hrms.helpdesk.submit',
      'workplace.profile.edit',
    ],
    requiredModules: ['approvals', 'attendance', 'leave', 'hrms'],
  },
  reports: {
    key: 'reports',
    label: 'My Personal Reports',
    shortLabel: 'Reports',
    description: 'Personal productivity metrics, logged hours, and saved reports owned by you.',
    section: 'reports',
    anyPermissions: ['reports.view_own', 'reports.view'],
    requiredModules: ['reports'],
  },
};

export function resolveFallbackWebMyWorkplaceFeatures(params: {
  workspaceType?: string | null;
  memberType?: string | null;
  isExternalClientOnly?: boolean;
  isOwner?: boolean;
  enabledModules?: readonly string[] | null;
  memberModuleAccess?: Record<string, boolean> | null;
  config?: { enabled?: boolean; features?: Partial<Record<MyWorkplaceFeatureKey, boolean>> } | null;
  hasPermission: (key: string) => boolean;
  isModuleVisible?: (moduleKey: string) => boolean;
}): {
  workplaceAvailable: boolean;
  features: Record<MyWorkplaceFeatureKey, boolean>;
} {
  const empty = Object.fromEntries(MY_WORKPLACE_FEATURE_KEYS.map((k) => [k, false])) as Record<
    MyWorkplaceFeatureKey,
    boolean
  >;
  if (params.config?.enabled === false) {
    return { workplaceAvailable: false, features: empty };
  }
  const wsType = (params.workspaceType || '').toUpperCase();
  const mType = (params.memberType || '').toUpperCase();
  if (
    params.isExternalClientOnly ||
    wsType === 'PERSONAL' ||
    wsType === 'EXTERNAL_CLIENT' ||
    mType === 'GUEST' ||
    ['CLIENT', 'EXTERNAL_CLIENT', 'CLIENT_EXTERNAL'].includes(mType)
  ) {
    return { workplaceAvailable: false, features: empty };
  }

  const enabledSet = params.enabledModules ? new Set(params.enabledModules) : null;
  const memberAccess = params.memberModuleAccess || {};

  const isModUsable = (mod: WorkspaceModuleKey): boolean => {
    if (enabledSet && !enabledSet.has(mod)) return false;
    // Do NOT require administrative HRMS module visibility (memberModuleAccess.hrms) for self-service
    if (mod !== 'hrms' && !params.isOwner && memberAccess[mod] === false) return false;
    if (mod !== 'hrms' && params.isModuleVisible && !params.isModuleVisible(mod)) return false;
    return true;
  };

  const features = { ...empty };
  let anyAvailable = false;

  for (const key of MY_WORKPLACE_FEATURE_KEYS) {
    if (params.config?.features?.[key] === false) continue;
    const meta = MY_WORKPLACE_FEATURES_META[key];
    const hasPerm = Boolean(params.isOwner) || meta.anyPermissions.some((p) => params.hasPermission(p));
    if (!hasPerm) continue;
    const hasModule = meta.requiredModules.some((m) => isModUsable(m));
    if (hasModule) {
      features[key] = true;
      anyAvailable = true;
    }
  }

  return { workplaceAvailable: anyAvailable, features };
}
