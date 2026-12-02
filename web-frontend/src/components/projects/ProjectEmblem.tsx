'use client';

import React from 'react';
import {
  FolderKanban,
  Layers,
  Code2,
  Briefcase,
  Target,
  BarChart3,
  ShieldCheck,
  Globe,
  Cpu,
  Megaphone,
  Compass,
  Wrench,
  Lock,
  Shield,
  type LucideProps,
} from 'lucide-react';
import type { Project, ProjectActivity, ProjectPriority, ProjectStatus, ProjectVisibility } from '@/lib/api/projects.api';
import { cn } from '@/lib/utils';

export interface ProjectIconPreset {
  id: string;
  label: string;
  component: React.ComponentType<LucideProps>;
}

export const PROJECT_SVG_ICON_PRESETS: ProjectIconPreset[] = [
  { id: 'folder-kanban', label: 'Project Board', component: FolderKanban },
  { id: 'layers', label: 'Architecture', component: Layers },
  { id: 'code-2', label: 'Engineering', component: Code2 },
  { id: 'briefcase', label: 'Client Engagement', component: Briefcase },
  { id: 'target', label: 'Initiative', component: Target },
  { id: 'bar-chart-3', label: 'Analytics', component: BarChart3 },
  { id: 'shield-check', label: 'Security & Risk', component: ShieldCheck },
  { id: 'globe', label: 'Global Launch', component: Globe },
  { id: 'cpu', label: 'Infrastructure', component: Cpu },
  { id: 'megaphone', label: 'Go-To-Market', component: Megaphone },
  { id: 'compass', label: 'Strategy', component: Compass },
  { id: 'wrench', label: 'Operations', component: Wrench },
];

export const PROJECT_EMOJI_PRESETS = ['🚀', '📁', '⚡', '🎯', '🛡️', '📊', '💼', '🌐', '⚙️', '📱', '📐', '🧪'];

const SVG_ICON_MAP = new Map<string, ProjectIconPreset['component']>(
  PROJECT_SVG_ICON_PRESETS.map((item) => [item.id, item.component]),
);

const COLOR_HEX_RE = /^#[0-9a-fA-F]{3,8}$/;

export function getProjectAccentColor(color?: string | null): string {
  if (color && COLOR_HEX_RE.test(color.trim())) {
    return color.trim();
  }
  return '#4f46e5';
}

export function isEmojiIcon(icon?: string | null): boolean {
  if (!icon) return false;
  const trimmed = icon.trim();
  if (!trimmed || SVG_ICON_MAP.has(trimmed)) return false;
  // Non-ASCII character check treats configured emojis as emoji while ASCII slugs map to SVG icons.
  return /[^\u0000-\u007F]/.test(trimmed);
}

interface ProjectEmblemProps {
  icon?: string | null;
  color?: string | null;
  name?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<ProjectEmblemProps['size']>, string> = {
  xs: 'h-6 w-6 rounded-md text-xs',
  sm: 'h-8 w-8 rounded-lg text-sm',
  md: 'h-10 w-10 rounded-lg text-base',
  lg: 'h-11 w-11 rounded-xl text-lg',
};

const ICON_SVG_SIZE: Record<NonNullable<ProjectEmblemProps['size']>, string> = {
  xs: 'h-3.5 w-3.5',
  sm: 'h-4 w-4',
  md: 'h-[18px] w-[18px]',
  lg: 'h-5 w-5',
};

export function ProjectEmblem({
  icon,
  color,
  name,
  size = 'md',
  className,
}: ProjectEmblemProps) {
  const accent = getProjectAccentColor(color);
  const emoji = isEmojiIcon(icon) ? icon!.trim() : null;
  const IconComponent = (!emoji && icon ? SVG_ICON_MAP.get(icon.trim()) : undefined) || FolderKanban;

  return (
    <span
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center border select-none transition-colors',
        SIZE_CLASSES[size],
        className,
      )}
      style={{
        backgroundColor: `color-mix(in srgb, ${accent} 10%, var(--surface))`,
        borderColor: `color-mix(in srgb, ${accent} 24%, var(--border))`,
        color: accent,
      }}
      aria-hidden={!name}
      title={name}
    >
      {emoji ? (
        <span className="leading-none">{emoji}</span>
      ) : (
        <IconComponent className={ICON_SVG_SIZE[size]} strokeWidth={1.75} />
      )}
    </span>
  );
}

export interface StatusMeta {
  value: ProjectStatus;
  label: string;
  dotColor: string;
  badgeClass: string;
}

