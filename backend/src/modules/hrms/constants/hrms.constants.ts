export const HRMS_EMPLOYMENT_STATUSES = [
  'ACTIVE',
  'PROBATION',
  'INTERNSHIP',
  'CONTRACTUAL',
  'ON_LEAVE',
  'SUSPENDED',
  'RESIGNED',
  'TERMINATED',
  'DEACTIVATED',
] as const;
export type HrmsEmploymentStatus = (typeof HRMS_EMPLOYMENT_STATUSES)[number];

export const HRMS_SEAT_COUNTED_STATUSES: ReadonlySet<string> = new Set([
  'ACTIVE',
  'PROBATION',
  'INTERNSHIP',
  'CONTRACTUAL',
  'ON_LEAVE',
  'SUSPENDED',
]);

export const HRMS_EMPLOYMENT_TYPES = [
  'FULL_TIME',
  'PART_TIME',
  'CONTRACTUAL',
  'CONTRACT',
  'INTERNSHIP',
  'INTERN',
  'FREELANCE',
  'CONSULTANT',
] as const;
export type HrmsEmploymentType = (typeof HRMS_EMPLOYMENT_TYPES)[number];

export const HRMS_WORK_MODES = ['ON_SITE', 'HYBRID', 'REMOTE'] as const;
export type HrmsWorkMode = (typeof HRMS_WORK_MODES)[number];

export const HRMS_DOCUMENT_CATEGORIES = [
  'OFFER_LETTER',
  'APPOINTMENT_LETTER',
  'CONTRACT',
  'EXPERIENCE_LETTER',
  'RELIEVING_LETTER',
  'NDA',
  'CERTIFICATE',
  'IDENTITY',
  'PAYSLIP',
  'POLICY',
  'OTHER',
] as const;
export type HrmsDocumentCategory = (typeof HRMS_DOCUMENT_CATEGORIES)[number];

export const HRMS_DOCUMENT_VISIBILITIES = [
  'ALL_HR',
  'EMPLOYEE_AND_HR',
  'MANAGER_AND_HR',
  'CONFIDENTIAL_HR_ONLY',
] as const;
export type HrmsDocumentVisibility = (typeof HRMS_DOCUMENT_VISIBILITIES)[number];

export const HRMS_CUSTOM_FIELD_TYPES = [
  'TEXT',
  'NUMBER',
  'DATE',
  'SELECT',
  'MULTI_SELECT',
  'BOOLEAN',
  'URL',
  'EMAIL',
  'PHONE',
] as const;

export const HRMS_CUSTOM_FIELD_SECTIONS = [
  'EMPLOYMENT',
  'PERSONAL',
  'CONFIDENTIAL',
  'OTHER',
] as const;

