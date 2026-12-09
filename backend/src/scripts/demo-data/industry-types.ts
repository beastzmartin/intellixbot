/**
 * Shape of one demo industry. Add an industry by appending a definition to `INDUSTRIES` in
 * `industries.ts`; the generator, validation and reset need no other change.
 */

/** ISO weekday: 1 = Monday … 7 = Sunday (the app's convention). */
export type IsoDay = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export type WorkModeMix = 'ON_SITE' | 'HYBRID' | 'REMOTE' | 'FIELD';

export interface ShiftDef {
  code: string;
  name: string;
  start: string; // HH:mm
  end: string; // HH:mm
  breakMinutes: number;
  overnight?: boolean;
  /** Days off for people on this shift; defaults to the industry's weekly off. */
  weeklyOff?: IsoDay[];
  color: string;
}

export interface DepartmentDef {
  name: string;
  code: string;
  color: string;
  /** Share of the workspace headcount (shares are normalised). */
  share: number;
  /** Designations from senior to junior; the first is the department head. */
  roles: string[];
  workMode: WorkModeMix;
  /** Shift codes people in this department rotate across (first = most common). */
  shifts: string[];
}

export interface ProjectTheme {
  name: string;
  prefix: string;
  client?: string;
  departments: string[];
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
  tasks: string[];
}

export interface AttendanceProfile {
  /** Unplanned absence on a working day. */
  absentRate: number;
  lateRate: number;
  earlyLeaveRate: number;
  overtimeRate: number;
  /** Share of present days worked from home, for HYBRID/REMOTE departments. */
  wfhRate: number;
  /** Check-in without check-out (forgotten punch). */
  missedPunchRate: number;
  /** Average leave days per employee over 180 days. */
  leaveDaysPer180: number;
}

export interface IndustryDefinition {
  code: string;
  /** Workspace (brand) name: fictional. */
  name: string;
  legalName: string;
  industryType: string;
  tagline: string;
  color: string;
  icon: string;
  /** Headcount at size "full", before rounding. */
  headcount: number;
  /** City keys from `CITIES`; the first one is headquarters. */
  cities: string[];
  /** Branch label per city index (same order as `cities`). */
  branchLabels: string[];
  weeklyOff: IsoDay[];
  shifts: ShiftDef[];
  departments: DepartmentDef[];
  /** Company-specific holidays on top of the national list. MM-DD. */
  companyHolidays: Array<{ name: string; date: string }>;
  attendance: AttendanceProfile;
  /** Share of employees who left during the window, and who joined during it. */
  attritionRate: number;
  newJoinerRate: number;
  projects: ProjectTheme[];
  /** Everyday operational tasks used to fill projects up to the target volume. */
  taskBank: string[];
  labels: string[];
  clients: string[];
  assetTypes: Array<{ category: string; name: string; brand: string; value: number }>;
  trainings: string[];
  skills: string[];
  openings: string[];
  expenseExamples: string[];
  helpdeskSubjects: string[];
}
