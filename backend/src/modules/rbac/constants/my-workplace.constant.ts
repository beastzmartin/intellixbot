import { PermissionKey } from './permissions.constant';

/**
 * Canonical 16-feature My Workplace Employee Self-Service Registry.
 * Strictly separated from HRMS Administration (`hrms.view`, `/hrms/*`).
 */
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

export const DEFAULT_MY_WORKPLACE_CONFIG: MyWorkplaceWorkspaceConfig = {
  enabled: true,
  features: {
    profile: true,
    attendance: true,
    shifts: true,
    leave: true,
    holidays: true,
    payslips: true,
    expenses: true,
    assets: true,
    documents: true,
    policies: true,
    helpdesk: true,
    grievances: true,
    onboarding: true,
    training: true,
    requests: true,
    reports: true,
  },
  allowProfileSelfEdit: true,
  requireApprovalForProfileCorrection: true,
};

/**
 * Granular self-service permission keys that remain honored inside My Workplace
 * even when an administrator hides the administrative HRMS console (`memberModuleAccess.hrms = false`).
 * Workspace-wide module toggles, SaaS entitlements, custom roles, and DENY overrides are still enforced.
 */
export const HRMS_SELF_SERVICE_PERMISSION_KEYS = new Set<string>([
  PermissionKey.WORKPLACE_PROFILE_VIEW,
  PermissionKey.WORKPLACE_PROFILE_EDIT,
  PermissionKey.WORKPLACE_SHIFTS_VIEW,
  PermissionKey.WORKPLACE_HOLIDAYS_VIEW,
  PermissionKey.WORKPLACE_ASSETS_VIEW,
  PermissionKey.WORKPLACE_DOCUMENTS_VIEW,
  PermissionKey.WORKPLACE_ONBOARDING_VIEW,
  PermissionKey.WORKPLACE_LEARNING_VIEW,
  PermissionKey.HRMS_PAYSLIPS_SELF_VIEW,
  PermissionKey.HRMS_EXPENSES_APPLY,
  PermissionKey.HRMS_POLICIES_VIEW,
  PermissionKey.HRMS_HELPDESK_SUBMIT,
  PermissionKey.HRMS_GRIEVANCES_SUBMIT,
  PermissionKey.HRMS_WORKFORCE_REQUEST_APPLY,
  PermissionKey.HRMS_LEAVE_VIEW,
  PermissionKey.HRMS_LEAVE_APPLY,
  PermissionKey.HRMS_SHIFTS_VIEW,
  PermissionKey.HRMS_DOCUMENTS_VIEW,
  PermissionKey.HRMS_ASSETS_VIEW,
  PermissionKey.HRMS_ONBOARDING_VIEW,
  PermissionKey.HRMS_LEARNING_VIEW,
]);

export interface MyWorkplaceFeatureRule {
  readonly key: MyWorkplaceFeatureKey;
  readonly label: string;
  readonly description: string;
  readonly anyPermissions: readonly PermissionKey[];
  /** Workspace module requirements: feature is available if ANY listed module path is enabled & entitled. */
  readonly modulePaths: readonly {
    readonly workspaceModule: string;
    readonly entitlementFeature?: string;
    readonly hrmsToggleKey?: string;
    readonly respectMemberModuleAccess?: boolean;
  }[];
  readonly selfEditSupported?: boolean;
}