export const HRMS_ROLE_PRESETS = [
  {
    key: 'HR_ADMIN',
    label: 'HR Admin',
    description: 'Full HRMS control including directory, org structure, confidential data, documents, settings and audit trails.',
    scope: 'ALL',
    sections: {
      employment: { view: true, edit: true },
      personal: { view: true, edit: true },
      emergency: { view: true, edit: true },
      qualifications: { view: true, edit: true },
      bank: { view: true, edit: true },
      confidential: { view: true, edit: true },
    },
    documentCategories: ['OFFER_LETTER', 'APPOINTMENT_LETTER', 'CONTRACT', 'EXPERIENCE_LETTER', 'NDA', 'CERTIFICATE', 'IDENTITY', 'POLICY', 'OTHER'],
  },
  {
    key: 'HR_MANAGER',
    label: 'HR Manager',
    description: 'Manages employee lifecycle, organizational hierarchy, documents, confidential records and bulk HR operations.',
    scope: 'ALL',
    sections: {
      employment: { view: true, edit: true },
      personal: { view: true, edit: true },
      emergency: { view: true, edit: true },
      qualifications: { view: true, edit: true },
      bank: { view: true, edit: true },
      confidential: { view: true, edit: true },
    },
    documentCategories: ['OFFER_LETTER', 'APPOINTMENT_LETTER', 'CONTRACT', 'EXPERIENCE_LETTER', 'NDA', 'CERTIFICATE', 'IDENTITY', 'POLICY', 'OTHER'],
  },
  {
    key: 'HR_EXECUTIVE',
    label: 'HR Executive',
    description: 'Handles employee onboarding, profile updates and standard documents without confidential bank or salary access.',
    scope: 'ALL',
    sections: {
      employment: { view: true, edit: true },
      personal: { view: true, edit: true },
      emergency: { view: true, edit: true },
      qualifications: { view: true, edit: true },
      bank: { view: false, edit: false },
      confidential: { view: false, edit: false },
    },
    documentCategories: ['OFFER_LETTER', 'APPOINTMENT_LETTER', 'CONTRACT', 'EXPERIENCE_LETTER', 'CERTIFICATE', 'IDENTITY', 'POLICY', 'OTHER'],
  },
  {
    key: 'PAYROLL_MANAGER',
    label: 'Payroll Manager',
    description: 'Reads employment profiles and manages bank details, compensation metadata, tax IDs and payslips.',
    scope: 'ALL',
    sections: {
      employment: { view: true, edit: false },
      personal: { view: true, edit: false },
      emergency: { view: false, edit: false },
      qualifications: { view: false, edit: false },
      bank: { view: true, edit: true },
      confidential: { view: true, edit: true },
    },
    documentCategories: ['OFFER_LETTER', 'APPOINTMENT_LETTER', 'CONTRACT', 'PAYSLIP', 'IDENTITY'],
  },
  {
    key: 'DEPARTMENT_HEAD',
    label: 'Department Head',
    description: 'Views directory, reporting structure and non-confidential documents for employees in managed departments.',
    scope: 'DEPARTMENT',
    sections: {
      employment: { view: true, edit: false },
      personal: { view: false, edit: false },
      emergency: { view: true, edit: false },
      qualifications: { view: true, edit: false },
      bank: { view: false, edit: false },
      confidential: { view: false, edit: false },
    },
    documentCategories: ['CERTIFICATE', 'POLICY', 'OTHER'],
  },
  {
    key: 'REPORTING_MANAGER',
    label: 'Reporting Manager',
    description: 'Views direct and secondary reports, employment history and manager-visible documents.',
    scope: 'TEAM',
    sections: {
      employment: { view: true, edit: false },
      personal: { view: false, edit: false },
      emergency: { view: true, edit: false },
      qualifications: { view: true, edit: false },
      bank: { view: false, edit: false },
      confidential: { view: false, edit: false },
    },
    documentCategories: ['CERTIFICATE', 'POLICY', 'OTHER'],
  },
  {
    key: 'MEMBER',
    label: 'Employee',
    description: 'Self-service access to own employee profile, org chart, assigned documents and acknowledgments.',
    scope: 'OWN',
    sections: {
      employment: { view: true, edit: false },
      personal: { view: true, edit: true },
      emergency: { view: true, edit: true },
      qualifications: { view: true, edit: true },
      bank: { view: false, edit: false },
      confidential: { view: false, edit: false },
    },
    documentCategories: ['OFFER_LETTER', 'APPOINTMENT_LETTER', 'CONTRACT', 'EXPERIENCE_LETTER', 'NDA', 'CERTIFICATE', 'IDENTITY', 'PAYSLIP', 'POLICY', 'OTHER'],
  },
] as const;

export type HrmsFieldPolicyMap = Record<
  string,
  Record<
    'employment' | 'personal' | 'emergency' | 'qualifications' | 'bank' | 'confidential',
    { view: boolean; edit: boolean }
  >
>;

export function defaultFieldPermissions(): HrmsFieldPolicyMap {
  const out: HrmsFieldPolicyMap = {};
  for (const preset of HRMS_ROLE_PRESETS) {
    out[preset.key] = { ...preset.sections };
  }
  return out;
}

