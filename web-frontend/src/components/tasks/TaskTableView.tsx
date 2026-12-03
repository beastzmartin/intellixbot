'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Columns3,
  FileCheck2,
  GitBranch,
  ListChecks,
  MapPin,
  MessageSquare,
  Repeat,
  RotateCcw,
} from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { TaskItem, TaskStatus, tasksApi } from '@/lib/api/tasks.api';
import { useTaskCompletionAction } from '@/hooks/useTaskCompletionAction';
import type { CustomFieldDefinition, FieldMember } from '@/lib/api/custom-fields.api';
import { FieldValue } from './fields/FieldValue';
import { DueState, dueState, formatDue, humanize, PRIORITY_META, timeAgo } from '@/lib/tasks/task-format';
import { TaskMoreActionsMenu } from './TaskMoreActionsMenu';

export type TableColumnKey =
  | 'title'
  | 'status'
  | 'priority'
  | 'assignees'
  | 'department'
  | 'project'
  | 'checklists'
  | 'dueDate'
  | 'labels'
  | 'approval'
  | 'updatedAt'
  | `cf_${string}`;

export const DEFAULT_TABLE_COLUMN_ORDER: TableColumnKey[] = [
  'title',
  'status',
  'priority',
  'assignees',
  'department',
  'project',
  'checklists',
  'dueDate',
  'labels',
  'approval',
  'updatedAt',
];

export const DEFAULT_TABLE_COLUMN_WIDTHS: Record<string, number> = {
  title: 320,
  status: 135,
  priority: 110,
  assignees: 140,
  department: 140,
  project: 150,
  checklists: 130,
  dueDate: 130,
  labels: 140,
  approval: 135,
  updatedAt: 130,
};

const COLUMN_META: Record<string, { label: string; sortKey?: string; hideInPersonal?: boolean }> = {
  title: { label: 'Task', sortKey: 'ALPHABETICAL' },
  status: { label: 'Status' },
  priority: { label: 'Priority', sortKey: 'PRIORITY' },
  assignees: { label: 'Assignees' },
  department: { label: 'Department', hideInPersonal: true },
  project: { label: 'Project' },
  checklists: { label: 'Checklists' },
  dueDate: { label: 'Due', sortKey: 'DUE_DATE' },
  labels: { label: 'Labels' },
  approval: { label: 'Approval' },
  updatedAt: { label: 'Updated', sortKey: 'RECENTLY_UPDATED' },
};

interface TaskTableViewProps {
  /** Custom fields this person may see; each can be a column */
  customFields?: CustomFieldDefinition[];
  members?: FieldMember[];
  timezone?: string;
  tasks: TaskItem[];
  groups?: Array<{ key: string; label: string; count: number; tasks: TaskItem[] }>;
  statuses: TaskStatus[];
  workspaceId: string;
  isPersonalWorkspace?: boolean;
  selectedTaskIds: string[];
  onToggleSelectTask: (taskId: string) => void;
  onToggleSelectAll: () => void;
  visibleColumns: TableColumnKey[];
  columnOrder: TableColumnKey[];
  columnWidths: Record<string, number>;
  onUpdateColumnConfig: (patch: {
    visibleColumns?: TableColumnKey[];
    columnOrder?: TableColumnKey[];
    columnWidths?: Record<string, number>;
  }) => void;
  sortBy: string;
  sortDirection?: 'asc' | 'desc';
  onChangeSort: (sortKey: string) => void;
  onSelectTask: (task: TaskItem) => void;
  onOpenEditModal: (task: TaskItem) => void;
  onOpenDuplicateModal: (task: TaskItem) => void;
  onOpenMoveModal: (task: TaskItem) => void;
  onOpenLogTimeModal: (task: TaskItem) => void;
  onTaskChanged: () => void;
  onNotify: (msg: string) => void;
}

const PRIORITY_TONE: Record<string, string> = {
  urgent: 'text-destructive',
  high: 'text-amber-700 dark:text-amber-400',
  quiet: 'text-muted-foreground',
};

