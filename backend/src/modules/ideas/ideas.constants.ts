export const IDEA_VISIBILITIES = ['PRIVATE', 'WORKSPACE', 'DEPARTMENTS'] as const;
export const IDEA_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const;
export const IDEA_CONVERSION_MODES = [
  'MANUAL',
  'AFTER_DAYS',
  'AT_DATETIME',
  'AFTER_APPROVAL',
] as const;
export const IDEA_REACTIONS = ['👍', '❤️', '🎉', '💡', '👀', '🚀'] as const;

export type IdeaVisibility = (typeof IDEA_VISIBILITIES)[number];
export type IdeaStageKind =
  'CAPTURED' | 'DISCUSSION' | 'REVIEW' | 'APPROVED' | 'PLANNED' | 'CONVERTED' | 'CUSTOM';

export const DEFAULT_IDEA_STAGES: Array<{
  kind: IdeaStageKind;
  name: string;
  color: string;
  description: string;
}> = [
  {
    kind: 'CAPTURED',
    name: 'Captured',
    color: '#64748b',
    description: 'New ideas waiting to be looked at',
  },
  {
    kind: 'DISCUSSION',
    name: 'Under Discussion',
    color: '#0ea5e9',
    description: 'Gathering feedback and refining',
  },
  {
    kind: 'REVIEW',
    name: 'Under Review',
    color: '#f59e0b',
    description: 'Waiting for a reviewer decision',
  },
  {
    kind: 'APPROVED',
    name: 'Approved',
    color: '#10b981',
    description: 'Accepted and ready to plan',
  },
  { kind: 'PLANNED', name: 'Planned', color: '#8b5cf6', description: 'Scheduled to be worked on' },
  {
    kind: 'CONVERTED',
    name: 'Converted to Task',
    color: '#4f46e5',
    description: 'Now tracked as a task',
  },
];

/** Legacy `status` values, still read by the dashboard widget and workspace search. */
export const STATUS_BY_STAGE_KIND: Record<IdeaStageKind, string> = {
  CAPTURED: 'DRAFT',
  DISCUSSION: 'EXPLORING',
  REVIEW: 'EXPLORING',
  APPROVED: 'EXPLORING',
  PLANNED: 'PLANNED',
  CONVERTED: 'CONVERTED',
  CUSTOM: 'EXPLORING',
};

export const MAX_CONVERSION_ATTEMPTS = 3;
export const CONVERSION_RETRY_DELAYS_MS = [5 * 60_000, 30 * 60_000, 2 * 3_600_000];
/** A conversion claimed for longer than this is assumed to have died and may be picked up again. */
export const STALE_CLAIM_MS = 5 * 60_000;
export const REMINDER_LEAD_MS = 24 * 3_600_000;
export const MAX_IDEA_ATTACHMENT_BYTES = 25 * 1024 * 1024;
export const IDEA_ATTACHMENT_ENTITY = 'IDEA_ATTACHMENT';
