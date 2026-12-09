/**
 * Fixed settings of the demo generator. The demo account details come from the owner's specification.
 */

export const GENERATOR_VERSION = 1;

/** Every demo workspace's `creationKey` starts with this; reset refuses anything else. */
export const DEMO_KEY_PREFIX = 'intellix-demo:';

/** The key that marks a workspace as demo inside `Workspace.settings` (JSON). */
export const DEMO_MARKER_KEY = 'demoData';

export const DEMO_ACCOUNT = {
  email: 'loginpass306@gmail.com',
  /** Normalised to E.164 with the app's PhoneService at run time. */
  phone: '9876543210',
  displayName: 'Intellix Demo',
};

export const DEFAULT_SEED = 'intellix-demo-2026';

export const TIMEZONE = 'Asia/Kolkata';
/** IST offset in minutes (no DST). */
export const TZ_OFFSET_MINUTES = 330;

export type SizeName = 'small' | 'medium' | 'full';

export interface SizeProfile {
  name: SizeName;
  /** Share of each industry's headcount. */
  people: number;
  /** Days of attendance history. */
  days: number;
  projects: number;
  tasks: number;
}

export const SIZES: Record<SizeName, SizeProfile> = {
  small: { name: 'small', people: 0.12, days: 30, projects: 0.25, tasks: 0.12 },
  medium: { name: 'medium', people: 0.4, days: 90, projects: 0.5, tasks: 0.4 },
  full: { name: 'full', people: 1, days: 180, projects: 1, tasks: 1 },
};

/** Rows per INSERT statement. Big enough to be fast, small enough for the 8 GB dev machine. */
export const DEFAULT_BATCH_SIZE = 1000;

/** Complimentary access lasts this long, so the demo never drifts into an expired state. */
export const COMPLIMENTARY_YEARS = 3;

/** Channels that can reach the outside world; they are locked off for every demo workspace. */
export const EXTERNAL_CHANNELS = ['EMAIL', 'WHATSAPP', 'WEB_PUSH', 'MOBILE_PUSH'] as const;

export const MODULE_CODES = ['TASK_MANAGEMENT', 'HRMS', 'ATTENDANCE_MANAGEMENT'] as const;