const DUE_TONE: Record<DueState, string> = {
  none: 'text-muted-foreground',
  done: 'text-muted-foreground',
  overdue: 'text-destructive font-medium',
  today: 'text-foreground font-medium',
  soon: 'text-foreground',
  later: 'text-muted-foreground',
};

export function TaskTableView({
  customFields = [],
  members = [],
  timezone = 'UTC',
  tasks,
  groups,
  statuses,
  workspaceId,
  isPersonalWorkspace = false,
  selectedTaskIds,
  onToggleSelectTask,
  onToggleSelectAll,
  visibleColumns,
  columnOrder,
  columnWidths,
  onUpdateColumnConfig,
  sortBy,
  sortDirection = 'desc',
  onChangeSort,
  onSelectTask,
  onOpenEditModal,
  onOpenDuplicateModal,
  onOpenMoveModal,
  onOpenLogTimeModal,
  onTaskChanged,
  onNotify,
}: TaskTableViewProps) {
  const [colMenuOpen, setColMenuOpen] = useState(false);
  const colMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!colMenuOpen) return;
    const away = (e: MouseEvent) => {
      if (!colMenuRef.current?.contains(e.target as Node)) setColMenuOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setColMenuOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [colMenuOpen]);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [dragCol, setDragCol] = useState<TableColumnKey | null>(null);
  const resizingRef = useRef<{ col: TableColumnKey; startX: number; startW: number } | null>(null);

  const completionGate = useTaskCompletionAction({
    onCompleted: () => onTaskChanged(),
    onTaskUpdated: () => onTaskChanged(),
    onOpenTaskDetail: (task) => onSelectTask(task),
    onOpenEditTask: (task) => onOpenEditModal(task),
    onError: (msg) => onNotify(msg),
  });

  const handleToggleComplete = async (e: React.MouseEvent, task: TaskItem) => {
    e.stopPropagation();
    if (task.status?.category === 'DONE') {
      await completionGate.attemptReopen(task);
    } else {
      await completionGate.attemptComplete(task);
    }
  };

  const fieldCols = useMemo(
    () => new Map(customFields.map((f) => [`cf_${f.id}` as TableColumnKey, f])),
    [customFields],
  );
  const metaOf = (col: TableColumnKey): { label: string; sortKey?: string; hideInPersonal?: boolean } =>
    COLUMN_META[col] || { label: fieldCols.get(col)?.name || '', sortKey: col };

  const orderedVisibleCols = useMemo(() => {
    const allowedSet = new Set(visibleColumns);
    const mergedOrder = Array.from(new Set<TableColumnKey>([...columnOrder, ...DEFAULT_TABLE_COLUMN_ORDER, ...Array.from(fieldCols.keys())]));
    return mergedOrder.filter(
      (col) =>
        allowedSet.has(col) &&
        (col.startsWith('cf_') ? fieldCols.has(col) : !(isPersonalWorkspace && COLUMN_META[col]?.hideInPersonal)),
    );
  }, [visibleColumns, columnOrder, isPersonalWorkspace, fieldCols]);

  const startResize = (col: TableColumnKey, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startW = columnWidths[col] || DEFAULT_TABLE_COLUMN_WIDTHS[col] || 140;
    resizingRef.current = { col, startX: e.clientX, startW };

    const onMove = (ev: MouseEvent) => {
      if (!resizingRef.current) return;
      const nextW = Math.max(90, Math.min(620, resizingRef.current.startW + (ev.clientX - resizingRef.current.startX)));
      onUpdateColumnConfig({
        columnWidths: { ...columnWidths, [resizingRef.current.col]: nextW },
      });
    };
    const onUp = () => {
      resizingRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  // Handled by useTaskCompletionAction hook above

  const renderCell = (task: TaskItem, col: TableColumnKey) => {
    const isDone = task.status?.category === 'DONE';
    const isOverdue =
      Boolean(task.dueDate) &&
      !isDone &&
      task.status?.category !== 'CANCELLED' &&
      new Date(task.dueDate!).getTime() < Date.now();

    const field = fieldCols.get(col);
    if (field) {
      return (
        <div className="max-w-[220px] text-xs">
          <FieldValue
            field={field}
            value={task.customValues?.find((v) => v.customFieldId === field.id)?.value}
            members={members}
            timezone={timezone}
            compact
          />
        </div>
      );
    }

    switch (col) {
      case 'title': {
        const subCount = task._count?.subtasks ?? task.subtasks?.length ?? 0;
        const commentCount = task._count?.comments ?? 0;
        const isRepeating = Boolean(task.recurrenceRule || task.isRecurrenceOccurrence || task.recurrenceSeriesId);
        return (
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={(e) => handleToggleComplete(e, task)}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              title={isDone ? 'Reopen task' : 'Mark complete'}
              aria-label={isDone ? `Reopen ${task.title}` : `Complete ${task.title}`}
            >
              {isDone ? (
                <CheckCircle2 className="h-4 w-4 text-success" strokeWidth={1.75} />
              ) : (
                <Circle className="h-4 w-4" strokeWidth={1.5} />
              )}
            </button>
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-2">
                <span className={`truncate text-[13px] ${isDone ? 'text-muted-foreground line-through decoration-border-strong' : 'font-medium text-foreground'}`}>
                  {task.title}
                </span>
              </div>
              <div className="mt-0.5 flex items-center gap-2.5 text-[11px] text-muted-foreground">
                <span className="font-mono tabular-nums">{task.taskKey}</span>
                {subCount > 0 && (
                  <span className="inline-flex items-center gap-0.5">
                    <GitBranch className="h-3 w-3" /> {subCount}
                  </span>
                )}
                {commentCount > 0 && (
                  <span className="inline-flex items-center gap-0.5">
                    <MessageSquare className="h-3 w-3" /> {commentCount}
                  </span>
                )}
                {isRepeating && (
                  <span className="inline-flex items-center gap-1" title="Repeats">
                    <Repeat className="h-3 w-3" strokeWidth={1.5} aria-hidden /> Repeats
                  </span>
                )}
                {task.untilDone && (
                  <span>Until done</span>
                )}
                {task.requiresLocationVerification && (
                  <MapPin className="h-3 w-3" strokeWidth={1.5} aria-label="On-site check" />
                )}
              </div>
            </div>
          </div>
        );
      }

      case 'status':
        return (
          <span className="inline-flex max-w-full items-center gap-2 whitespace-nowrap text-xs text-foreground">
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: task.status?.color || '#71717a' }}
              aria-hidden
            />
            <span className="truncate">{task.status?.name || 'To Do'}</span>
          </span>
        );

      case 'priority':
        return (
          <span
            className={`whitespace-nowrap text-xs ${
              PRIORITY_TONE[PRIORITY_META[task.priority]?.tone || 'quiet']
            } ${PRIORITY_META[task.priority]?.rank >= 3 ? 'font-medium' : ''}`}
          >
            {PRIORITY_META[task.priority]?.label || 'None'}
          </span>
        );

      case 'assignees': {
        const list = task.assignments || [];
        if (list.length === 0) {
          return <span className="text-xs text-muted-foreground">Unassigned</span>;
        }
        return (
          <div className="flex items-center -space-x-1.5">
            {list.slice(0, 3).map((a) => (
              <Avatar
                key={a.userId}
                name={a.user?.displayName || 'User'}
                src={a.user?.avatarUrl || undefined}
                size="sm"
                className="h-6 w-6 ring-1 ring-background"
              />
            ))}
            {list.length > 3 && (
              <span className="ml-2 text-[10px] font-semibold text-muted-foreground">+{list.length - 3}</span>
            )}
          </div>
        );
      }

      case 'department':
        return task.department ? (
          <span className="block max-w-[125px] truncate text-xs text-foreground" title={task.department.name}>
            {task.department.name}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        );

      case 'project':
        return task.project ? (
          <span className="block max-w-[135px] truncate text-xs text-foreground" title={task.project.name}>
            {task.project.name}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">Inbox</span>
        );

      case 'checklists': {
        const items = (task.checklists || []).flatMap((cl) => (cl.items || []).filter((i) => !i.isArchived));
        if (items.length === 0) return <span className="text-xs text-muted-foreground">—</span>;
        const done = items.filter((i) => i.isCompleted).length;
        const pct = Math.round((done / items.length) * 100);
        return (
          <div className="space-y-1">
            <div className="flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-foreground">
              <ListChecks className="h-3 w-3 text-muted-foreground" strokeWidth={1.5} aria-hidden />
              <span>
                {done}/{items.length}
              </span>
            </div>
            <div className="h-1 w-20 overflow-hidden rounded-full bg-surface-active">
              <div className="h-full bg-foreground/60" style={{ width: `${pct}%` }} />
            </div>
          </div>
        );
      }

      case 'dueDate': {
        if (!task.dueDate) return <span className="text-xs text-muted-foreground">—</span>;
        const zone = task.dueTimezone || timezone;
        const state = dueState(task, zone);
        return (
          <span
            className={`whitespace-nowrap text-xs tabular-nums ${DUE_TONE[state]}`}
            title={new Date(task.dueDate).toLocaleString(undefined, { timeZone: zone, dateStyle: 'full', timeStyle: 'short' })}
          >
            {formatDue(task.dueDate, zone)}
            {state === 'overdue' && <span className="sr-only"> (overdue)</span>}
          </span>
        );
      }

      case 'labels': {
        const lbls = task.labels || [];
        if (lbls.length === 0) return <span className="text-xs text-muted-foreground">—</span>;
        return (
          <div className="flex items-center gap-1 flex-wrap">
            {lbls.slice(0, 2).map((l) => {
              const obj = l.label || l;
              return (
                <span
                  key={l.labelId || obj?.id}
                  className="max-w-[85px] truncate rounded-md border border-border px-1.5 py-0.5 text-[11px] text-muted-foreground"
                >
                  {obj?.name}
                </span>
              );
            })}
            {lbls.length > 2 && <span className="text-[10px] text-muted-foreground">+{lbls.length - 2}</span>}
          </div>
        );
      }

      case 'approval':
        return (
          <div className="flex items-center gap-1 flex-wrap">
            {task.approvalStatus && task.approvalStatus !== 'NONE' ? (
              <span className="whitespace-nowrap text-xs text-foreground">{humanize(task.approvalStatus)}</span>
            ) : task.requiresApproval ? (
              <span className="whitespace-nowrap text-xs text-muted-foreground">Needs approval</span>
            ) : null}
            {task.requiresCompletionProof && (
              <span title={task.completionProofSubmittedAt ? 'Proof submitted' : 'Proof required'}>
                <FileCheck2
                  strokeWidth={1.5}
                  className={`h-3.5 w-3.5 ${task.completionProofSubmittedAt ? 'text-success' : 'text-muted-foreground'}`}
                />
              </span>
            )}
            {!task.requiresApproval && (!task.approvalStatus || task.approvalStatus === 'NONE') && !task.requiresCompletionProof && (
              <span className="text-xs text-muted-foreground">—</span>
            )}
          </div>
        );

      case 'updatedAt':
        return (
          <span
            className="whitespace-nowrap text-xs tabular-nums text-muted-foreground"
            title={task.updatedAt ? new Date(task.updatedAt).toLocaleString() : undefined}
          >
            {task.updatedAt ? timeAgo(task.updatedAt) : '—'}
          </span>
        );
    }
  };

  const renderRows = (list: TaskItem[]) =>
    list.map((task) => {
      const checked = selectedTaskIds.includes(task.id);
      return (
        <tr
          key={task.id}
          onClick={() => onSelectTask(task)}
          className={`group cursor-pointer border-b border-border-subtle transition-colors duration-150 last:border-b-0 hover:bg-surface-hover focus-within:bg-surface-hover ${
            checked ? 'bg-primary/[0.06] hover:bg-primary/[0.09]' : ''
          }`}
        >
          <td className="w-10 px-3 py-2" onClick={(e) => e.stopPropagation()}>
            <input
              type="checkbox"
              checked={checked}
              onChange={() => onToggleSelectTask(task.id)}
              className="h-4 w-4 rounded border-border text-primary cursor-pointer"
              aria-label={`Select ${task.taskKey}`}
            />
          </td>
          {orderedVisibleCols.map((col) => (
            <td
              key={col}
              style={{ width: columnWidths[col] || DEFAULT_TABLE_COLUMN_WIDTHS[col] }}
              className="h-14 px-3 py-2 align-middle"
            >
              {renderCell(task, col)}
            </td>
          ))}
          <td className="w-12 px-3 py-2 text-right" onClick={(e) => e.stopPropagation()}>
            <TaskMoreActionsMenu
              task={task}
              workspaceId={workspaceId}
              statuses={statuses}
              onOpenDetails={onSelectTask}
              onOpenEditModal={onOpenEditModal}
              onOpenDuplicateModal={onOpenDuplicateModal}
              onOpenMoveModal={onOpenMoveModal}
              onOpenLogTimeModal={onOpenLogTimeModal}
              onTaskChanged={onTaskChanged}
              onTaskRemoved={onTaskChanged}
              onNotify={onNotify}
            />
          </td>
        </tr>
      );
    });

  return (
    <div className="overflow-visible rounded-xl border border-border bg-surface shadow-card">
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-2 text-xs">
        <span className="tabular-nums text-muted-foreground">
          {tasks.length} shown · drag a header to reorder, its edge to resize
        </span>
        <div className="relative" ref={colMenuRef}>
          <button
            type="button"
            onClick={() => setColMenuOpen((v) => !v)}
            aria-expanded={colMenuOpen}
            aria-haspopup="true"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 font-medium text-foreground transition-colors hover:bg-surface-hover"
          >
            <Columns3 className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.5} />
            Columns
            <span className="font-mono tabular-nums text-muted-foreground">{orderedVisibleCols.length}</span>
          </button>
          {colMenuOpen && (
            <div className="absolute right-0 z-40 mt-1.5 max-h-80 w-56 space-y-0.5 overflow-y-auto rounded-xl border border-border bg-surface-elevated p-1.5 shadow-popover">
              {([...Object.keys(COLUMN_META), ...Array.from(fieldCols.keys())] as TableColumnKey[])
                .filter((col) => !(isPersonalWorkspace && metaOf(col).hideInPersonal))
                .map((col) => {
                  const checked = visibleColumns.includes(col);
                  return (
                    <label
                      key={col}
                      className="flex h-8 cursor-pointer items-center justify-between rounded-lg px-2 hover:bg-surface-hover"
                    >
                      <span className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={col === 'title'}
                          onChange={(e) => {
                            const next = e.target.checked
                              ? [...visibleColumns, col]
                              : visibleColumns.filter((c) => c !== col);
                            onUpdateColumnConfig({ visibleColumns: next });
                          }}
                        />
                        <span className="truncate">{metaOf(col).label}</span>
                      </span>
                    </label>
                  );
                })}
              <div className="pt-1 border-t border-border">
                <button
                  type="button"
                  onClick={() => {
                    onUpdateColumnConfig({
                      visibleColumns: [...DEFAULT_TABLE_COLUMN_ORDER],
                      columnOrder: [...DEFAULT_TABLE_COLUMN_ORDER],
                      columnWidths: { ...DEFAULT_TABLE_COLUMN_WIDTHS },
                    });
                    setColMenuOpen(false);
                  }}
                  className="inline-flex h-8 w-full items-center gap-1.5 rounded-lg px-2 text-left text-xs text-foreground hover:bg-surface-hover"
                >
                  <RotateCcw className="h-3 w-3 text-muted-foreground" strokeWidth={1.5} /> Reset columns
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="relative overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-border bg-surface text-xs font-medium text-muted-foreground">
              <th className="w-10 px-3 py-2.5">
                <input
                  type="checkbox"
                  checked={tasks.length > 0 && selectedTaskIds.length === tasks.length}
                  onChange={onToggleSelectAll}
                  className="h-4 w-4 rounded border-border text-primary cursor-pointer"
                  aria-label="Select all visible tasks"
                />
              </th>
              {orderedVisibleCols.map((col) => {
                const meta = metaOf(col);
                return (
                  <th
                    key={col}
                    draggable
                    onDragStart={() => setDragCol(col)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (!dragCol || dragCol === col) return;
                      const merged = Array.from(new Set<TableColumnKey>([...columnOrder, ...DEFAULT_TABLE_COLUMN_ORDER, ...Array.from(fieldCols.keys())]));
                      const from = merged.indexOf(dragCol);
                      const to = merged.indexOf(col);
                      if (from < 0 || to < 0) return;
                      const nextOrder = [...merged];
                      const [m] = nextOrder.splice(from, 1);
                      nextOrder.splice(to, 0, m);
                      setDragCol(null);
                      onUpdateColumnConfig({ columnOrder: nextOrder });
                    }}
                    style={{
                      width: columnWidths[col] || DEFAULT_TABLE_COLUMN_WIDTHS[col],
                      minWidth: 90,
                    }}
                    className="relative px-3 py-2.5 select-none whitespace-nowrap"
                  >
                    <div className="flex items-center gap-1 pr-2">
                      {meta.sortKey ? (
                        <button
                          type="button"
                          onClick={() => onChangeSort(meta.sortKey!)}
                          aria-sort={sortBy === meta.sortKey ? (sortDirection === 'asc' ? 'ascending' : 'descending') : undefined}
                          className={`inline-flex items-center gap-1 rounded transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                            sortBy === meta.sortKey ? 'text-foreground' : ''
                          }`}
                        >
                          {meta.label}
                          {sortBy === meta.sortKey ? (
                            sortDirection === 'asc' ? (
                              <ArrowUp className="h-3 w-3" strokeWidth={1.75} aria-hidden />
                            ) : (
                              <ArrowDown className="h-3 w-3" strokeWidth={1.75} aria-hidden />
                            )
                          ) : (
                            <ArrowUpDown className="h-3 w-3 opacity-50" strokeWidth={1.5} aria-hidden />
                          )}
                        </button>
                      ) : (
                        <span>{meta.label}</span>
                      )}
                    </div>
                    <span
                      onMouseDown={(e) => startResize(col, e)}
                      className="absolute bottom-1 right-0 top-1 w-1.5 cursor-col-resize rounded hover:bg-border-strong"
                      aria-hidden
                    />
                  </th>
                );
              })}
              <th className="w-12 px-3 py-2.5 text-right">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>

          <tbody>
            {groups && groups.length > 0 ? (
              groups.map((grp) => {
                const isCollapsed = collapsedGroups[grp.key];
                return (
                  <React.Fragment key={grp.key}>
                    <tr className="border-b border-border bg-canvas">
                      <td colSpan={orderedVisibleCols.length + 2} className="px-3 py-2">
                        <button
                          type="button"
                          onClick={() =>
                            setCollapsedGroups((prev) => ({ ...prev, [grp.key]: !prev[grp.key] }))
                          }
                          aria-expanded={!isCollapsed}
                          className="inline-flex items-center gap-2 text-xs font-medium text-foreground"
                        >
                          {isCollapsed ? (
                            <ChevronRight className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
                          ) : (
                            <ChevronDown className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
                          )}
                          <span>{grp.label}</span>
                          <span className="font-mono tabular-nums text-muted-foreground">{grp.count}</span>
                        </button>
                      </td>
                    </tr>
                    {!isCollapsed && renderRows(grp.tasks)}
                  </React.Fragment>
                );
              })
            ) : (
              renderRows(tasks)
            )}
          </tbody>
        </table>
      </div>
      {completionGate.renderGateModals()}
    </div>
  );
}
