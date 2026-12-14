'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Archive,
  Building2,
  Edit,
  ExternalLink,
  ListTodo,
  MoreVertical,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { Department } from '@/types/department';
import { Badge, type BadgeProps } from '@/components/ui/Badge';
import { humanize } from '@/lib/tasks/task-format';
import { cn } from '@/lib/utils';
import { AvatarStack } from '@/components/workspace-ui/AvatarStack';
import { ProgressBar } from '@/components/workspace-ui/ProgressBar';
import { StatusPill } from '@/components/workspace-ui/StatusPill';
import { Avatar } from '@/components/ui/Avatar';

interface DepartmentCardProps {
  department: Department;
  viewMode: 'grid' | 'list';
  canEdit?: boolean;
  canManageMembers?: boolean;
  canChangeHead?: boolean;
  canArchive?: boolean;
  canDelete?: boolean;
  onEdit: (dept: Department) => void;
  onManageMembers: (dept: Department) => void;
  onChangeHead: (dept: Department) => void;
  onArchive: (dept: Department) => void;
  onDelete: (dept: Department) => void;
  /** Opens the task composer with this department preset (shown when given). */
  onAssignTask?: (dept: Department) => void;
}

const STATUS_BADGE_VARIANT: Record<string, BadgeProps['variant']> = {
  ACTIVE: 'success',
  INACTIVE: 'secondary',
  ARCHIVED: 'warning',
};

