'use client';

import React from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  Plus,
  RefreshCw,
  MessageSquare,
  UserPlus,
  AlertCircle,
  Zap,
  FolderKanban,
  Building2,
  CheckSquare,
  ShieldCheck,
  Camera,
  Paperclip,
  Bell,
  Calendar,
  Clock,
  Briefcase,
  SlidersHorizontal,
  Archive,
  ArrowRight,
  ExternalLink,
  Laptop,
  Smartphone,
  Bot,
  Terminal,
  Cpu,
} from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { Badge } from '@/components/ui/Badge';
import { ActivityFeedItem, ActivityCategory, ActivitySource } from '@/lib/api/activity.api';
import { cn } from '@/lib/utils';

interface ActivityTimelineItemProps {
  activity: ActivityFeedItem;
  onSelect: (activity: ActivityFeedItem) => void;
  onOpenTask?: (taskId: string) => void;
}

export function ActivityTimelineItem({
  activity,
  onSelect,
  onOpenTask,
}: ActivityTimelineItemProps) {
  // Category Icon & Styling
  const getCategoryTheme = (category: ActivityCategory) => {
    switch (category) {
      case 'COMPLETED':
        return {
          icon: CheckCircle2,
          bg: 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20',
        };
      case 'CREATED':
        return {
          icon: Plus,
          bg: 'bg-blue-500/10 text-blue-600 border-blue-500/20',
        };
      case 'STATUS':
        return {
          icon: RefreshCw,
          bg: 'bg-indigo-500/10 text-indigo-600 border-indigo-500/20',
        };
      case 'COMMENTS':
        return {
          icon: MessageSquare,
          bg: 'bg-sky-500/10 text-sky-600 border-sky-500/20',
        };
      case 'ASSIGNED':
        return {
          icon: UserPlus,
          bg: 'bg-amber-500/10 text-amber-600 border-amber-500/20',
        };
      case 'PRIORITY':
        return {
          icon: AlertCircle,
          bg: 'bg-rose-500/10 text-rose-600 border-rose-500/20',
        };
      case 'AUTOMATIONS':
        return {
          icon: Zap,
          bg: 'bg-purple-500/10 text-purple-600 border-purple-500/20',
        };
      case 'PROJECTS':
        return {
          icon: FolderKanban,
          bg: 'bg-cyan-500/10 text-cyan-600 border-cyan-500/20',
        };
      case 'DEPARTMENTS':
        return {
          icon: Building2,
          bg: 'bg-indigo-500/10 text-indigo-600 border-indigo-500/20',
        };
      case 'CHECKLISTS':
        return {
          icon: CheckSquare,
          bg: 'bg-violet-500/10 text-violet-600 border-violet-500/20',
        };
      case 'APPROVALS':
        return {
          icon: ShieldCheck,
          bg: 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20',
        };
      case 'PROOF':
        return {
          icon: Camera,
          bg: 'bg-teal-500/10 text-teal-600 border-teal-500/20',
        };
      case 'ATTACHMENTS':
        return {
          icon: Paperclip,
          bg: 'bg-blue-500/10 text-blue-600 border-blue-500/20',
        };
      case 'REMINDERS':
        return {
          icon: Bell,
          bg: 'bg-yellow-500/10 text-yellow-600 border-yellow-500/20',
        };
      case 'DUE_DATE':
        return {
          icon: Calendar,
          bg: 'bg-amber-500/10 text-amber-600 border-amber-500/20',
        };
      case 'TIME_TRACKING':
        return {
          icon: Clock,
          bg: 'bg-teal-500/10 text-teal-600 border-teal-500/20',
        };
      case 'CLIENTS':
        return {
          icon: Briefcase,
          bg: 'bg-blue-500/10 text-blue-600 border-blue-500/20',
        };
      case 'SETTINGS':
        return {
          icon: SlidersHorizontal,
          bg: 'bg-slate-500/10 text-slate-600 border-slate-500/20',
        };
      case 'ARCHIVED':
        return {
          icon: Archive,
          bg: 'bg-rose-500/10 text-rose-600 border-rose-500/20',
        };
      default:
        return {
          icon: Plus,
          bg: 'bg-primary/10 text-primary border-primary/20',
        };
    }
  };

  const theme = getCategoryTheme(activity.category);
  const CategoryIcon = theme.icon;

  // Source icon helper
  const getSourceBadge = (source: ActivitySource) => {
    switch (source) {
      case 'MOBILE':
        return { label: 'Mobile', icon: Smartphone, color: 'text-amber-600 bg-amber-500/10' };
      case 'AUTOMATION':
        return { label: 'Automation', icon: Bot, color: 'text-purple-600 bg-purple-500/10' };
      case 'API':
        return { label: 'API', icon: Terminal, color: 'text-sky-600 bg-sky-500/10' };
      case 'SYSTEM':
        return { label: 'System', icon: Cpu, color: 'text-zinc-600 bg-zinc-500/10' };
      case 'WEB':
      default:
        return { label: 'Web', icon: Laptop, color: 'text-blue-600 bg-blue-500/10' };
    }
  };

  const sourceInfo = getSourceBadge(activity.activitySource);
  const SourceIcon = sourceInfo.icon;

  // Relative Time helper
  const formatRelativeTime = (dateStr: string) => {
    try {
      const d = new Date(dateStr);
      const diffMs = Date.now() - d.getTime();
      const diffMins = Math.floor(diffMs / (60 * 1000));
      if (diffMins < 1) return 'Just now';
      if (diffMins < 60) return `${diffMins}m ago`;
      const diffHours = Math.floor(diffMins / 60);
      if (diffHours < 24) return `${diffHours}h ago`;
      const diffDays = Math.floor(diffHours / 24);
      if (diffDays === 1) return 'Yesterday';
      if (diffDays < 7) return `${diffDays}d ago`;
      return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    } catch {
      return dateStr;
    }
  };

  const exactTime = new Date(activity.createdAt).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  return (
    <div
      onClick={() => onSelect(activity)}
      className="group relative flex items-start gap-4 p-4 rounded-2xl border border-border/60 bg-surface/40 hover:bg-surface hover:border-border hover:shadow-xs transition-all duration-200 cursor-pointer select-none"
    >
      {/* Category Icon Pill */}
      <div
        className={cn(
          'w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border shadow-2xs transition-transform duration-200 group-hover:scale-105',
          theme.bg
        )}
      >
        <CategoryIcon className="w-5 h-5" />
      </div>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0">
        {/* Top Header: Actor + Action + Relative Time */}
        <div className="flex items-center justify-between gap-2 mb-1">
          <div className="flex items-center gap-2 flex-wrap min-w-0">
            <div className="flex items-center gap-1.5 shrink-0">
              <Avatar
                src={activity.actor.avatarUrl}
                name={activity.actor.displayName}
                size="sm"
                className="w-5 h-5 text-[10px]"
              />
              <span className="font-semibold text-xs text-foreground truncate hover:underline">
                {activity.actor.displayName}
              </span>
            </div>

            <span className="text-xs text-muted-foreground/80">•</span>
            <span className="text-xs text-foreground/90 font-medium">
              {activity.title.replace(activity.actor.displayName, '').trim()}
            </span>

            {/* Department tag if available */}
            {activity.departmentName && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-muted text-muted-foreground">
                <Building2 className="w-3 h-3" />
                {activity.departmentName}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Activity Source Pill */}
            <span
              className={cn(
                'hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold',
                sourceInfo.color
              )}
              title={`Source: ${activity.activitySource}`}
            >
              <SourceIcon className="w-3 h-3" />
              {sourceInfo.label}
            </span>

            {/* Relative Time with exact tooltip */}
            <span
              className="text-[11px] font-medium text-muted-foreground whitespace-nowrap"
              title={exactTime}
            >
              {formatRelativeTime(activity.createdAt)}
            </span>
          </div>
        </div>

        {/* Action Description */}
        <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed mb-2.5">
          {activity.description}
        </p>

        {/* Diff Highlights (Previous -> New Value) */}
        {(activity.fieldChanged || activity.previousValue || activity.newValue) && (
          <div className="flex items-center gap-1.5 text-xs bg-muted/40 border border-border/40 px-2.5 py-1.5 rounded-lg mb-2.5 w-fit max-w-full overflow-hidden">
            <span className="font-semibold text-muted-foreground text-[11px] uppercase tracking-wider">
              {activity.fieldChanged || 'Updated'}:
            </span>
            {activity.previousValue && (
              <span className="text-muted-foreground line-through truncate max-w-[140px] text-[11px]">
                {activity.previousValue}
              </span>
            )}
            {activity.previousValue && activity.newValue && (
              <ArrowRight className="w-3 h-3 text-muted-foreground shrink-0" />
            )}
            {activity.newValue && (
              <span className="font-semibold text-primary truncate max-w-[180px] text-[11px]">
                {activity.newValue}
              </span>
            )}
          </div>
        )}

        {/* Associated Entity Deep Links & Proof Preview */}
        <div className="flex items-center gap-2 flex-wrap pt-0.5">
          {/* Associated Project */}
          {activity.projectId && activity.projectName && (
            <Link
              href={`/projects/${activity.projectId}`}
              onClick={(e) => e.stopPropagation()}
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium bg-surface text-foreground border border-border hover:border-primary/50 hover:text-primary transition-colors"
            >
              <FolderKanban className="w-3 h-3 text-primary shrink-0" />
              <span className="truncate max-w-[140px]">{activity.projectName}</span>
            </Link>
          )}

          {/* Associated Task */}
          {activity.taskId && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (onOpenTask) onOpenTask(activity.taskId!);
              }}
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium bg-surface text-foreground border border-border hover:border-primary/50 hover:text-primary transition-colors"
            >
              <CheckSquare className="w-3 h-3 text-primary shrink-0" />
              {activity.taskKey && (
                <span className="font-mono text-[10px] text-muted-foreground">
                  {activity.taskKey}
                </span>
              )}
              <span className="truncate max-w-[160px]">
                {activity.taskTitle || 'View Task'}
              </span>
            </button>
          )}

          {/* Associated Client */}
          {activity.clientName && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-blue-500/10 text-blue-600 border border-blue-500/20">
              <Briefcase className="w-3 h-3 shrink-0" />
              <span className="truncate max-w-[120px]">{activity.clientName}</span>
            </span>
          )}

          {/* Proof Indicator */}
          {activity.proof && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-teal-500/10 text-teal-600 border border-teal-500/20">
              <Camera className="w-3 h-3 shrink-0" />
              Proof Attached
            </span>
          )}

          {/* Attachments Indicator */}
          {activity.attachments && activity.attachments.length > 0 && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-sky-500/10 text-sky-600 border border-sky-500/20">
              <Paperclip className="w-3 h-3 shrink-0" />
              {activity.attachments.length} file{activity.attachments.length > 1 ? 's' : ''}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
