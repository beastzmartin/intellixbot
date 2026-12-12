'use client';

import React, { useState } from 'react';
import { Calendar, CheckCircle2, Circle, ListChecks, Plus } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Avatar } from '@/components/ui/Avatar';
import { TaskItem, TaskStatus, tasksApi } from '@/lib/api/tasks.api';
import { useTaskCompletionAction } from '@/hooks/useTaskCompletionAction';
import type { CustomFieldDefinition, FieldMember } from '@/lib/api/custom-fields.api';
import { isEmptyValue } from '@/lib/tasks/custom-fields';
import { FieldValue } from './fields/FieldValue';
import { TaskMoreActionsMenu } from './TaskMoreActionsMenu';

interface TaskKanbanViewProps {
  customFields?: CustomFieldDefinition[];
  members?: FieldMember[];
  timezone?: string;
  tasks: TaskItem[];
  statuses: TaskStatus[];
  workspaceId: string;
  groupByPriority?: boolean;
  /** Tasks per status column on the server, when each column was loaded on its own (first 50 shown). */
  columnTotals?: Record<string, number>;
  onSelectTask: (task: TaskItem) => void;
  onQuickCreateInColumn?: (patch: { statusId?: string; priority?: string }) => void;
  onOpenEditModal: (task: TaskItem) => void;
  onOpenDuplicateModal: (task: TaskItem) => void;
  onOpenMoveModal: (task: TaskItem) => void;
  onOpenLogTimeModal: (task: TaskItem) => void;
  onTaskChanged: () => void;
  onNotify: (msg: string) => void;
}

const PRIORITY_COLUMNS = [
  { id: 'URGENT', name: 'Urgent', color: '#e11d48' },
  { id: 'HIGH', name: 'High', color: '#f59e0b' },
  { id: 'MEDIUM', name: 'Medium', color: '#3b82f6' },
  { id: 'LOW', name: 'Low', color: '#64748b' },
  { id: 'NONE', name: 'No Priority', color: '#94a3b8' },
];