export const MY_WORKPLACE_FEATURE_REGISTRY: Record<MyWorkplaceFeatureKey, MyWorkplaceFeatureRule> = {
  profile: {
    key: 'profile',
    label: 'My Profile',
    description: 'View your employment record, update permitted personal/emergency details, and request corrections.',
    anyPermissions: [
      PermissionKey.WORKPLACE_PROFILE_VIEW,
      PermissionKey.WORKPLACE_PROFILE_EDIT,
      PermissionKey.HRMS_VIEW,
    ],
    modulePaths: [{ workspaceModule: 'hrms', entitlementFeature: 'hrms_directory' }],
    selfEditSupported: true,
  },
  attendance: {
    key: 'attendance',
    label: 'My Attendance',
    description: 'Check in/out, review your daily punch history, work mode, and submit regularization requests.',
    anyPermissions: [PermissionKey.ATTENDANCE_VIEW, PermissionKey.ATTENDANCE_CREATE],
    modulePaths: [
      { workspaceModule: 'attendance', entitlementFeature: 'attendance', respectMemberModuleAccess: true },
    ],
  },
  shifts: {
    key: 'shifts',
    label: 'My Shifts & Schedule',
    description: 'View your assigned shifts, weekly schedule, and open-shift claims without team roster exposure.',
    anyPermissions: [PermissionKey.WORKPLACE_SHIFTS_VIEW, PermissionKey.HRMS_SHIFTS_VIEW],
    modulePaths: [{ workspaceModule: 'hrms', entitlementFeature: 'hrms_shifts', hrmsToggleKey: 'shifts' }],
  },
  leave: {
    key: 'leave',
    label: 'My Leave',
    description: 'Inspect your personal leave balances, holiday impact, and submit or withdraw leave applications.',
    anyPermissions: [
      PermissionKey.HRMS_LEAVE_VIEW,
      PermissionKey.HRMS_LEAVE_APPLY,
      PermissionKey.LEAVE_VIEW,
      PermissionKey.LEAVE_CREATE,
    ],
    modulePaths: [
      { workspaceModule: 'hrms', entitlementFeature: 'hrms_leave', hrmsToggleKey: 'leave' },
      { workspaceModule: 'leave', entitlementFeature: 'leave', respectMemberModuleAccess: true },
    ],
  },
  holidays: {
    key: 'holidays',
    label: 'My Holidays',
    description: 'View company and regional holiday calendars and weekly non-working days applicable to you.',
    anyPermissions: [
      PermissionKey.WORKPLACE_HOLIDAYS_VIEW,
      PermissionKey.WORKPLACE_SHIFTS_VIEW,
      PermissionKey.HRMS_SHIFTS_VIEW,
      PermissionKey.HRMS_LEAVE_VIEW,
      PermissionKey.LEAVE_VIEW,
    ],
    modulePaths: [
      { workspaceModule: 'hrms', entitlementFeature: 'hrms_shifts', hrmsToggleKey: 'shifts' },
      { workspaceModule: 'leave', entitlementFeature: 'leave', respectMemberModuleAccess: true },
      { workspaceModule: 'attendance', entitlementFeature: 'attendance', respectMemberModuleAccess: true },
    ],
  },
  payslips: {
    key: 'payslips',
    label: 'My Payslips',
    description: 'View and download your published payslips and manage your own tax declarations.',
    anyPermissions: [PermissionKey.HRMS_PAYSLIPS_SELF_VIEW, PermissionKey.HRMS_PAYROLL_VIEW],
    modulePaths: [{ workspaceModule: 'hrms', entitlementFeature: 'hrms_payslips', hrmsToggleKey: 'payroll' }],
  },
  expenses: {
    key: 'expenses',
    label: 'My Expenses & Benefits',
    description: 'Submit personal reimbursement claims and inspect your own benefits and approved loans.',
    anyPermissions: [PermissionKey.HRMS_EXPENSES_APPLY],
    modulePaths: [{ workspaceModule: 'hrms', entitlementFeature: 'hrms_expenses', hrmsToggleKey: 'payroll' }],
  },
  assets: {
    key: 'assets',
    label: 'My Assigned Assets',
    description: 'Review hardware and equipment issued to you and acknowledge handovers.',
    anyPermissions: [PermissionKey.WORKPLACE_ASSETS_VIEW, PermissionKey.HRMS_ASSETS_VIEW],
    modulePaths: [{ workspaceModule: 'hrms', entitlementFeature: 'hrms_assets', hrmsToggleKey: 'assets' }],
  },
  documents: {
    key: 'documents',
    label: 'My Documents',
    description: 'View, download, and acknowledge non-confidential employment documents shared with you.',
    anyPermissions: [PermissionKey.WORKPLACE_DOCUMENTS_VIEW, PermissionKey.HRMS_DOCUMENTS_VIEW],
    modulePaths: [{ workspaceModule: 'hrms', entitlementFeature: 'hrms_documents', hrmsToggleKey: 'documents' }],
  },
  policies: {
    key: 'policies',
    label: 'Company Policies',
    description: 'Read published company handbooks and workforce policies and record your acknowledgment.',
    anyPermissions: [PermissionKey.HRMS_POLICIES_VIEW],
    modulePaths: [{ workspaceModule: 'hrms', entitlementFeature: 'hrms_policies', hrmsToggleKey: 'policies' }],
  },
  helpdesk: {
    key: 'helpdesk',
    label: 'HR Helpdesk',
    description: 'Raise HR/IT/payroll support or document requests and reply on your own tickets.',
    anyPermissions: [PermissionKey.HRMS_HELPDESK_SUBMIT, PermissionKey.HRMS_HELPDESK_MANAGE],
    modulePaths: [{ workspaceModule: 'hrms', entitlementFeature: 'hrms_helpdesk', hrmsToggleKey: 'helpdesk' }],
  },
  grievances: {
    key: 'grievances',
    label: 'Confidential Grievances',
    description: 'Submit confidential or anonymous workplace grievances securely and track your own cases.',
    anyPermissions: [PermissionKey.HRMS_GRIEVANCES_SUBMIT],
    modulePaths: [{ workspaceModule: 'hrms', entitlementFeature: 'hrms_helpdesk', hrmsToggleKey: 'helpdesk' }],
  },
  onboarding: {
    key: 'onboarding',
    label: 'My Onboarding',
    description: 'Track your joining plan and complete onboarding checklist tasks assigned to you.',
    anyPermissions: [PermissionKey.WORKPLACE_ONBOARDING_VIEW, PermissionKey.HRMS_ONBOARDING_VIEW],
    modulePaths: [{ workspaceModule: 'hrms', entitlementFeature: 'hrms_onboarding', hrmsToggleKey: 'onboarding' }],
  },
  training: {
    key: 'training',
    label: 'My Training & Skills',
    description: 'Follow your enrolled training courses, progress status, and personal skill records.',
    anyPermissions: [PermissionKey.WORKPLACE_LEARNING_VIEW, PermissionKey.HRMS_LEARNING_VIEW],
    modulePaths: [{ workspaceModule: 'hrms', entitlementFeature: 'hrms_learning', hrmsToggleKey: 'learning' }],
  },
  requests: {
    key: 'requests',
    label: 'My Requests & Approvals',
    description: 'Unified status timeline for leave, corrections, WFH/OD/OT, profile changes, expenses, and tickets.',
    anyPermissions: [
      PermissionKey.APPROVAL_READ,
      PermissionKey.APPROVAL_SUBMIT,
      PermissionKey.HRMS_WORKFORCE_REQUEST_APPLY,
      PermissionKey.HRMS_LEAVE_VIEW,
      PermissionKey.HRMS_LEAVE_APPLY,
      PermissionKey.LEAVE_VIEW,
      PermissionKey.LEAVE_CREATE,
      PermissionKey.ATTENDANCE_CREATE,
      PermissionKey.ATTENDANCE_VIEW,
      PermissionKey.HRMS_EXPENSES_APPLY,
      PermissionKey.HRMS_HELPDESK_SUBMIT,
      PermissionKey.WORKPLACE_PROFILE_EDIT,
    ],
    modulePaths: [
      { workspaceModule: 'approvals', respectMemberModuleAccess: true },
      { workspaceModule: 'attendance', entitlementFeature: 'attendance', respectMemberModuleAccess: true },
      { workspaceModule: 'leave', entitlementFeature: 'leave', respectMemberModuleAccess: true },
      { workspaceModule: 'hrms' },
    ],
  },
  reports: {
    key: 'reports',
    label: 'My Personal Reports',
    description: 'View personal activity and report insights scoped strictly to your own work.',
    anyPermissions: [PermissionKey.REPORTS_VIEW_OWN, PermissionKey.REPORTS_VIEW],
    modulePaths: [{ workspaceModule: 'reports', respectMemberModuleAccess: true }],
  },
};

