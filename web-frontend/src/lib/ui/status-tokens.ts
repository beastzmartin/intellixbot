/**
 * One status and priority language for Tasks, Projects, Ideas and Departments.
 *
 * Every module maps its own values to a small set of tones; the tones map to the
 * semantic colour tokens in globals.css (no colour literals). Mobile mirrors the
 * same tones in `mobile-frontend/src/design/statusTokens.ts`, so a status looks
 * the same on both platforms. Framework-free so it can be unit tested.
 */

export type Tone = 'neutral' | 'info' | 'accent' | 'success' | 'warning' | 'danger';

export interface ToneClasses {
  /** Small round marker. */
  dot: string;
  /** Quiet tinted pill: border + tint + readable text. */
  pill: string;
  /** Text colour only. */
  text: string;
}

export const TONE_CLASSES: Record<Tone, ToneClasses> = {
  neutral: {
    dot: 'bg-muted-foreground/60',
    pill: 'border-border bg-muted text-muted-foreground',
    text: 'text-muted-foreground',
  },
  info: {
    dot: 'bg-info',
    pill: 'border-info/25 bg-info/10 text-info-ink',
    text: 'text-info-ink',
  },
  accent: {
    dot: 'bg-primary',
    pill: 'border-primary/25 bg-primary/10 text-primary-ink',
    text: 'text-primary-ink',
  },
  success: {
    dot: 'bg-success',
    pill: 'border-success/25 bg-success/10 text-success-ink',
    text: 'text-success-ink',
  },
  warning: {
    dot: 'bg-warning',
    pill: 'border-warning/30 bg-warning/10 text-warning-ink',
    text: 'text-warning-ink',
  },
  danger: {
    dot: 'bg-destructive',
    pill: 'border-destructive/25 bg-destructive/10 text-destructive-ink',
    text: 'text-destructive-ink',
  },
};

export interface StatusToken {
  label: string;
  tone: Tone;
}

const humanize = (value: string): string => {
  const words = value.toLowerCase().replace(/_/g, ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : '';
};

const lookup = (map: Record<string, StatusToken>, value: string | null | undefined, fallback: StatusToken): StatusToken => {
  if (!value) return fallback;
  return map[value.toUpperCase()] ?? { label: humanize(value), tone: fallback.tone };
};

// ---------------------------------------------------------------- tasks

/** Task status categories (server field `status.category`: NOT_STARTED, ACTIVE, DONE, CANCELLED). */
export const TASK_CATEGORY: Record<string, StatusToken> = {
  NOT_STARTED: { label: 'Not started', tone: 'neutral' },
  ACTIVE: { label: 'In progress', tone: 'info' },
  DONE: { label: 'Done', tone: 'success' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
};

export function taskCategoryToken(category: string | null | undefined): StatusToken {
  return lookup(TASK_CATEGORY, category, TASK_CATEGORY.NOT_STARTED);
}

export const PRIORITY: Record<string, StatusToken> = {
  URGENT: { label: 'Urgent', tone: 'danger' },
  HIGH: { label: 'High', tone: 'warning' },
  MEDIUM: { label: 'Medium', tone: 'info' },
  LOW: { label: 'Low', tone: 'neutral' },
  NONE: { label: 'No priority', tone: 'neutral' },
};

export function priorityToken(priority: string | null | undefined): StatusToken {
  return lookup(PRIORITY, priority, PRIORITY.NONE);
}

/** Matches `DueState` in lib/tasks/task-format.ts. */
export type DueTone = 'none' | 'done' | 'overdue' | 'today' | 'soon' | 'later';

export function dueTone(state: DueTone): Tone {
  switch (state) {
    case 'overdue':
      return 'danger';
    case 'today':
      return 'warning';
    case 'soon':
      return 'info';
    case 'done':
      return 'success';
    default:
      return 'neutral';
  }
}

// ---------------------------------------------------------------- projects

export const PROJECT_STATUS: Record<string, StatusToken> = {
  PLANNING: { label: 'Planning', tone: 'accent' },
  NOT_STARTED: { label: 'Not started', tone: 'neutral' },
  IN_PROGRESS: { label: 'In progress', tone: 'info' },
  ACTIVE: { label: 'Active', tone: 'info' },
  ON_HOLD: { label: 'On hold', tone: 'warning' },
  UNDER_REVIEW: { label: 'Under review', tone: 'accent' },
  COMPLETED: { label: 'Completed', tone: 'success' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
  ARCHIVED: { label: 'Archived', tone: 'neutral' },
};

export function projectStatusToken(status: string | null | undefined): StatusToken {
  return lookup(PROJECT_STATUS, status, PROJECT_STATUS.PLANNING);
}

/** Project `progressStatus` as the server reports it (NOT_STARTED, IN_PROGRESS, ON_TRACK, AT_RISK, DELAYED, COMPLETED). */
export const PROJECT_HEALTH: Record<string, StatusToken> = {
  ON_TRACK: { label: 'On track', tone: 'success' },
  AT_RISK: { label: 'At risk', tone: 'warning' },
  DELAYED: { label: 'Delayed', tone: 'danger' },
  NOT_STARTED: { label: 'Not started', tone: 'neutral' },
  IN_PROGRESS: { label: 'In progress', tone: 'info' },
  COMPLETED: { label: 'Completed', tone: 'success' },
};

export function projectHealthToken(health: string | null | undefined): StatusToken | null {
  if (!health) return null;
  return lookup(PROJECT_HEALTH, health, { label: humanize(health), tone: 'neutral' });
}

// ---------------------------------------------------------------- ideas

/** Idea `reviewStatus` (NONE, PENDING, APPROVED, CHANGES_REQUESTED, REJECTED); wording matches `REVIEW_LABELS` in lib/ideas/helpers.ts. */
export const IDEA_REVIEW: Record<string, StatusToken> = {
  NONE: { label: 'New', tone: 'neutral' },
  PENDING: { label: 'Awaiting review', tone: 'info' },
  APPROVED: { label: 'Approved', tone: 'success' },
  REJECTED: { label: 'Rejected', tone: 'danger' },
  CHANGES_REQUESTED: { label: 'Changes requested', tone: 'warning' },
};

export function ideaReviewToken(state: string | null | undefined): StatusToken {
  return lookup(IDEA_REVIEW, state, IDEA_REVIEW.NONE);
}

// ---------------------------------------------------------------- shared

/** Completion share (0–100) → tone, used for department and project completion figures. */
export function completionTone(percent: number | null | undefined): Tone {
  if (percent == null || Number.isNaN(percent)) return 'neutral';
  if (percent >= 75) return 'success';
  if (percent >= 40) return 'info';
  return 'warning';
}
