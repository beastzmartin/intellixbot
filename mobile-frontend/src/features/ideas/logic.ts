/** Presentation rules of the Ideas screens. What a person may do comes from `idea.capabilities`. */

import {humanize, type Tone} from '../approvals/logic';

import type {IdeaItem, IdeaMeta, IdeaScopeFilter, IdeaSpaceFilter} from './types';

export const VISIBILITY_LABEL: Record<string, string> = {PRIVATE: 'Only me', WORKSPACE: 'Open to workspace', DEPARTMENTS: 'Departments'};

export function reviewMeta(status: string): {label: string; tone: Tone} | null {
  switch (status) {
    case 'PENDING':
      return {label: 'In review', tone: 'info'};
    case 'APPROVED':
      return {label: 'Approved', tone: 'success'};
    case 'CHANGES_REQUESTED':
      return {label: 'Changes requested', tone: 'warning'};
    case 'REJECTED':
      return {label: 'Rejected', tone: 'danger'};
    default:
      return null;
  }
}

export const stageName = (idea: Pick<IdeaItem, 'stageId'>, meta: IdeaMeta | null | undefined): string | null =>
  (meta?.stages ?? []).find(s => s.id === idea.stageId)?.name ?? null;

export function ideaSpaceLabel(idea: Pick<IdeaItem, 'visibility' | 'sharedDepartments'>): string {
  if (idea.visibility === 'PRIVATE') {
    return 'Sketchpad';
  }
  if (idea.visibility === 'DEPARTMENTS') {
    return (idea.sharedDepartments ?? [])[0]?.name ?? 'Team room';
  }
  return 'Open floor';
}

export function ideaDestinationLabel(
  linkedTask: IdeaItem['linkedTask'] | null | undefined,
  linkedTaskId: string | null | undefined,
): string | null {
  if (linkedTask?.removed) {
    return 'Converted task removed';
  }
  const target = [linkedTask?.taskKey, linkedTask?.title].filter(Boolean).join(' · ');
  if (target !== '') {
    return `Open ${target}`;
  }
  if (linkedTaskId != null && linkedTaskId !== '') {
    return 'Open converted task';
  }
  return null;
}

/** Stages a card may be moved to by hand; the converted column is only reached by converting. */
export function moveTargets(idea: Pick<IdeaItem, 'stageId'>, meta: IdeaMeta | null | undefined) {
  return (meta?.stages ?? []).filter(s => s.id !== idea.stageId && s.kind !== 'CONVERTED');
}

export const IDEA_VIEWS = [
  {value: 'all', label: 'All'},
  {value: 'mine', label: 'Mine'},
  {value: 'review', label: 'In review'},
  {value: 'trending', label: 'Trending'},
] as const;

export interface IdeaFilters {
  space: IdeaSpaceFilter;
  /** '', 'archived' or 'rejected' override the view's scope. */
  shelf: '' | 'archived' | 'rejected';
  stageId: string;
  priority: string;
  category: string;
  departmentId: string;
  tag: string;
  conversion: string;
  sort: '' | 'recent' | 'created' | 'popular' | 'discussed' | 'priority' | 'title';
}

export const NO_IDEA_FILTERS: IdeaFilters = {space: 'ALL', shelf: '', stageId: '', priority: '', category: '', departmentId: '', tag: '', conversion: '', sort: ''};

export function ideaFilterCount(f: IdeaFilters): number {
  return [f.space === 'ALL' ? '' : f.space, f.shelf, f.stageId, f.priority, f.category, f.departmentId, f.tag, f.conversion].filter(v => v !== '').length;
}

export function ideaQuery(view: string, f: IdeaFilters) {
  const scope: IdeaScopeFilter = f.shelf !== '' ? f.shelf : view === 'mine' ? 'mine' : view === 'trending' ? 'trending' : 'all';
  return {
    space: f.space,
    scope,
    review: view === 'review' ? 'PENDING' : undefined,
    stageId: f.stageId || undefined,
    priority: f.priority || undefined,
    category: f.category || undefined,
    departmentId: f.departmentId || undefined,
    tag: f.tag || undefined,
    conversion: f.conversion || undefined,
    sort: f.sort || (view === 'trending' ? 'popular' : 'recent'),
  };
}

export type ReviewDecision = 'APPROVE' | 'REQUEST_CHANGES' | 'REJECT';

export const REVIEW_ACTIONS: Record<ReviewDecision, {label: string; title: string; noteRequired: boolean; noteLabel: string; done: string}> = {
  APPROVE: {label: 'Approve', title: 'Approve this idea?', noteRequired: false, noteLabel: 'Comment (optional)', done: 'Idea approved.'},
  REQUEST_CHANGES: {label: 'Request changes', title: 'Request changes', noteRequired: true, noteLabel: 'What needs to change', done: 'Changes requested.'},
  REJECT: {label: 'Reject', title: 'Reject this idea?', noteRequired: true, noteLabel: 'Why it is rejected', done: 'Idea rejected.'},
};

export const activityText = (action: string): string => humanize(action);

export const parseTags = (raw: string): string[] => [...new Set(raw.split(',').map(t => t.trim()).filter(Boolean))];

export const CONVERSION_STATE: Record<string, string> = {
  SCHEDULED: 'Conversion scheduled',
  WAITING_APPROVAL: 'Converts after approval',
  PROCESSING: 'Converting now',
  SUCCEEDED: 'Converted',
  BLOCKED: 'Conversion blocked',
  FAILED: 'Conversion failed',
  CANCELLED: 'Conversion cancelled',
};