export function parseMyWorkplaceConfig(rawAccessPolicy: unknown): MyWorkplaceWorkspaceConfig {
  let parsed: Record<string, any> = {};
  if (typeof rawAccessPolicy === 'string') {
    try {
      parsed = JSON.parse(rawAccessPolicy || '{}') || {};
    } catch {
      parsed = {};
    }
  } else if (rawAccessPolicy && typeof rawAccessPolicy === 'object') {
    parsed = rawAccessPolicy as Record<string, any>;
  }
  const mw = (parsed.myWorkplace && typeof parsed.myWorkplace === 'object' ? parsed.myWorkplace : {}) as Record<
    string,
    any
  >;
  const rawFeatures = (mw.features && typeof mw.features === 'object' ? mw.features : {}) as Record<string, unknown>;
  const features = { ...DEFAULT_MY_WORKPLACE_CONFIG.features };
  for (const key of MY_WORKPLACE_FEATURE_KEYS) {
    if (typeof rawFeatures[key] === 'boolean') {
      features[key] = rawFeatures[key] as boolean;
    }
  }
  return {
    enabled: typeof mw.enabled === 'boolean' ? mw.enabled : DEFAULT_MY_WORKPLACE_CONFIG.enabled,
    features,
    allowProfileSelfEdit:
      typeof mw.allowProfileSelfEdit === 'boolean'
        ? mw.allowProfileSelfEdit
        : DEFAULT_MY_WORKPLACE_CONFIG.allowProfileSelfEdit,
    requireApprovalForProfileCorrection:
      typeof mw.requireApprovalForProfileCorrection === 'boolean'
        ? mw.requireApprovalForProfileCorrection
        : DEFAULT_MY_WORKPLACE_CONFIG.requireApprovalForProfileCorrection,
  };
}