export function DepartmentCard({
  department,
  viewMode,
  canEdit = false,
  canManageMembers = false,
  canChangeHead = false,
  canArchive = false,
  canDelete = false,
  onEdit,
  onManageMembers,
  onChangeHead,
  onArchive,
  onDelete,
  onAssignTask,
}: DepartmentCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [menuOpen]);

  const {
    id,
    name,
    code,
    description,
    color,
    status,
    manager,
    memberCount = 0,
    metrics = {
      totalTasks: 0,
      completedTasks: 0,
      pendingTasks: 0,
      overdueTasks: 0,
      completionRate: 0,
    },
  } = department;

  const accentColor = color || '#4f46e5';
  const badgeVariant = STATUS_BADGE_VARIANT[status] ?? 'secondary';
  const clampedRate = Math.max(0, Math.min(metrics.completionRate, 100));

  const renderMenu = () => (
    <div ref={menuRef} className="relative">
      <button
        type="button"
        onClick={() => setMenuOpen((prev) => !prev)}
        className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`Actions for ${name}`}
        aria-expanded={menuOpen}
        aria-haspopup="menu"
      >
        <MoreVertical className="h-4 w-4" aria-hidden="true" />
      </button>

      {menuOpen && (
        <div
          role="menu"
          className="absolute right-0 top-8 z-30 w-52 rounded-lg border border-border bg-surface-elevated py-1 text-[13px] shadow-popover"
        >
          <Link
            href={`/departments/${id}`}
            role="menuitem"
            className="flex items-center gap-2.5 px-3 py-1.5 text-foreground transition-colors hover:bg-surface-hover"
            onClick={() => setMenuOpen(false)}
          >
            <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
            <span>View department</span>
          </Link>
          {canEdit && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                onEdit(department);
              }}
              className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-foreground transition-colors hover:bg-surface-hover"
            >
              <Edit className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              <span>Edit department</span>
            </button>
          )}
          {canManageMembers && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                onManageMembers(department);
              }}
              className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-foreground transition-colors hover:bg-surface-hover"
            >
              <UserPlus className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              <span>Manage members</span>
            </button>
          )}
          {canChangeHead && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                onChangeHead(department);
              }}
              className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-foreground transition-colors hover:bg-surface-hover"
            >
              <UserCheck className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              <span>Change department head</span>
            </button>
          )}
          <Link
            href={`/departments/${id}?tab=tasks`}
            role="menuitem"
            className="flex items-center gap-2.5 px-3 py-1.5 text-foreground transition-colors hover:bg-surface-hover"
            onClick={() => setMenuOpen(false)}
          >
            <ListTodo className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
            <span>View assigned tasks</span>
          </Link>
          {(canArchive || canDelete) && <div className="my-1 border-t border-border-subtle" />}
          {canArchive && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                onArchive(department);
              }}
              className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-warning transition-colors hover:bg-warning/10"
            >
              <Archive className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{status === 'ARCHIVED' ? 'Restore department' : 'Archive department'}</span>
            </button>
          )}
          {canDelete && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                onDelete(department);
              }}
              className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-destructive transition-colors hover:bg-destructive/10"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Delete department</span>
            </button>
          )}
        </div>
      )}
    </div>
  );

  if (viewMode === 'list') {
    return (
      <div className="flex flex-col justify-between gap-4 rounded-xl border border-border bg-surface px-4 py-3.5 transition-colors hover:border-border-strong md:flex-row md:items-center">
        <div className="flex min-w-0 items-center gap-3.5 md:min-w-[260px]">
          <div
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border"
            style={{
              backgroundColor: `${accentColor}16`,
              borderColor: `${accentColor}3d`,
              color: accentColor,
            }}
          >
            <Building2 className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Link
                href={`/departments/${id}`}
                className="truncate text-[14px] font-medium text-foreground transition-colors hover:text-primary-ink"
              >
                {name}
              </Link>
              <span className="shrink-0 rounded border border-border-subtle bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                {code}
              </span>
            </div>
            <p className="mt-0.5 line-clamp-1 max-w-sm text-xs text-muted-foreground">
              {description || 'No description provided.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-5 text-xs text-muted-foreground">
          <div className="flex items-center gap-2">
            <div className="flex h-6 w-6 items-center justify-center rounded-full border border-border bg-muted text-[11px] font-medium text-foreground">
              {manager ? manager.displayName.charAt(0).toUpperCase() : '?'}
            </div>
            <span className="max-w-[140px] truncate text-foreground">
              {manager ? manager.displayName : 'Unassigned head'}
            </span>
          </div>

          <div className="flex items-center gap-1.5 tabular-nums">
            <Users className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{memberCount} members</span>
          </div>
        </div>

        <div className="flex items-center gap-5">
          <div className="w-36">
            <div className="mb-1 flex justify-between text-xs tabular-nums">
              <span className="text-muted-foreground">Progress</span>
              <span className="font-medium text-foreground">{metrics.completionRate}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-200 ease-unslop"
                style={{ width: `${clampedRate}%` }}
              />
            </div>
          </div>

          <div className="hidden items-center gap-2.5 text-xs tabular-nums lg:flex">
            <span className="text-muted-foreground">{metrics.totalTasks} tasks</span>
            {metrics.overdueTasks > 0 && (
              <Badge variant="destructive" className="tabular-nums">
                {metrics.overdueTasks} overdue
              </Badge>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2.5 md:justify-end">
          <Badge variant={badgeVariant}>{humanize(status)}</Badge>
          {renderMenu()}
        </div>
      </div>
    );
  }

  const people = (department.members || []).map((m) => ({ id: m.userId, name: m.user?.displayName || 'Member', avatarUrl: m.user?.avatarUrl }));
  const openTasks = metrics.pendingTasks;

  return (
    <article className="group flex flex-col gap-4 rounded-xl border border-border bg-surface p-4 transition-colors duration-150 hover:border-border-strong">
      <div className="flex items-start gap-3">
        <div
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border"
          style={{ backgroundColor: `${accentColor}16`, borderColor: `${accentColor}3d`, color: accentColor }}
          aria-hidden="true"
        >
          <Building2 className="h-[18px] w-[18px]" />
        </div>
        <div className="min-w-0 flex-1">
          <Link href={`/departments/${id}`} className="block truncate text-sm font-semibold text-foreground hover:text-primary-ink">
            {name}
          </Link>
          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className="font-mono text-[11px]">{code}</span>
            <span aria-hidden>·</span>
            <span className="tabular-nums">{memberCount} {memberCount === 1 ? 'member' : 'members'}</span>
          </p>
        </div>
        {status !== 'ACTIVE' && <StatusPill tone={status === 'ARCHIVED' ? 'warning' : 'neutral'} label={humanize(status)} />}
        {renderMenu()}
      </div>

      {description?.trim() && <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">{description}</p>}

      <div className="space-y-1.5">
        {metrics.totalTasks > 0 ? (
          <>
            <ProgressBar value={clampedRate} label={`${name} task completion`} />
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums text-muted-foreground">
              <span>{openTasks} open</span>
              {metrics.overdueTasks > 0 && <span className="text-destructive-ink">{metrics.overdueTasks} overdue</span>}
              <span>{metrics.completedTasks} done</span>
            </p>
          </>
        ) : (
          <p className="text-xs text-muted-foreground">No tasks yet</p>
        )}
      </div>

      <div className="mt-auto flex items-center justify-between gap-3 border-t border-border pt-3 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          {manager ? (
            <>
              <Avatar src={manager.avatarUrl} name={manager.displayName} size="sm" className="h-6 w-6 text-[10px]" />
              <span className="min-w-0">
                <span className="block truncate font-medium text-foreground">{manager.displayName}</span>
                <span className="block text-[11px] text-muted-foreground">Head</span>
              </span>
            </>
          ) : (
            <span className="text-muted-foreground">No head assigned</span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <AvatarStack people={people} max={3} />
          {onAssignTask && status === 'ACTIVE' && (
            <button
              type="button"
              onClick={() => onAssignTask(department)}
              aria-label={`Assign a task to ${name}`}
              title="Assign task"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ListTodo className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
