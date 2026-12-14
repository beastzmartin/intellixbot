'use client';

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Archive,
  ArchiveRestore,
  Bell,
  Calendar,
  CheckCircle2,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  Eye,
  FileCheck2,
  FolderInput,
  GitBranch,
  ListChecks,
  MoreHorizontal,
  Play,
  Repeat,
  RotateCcw,
  Share2,
  ShieldCheck,
  Star,
  Tag,
  Trash2,
  Users,
} from 'lucide-react';
import { TaskActionCapabilities, TaskItem, TaskStatus, tasksApi } from '@/lib/api/tasks.api';
import { useTaskCompletionAction } from '@/hooks/useTaskCompletionAction';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

export interface TaskMoreActionsMenuProps {
  task: TaskItem;
  workspaceId: string;
  statuses?: TaskStatus[];
  actionCapabilities?: Partial<TaskActionCapabilities> | null;
  triggerClassName?: string;
  align?: 'left' | 'right';
  isFavorite?: boolean;
  onToggleFavorite?: (taskId: string) => void;
  onOpenDetails?: (task: TaskItem) => void;
  onOpenEditModal?: (task: TaskItem) => void;
  onFocusRename?: (task: TaskItem) => void;
  onOpenAssignees?: (task: TaskItem) => void;
  onOpenAddSubtask?: (task: TaskItem) => void;
  onOpenChecklists?: (task: TaskItem) => void;
  onOpenApproval?: (task: TaskItem) => void;
  onOpenProofModal?: (task: TaskItem) => void;
  onOpenDuplicateModal?: (task: TaskItem) => void;
  onOpenMoveModal?: (task: TaskItem) => void;
  onOpenLogTimeModal?: (task: TaskItem) => void;
  onOpenLabels?: (task: TaskItem) => void;
  onTaskChanged?: (updated?: TaskItem | null) => void;
  onTaskRemoved?: (taskId: string) => void;
  onNotify?: (msg: string) => void;
}

