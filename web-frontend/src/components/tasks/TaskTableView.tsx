'use client';

import React, { useMemo, useRef, useState } from 'react';
import {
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
import { Badge } from '@/components/ui/Badge';
import { Avatar } from '@/components/ui/Avatar';
import { TaskItem, TaskStatus, tasksApi } from '@/lib/api/tasks.api';
import { useTaskCompletionAction } from '@/hooks/useTaskCompletionAction';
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
  | 'updatedAt';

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

export const DEFAULT_TABLE_COLUMN_WIDTHS: Record<TableColumnKey, number> = {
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

const COLUMN_META: Record<TableColumnKey, { label: string; sortKey?: string; hideInPersonal?: boolean }> = {
  title: { label: 'Task', sortKey: 'ALPHABETICAL' },
  status: { label: 'Status' },
  priority: { label: 'Priority', sortKey: 'PRIORITY' },
  assignees: { label: 'Assignees' },
  department: { label: 'Department', hideInPersonal: true },
  project: { label: 'Project' },
  checklists: { label: 'Checklists' },
  dueDate: { label: 'Due Date', sortKey: 'DUE_DATE' },
  labels: { label: 'Labels' },
  approval: { label: 'Approval & Proof' },
  updatedAt: { label: 'Updated', sortKey: 'RECENTLY_UPDATED' },
};

interface TaskTableViewProps {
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
  onChangeSort: (sortKey: string) => void;
  onSelectTask: (task: TaskItem) => void;
  onOpenEditModal: (task: TaskItem) => void;
  onOpenDuplicateModal: (task: TaskItem) => void;
  onOpenMoveModal: (task: TaskItem) => void;
  onOpenLogTimeModal: (task: TaskItem) => void;
  onTaskChanged: () => void;
  onNotify: (msg: string) => void;
}

const PRIORITY_BADGE_MAP: Record<string, string> = {
  URGENT: 'border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400',
  HIGH: 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400',
  MEDIUM: 'border-blue-500/40 bg-blue-500/10 text-blue-600 dark:text-blue-400',
  LOW: 'border-slate-400/40 bg-slate-500/10 text-slate-600 dark:text-slate-300',
  NONE: 'border-border bg-muted text-muted-foreground',
};

export function TaskTableView({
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

  const orderedVisibleCols = useMemo(() => {
    const allowedSet = new Set(visibleColumns);
    const mergedOrder = Array.from(new Set([...columnOrder, ...DEFAULT_TABLE_COLUMN_ORDER]));
    return mergedOrder.filter(
      (col) => allowedSet.has(col) && !(isPersonalWorkspace && COLUMN_META[col]?.hideInPersonal),
    );
  }, [visibleColumns, columnOrder, isPersonalWorkspace]);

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

    switch (col) {
      case 'title': {
        const subCount = task._count?.subtasks ?? task.subtasks?.length ?? 0;
        const commentCount = task._count?.comments ?? 0;
        const isRepeating = Boolean(task.recurrenceRule || task.isRecurrenceOccurrence || task.recurrenceSeriesId);
        return (
          <div className="flex items-start gap-2.5 min-w-0">
            <button
              type="button"
              onClick={(e) => handleToggleComplete(e, task)}
              className="mt-0.5 text-muted-foreground hover:text-primary shrink-0"
              title={isDone ? 'Reopen task' : 'Mark complete'}
            >
              {isDone ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
              ) : (
                <Circle className="h-4 w-4" />
              )}
            </button>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="font-mono text-[10px] font-semibold text-muted-foreground shrink-0">
                  {task.taskKey}
                </span>
                <span className={`font-semibold text-xs truncate ${isDone ? 'line-through text-muted-foreground' : 'text-foreground'}`}>
                  {task.title}
                </span>
              </div>
              <div className="flex items-center gap-2 mt-0.5 text-[10px] text-muted-foreground flex-wrap">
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
                  <span className="inline-flex items-center gap-0.5 text-primary">
                    <Repeat className="h-3 w-3" /> Repeat
                  </span>
                )}
                {task.untilDone && (
                  <Badge variant="outline" className="text-[9px] h-4 px-1">
                    Until Done
                  </Badge>
                )}
                {task.requiresLocationVerification && (
                  <MapPin className="h-3 w-3 text-amber-500" />
                )}
              </div>
            </div>
          </div>
        );
      }

      case 'status':
        return (
          <Badge
            variant="outline"
            className="text-[11px] font-medium gap-1.5"
            style={{ borderColor: task.status?.color ? `${task.status.color}66` : undefined }}
          >
            <span
              className="w-1.5 h-1.5 rounded-full shrink-0"
              style={{ backgroundColor: task.status?.color || '#64748b' }}
            />
            {task.status?.name || 'To Do'}
          </Badge>
        );

      case 'priority':
        return (
          <span
            className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-semibold ${
              PRIORITY_BADGE_MAP[task.priority] || PRIORITY_BADGE_MAP.NONE
            }`}
          >
            {task.priority}
          </span>
        );

      case 'assignees': {
        const list = task.assignments || [];
        if (list.length === 0) {
          return <span className="text-[11px] text-muted-foreground italic">Unassigned</span>;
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
          <Badge variant="outline" className="text-[10px] truncate max-w-[125px]">
            {task.department.code || task.department.name}
          </Badge>
        ) : (
          <span className="text-[11px] text-muted-foreground">—</span>
        );

      case 'project':
        return task.project ? (
          <span className="text-[11px] font-medium text-foreground truncate block max-w-[135px]">
            {task.project.name}
          </span>
        ) : (
          <span className="text-[11px] text-muted-foreground">Inbox</span>
        );

      case 'checklists': {
        const items = (task.checklists || []).flatMap((cl) => (cl.items || []).filter((i) => !i.isArchived));
        if (items.length === 0) return <span className="text-[11px] text-muted-foreground">—</span>;
        const done = items.filter((i) => i.isCompleted).length;
        const pct = Math.round((done / items.length) * 100);
        return (
          <div className="space-y-1">
            <div className="flex items-center gap-1 text-[10px] font-mono text-foreground">
              <ListChecks className="h-3 w-3 text-primary" />
              <span>
                {done}/{items.length}
              </span>
            </div>
            <div className="w-20 h-1 rounded-full bg-muted overflow-hidden">
              <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
            </div>
          </div>
        );
      }

      case 'dueDate':
        if (!task.dueDate) return <span className="text-[11px] text-muted-foreground">—</span>;
        return (
          <span className={`text-[11px] font-medium ${isOverdue ? 'text-rose-600 dark:text-rose-400 font-semibold' : 'text-foreground'}`}>
            {new Date(task.dueDate).toLocaleDateString()}
          </span>
        );

      case 'labels': {
        const lbls = task.labels || [];
        if (lbls.length === 0) return <span className="text-[11px] text-muted-foreground">—</span>;
        return (
          <div className="flex items-center gap-1 flex-wrap">
            {lbls.slice(0, 2).map((l) => {
              const obj = l.label || l;
              return (
                <span
                  key={l.labelId || obj?.id}
                  className="px-1.5 py-0.5 rounded-full text-[10px] border border-border bg-muted truncate max-w-[85px]"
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
              <Badge variant="outline" className="text-[10px]">
                {task.approvalStatus}
              </Badge>
            ) : task.requiresApproval ? (
              <Badge variant="outline" className="text-[10px]">
                Req Approval
              </Badge>
            ) : null}
            {task.requiresCompletionProof && (
              <span title={task.completionProofSubmittedAt ? 'Proof submitted' : 'Proof required'}>
                <FileCheck2
                  className={`h-3.5 w-3.5 ${task.completionProofSubmittedAt ? 'text-emerald-500' : 'text-amber-500'}`}
                />
              </span>
            )}
            {!task.requiresApproval && (!task.approvalStatus || task.approvalStatus === 'NONE') && !task.requiresCompletionProof && (
              <span className="text-[11px] text-muted-foreground">—</span>
            )}
          </div>
        );

      case 'updatedAt':
        return (
          <span className="text-[11px] text-muted-foreground">
            {task.updatedAt ? new Date(task.updatedAt).toLocaleDateString() : '—'}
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
          className={`border-b border-border/60 hover:bg-muted/40 cursor-pointer transition-colors ${
            checked ? 'bg-primary/5' : ''
          }`}
        >
          <td className="px-3 py-2.5 w-10" onClick={(e) => e.stopPropagation()}>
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
              className="px-3 py-2.5 align-middle"
            >
              {renderCell(task, col)}
            </td>
          ))}
          <td className="px-3 py-2.5 w-12 text-right" onClick={(e) => e.stopPropagation()}>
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
    <div className="rounded-2xl border border-border bg-card overflow-visible shadow-xs">
      {/* Table Column Configuration Strip */}
      <div className="flex items-center justify-between px-4 py-2 border-b border-border bg-muted/20 text-xs">
        <span className="text-muted-foreground font-medium">
          Drag headers to reorder columns • Drag header edges to resize
        </span>
        <div className="relative">
          <button
            type="button"
            onClick={() => setColMenuOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-border bg-background hover:bg-muted font-medium"
          >
            <Columns3 className="h-3.5 w-3.5 text-primary" />
            Columns ({orderedVisibleCols.length})
          </button>
          {colMenuOpen && (
            <div className="absolute right-0 mt-1.5 w-56 rounded-xl border border-border bg-card p-2 shadow-xl z-40 space-y-1">
              {(Object.keys(COLUMN_META) as TableColumnKey[])
                .filter((col) => !(isPersonalWorkspace && COLUMN_META[col].hideInPersonal))
                .map((col) => {
                  const checked = visibleColumns.includes(col);
                  return (
                    <label
                      key={col}
                      className="flex items-center justify-between px-2 py-1 rounded hover:bg-muted cursor-pointer"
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
                        {COLUMN_META[col].label}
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
                  className="w-full text-left px-2 py-1 rounded text-[11px] text-primary hover:bg-muted inline-flex items-center gap-1"
                >
                  <RotateCcw className="h-3 w-3" /> Reset Default Columns
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-border bg-muted/40 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              <th className="px-3 py-2.5 w-10">
                <input
                  type="checkbox"
                  checked={tasks.length > 0 && selectedTaskIds.length === tasks.length}
                  onChange={onToggleSelectAll}
                  className="h-4 w-4 rounded border-border text-primary cursor-pointer"
                  aria-label="Select all visible tasks"
                />
              </th>
              {orderedVisibleCols.map((col) => {
                const meta = COLUMN_META[col];
                return (
                  <th
                    key={col}
                    draggable
                    onDragStart={() => setDragCol(col)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (!dragCol || dragCol === col) return;
                      const merged = Array.from(new Set([...columnOrder, ...DEFAULT_TABLE_COLUMN_ORDER]));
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
                          className={`inline-flex items-center gap-1 hover:text-foreground ${
                            sortBy === meta.sortKey ? 'text-primary' : ''
                          }`}
                        >
                          {meta.label}
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      ) : (
                        <span>{meta.label}</span>
                      )}
                    </div>
                    <span
                      onMouseDown={(e) => startResize(col, e)}
                      className="absolute right-0 top-1 bottom-1 w-1.5 cursor-col-resize hover:bg-primary/40 rounded"
                    />
                  </th>
                );
              })}
              <th className="px-3 py-2.5 w-12 text-right">Actions</th>
            </tr>
          </thead>

          <tbody>
            {groups && groups.length > 0 ? (
              groups.map((grp) => {
                const isCollapsed = collapsedGroups[grp.key];
                return (
                  <React.Fragment key={grp.key}>
                    <tr className="bg-muted/30 border-b border-border">
                      <td colSpan={orderedVisibleCols.length + 2} className="px-3 py-2">
                        <button
                          type="button"
                          onClick={() =>
                            setCollapsedGroups((prev) => ({ ...prev, [grp.key]: !prev[grp.key] }))
                          }
                          className="inline-flex items-center gap-2 text-xs font-bold text-foreground"
                        >
                          {isCollapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                          <span>{grp.label}</span>
                          <Badge variant="outline" className="text-[10px]">
                            {grp.count}
                          </Badge>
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