export function TaskKanbanView({
  customFields = [],
  members = [],
  timezone = 'UTC',
  tasks,
  statuses,
  workspaceId,
  groupByPriority = false,
  columnTotals,
  onSelectTask,
  onQuickCreateInColumn,
  onOpenEditModal,
  onOpenDuplicateModal,
  onOpenMoveModal,
  onOpenLogTimeModal,
  onTaskChanged,
  onNotify,
}: TaskKanbanViewProps) {
  const [draggingTask, setDraggingTask] = useState<TaskItem | null>(null);
  const [dragOverCol, setDragOverCol] = useState<string | null>(null);

  const completionGate = useTaskCompletionAction({
    onCompleted: () => onTaskChanged(),
    onTaskUpdated: () => onTaskChanged(),
    onOpenTaskDetail: (task) => onSelectTask(task),
    onOpenEditTask: (task) => onOpenEditModal(task),
    onError: (msg) => onNotify(msg),
  });

  const columns = groupByPriority
    ? PRIORITY_COLUMNS.map((c) => ({
        key: c.id,
        title: c.name,
        color: c.color,
        items: tasks.filter((t) => (t.priority || 'NONE') === c.id),
      }))
    : statuses.map((s) => ({
        key: s.id,
        title: s.name,
        color: s.color || '#64748b',
        items: tasks.filter((t) => (t.statusId || t.status?.id) === s.id),
      }));

  const handleDropOnColumn = async (colKey: string) => {
    setDragOverCol(null);
    if (!draggingTask) return;
    const task = draggingTask;
    setDraggingTask(null);

    try {
      if (groupByPriority) {
        if (task.priority === colKey) return;
        await tasksApi.updateTask(task.id, { priority: colKey as any, expectedVersion: task.version });
      } else {
        if ((task.statusId || task.status?.id) === colKey) return;
        await tasksApi.updateTask(task.id, { statusId: colKey, expectedVersion: task.version });
      }
      onTaskChanged();
    } catch (err: any) {
      const handled = draggingTask
        ? await completionGate.handleStructuredBlockerError(draggingTask, err)
        : false;
      if (!handled) {
        onNotify(err?.detail || err?.message || 'Could not move task due to active task rules or permissions.');
      }
    }
  };

  return (
    <div className="flex gap-4 overflow-x-auto pb-4">
      {columns.map((col) => {
        const isOver = dragOverCol === col.key;
        return (
          <div
            key={col.key}
            onDragOver={(e) => {
              e.preventDefault();
              if (!isOver) setDragOverCol(col.key);
            }}
            onDragLeave={() => setDragOverCol(null)}
            onDrop={() => handleDropOnColumn(col.key)}
            className={`w-[300px] shrink-0 rounded-2xl border p-3 flex flex-col max-h-[72vh] transition-colors ${
              isOver ? 'border-primary bg-primary/5' : 'border-border bg-muted/30'
            }`}
          >
            <div className="flex items-center justify-between gap-2 pb-2.5 mb-2 border-b border-border/70">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: col.color }} />
                <span className="text-xs font-bold text-foreground truncate">{col.title}</span>
                <Badge variant="outline" className="text-[10px] tabular-nums">
                  {columnTotals?.[col.key] ?? col.items.length}
                </Badge>
              </div>
              {onQuickCreateInColumn && (
                <button
                  type="button"
                  onClick={() =>
                    onQuickCreateInColumn(groupByPriority ? { priority: col.key } : { statusId: col.key })
                  }
                  className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-primary"
                  title="Add task to column"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="space-y-2.5 overflow-y-auto flex-1 pr-0.5">
              {col.items.length === 0 ? (
                <div className="py-8 text-center text-[11px] text-muted-foreground border border-dashed border-border/70 rounded-xl">
                  Drop tasks here
                </div>
              ) : (
                col.items.map((task) => {
                  const isDone = task.status?.category === 'DONE';
                  const items = (task.checklists || []).flatMap((cl) =>
                    (cl.items || []).filter((i) => !i.isArchived),
                  );
                  const doneCount = items.filter((i) => i.isCompleted).length;
                  const isOverdue =
                    Boolean(task.dueDate) &&
                    !isDone &&
                    new Date(task.dueDate!).getTime() < Date.now();

                  return (
                    <div
                      key={task.id}
                      draggable
                      onDragStart={() => setDraggingTask(task)}
                      onClick={() => onSelectTask(task)}
                      className="rounded-xl border border-border bg-card p-3 space-y-2 hover:border-primary/40 cursor-pointer shadow-xs transition-all"
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-mono text-[10px] font-bold text-muted-foreground">
                            {task.taskKey}
                          </span>
                          <Badge variant="outline" className="text-[9px] px-1.5 h-4">
                            {task.priority}
                          </Badge>
                        </div>
                        <div onClick={(e) => e.stopPropagation()}>
                          <TaskMoreActionsMenu
                            task={task}
                            workspaceId={workspaceId}
                            statuses={statuses}
                            triggerClassName="p-1 rounded hover:bg-muted text-muted-foreground"
                            onOpenDetails={onSelectTask}
                            onOpenEditModal={onOpenEditModal}
                            onOpenDuplicateModal={onOpenDuplicateModal}
                            onOpenMoveModal={onOpenMoveModal}
                            onOpenLogTimeModal={onOpenLogTimeModal}
                            onTaskChanged={onTaskChanged}
                            onTaskRemoved={onTaskChanged}
                            onNotify={onNotify}
                          />
                        </div>
                      </div>

                      <div className="flex items-start gap-2">
                        <button
                          type="button"
                          onClick={async (e) => {
                            e.stopPropagation();
                            if (isDone) {
                              await completionGate.attemptReopen(task);
                            } else {
                              await completionGate.attemptComplete(task);
                            }
                          }}
                          className="mt-0.5 text-muted-foreground hover:text-primary shrink-0"
                        >
                          {isDone ? (
                            <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                          ) : (
                            <Circle className="h-4 w-4" />
                          )}
                        </button>
                        <p className={`text-xs font-semibold leading-snug line-clamp-2 ${isDone ? 'line-through text-muted-foreground' : 'text-foreground'}`}>
                          {task.title}
                        </p>
                      </div>

                      {customFields
                        .filter((f) => f.showInTaskCard)
                        .map((f) => ({ f, v: task.customValues?.find((x) => x.customFieldId === f.id)?.value }))
                        .filter(({ f, v }) => !isEmptyValue(f.fieldType, v))
                        .map(({ f, v }) => (
                          <div key={f.id} className="flex items-center gap-1.5 text-[11px]">
                            <span className="shrink-0 text-muted-foreground">{f.name}</span>
                            <span className="min-w-0 flex-1 text-foreground">
                              <FieldValue field={f} value={v} members={members} timezone={timezone} compact />
                            </span>
                          </div>
                        ))}

                      <div className="flex items-center justify-between gap-2 pt-1 text-[10px] text-muted-foreground">
                        <div className="flex items-center gap-2 flex-wrap">
                          {task.project && (
                            <span className="truncate max-w-[100px] font-medium">{task.project.name}</span>
                          )}
                          {items.length > 0 && (
                            <span className="inline-flex items-center gap-0.5 font-mono">
                              <ListChecks className="h-3 w-3" /> {doneCount}/{items.length}
                            </span>
                          )}
                          {task.dueDate && (
                            <span className={`inline-flex items-center gap-0.5 ${isOverdue ? 'text-rose-500 font-semibold' : ''}`}>
                              <Calendar className="h-3 w-3" /> {new Date(task.dueDate).toLocaleDateString()}
                            </span>
                          )}
                        </div>
                        <div className="flex -space-x-1">
                          {(task.assignments || []).slice(0, 3).map((a) => (
                            <Avatar
                              key={a.userId}
                              name={a.user?.displayName || 'User'}
                              src={a.user?.avatarUrl || undefined}
                              size="sm"
                              className="h-5 w-5 ring-1 ring-card"
                            />
                          ))}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
            {columnTotals && (columnTotals[col.key] ?? 0) > col.items.length && (
              <p className="mt-2 border-t border-border/70 pt-2 text-[11px] text-muted-foreground">
                Showing {col.items.length} of {columnTotals[col.key]}. Use the list or a filter to see the rest.
              </p>
            )}
          </div>
        );
      })}
      {completionGate.renderGateModals()}
    </div>
  );
}