export const PROJECT_STATUS_META: Record<string, StatusMeta> = {
  PLANNING: {
    value: 'PLANNING',
    label: 'Planning',
    dotColor: '#6366f1',
    badgeClass: 'border-indigo-200/80 bg-indigo-50/70 text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300',
  },
  NOT_STARTED: {
    value: 'NOT_STARTED',
    label: 'Not started',
    dotColor: '#71717a',
    badgeClass: 'border-zinc-200 bg-zinc-50 text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800/70 dark:text-zinc-300',
  },
  IN_PROGRESS: {
    value: 'IN_PROGRESS',
    label: 'In progress',
    dotColor: '#2563eb',
    badgeClass: 'border-blue-200/80 bg-blue-50/70 text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-300',
  },
  ACTIVE: {
    value: 'ACTIVE',
    label: 'Active',
    dotColor: '#2563eb',
    badgeClass: 'border-blue-200/80 bg-blue-50/70 text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-300',
  },
  ON_HOLD: {
    value: 'ON_HOLD',
    label: 'On hold',
    dotColor: '#d97706',
    badgeClass: 'border-amber-200/80 bg-amber-50/80 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300',
  },
  UNDER_REVIEW: {
    value: 'UNDER_REVIEW',
    label: 'Under review',
    dotColor: '#7c3aed',
    badgeClass: 'border-violet-200/80 bg-violet-50/70 text-violet-700 dark:border-violet-500/30 dark:bg-violet-500/10 dark:text-violet-300',
  },
  COMPLETED: {
    value: 'COMPLETED',
    label: 'Completed',
    dotColor: '#059669',
    badgeClass: 'border-emerald-200/80 bg-emerald-50/80 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300',
  },
  CANCELLED: {
    value: 'CANCELLED',
    label: 'Cancelled',
    dotColor: '#71717a',
    badgeClass: 'border-zinc-200 bg-zinc-50 text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800/70 dark:text-zinc-400',
  },
  ARCHIVED: {
    value: 'ARCHIVED',
    label: 'Archived',
    dotColor: '#71717a',
    badgeClass: 'border-zinc-200 bg-zinc-100 text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-400',
  },
};

export function getStatusMeta(status?: string | null): StatusMeta {
  return PROJECT_STATUS_META[status || 'PLANNING'] || PROJECT_STATUS_META.PLANNING;
}

export const KANBAN_STATUS_COLUMNS: Array<{ key: ProjectStatus; label: string; dotColor: string }> = [
  { key: 'PLANNING', label: 'Planning', dotColor: '#6366f1' },
  { key: 'IN_PROGRESS', label: 'In progress', dotColor: '#2563eb' },
  { key: 'ON_HOLD', label: 'On hold', dotColor: '#d97706' },
  { key: 'UNDER_REVIEW', label: 'Under review', dotColor: '#7c3aed' },
  { key: 'COMPLETED', label: 'Completed', dotColor: '#059669' },
];

export const PROJECT_PRIORITY_META: Record<
  string,
  { value: ProjectPriority; label: string; textClass: string; badgeClass: string; barCount: number }
> = {
  URGENT: {
    value: 'URGENT',
    label: 'Urgent',
    textClass: 'text-rose-600 dark:text-rose-400',
    badgeClass: 'border-rose-200/90 bg-rose-50/80 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300',
    barCount: 4,
  },
  HIGH: {
    value: 'HIGH',
    label: 'High',
    textClass: 'text-amber-700 dark:text-amber-400',
    badgeClass: 'border-amber-200/90 bg-amber-50/80 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300',
    barCount: 3,
  },
  MEDIUM: {
    value: 'MEDIUM',
    label: 'Medium',
    textClass: 'text-sky-700 dark:text-sky-400',
    badgeClass: 'border-sky-200/90 bg-sky-50/80 text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-300',
    barCount: 2,
  },
  LOW: {
    value: 'LOW',
    label: 'Low',
    textClass: 'text-muted-foreground',
    badgeClass: 'border-border bg-muted/50 text-muted-foreground',
    barCount: 1,
  },
  NONE: {
    value: 'NONE',
    label: 'None',
    textClass: 'text-muted-foreground/70',
    badgeClass: 'border-border bg-transparent text-muted-foreground',
    barCount: 0,
  },
};

export function getPriorityMeta(priority?: string | null) {
  return PROJECT_PRIORITY_META[priority || 'MEDIUM'] || PROJECT_PRIORITY_META.MEDIUM;
}

