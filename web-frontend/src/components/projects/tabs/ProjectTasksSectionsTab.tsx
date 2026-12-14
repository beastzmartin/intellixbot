'use client';

import { fieldIssues } from '@/lib/api/custom-fields.api';
import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Plus,
  GripVertical,
  Edit2,
  Trash2,
  CheckCircle2,
  Circle,
  Palette,
  Archive,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Avatar } from '@/components/ui/Avatar';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { projectsApi, ProjectTaskGroup } from '@/lib/api/projects.api';
import { tasksApi, TaskItem } from '@/lib/api/tasks.api';

interface ProjectTasksSectionsTabProps {
  projectId: string;
  groups: ProjectTaskGroup[];
  tasks: TaskItem[];
  selectedTaskIds: string[];
  onToggleSelectTask: (taskId: string) => void;
  onSelectTask: (taskId: string) => void;
  onToggleComplete: (task: TaskItem) => void;
  onOpenNewTaskInGroup: (groupId: string | null) => void;
  onRefresh: () => void;
  canManageGroups?: boolean;
}

const GROUP_COLORS = ['#6366f1', '#0891b2', '#059669', '#d97706', '#dc2626', '#7c3aed', '#64748b'];

export function ProjectTasksSectionsTab({
  projectId,
  groups,
  tasks,
  selectedTaskIds,
  onToggleSelectTask,
  onSelectTask,
  onToggleComplete,
  onOpenNewTaskInGroup,
  onRefresh,
  canManageGroups = false,
}: ProjectTasksSectionsTabProps) {
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupColor, setNewGroupColor] = useState('#6366f1');
  const [creatingGroup, setCreatingGroup] = useState(false);

  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [editGroupName, setEditGroupName] = useState('');
  const [colorPickerGroupId, setColorPickerGroupId] = useState<string | null>(null);

  const [dragGroupId, setDragGroupId] = useState<string | null>(null);
  const [dragTaskId, setDragTaskId] = useState<string | null>(null);

  // Safe delete modal state
  const [deletingGroup, setDeletingGroup] = useState<ProjectTaskGroup | null>(null);
  const [moveTargetGroupId, setMoveTargetGroupId] = useState<string>('');

  const [quickTaskByGroup, setQuickTaskByGroup] = useState<Record<string, string>>({});

  const [quickError, setQuickError] = useState<{ key: string; message: string; needsForm: boolean } | null>(null);

  const quickErrorFor = (groupId: string | null) =>
    quickError?.key === (groupId || '__ungrouped__') ? (
      <p role="alert" className="mt-1 text-[11px] text-destructive">
        {quickError.message}{' '}
        {quickError.needsForm && (
          <button type="button" onClick={() => onOpenNewTaskInGroup(groupId)} className="font-semibold underline">
            Open the full form
          </button>
        )}
      </p>
    ) : null;

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim()) return;
    try {
      setCreatingGroup(true);
      await projectsApi.createTaskGroup(projectId, {
        name: newGroupName.trim(),
        color: newGroupColor,
      });
      setNewGroupName('');
      onRefresh();
    } finally {
      setCreatingGroup(false);
    }
  };

  const handleRenameGroup = async (groupId: string) => {
    if (!editGroupName.trim()) {
      setEditingGroupId(null);
      return;
    }
    await projectsApi.updateTaskGroup(projectId, groupId, { name: editGroupName.trim() });
    setEditingGroupId(null);
    onRefresh();
  };

  const handleToggleCollapse = async (group: ProjectTaskGroup) => {
    await projectsApi.updateTaskGroup(projectId, group.id, { isCollapsed: !group.isCollapsed });
    onRefresh();
  };

  const handleChangeGroupColor = async (groupId: string, color: string) => {
    await projectsApi.updateTaskGroup(projectId, groupId, { color });
    setColorPickerGroupId(null);
    onRefresh();
  };

  const handleGroupDrop = async (targetGroupId: string) => {
    if (!dragGroupId || dragGroupId === targetGroupId) return;
    const ids = groups.map((g) => g.id);
    const fromIdx = ids.indexOf(dragGroupId);
    const toIdx = ids.indexOf(targetGroupId);
    if (fromIdx < 0 || toIdx < 0) return;
    const reordered = [...ids];
    const [moved] = reordered.splice(fromIdx, 1);
    reordered.splice(toIdx, 0, moved);
    setDragGroupId(null);
    await projectsApi.reorderTaskGroups(projectId, reordered);
    onRefresh();
  };

  const handleTaskDropToGroup = async (targetGroupId: string | null) => {
    if (!dragTaskId) return;
    const tid = dragTaskId;
    setDragTaskId(null);
    await tasksApi.updateTask(tid, { taskGroupId: targetGroupId } as any);
    onRefresh();
  };

  const handleQuickAddInGroup = async (e: React.FormEvent, groupId: string | null) => {
    e.preventDefault();
    const key = groupId || '__ungrouped__';
    const title = (quickTaskByGroup[key] || '').trim();
    if (!title) return;
    try {
      await tasksApi.createProjectTask(projectId, {
        title,
        priority: 'MEDIUM',
        taskGroupId: groupId,
      });
    } catch (err) {
      const needsForm = Object.keys(fieldIssues(err)).length > 0;
      setQuickError({ key, message: (err as Error).message || 'The task was not created.', needsForm });
      return;
    }
    setQuickError(null);
    setQuickTaskByGroup((prev) => ({ ...prev, [key]: '' }));
    onRefresh();
  };

  const handleConfirmDeleteGroup = async () => {
    if (!deletingGroup) return;
    await projectsApi.deleteTaskGroup(
      projectId,
      deletingGroup.id,
      moveTargetGroupId || null,
    );
    setDeletingGroup(null);
    setMoveTargetGroupId('');
    onRefresh();
  };

  const renderTaskRow = (task: TaskItem) => {
    const isDone = task.status.category === 'DONE';
    const isSelected = selectedTaskIds.includes(task.id);
    return (
      <div
        key={task.id}
        draggable
        onDragStart={(e) => {
          e.stopPropagation();
          setDragTaskId(task.id);
        }}
        onClick={() => onSelectTask(task.id)}
        className={`flex items-center justify-between px-4 py-2.5 hover:bg-muted/40 transition-colors cursor-pointer gap-3 ${
          isSelected ? 'bg-primary/5' : ''
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <GripVertical className="w-3.5 h-3.5 text-muted-foreground/50 shrink-0 cursor-grab" />
          <input
            type="checkbox"
            checked={isSelected}
            onClick={(e) => e.stopPropagation()}
            onChange={() => onToggleSelectTask(task.id)}
            className="h-3.5 w-3.5 rounded border-border text-primary shrink-0"
          />
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleComplete(task);
            }}
            className="text-muted-foreground hover:text-primary shrink-0"
          >
            {isDone ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-500" />
            ) : (
              <Circle className="w-4 h-4" />
            )}
          </button>
          <span className="font-mono text-[11px] font-semibold text-muted-foreground shrink-0">
            {task.taskKey}
          </span>
          <span className={`text-xs font-medium truncate ${isDone ? 'line-through text-muted-foreground' : 'text-foreground'}`}>
            {task.title}
          </span>
          {task.milestone && (
            <Badge variant="outline" className="text-[9px] px-1.5 py-0 hidden md:inline-flex">
              {task.milestone.title}
            </Badge>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {task.assignments && task.assignments.length > 0 && (
            <div className="hidden sm:flex items-center -space-x-1">
              {task.assignments.slice(0, 3).map((a) => (
                <Avatar key={a.userId} name={a.user.displayName} size="sm" className="h-5 w-5 border border-card" />
              ))}
            </div>
          )}
          <select
            value={task.taskGroupId || ''}
            onClick={(e) => e.stopPropagation()}
            onChange={async (e) => {
              e.stopPropagation();
              await tasksApi.updateTask(task.id, { taskGroupId: e.target.value || null } as any);
              onRefresh();
            }}
            className="hidden lg:block h-6 rounded border border-border bg-input px-1.5 text-[10px] text-muted-foreground"
            title="Move task to section"
          >
            <option value="">Ungrouped</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
          {task.dueDate && (
            <span className="text-[11px] font-mono text-muted-foreground hidden sm:inline">
              {new Date(task.dueDate).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
            </span>
          )}
          <Badge variant="outline" className="text-[10px] uppercase">
            {task.priority}
          </Badge>
          <Badge variant="secondary" className="text-[10px]">
            {task.status.name}
          </Badge>
        </div>
      </div>
    );
  };

  const ungroupedTasks = tasks.filter((t) => !t.taskGroupId);

  return (
    <div className="space-y-4">
      {/* Create Group Form */}
      {canManageGroups && (
        <form onSubmit={handleCreateGroup} className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-3">
          <input
            type="color"
            value={newGroupColor}
            onChange={(e) => setNewGroupColor(e.target.value)}
            className="w-8 h-8 rounded border border-border cursor-pointer bg-transparent"
            title="Group color"
          />
          <Input
            value={newGroupName}
            onChange={(e) => setNewGroupName(e.target.value)}
            placeholder="New task group / section (e.g., Planning, Design, Development, QA)..."
            className="flex-1 min-w-[200px] h-8 text-xs"
          />
          <Button type="submit" size="sm" isLoading={creatingGroup} className="h-8 text-xs gap-1">
            <Plus className="w-3.5 h-3.5" />
            <span>Add Group</span>
          </Button>
        </form>
      )}

      {/* Task Groups List */}
      {groups.map((group) => {
        const groupTasks = tasks.filter((t) => t.taskGroupId === group.id);
        const doneCount = groupTasks.filter((t) => t.status.category === 'DONE').length;
        const eligibleCount = groupTasks.filter((t) => t.status.category !== 'CANCELLED').length;
        const pct = eligibleCount > 0 ? Math.round((doneCount / eligibleCount) * 100) : 0;

        return (
          <div
            key={group.id}
            draggable={canManageGroups}
            onDragStart={() => setDragGroupId(group.id)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => {
              if (dragTaskId) handleTaskDropToGroup(group.id);
              else if (dragGroupId) handleGroupDrop(group.id);
            }}
            className="rounded-xl border border-border bg-card overflow-hidden"
          >
            {/* Group Header */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-muted/30 border-b border-border">
              <div className="flex items-center gap-2">
                {canManageGroups && <GripVertical className="w-4 h-4 text-muted-foreground cursor-grab" />}
                <button
                  type="button"
                  onClick={() => handleToggleCollapse(group)}
                  className="text-muted-foreground hover:text-foreground"
                >
                  {group.isCollapsed ? (
                    <ChevronRight className="w-4 h-4" />
                  ) : (
                    <ChevronDown className="w-4 h-4" />
                  )}
                </button>
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: group.color }} />

                {editingGroupId === group.id ? (
                  <input
                    autoFocus
                    value={editGroupName}
                    onChange={(e) => setEditGroupName(e.target.value)}
                    onBlur={() => handleRenameGroup(group.id)}
                    onKeyDown={(e) => e.key === 'Enter' && handleRenameGroup(group.id)}
                    className="h-6 rounded border border-primary bg-input px-2 text-xs font-bold"
                  />
                ) : (
                  <span className="text-xs font-bold text-foreground">{group.name}</span>
                )}

                <Badge variant="outline" className="text-[10px] font-mono">
                  {groupTasks.length}
                </Badge>
                <span className="text-[11px] font-mono text-muted-foreground hidden sm:inline">
                  {pct}% done
                </span>
              </div>

              <div className="flex items-center gap-1 relative">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => onOpenNewTaskInGroup(group.id)}
                  className="h-7 px-2 text-[11px] gap-1"
                >
                  <Plus className="w-3 h-3" />
                  <span>Add Task</span>
                </Button>

                {canManageGroups && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingGroupId(group.id);
                        setEditGroupName(group.name);
                      }}
                      className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground"
                      title="Rename group"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setColorPickerGroupId(colorPickerGroupId === group.id ? null : group.id)
                      }
                      className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground"
                      title="Change color"
                    >
                      <Palette className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await projectsApi.updateTaskGroup(projectId, group.id, { isArchived: true });
                        onRefresh();
                      }}
                      className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground"
                      title="Archive group"
                    >
                      <Archive className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDeletingGroup(group);
                        setMoveTargetGroupId('');
                      }}
                      className="p-1 rounded hover:bg-destructive/10 text-muted-foreground hover:text-destructive"
                      title="Delete group safely"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>

                    {colorPickerGroupId === group.id && (
                      <div className="absolute right-0 top-8 z-20 flex gap-1 rounded-lg border border-border bg-surface p-1.5 shadow-lg">
                        {GROUP_COLORS.map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => handleChangeGroupColor(group.id, c)}
                            className="w-5 h-5 rounded-full border border-border"
                            style={{ backgroundColor: c }}
                          />
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* Group Tasks */}
            {!group.isCollapsed && (
              <div className="divide-y divide-border">
                {groupTasks.length === 0 ? (
                  <div className="px-4 py-4 text-xs text-muted-foreground text-center">
                    No tasks in this section yet. Drag a task here or add one below.
                  </div>
                ) : (
                  groupTasks.map(renderTaskRow)
                )}

                <form
                  onSubmit={(e) => handleQuickAddInGroup(e, group.id)}
                  className="px-4 py-2 bg-muted/10"
                >
                  <input
                    type="text"
                    value={quickTaskByGroup[group.id] || ''}
                    onChange={(e) =>
                      setQuickTaskByGroup((prev) => ({ ...prev, [group.id]: e.target.value }))
                    }
                    placeholder={`+ Quick add task to ${group.name} (Enter)...`}
                    className="w-full bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-hidden"
                  />
                  {quickErrorFor(group.id)}
                </form>
              </div>
            )}
          </div>
        );
      })}

      {/* Ungrouped Section */}
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={() => dragTaskId && handleTaskDropToGroup(null)}
        className="rounded-xl border border-border bg-card overflow-hidden"
      >
        <div className="flex items-center justify-between px-4 py-2.5 bg-muted/20 border-b border-border">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-muted-foreground/50" />
            <span className="text-xs font-bold text-foreground">Ungrouped Tasks</span>
            <Badge variant="outline" className="text-[10px] font-mono">
              {ungroupedTasks.length}
            </Badge>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onOpenNewTaskInGroup(null)}
            className="h-7 px-2 text-[11px] gap-1"
          >
            <Plus className="w-3 h-3" />
            <span>Add Task</span>
          </Button>
        </div>

        <div className="divide-y divide-border">
          {ungroupedTasks.length === 0 ? (
            <div className="px-4 py-4 text-xs text-muted-foreground text-center">
              All project tasks are organized into sections.
            </div>
          ) : (
            ungroupedTasks.map(renderTaskRow)
          )}
          <form
            onSubmit={(e) => handleQuickAddInGroup(e, null)}
            className="px-4 py-2 bg-muted/10"
          >
            <input
              type="text"
              value={quickTaskByGroup['__ungrouped__'] || ''}
              onChange={(e) =>
                setQuickTaskByGroup((prev) => ({ ...prev, __ungrouped__: e.target.value }))
              }
              placeholder="+ Quick add ungrouped task (Enter)..."
              className="w-full bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-hidden"
            />
                  {quickErrorFor(null)}
          </form>
        </div>
      </div>

      {/* Safe Delete Group Dialog */}
      <Dialog open={Boolean(deletingGroup)} onOpenChange={(o) => !o && setDeletingGroup(null)} className="max-w-md">
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-base">Delete Task Group "{deletingGroup?.name}"</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 mt-3 text-xs">
            <p className="text-muted-foreground">
              Tasks inside this group will <strong>not</strong> be deleted. Choose where to move existing tasks:
            </p>
            <select
              value={moveTargetGroupId}
              onChange={(e) => setMoveTargetGroupId(e.target.value)}
              className="w-full h-9 rounded-xl border border-border bg-input px-3 text-xs"
            >
              <option value="">Move to Ungrouped Section</option>
              {groups
                .filter((g) => g.id !== deletingGroup?.id)
                .map((g) => (
                  <option key={g.id} value={g.id}>
                    Move to "{g.name}"
                  </option>
                ))}
            </select>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setDeletingGroup(null)}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" size="sm" onClick={handleConfirmDeleteGroup}>
              Delete Group Safely
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