export interface MyWorkplaceAccessInputs {
  workspaceType?: string | null;
  workspaceStatus?: string | null;
  subscriptionAccess?: string | null;
  isOwner?: boolean;
  isExternalClientOnly?: boolean;
  memberType?: string | null;
  enabledModules?: string[] | null;
  memberModuleAccess?: Record<string, boolean> | null;
  effectivePermissions: readonly string[];
  workplacePermissions?: readonly string[] | null;
  entitledFeatures?: readonly string[] | null;
  config?: MyWorkplaceWorkspaceConfig | null;
  hrmsWorkspaceToggles?: Record<string, boolean> | null;
}

export function resolveMyWorkplaceFeatures(input: MyWorkplaceAccessInputs): {
  workplaceAvailable: boolean;
  features: Record<MyWorkplaceFeatureKey, boolean>;
  enabledKeys: MyWorkplaceFeatureKey[];
} {
  const emptyFeatures = Object.fromEntries(
    MY_WORKPLACE_FEATURE_KEYS.map((k) => [k, false]),
  ) as Record<MyWorkplaceFeatureKey, boolean>;

  const wsType = (input.workspaceType || '').toUpperCase();
  const wsStatus = (input.workspaceStatus || 'ACTIVE').toUpperCase();
  const subAccess = (input.subscriptionAccess || 'FULL').toUpperCase();
  const mType = (input.memberType || '').toUpperCase();
  if (
    input.isExternalClientOnly ||
    wsStatus === 'ARCHIVED' ||
    wsStatus === 'SUSPENDED' ||
    wsStatus === 'DELETED' ||
    subAccess === 'BLOCKED' ||
    wsType === 'PERSONAL' ||
    wsType === 'EXTERNAL_CLIENT' ||
    mType === 'GUEST' ||
    ['CLIENT', 'EXTERNAL_CLIENT', 'CLIENT_EXTERNAL'].includes(mType)
  ) {
    return { workplaceAvailable: false, features: emptyFeatures, enabledKeys: [] };
  }

  const config = input.config || DEFAULT_MY_WORKPLACE_CONFIG;
  if (!config.enabled) {
    return { workplaceAvailable: false, features: emptyFeatures, enabledKeys: [] };
  }

  const permSet = new Set<string>([
    ...input.effectivePermissions,
    ...(input.workplacePermissions || []),
  ]);
  const enabledMods = input.enabledModules ? new Set(input.enabledModules) : null;
  const entitledSet = input.entitledFeatures ? new Set(input.entitledFeatures) : null;
  const memberAccess = input.memberModuleAccess || {};
  const hrmsToggles = input.hrmsWorkspaceToggles || {};

  const resolveModulePath = (
    modPath: MyWorkplaceFeatureRule['modulePaths'][number],
  ): boolean => {
    if (enabledMods && !enabledMods.has(modPath.workspaceModule)) return false;
    if (
      modPath.respectMemberModuleAccess &&
      !input.isOwner &&
      memberAccess[modPath.workspaceModule] === false
    ) {
      return false;
    }
    if (entitledSet) {
      if (!entitledSet.has(modPath.workspaceModule)) return false;
      if (modPath.entitlementFeature && !entitledSet.has(modPath.entitlementFeature)) {
        return false;
      }
    }
    if (modPath.hrmsToggleKey && hrmsToggles[modPath.hrmsToggleKey] === false) {
      return false;
    }
    return true;
  };

  const features = { ...emptyFeatures };
  const enabledKeys: MyWorkplaceFeatureKey[] = [];

  for (const key of MY_WORKPLACE_FEATURE_KEYS) {
    if (!config.features[key]) continue;
    const rule = MY_WORKPLACE_FEATURE_REGISTRY[key];
    const hasPerm = input.isOwner || rule.anyPermissions.some((p) => permSet.has(p));
    if (!hasPerm) continue;

    // For leave & requests, pair permission families cleanly with their owning module path
    let hasEntitledPath = false;
    if (key === 'leave') {
      const hrmsOk =
        resolveModulePath(rule.modulePaths[0]) &&
        (input.isOwner ||
          permSet.has(PermissionKey.HRMS_LEAVE_VIEW) ||
          permSet.has(PermissionKey.HRMS_LEAVE_APPLY));
      const leaveOk =
        resolveModulePath(rule.modulePaths[1]) &&
        (input.isOwner || permSet.has(PermissionKey.LEAVE_VIEW) || permSet.has(PermissionKey.LEAVE_CREATE));
      hasEntitledPath = hrmsOk || leaveOk;
    } else if (key === 'requests') {
      const approvalsOk =
        resolveModulePath(rule.modulePaths[0]) &&
        (input.isOwner || permSet.has(PermissionKey.APPROVAL_READ) || permSet.has(PermissionKey.APPROVAL_SUBMIT));
      const attendanceOk =
        resolveModulePath(rule.modulePaths[1]) &&
        (input.isOwner || permSet.has(PermissionKey.ATTENDANCE_CREATE) || permSet.has(PermissionKey.ATTENDANCE_VIEW));
      const leaveOk =
        resolveModulePath(rule.modulePaths[2]) &&
        (input.isOwner || permSet.has(PermissionKey.LEAVE_CREATE) || permSet.has(PermissionKey.LEAVE_VIEW));
      const hrmsOk =
        resolveModulePath(rule.modulePaths[3]) &&
        (input.isOwner ||
          permSet.has(PermissionKey.HRMS_WORKFORCE_REQUEST_APPLY) ||
          permSet.has(PermissionKey.HRMS_LEAVE_APPLY) ||
          permSet.has(PermissionKey.HRMS_LEAVE_VIEW) ||
          permSet.has(PermissionKey.HRMS_EXPENSES_APPLY) ||
          permSet.has(PermissionKey.HRMS_HELPDESK_SUBMIT) ||
          permSet.has(PermissionKey.WORKPLACE_PROFILE_EDIT));
      hasEntitledPath = approvalsOk || attendanceOk || leaveOk || hrmsOk;
    } else {
      hasEntitledPath = rule.modulePaths.some(resolveModulePath);
    }

    if (hasEntitledPath) {
      features[key] = true;
      enabledKeys.push(key);
    }
  }

  return {
    workplaceAvailable: enabledKeys.length > 0,
    features,
    enabledKeys,
  };
}
