/**
 * One status and priority language for Tasks, Projects, Ideas and Departments.
 *
 * Mirrors `web-frontend/src/lib/ui/status-tokens.ts` so a status reads the same on both platforms.
 * Values map to `StatusSemantic` (rendered by `StatusTag` with theme tokens, no colour literals).
 * The web "accent" tone has no mobile semantic yet and maps to `info`.
 */

import type {StatusSemantic} from './components/StatusTag';

export interface StatusToken {
  readonly label: string;
  readonly semantic: StatusSemantic;
}

const humanize = (value: string): string => {
  const words = value.toLowerCase().replace(/_/g, ' ').trim();
  return words === '' ? '' : words.charAt(0).toUpperCase() + words.slice(1);
};

function lookup(map: Readonly<Record<string, StatusToken>>, value: string | null | undefined, fallback: StatusToken): StatusToken {
  if (value == null || value === '') {
    return fallback;
  }
  return map[value.toUpperCase()] ?? {label: humanize(value), semantic: fallback.semantic};
}

const NOT_STARTED: StatusToken = {label: 'Not started', semantic: 'neutral'};
const NO_PRIORITY: StatusToken = {label: 'No priority', semantic: 'neutral'};
const PLANNING: StatusToken = {label: 'Planning', semantic: 'info'};
const NEW_IDEA: StatusToken = {label: 'New', semantic: 'neutral'};

// ---------------------------------------------------------------- tasks

/** Task status categories (`status.category`: NOT_STARTED, ACTIVE, DONE, CANCELLED). */
export const TASK_CATEGORY: Readonly<Record<string, StatusToken>> = {
  NOT_STARTED,
  ACTIVE: {label: 'In progress', semantic: 'info'},
  DONE: {label: 'Done', semantic: 'success'},
  CANCELLED: {label: 'Cancelled', semantic: 'neutral'},
};

export function taskCategoryToken(category: string | null | undefined): StatusToken {
  return lookup(TASK_CATEGORY, category, NOT_STARTED);
}

export const PRIORITY: Readonly<Record<string, StatusToken>> = {
  URGENT: {label: 'Urgent', semantic: 'danger'},
  HIGH: {label: 'High', semantic: 'warning'},
  MEDIUM: {label: 'Medium', semantic: 'info'},
  LOW: {label: 'Low', semantic: 'neutral'},
  NONE: NO_PRIORITY,
};

export function priorityToken(priority: string | null | undefined): StatusToken {
  return lookup(PRIORITY, priority, NO_PRIORITY);
}

export type DueState = 'none' | 'done' | 'overdue' | 'today' | 'soon' | 'later';

export function dueSemantic(state: DueState): StatusSemantic {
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

export const PROJECT_STATUS: Readonly<Record<string, StatusToken>> = {
  PLANNING,
  NOT_STARTED: {label: 'Not started', semantic: 'neutral'},
  IN_PROGRESS: {label: 'In progress', semantic: 'info'},
  ACTIVE: {label: 'Active', semantic: 'info'},
  ON_HOLD: {label: 'On hold', semantic: 'warning'},
  UNDER_REVIEW: {label: 'Under review', semantic: 'info'},
  COMPLETED: {label: 'Completed', semantic: 'success'},
  CANCELLED: {label: 'Cancelled', semantic: 'neutral'},
  ARCHIVED: {label: 'Archived', semantic: 'neutral'},
};

export function projectStatusToken(status: string | null | undefined): StatusToken {
  return lookup(PROJECT_STATUS, status, PLANNING);
}

/**
 * The tag colour used on project lists and headers: completed is success, on hold is warning,
 * anything past its due date is danger, everything else stays quiet.
 */
export function projectTagSemantic(status: string | null | undefined, overdue: boolean): StatusSemantic {
  if (status === 'COMPLETED') {
    return 'success';
  }
  if (status === 'ON_HOLD') {
    return 'warning';
  }
  return overdue ? 'danger' : 'neutral';
}

/** Project `progressStatus` (NOT_STARTED, IN_PROGRESS, ON_TRACK, AT_RISK, DELAYED, COMPLETED). */
export const PROJECT_HEALTH: Readonly<Record<string, StatusToken>> = {
  ON_TRACK: {label: 'On track', semantic: 'success'},
  AT_RISK: {label: 'At risk', semantic: 'warning'},
  DELAYED: {label: 'Delayed', semantic: 'danger'},
  NOT_STARTED: {label: 'Not started', semantic: 'neutral'},
  IN_PROGRESS: {label: 'In progress', semantic: 'info'},
  COMPLETED: {label: 'Completed', semantic: 'success'},
};

export function projectHealthToken(health: string | null | undefined): StatusToken | null {
  if (health == null || health === '') {
    return null;
  }
  return lookup(PROJECT_HEALTH, health, {label: humanize(health), semantic: 'neutral'});
}

// ---------------------------------------------------------------- ideas

/** Idea `reviewStatus` (NONE, PENDING, APPROVED, CHANGES_REQUESTED, REJECTED). */
export const IDEA_REVIEW: Readonly<Record<string, StatusToken>> = {
  NONE: NEW_IDEA,
  PENDING: {label: 'Awaiting review', semantic: 'info'},
  APPROVED: {label: 'Approved', semantic: 'success'},
  REJECTED: {label: 'Rejected', semantic: 'danger'},
  CHANGES_REQUESTED: {label: 'Changes requested', semantic: 'warning'},
};

export function ideaReviewToken(state: string | null | undefined): StatusToken {
  return lookup(IDEA_REVIEW, state, NEW_IDEA);
}

// ---------------------------------------------------------------- shared

export function completionSemantic(percent: number | null | undefined): StatusSemantic {
  if (percent == null || Number.isNaN(percent)) {
    return 'neutral';
  }
  if (percent >= 75) {
    return 'success';
  }
  return percent >= 40 ? 'info' : 'warning';
}