export type HrmsDocumentPolicyMap = Record<
  string,
  {
    rolesAllowed: string[];
    employeeSelfView: boolean;
    managerView: boolean;
  }
>;

export function defaultDocumentPermissions(): HrmsDocumentPolicyMap {
  return {
    OFFER_LETTER: { rolesAllowed: ['OWNER', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'HR_EXECUTIVE', 'PAYROLL_MANAGER'], employeeSelfView: true, managerView: false },
    APPOINTMENT_LETTER: { rolesAllowed: ['OWNER', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'HR_EXECUTIVE', 'PAYROLL_MANAGER'], employeeSelfView: true, managerView: false },
    CONTRACT: { rolesAllowed: ['OWNER', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'HR_EXECUTIVE', 'PAYROLL_MANAGER'], employeeSelfView: true, managerView: false },
    EXPERIENCE_LETTER: { rolesAllowed: ['OWNER', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'HR_EXECUTIVE'], employeeSelfView: true, managerView: false },
    RELIEVING_LETTER: { rolesAllowed: ['OWNER', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'HR_EXECUTIVE'], employeeSelfView: true, managerView: false },
    NDA: { rolesAllowed: ['OWNER', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER'], employeeSelfView: true, managerView: false },
    CERTIFICATE: { rolesAllowed: ['OWNER', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'HR_EXECUTIVE', 'DEPARTMENT_HEAD', 'REPORTING_MANAGER', 'MANAGER'], employeeSelfView: true, managerView: true },
    IDENTITY: { rolesAllowed: ['OWNER', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'HR_EXECUTIVE', 'PAYROLL_MANAGER'], employeeSelfView: true, managerView: false },
    PAYSLIP: { rolesAllowed: ['OWNER', 'PAYROLL_MANAGER'], employeeSelfView: true, managerView: false },
    POLICY: { rolesAllowed: ['OWNER', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'HR_EXECUTIVE', 'DEPARTMENT_HEAD', 'REPORTING_MANAGER', 'MANAGER'], employeeSelfView: true, managerView: true },
    OTHER: { rolesAllowed: ['OWNER', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'HR_EXECUTIVE', 'DEPARTMENT_HEAD', 'REPORTING_MANAGER', 'MANAGER'], employeeSelfView: true, managerView: true },
  };
}

/**
 * Safely interpolates {{placeholder}} variables in an HRMS document template.
 * Unrecognized placeholders are replaced with an empty string so no raw template syntax leaks.
 */
export function renderDocumentTemplate(
  template: string,
  variables: Record<string, string | number | null | undefined>,
): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (_match, key: string) => {
    const val = variables[key];
    if (val === null || val === undefined) return '';
    return String(val);
  });
}

/**
 * Computes document expiry status without mutating persisted archived/superseded records.
 */
export function computeDocumentExpiryStatus(
  expiryDate: Date | null | undefined,
  reminderDaysBefore: number,
  currentStatus: string,
  now = new Date(),
): string {
  if (currentStatus === 'ARCHIVED' || currentStatus === 'SUPERSEDED') {
    return currentStatus;
  }
  if (!expiryDate) return 'ACTIVE';
  const msLeft = expiryDate.getTime() - now.getTime();
  if (msLeft < 0) return 'EXPIRED';
  const daysLeft = Math.ceil(msLeft / 86_400_000);
  if (daysLeft <= Math.max(1, reminderDaysBefore || 30)) return 'EXPIRING_SOON';
  return 'ACTIVE';
}

/** Masks sensitive identifiers (e.g., bank account / national ID) keeping only last 4 chars. */
export function maskSensitiveValue(value?: string | null): string | null {
  if (!value) return null;
  const trimmed = String(value).trim();
  if (trimmed.length <= 4) return '••••';
  return `${'•'.repeat(Math.min(10, trimmed.length - 4))}${trimmed.slice(-4)}`;
}

/** Neutralizes spreadsheet formula injection for CSV exports. */
export function sanitizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (/^[\s\u0000-\u001f]*[=+\-@\t\r\n＝]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}