export function getVisibilityMeta(visibility?: ProjectVisibility | string | null): {
  key: 'PUBLIC' | 'PRIVATE' | 'RESTRICTED';
  label: string;
  description: string;
  Icon: React.ComponentType<{ className?: string }>;
} {
  if (visibility === 'PRIVATE') {
    return {
      key: 'PRIVATE',
      label: 'Private',
      description: 'Visible only to assigned project members and workspace admins',
      Icon: Lock,
    };
  }
  if (visibility === 'RESTRICTED') {
    return {
      key: 'RESTRICTED',
      label: 'Restricted',
      description: 'Visible only to designated departments, roles, and project members',
      Icon: Shield,
    };
  }
  return {
    key: 'PUBLIC',
    label: 'Workspace public',
    description: 'Visible to all members of this workspace',
    Icon: Globe,
  };
}

export function formatShortDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatCompactDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: '2-digit' }),
  });
}

export function formatRelativeTime(iso?: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 14) return `${diffDay}d ago`;
  return formatCompactDate(iso);
}

export interface DeadlineState {
  tone: 'overdue' | 'today' | 'soon' | 'scheduled' | 'completed' | 'none';
  label: string;
  diffDays: number | null;
}

export function computeDeadlineState(project: Pick<Project, 'status' | 'dueDate'>): DeadlineState {
  if (!project.dueDate) {
    return { tone: 'none', label: 'No due date', diffDays: null };
  }
  const due = new Date(project.dueDate);
  if (Number.isNaN(due.getTime())) {
    return { tone: 'none', label: 'No due date', diffDays: null };
  }
  if (['COMPLETED', 'ARCHIVED', 'CANCELLED'].includes(project.status)) {
    return {
      tone: 'completed',
      label: project.status === 'COMPLETED' ? 'Completed' : 'Closed',
      diffDays: null,
    };
  }
  const today = new Date();
  const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const dueStart = new Date(due.getFullYear(), due.getMonth(), due.getDate());
  const diffDays = Math.round((dueStart.getTime() - todayStart.getTime()) / 86400000);

  if (diffDays < 0) {
    const overdueDays = Math.abs(diffDays);
    return {
      tone: 'overdue',
      label: `Overdue ${overdueDays}d`,
      diffDays,
    };
  }
  if (diffDays === 0) {
    return { tone: 'today', label: 'Due today', diffDays: 0 };
  }
  if (diffDays <= 7) {
    return { tone: 'soon', label: `Due in ${diffDays}d`, diffDays };
  }
  return {
    tone: 'scheduled',
    label: `Due ${formatCompactDate(project.dueDate)}`,
    diffDays,
  };
}

export function describeLatestActivity(activity?: ProjectActivity | null, fallbackUpdatedAt?: string | null): {
  summary: string;
  timeLabel: string;
} {
  if (!activity) {
    return {
      summary: fallbackUpdatedAt ? 'Project updated' : 'No recorded activity',
      timeLabel: formatRelativeTime(fallbackUpdatedAt),
    };
  }

  const actorName = activity.actor?.displayName || 'Team member';
  const type = activity.activityType || '';
  const timeLabel = formatRelativeTime(activity.createdAt);

  let verb = 'updated the project';
  if (type.includes('CREATED')) verb = 'created this project';
  else if (type.includes('TASK_COMPLETED')) verb = 'completed a task';
  else if (type.includes('TASK_CREATED')) verb = 'added a task';
  else if (type.includes('MILESTONE')) verb = 'updated a milestone';
  else if (type.includes('MEMBER')) verb = 'updated team membership';
  else if (type.includes('DEPARTMENT')) verb = 'updated departments';
  else if (type.includes('FILE') || type.includes('ATTACHMENT')) verb = 'uploaded a project file';
  else if (type.includes('COMMENT')) verb = 'posted an update';
  else if (type.includes('ARCHIVED')) verb = 'archived this project';
  else if (type.includes('RESTORED')) verb = 'restored this project';
  else if (type.includes('PROGRESS')) verb = 'updated project progress';
  else if (activity.fieldChanged) {
    const field = activity.fieldChanged.replace(/([A-Z])/g, ' $1').toLowerCase();
    verb = activity.newValue
      ? `changed ${field} to ${String(activity.newValue).replace(/_/g, ' ').toLowerCase()}`
      : `updated ${field}`;
  }

  return {
    summary: `${actorName} ${verb}`,
    timeLabel,
  };
}

export function getClientClassification(project: Project): {
  isClient: boolean;
  label: string;
  primaryClientName: string | null;
} {
  const clients = project.projectClients || [];
  const firstClient = clients[0]?.client;
  const count = project.clientCount ?? clients.length;
  const isClient = count > 0 || Boolean(project.clientPortalEnabled);
  if (!isClient) {
    return { isClient: false, label: 'Internal', primaryClientName: null };
  }
  const clientName = firstClient?.companyName || firstClient?.name || null;
  return {
    isClient: true,
    label: clientName ? (count > 1 ? `${clientName} +${count - 1}` : clientName) : 'Client',
    primaryClientName: clientName,
  };
}