export function TaskMoreActionsMenu({
  task,
  statuses = [],
  actionCapabilities,
  triggerClassName,
  align = 'right',
  isFavorite = false,
  onToggleFavorite,
  onOpenDetails,
  onOpenEditModal,
  onFocusRename,
  onOpenAssignees,
  onOpenAddSubtask,
  onOpenChecklists,
  onOpenApproval,
  onOpenProofModal,
  onOpenDuplicateModal,
  onOpenMoveModal,
  onOpenLogTimeModal,
  onOpenLabels,
  onTaskChanged,
  onTaskRemoved,
  onNotify,
}: TaskMoreActionsMenuProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [subMenu, setSubMenu] = useState<'none' | 'status' | 'priority' | 'dueDate'>('none');
  const [quickDue, setQuickDue] = useState(task.dueDate ? String(task.dueDate).slice(0, 10) : '');
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [portalTarget, setPortalTarget] = useState<Element | null>(null);
  const [menuPos, setMenuPos] = useState<{ left: number; top?: number; bottom?: number; maxHeight: number } | null>(null);

  // The dropdown is portalled to <body> with fixed positioning so that
  // overflow-hidden list cards and neighbouring rows cannot clip it. It opens
  // downward by default and flips upward when there is not enough room below.
  const computeMenuPos = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger || typeof window === 'undefined') return;
    const MENU_WIDTH = 240; // matches w-60
    const GAP = 6;
    const EDGE = 8;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rawLeft = align === 'left' ? rect.left : rect.right - MENU_WIDTH;
    const left = Math.min(Math.max(rawLeft, EDGE), Math.max(EDGE, vw - MENU_WIDTH - EDGE));
    const spaceBelow = vh - rect.bottom - GAP - EDGE;
    const spaceAbove = rect.top - GAP - EDGE;
    const openUp = spaceBelow < 260 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(160, openUp ? spaceAbove : spaceBelow);
    setMenuPos(
      openUp
        ? { left, bottom: vh - rect.top + GAP, maxHeight }
        : { left, top: rect.bottom + GAP, maxHeight },
    );
  }, [align]);

  useLayoutEffect(() => {
    if (!open) {
      setMenuPos(null);
      return;
    }
    // Inside an open native modal, nothing outside it can be seen or clicked
    const modals = document.querySelectorAll('dialog:modal');
    setPortalTarget(modals[modals.length - 1] || document.body);
    computeMenuPos();
    window.addEventListener('resize', computeMenuPos);
    window.addEventListener('scroll', computeMenuPos, true);
    return () => {
      window.removeEventListener('resize', computeMenuPos);
      window.removeEventListener('scroll', computeMenuPos, true);
    };
  }, [open, computeMenuPos]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
      setSubMenu('none');
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // This Escape is for the menu; the task drawer or dialog behind it stays open
      e.preventDefault();
      setOpen(false);
      setSubMenu('none');
      triggerRef.current?.focus();
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const notify = (msg: string) => {
    onNotify?.(msg);
  };

  const emitUpdated = (updated?: TaskItem) => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('task:updated', { detail: updated || { id: task.id } }));
    }
    onTaskChanged?.(updated);
  };

  const completionGate = useTaskCompletionAction({
    onCompleted: (updated) => emitUpdated(updated),
    onTaskUpdated: () => emitUpdated(),
    onOpenTaskDetail: (t) => onOpenDetails?.(t),
    onOpenEditTask: (t) => onOpenEditModal?.(t),
    onError: (msg) => notify(msg),
  });

  const runAction = async (fn: () => Promise<any>) => {
    try {
      setBusy(true);
      await fn();
      setOpen(false);
      setSubMenu('none');
    } catch (err: any) {
      const handled = await completionGate.handleStructuredBlockerError(task, err);
      if (handled) {
        setOpen(false);
        setSubMenu('none');
      } else {
        notify(err?.detail || err?.message || 'Task action failed.');
      }
    } finally {
      setBusy(false);
    }
  };

  const { hasPermission } = useWorkspace();
  const isDone = task.status?.category === 'DONE';
  const isArchived = Boolean(task.isArchived);
  const isRecurring = Boolean(task.recurrenceRule || task.isRecurrenceOccurrence || task.recurrenceSeriesId);
  const caps = actionCapabilities ?? task.actionCapabilities ?? null;
  const allowCap = (v: boolean | undefined, fallbackPerm: string) =>
    caps ? Boolean(v) : hasPermission(fallbackPerm);
  const canUpdate = allowCap(caps?.canUpdate, 'task.update');
  const canAssign = allowCap(caps?.canAssign, 'task.assign');
  const canComplete = allowCap(caps?.canComplete, 'task.complete');
  const canReopen = allowCap(caps?.canReopen, 'task.reopen');
  const canArchive = allowCap(caps?.canArchive, 'task.archive');
  const canRestore = allowCap(caps?.canRestore, 'task.restore');
  const canDelete = allowCap(caps?.canDelete, 'task.delete');
  const canDuplicate = allowCap(caps?.canDuplicate, 'task.create');
  const canManageChecklists = allowCap(caps?.canManageChecklists, 'task.update');
  const canSubmitProof = allowCap(caps?.canSubmitProof, 'checklist.submit_proof');
  const canTrackTime = allowCap(caps?.canTrackTime, 'time_tracking.create');
  const canAccessApproval = caps
    ? Boolean(caps?.canSubmitApproval) || Boolean(caps?.canApproveTask)
    : hasPermission('approval.submit') || hasPermission('approval.decide');

  return (
    <div ref={rootRef} className="relative inline-block">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
          setSubMenu('none');
        }}
        className={`${
          triggerClassName ||
          'h-7 w-7 rounded-lg border border-border bg-card flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors'
        }${open ? ' !bg-primary/10 !text-primary-ink' : ''}`}
        aria-label="More task actions"
        title="More actions"
      >
        <MoreHorizontal className="h-3.5 w-3.5" />
      </button>

      {open && menuPos && portalTarget && createPortal(
        <div
          ref={menuRef}
          role="dialog"
          aria-label={`Actions for ${task.title}`}
          onClick={(e) => e.stopPropagation()}
          style={{ left: menuPos.left, top: menuPos.top, bottom: menuPos.bottom, maxHeight: menuPos.maxHeight }}
          className="animate-menu-in fixed z-[70] w-60 overflow-y-auto overscroll-contain rounded-xl border border-border bg-card p-1.5 text-xs shadow-[0_1px_2px_rgba(0,0,0,0.06),0_8px_24px_-6px_rgba(0,0,0,0.16),0_24px_48px_-12px_rgba(0,0,0,0.22)]"
        >
          {/* 1. Open Details */}
          {onOpenDetails && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenDetails(task);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-foreground hover:bg-muted font-medium"
            >
              <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" /> Open Details
            </button>
          )}

          {/* 2. Edit Task (Full Modal) */}
          {onOpenEditModal && canUpdate && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenEditModal(task);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-foreground hover:bg-muted font-medium"
            >
              <Edit3 className="h-3.5 w-3.5 text-muted-foreground" /> Edit Task Properties
            </button>
          )}
          {(onOpenDetails || (onOpenEditModal && canUpdate)) && <div className="my-1 border-t border-border" />}

          {/* 3. Rename Task */}
          {canUpdate && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (onFocusRename) {
                setOpen(false);
                onFocusRename(task);
                return;
              }
              const nextTitle = window.prompt('Rename task:', task.title);
              if (!nextTitle || !nextTitle.trim() || nextTitle.trim() === task.title) return;
              runAction(async () => {
                const updated = await tasksApi.updateTask(task.id, {
                  title: nextTitle.trim(),
                  expectedVersion: task.version,
                });
                emitUpdated(updated);
              });
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-foreground hover:bg-muted"
          >
            <Edit3 className="h-3.5 w-3.5 text-muted-foreground" /> Quick Rename
          </button>
          )}

          <div className="my-1 border-t border-border" />

          {/* 4. Change Status */}
          {canUpdate && (
          <button
            type="button"
            onClick={() => setSubMenu((m) => (m === 'status' ? 'none' : 'status'))}
            className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-foreground hover:bg-muted"
          >
            <span className="flex items-center gap-2">
              <CheckCircle2 className="h-3.5 w-3.5 text-muted-foreground" /> Change Status
            </span>
            <span className="text-[10px] text-muted-foreground">{task.status?.name}</span>
          </button>
          )}
          {canUpdate && subMenu === 'status' && statuses.length > 0 && (
            <div className="ml-4 my-1 pl-2 border-l border-border space-y-0.5">
              {statuses
                .filter((st) => st.category !== 'DONE' || canComplete)
                .map((st) => (
                <button
                  key={st.id}
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    runAction(async () => {
                      const updated = await tasksApi.updateTask(task.id, {
                        statusId: st.id,
                        expectedVersion: task.version,
                      });
                      emitUpdated(updated);
                    })
                  }
                  className={`flex w-full items-center gap-2 rounded px-2 py-1 text-[11px] hover:bg-muted ${
                    task.status?.id === st.id ? 'font-bold text-primary' : 'text-foreground'
                  }`}
                >
                  <span className="w-2 h-2 rounded-full" style={{ backgroundColor: st.color || '#64748b' }} />
                  {st.name}
                </button>
              ))}
            </div>
          )}

          {/* 5. Change Priority */}
          {canUpdate && (
          <button
            type="button"
            onClick={() => setSubMenu((m) => (m === 'priority' ? 'none' : 'priority'))}
            className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-foreground hover:bg-muted"
          >
            <span className="flex items-center gap-2">
              <Bell className="h-3.5 w-3.5 text-muted-foreground" /> Change Priority
            </span>
            <span className="text-[10px] text-muted-foreground">{task.priority}</span>
          </button>
          )}
          {canUpdate && subMenu === 'priority' && (
            <div className="ml-4 my-1 pl-2 border-l border-border space-y-0.5">
              {(['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    runAction(async () => {
                      const updated = await tasksApi.updateTask(task.id, {
                        priority: p,
                        expectedVersion: task.version,
                      });
                      emitUpdated(updated);
                    })
                  }
                  className={`flex w-full items-center justify-between rounded px-2 py-1 text-[11px] hover:bg-muted ${
                    task.priority === p ? 'font-bold text-primary' : 'text-foreground'
                  }`}
                >
                  <span>{p}</span>
                </button>
              ))}
            </div>
          )}

          {/* 6. Change Due Date */}
          {canUpdate && (
          <button
            type="button"
            onClick={() => setSubMenu((m) => (m === 'dueDate' ? 'none' : 'dueDate'))}
            className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-foreground hover:bg-muted"
          >
            <span className="flex items-center gap-2">
              <Calendar className="h-3.5 w-3.5 text-muted-foreground" /> Set Due Date
            </span>
            <span className="text-[10px] text-muted-foreground">
              {task.dueDate ? new Date(task.dueDate).toLocaleDateString() : 'None'}
            </span>
          </button>
          )}
          {canUpdate && subMenu === 'dueDate' && (
            <div className="p-2 mx-1 my-1 rounded-lg border border-border bg-muted/40 space-y-1.5">
              <input
                type="date"
                value={quickDue}
                onChange={(e) => setQuickDue(e.target.value)}
                className="w-full h-7 px-2 rounded border border-border bg-background text-[11px]"
              />
              <div className="flex gap-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    runAction(async () => {
                      const updated = await tasksApi.updateTask(task.id, {
                        dueDate: quickDue || null,
                        expectedVersion: task.version,
                      });
                      emitUpdated(updated);
                    })
                  }
                  className="flex-1 h-6 rounded bg-primary text-primary-foreground text-[11px] font-semibold"
                >
                  Save
                </button>
                {task.dueDate && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      runAction(async () => {
                        const updated = await tasksApi.updateTask(task.id, {
                          dueDate: null,
                          expectedVersion: task.version,
                        });
                        emitUpdated(updated);
                      })
                    }
                    className="h-6 px-2 rounded border border-border bg-background text-[11px]"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
          )}

          {/* 7. Assign / Reassign */}
          {onOpenAssignees && canAssign && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenAssignees(task);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-foreground hover:bg-muted"
            >
              <Users className="h-3.5 w-3.5 text-muted-foreground" /> Assign / Reassign Members
            </button>
          )}

          {/* 8. Add Subtask */}
          {onOpenAddSubtask && canDuplicate && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenAddSubtask(task);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-foreground hover:bg-muted"
            >
              <GitBranch className="h-3.5 w-3.5 text-muted-foreground" /> Add Subtask
            </button>
          )}

          {/* 9. Manage Checklists */}
          {onOpenChecklists && canManageChecklists && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenChecklists(task);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-foreground hover:bg-muted"
            >
              <ListChecks className="h-3.5 w-3.5 text-muted-foreground" /> Manage Checklists
            </button>
          )}

          <div className="my-1 border-t border-border" />

          {/* 10. Mark Complete / Reopen */}
          {(isDone ? canReopen : canComplete) && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setOpen(false);
              setSubMenu('none');
              if (isDone) {
                void completionGate.attemptReopen(task);
              } else {
                void completionGate.attemptComplete(task);
              }
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-foreground hover:bg-muted font-medium"
          >
            {isDone ? (
              <>
                <RotateCcw className="h-3.5 w-3.5 text-amber-500" /> Reopen Task
              </>
            ) : (
              <>
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" /> Mark Complete
              </>
            )}
          </button>
          )}

          {/* 11. Request / Review Approval */}
          {onOpenApproval && canAccessApproval && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenApproval(task);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-foreground hover:bg-muted"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-muted-foreground" /> Approval &amp; Sign-off
            </button>
          )}

          {/* 12. Submit Completion Proof */}
          {onOpenProofModal && canSubmitProof && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenProofModal(task);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-foreground hover:bg-muted"
            >
              <FileCheck2 className="h-3.5 w-3.5 text-muted-foreground" /> Submit Completion Proof
            </button>
          )}

          {/* 13. Duplicate */}
          {canDuplicate && (
          <button
            type="button"
            onClick={() => {
              if (onOpenDuplicateModal) {
                setOpen(false);
                onOpenDuplicateModal(task);
              } else {
                runAction(async () => {
                  const copy = await tasksApi.duplicateTask(task.id, { idempotencyKey: crypto.randomUUID() });
                  emitUpdated(copy);
                  notify(`Duplicated task as ${copy.taskKey || 'copy'}.${copy.approvalHold ? ' It is waiting for approval.' : ''}`);
                });
              }
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-foreground hover:bg-muted"
          >
            <Copy className="h-3.5 w-3.5 text-muted-foreground" /> Duplicate Task
          </button>
          )}

          {/* 14. Move */}
          {onOpenMoveModal && canUpdate && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenMoveModal(task);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-foreground hover:bg-muted"
            >
              <FolderInput className="h-3.5 w-3.5 text-muted-foreground" /> Move to Project / List
            </button>
          )}

          {/* 15. Toggle Until Done */}
          {canUpdate && (
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              runAction(async () => {
                const updated = await tasksApi.updateTask(task.id, {
                  untilDone: !task.untilDone,
                  expectedVersion: task.version,
                });
                emitUpdated(updated);
              })
            }
            className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-foreground hover:bg-muted"
          >
            <span className="flex items-center gap-2">
              <Repeat className="h-3.5 w-3.5 text-muted-foreground" /> Until Done
            </span>
            <span className="text-[10px] text-primary">{task.untilDone ? 'On' : 'Off'}</span>
          </button>
          )}

          {/* 16. Favorite / Pin */}
          {onToggleFavorite && (
            <button
              type="button"
              onClick={() => {
                onToggleFavorite(task.id);
                setOpen(false);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-foreground hover:bg-muted"
            >
              <Star className={`h-3.5 w-3.5 ${isFavorite ? 'text-amber-500 fill-amber-500' : 'text-muted-foreground'}`} />
              {isFavorite ? 'Remove Favorite' : 'Favorite / Pin'}
            </button>
          )}

          {/* 17. Watch / Follow Task */}
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              runAction(async () => {
                await tasksApi.addWatcher(task.id);
                emitUpdated();
                notify('Updated task watcher state.');
              })
            }
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-foreground hover:bg-muted"
          >
            <Eye className="h-3.5 w-3.5 text-muted-foreground" /> Watch Task
          </button>

          {/* 18. Next Recurring Occurrence */}
          {isRecurring && canDuplicate && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                runAction(async () => {
                  const next = await tasksApi.generateNextRecurrenceOccurrence(task.id);
                  emitUpdated(next);
                  notify(`Generated next occurrence ${next.taskKey || ''}`);
                })
              }
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-foreground hover:bg-muted"
            >
              <Repeat className="h-3.5 w-3.5 text-muted-foreground" /> Generate Next Occurrence
            </button>
          )}

          {/* 19. Start Timer / Log Time */}
          {canTrackTime && (
          <button
            type="button"
            onClick={() => {
              if (onOpenLogTimeModal) {
                setOpen(false);
                onOpenLogTimeModal(task);
              } else {
                runAction(async () => {
                  await tasksApi.startTimer(task.id);
                  notify('Timer started on task.');
                });
              }
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-foreground hover:bg-muted"
          >
            {onOpenLogTimeModal ? (
              <Clock className="h-3.5 w-3.5 text-muted-foreground" />
            ) : (
              <Play className="h-3.5 w-3.5 text-muted-foreground" />
            )}
            {onOpenLogTimeModal ? 'Log Time Entry' : 'Start Timer'}
          </button>
          )}

          {/* 20. Manage Labels */}
          {onOpenLabels && canUpdate && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenLabels(task);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-foreground hover:bg-muted"
            >
              <Tag className="h-3.5 w-3.5 text-muted-foreground" /> Manage Labels
            </button>
          )}

          {/* 21. Copy Link */}
          <button
            type="button"
            onClick={() => {
              if (typeof window !== 'undefined' && navigator.clipboard) {
                navigator.clipboard.writeText(`${window.location.origin}/tasks/${task.id}`).catch(() => null);
                notify('Task link copied to clipboard.');
              }
              setOpen(false);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-foreground hover:bg-muted"
          >
            <Share2 className="h-3.5 w-3.5 text-muted-foreground" /> Copy Task Link
          </button>

          {(canArchive || canRestore || canDelete) && <div className="my-1 border-t border-border" />}

          {/* 22. Archive / Restore */}
          {(isArchived ? canRestore : canArchive) && (
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              runAction(async () => {
                if (isArchived) {
                  await tasksApi.restoreTask(task.id);
                  emitUpdated();
                  notify('Task restored from archive.');
                } else {
                  await tasksApi.archiveTask(task.id);
                  emitUpdated();
                  onTaskRemoved?.(task.id);
                  notify('Task archived.');
                }
              })
            }
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-foreground hover:bg-muted"
          >
            {isArchived ? (
              <>
                <ArchiveRestore className="h-3.5 w-3.5 text-muted-foreground" /> Restore from Archive
              </>
            ) : (
              <>
                <Archive className="h-3.5 w-3.5 text-muted-foreground" /> Archive Task
              </>
            )}
          </button>
          )}

          {/* 23. Move to Trash */}
          {canDelete && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (!window.confirm('Move this task to trash?')) return;
              runAction(async () => {
                await tasksApi.moveToTrash(task.id);
                emitUpdated();
                onTaskRemoved?.(task.id);
                notify('Task moved to trash.');
              });
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-destructive/80 hover:bg-destructive/10 hover:text-destructive font-medium"
          >
            <Trash2 className="h-3.5 w-3.5" /> Move to Trash
          </button>
          )}
        </div>,
        portalTarget,
      )}
      {completionGate.renderGateModals()}
    </div>
  );
}
