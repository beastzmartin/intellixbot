'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  GripVertical,
  ListChecks,
  Pencil,
  Plus,
  RotateCcw,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { StatusPill, premiumCard } from '@/components/premium/kit';
import {
  foldersApi,
  type ProjectFolder,
  type ProjectFolderDetail,
  type ProjectTaskListRecord,
} from '@/lib/api/folders.api';
import { projectsApi, type Project } from '@/lib/api/projects.api';
import { resolveProjectActionPermissions } from '@/lib/workspace/project-permissions';
import {
  MAX_FOLDER_DEPTH,
  buildFolderTree,
  canCreateChildFolder,
  getFolderBreadcrumbs,
  validateFolderMove,
  type FolderTreeNode,
} from '@/lib/projects/folder-tree';
import { cn } from '@/lib/utils';

const FOLDER_COLORS = ['#4f46e5', '#0284c7', '#059669', '#d97706', '#dc2626', '#7c3aed', '#64748b'];

export interface ProjectFoldersPanelProps {
  workspaceId: string;
  projectId: string;
  projectName: string;
  folders: ProjectFolder[];
  taskLists: ProjectTaskListRecord[];
  selectedFolderId: string | null;
  selectedTaskListId: string | null;
  canViewFolders: boolean;
  canManageFolders: boolean;
  canManageLists: boolean;
  canCreateTasks: boolean;
  onSelectFolder: (folderId: string | null) => void;
  onSelectTaskList: (taskListId: string | null) => void;
  onCreateTaskInList: (taskListId: string) => void;
  onChanged: () => void;
}

export function ProjectFoldersPanel({
  workspaceId,
  projectId,
  projectName,
  folders,
  taskLists,
  selectedFolderId,
  selectedTaskListId,
  canViewFolders,
  canManageFolders,
  canManageLists,
  canCreateTasks,
  onSelectFolder,
  onSelectTaskList,
  onCreateTaskInList,
  onChanged,
}: ProjectFoldersPanelProps) {
  const [showArchived, setShowArchived] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [folderDetail, setFolderDetail] = useState<ProjectFolderDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [dragPayload, setDragPayload] = useState<
    { kind: 'folder'; id: string } | { kind: 'list'; id: string } | null
  >(null);
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null);

  // Create / Edit Folder Dialog
  const [folderModal, setFolderModal] = useState<
    | { mode: 'create'; parentFolderId: string | null }
    | { mode: 'edit'; folder: ProjectFolder }
    | null
  >(null);

  // Move Folder Dialog
  const [movingFolder, setMovingFolder] = useState<ProjectFolder | null>(null);

  // Create / Edit / Move Task List Dialog
  const [listModal, setListModal] = useState<
    | { mode: 'create'; folderId: string | null }
    | { mode: 'edit'; list: ProjectTaskListRecord }
    | { mode: 'move'; list: ProjectTaskListRecord }
    | null
  >(null);

  const visibleFolders = useMemo(
    () => (showArchived ? folders : folders.filter((f) => f.status !== 'ARCHIVED')),
    [folders, showArchived],
  );
  const visibleLists = useMemo(
    () => (showArchived ? taskLists : taskLists.filter((l) => l.status !== 'ARCHIVED')),
    [taskLists, showArchived],
  );

  const { roots, byId } = useMemo(() => buildFolderTree(visibleFolders), [visibleFolders]);
  const fullTree = useMemo(() => buildFolderTree(folders), [folders]);

  const breadcrumbs = useMemo(
    () => getFolderBreadcrumbs(fullTree.byId, selectedFolderId),
    [fullTree.byId, selectedFolderId],
  );

  // Automatically expand ancestors of selected folder
  useEffect(() => {
    if (!selectedFolderId) return;
    setExpandedIds((prev) => {
      const next = new Set(prev);
      for (const b of breadcrumbs) next.add(b.id);
      return next;
    });
  }, [selectedFolderId, breadcrumbs]);

  // Verify live folder detail via GET /folders/:id whenever selected
  useEffect(() => {
    if (!selectedFolderId || !canViewFolders) {
      setFolderDetail(null);
      setDetailError(null);
      return;
    }
    let alive = true;
    setDetailError(null);
    foldersApi
      .getFolder(selectedFolderId)
      .then((d) => alive && setFolderDetail(d))
      .catch((e: any) => alive && setDetailError(e?.detail || e?.message || 'Unable to inspect folder.'));
    return () => {
      alive = false;
    };
  }, [selectedFolderId, canViewFolders, folders]);

  const listsInCurrentView = useMemo(() => {
    if (!selectedFolderId) return visibleLists;
    return visibleLists.filter((l) => l.folderId === selectedFolderId);
  }, [visibleLists, selectedFolderId]);

  const handleArchiveToggle = async (folder: ProjectFolder) => {
    if (!canManageFolders || busyId) return;
    setBusyId(folder.id);
    setActionError(null);
    try {
      await foldersApi.updateFolder(folder.id, {
        status: folder.status === 'ARCHIVED' ? 'ACTIVE' : 'ARCHIVED',
      });
      if (folder.status !== 'ARCHIVED' && selectedFolderId === folder.id) {
        onSelectFolder(folder.parentFolderId ?? null);
      }
      onChanged();
    } catch (e: any) {
      setActionError(e?.detail || e?.message || 'Unable to update folder status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDropOnTarget = useCallback(
    async (targetParentFolderId: string | null) => {
      setDropTargetKey(null);
      if (!dragPayload) return;
      setActionError(null);

      if (dragPayload.kind === 'folder') {
        const check = validateFolderMove({
          byId: fullTree.byId,
          folderId: dragPayload.id,
          sourceProjectId: projectId,
          targetProjectId: projectId,
          targetParentFolderId,
        });
        if (!check.valid) {
          setActionError(check.reason || 'Invalid folder move.');
          setDragPayload(null);
          return;
        }
        try {
          await foldersApi.moveFolder(dragPayload.id, {
            targetProjectId: projectId,
            targetParentFolderId,
          });
          if (targetParentFolderId) {
            setExpandedIds((prev) => new Set(prev).add(targetParentFolderId));
          }
          onChanged();
        } catch (e: any) {
          setActionError(e?.detail || e?.message || 'Folder could not be moved.');
        } finally {
          setDragPayload(null);
        }
      } else {
        const list = taskLists.find((l) => l.id === dragPayload.id);
        if (!list || (list.folderId ?? null) === targetParentFolderId) {
          setDragPayload(null);
          return;
        }
        try {
          await foldersApi.moveTaskList(list.id, {
            targetProjectId: projectId,
            targetFolderId: targetParentFolderId,
          });
          onChanged();
        } catch (e: any) {
          setActionError(e?.detail || e?.message || 'Task list could not be moved.');
        } finally {
          setDragPayload(null);
        }
      }
    },
    [dragPayload, fullTree.byId, projectId, taskLists, onChanged],
  );

  const renderFolderNode = (node: FolderTreeNode<ProjectFolder>) => {
    const f = node.folder;
    const isExpanded = expandedIds.has(f.id);
    const isSelected = selectedFolderId === f.id;
    const hasKids = node.children.length > 0;
    const childPolicy = canCreateChildFolder(fullTree.byId, f.id);
    const isDropOver = dropTargetKey === f.id;

    return (
      <div key={f.id}>
        <div
          onDragOver={(e) => {
            if (!dragPayload || f.status === 'ARCHIVED') return;
            e.preventDefault();
            setDropTargetKey(f.id);
          }}
          onDragLeave={() => dropTargetKey === f.id && setDropTargetKey(null)}
          onDrop={(e) => {
            e.preventDefault();
            if (f.status === 'ARCHIVED') return;
            void handleDropOnTarget(f.id);
          }}
          style={{ paddingLeft: `${Math.max(0, node.depth - 1) * 14 + 6}px` }}
          className={cn(
            'group flex items-center justify-between gap-1 rounded-lg py-1.5 pr-1.5 text-xs transition-colors',
            isSelected ? 'bg-primary/10 text-foreground font-semibold' : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground',
            isDropOver && 'ring-2 ring-primary bg-primary/5',
          )}
        >
          <div className="flex min-w-0 flex-1 items-center gap-1">
            {canManageFolders && (
              <span
                draggable
                onDragStart={() => setDragPayload({ kind: 'folder', id: f.id })}
                onDragEnd={() => {
                  setDragPayload(null);
                  setDropTargetKey(null);
                }}
                aria-label={`Drag folder ${f.name}`}
                className="cursor-grab touch-none select-none rounded p-0.5 text-muted-foreground/60 opacity-60 hover:opacity-100"
                title="Drag to nest inside another folder"
              >
                <GripVertical className="h-3.5 w-3.5" aria-hidden />
              </span>
            )}
            <button
              type="button"
              aria-label={isExpanded ? `Collapse ${f.name}` : `Expand ${f.name}`}
              disabled={!hasKids}
              onClick={() =>
                setExpandedIds((prev) => {
                  const next = new Set(prev);
                  if (next.has(f.id)) next.delete(f.id);
                  else next.add(f.id);
                  return next;
                })
              }
              className={cn('rounded p-0.5', !hasKids && 'opacity-0 pointer-events-none')}
            >
              {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => {
                onSelectFolder(isSelected ? null : f.id);
                onSelectTaskList(null);
              }}
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
            >
              {isSelected ? (
                <FolderOpen className="h-3.5 w-3.5 shrink-0" style={{ color: f.color || '#4f46e5' }} aria-hidden />
              ) : (
                <Folder className="h-3.5 w-3.5 shrink-0" style={{ color: f.color || '#4f46e5' }} aria-hidden />
              )}
              <span className="truncate">{f.name}</span>
              {f.status === 'ARCHIVED' && (
                <span className="rounded bg-muted px-1 text-[10px] text-muted-foreground">Archived</span>
              )}
            </button>
          </div>

          <div className="flex items-center gap-0.5">
            <span className="px-1 font-mono text-[10px] tabular-nums text-muted-foreground">
              {f._count?.taskLists ?? visibleLists.filter((l) => l.folderId === f.id).length}
            </span>
            {canManageFolders && f.status !== 'ARCHIVED' && (
              <>
                <button
                  type="button"
                  disabled={!childPolicy.allowed}
                  title={childPolicy.reason || 'New subfolder'}
                  aria-label={`New subfolder in ${f.name}`}
                  onClick={() => setFolderModal({ mode: 'create', parentFolderId: f.id })}
                  className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground disabled:opacity-30"
                >
                  <FolderPlus className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  title="Edit folder"
                  aria-label={`Edit folder ${f.name}`}
                  onClick={() => setFolderModal({ mode: 'edit', folder: f })}
                  className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground"
                >
                  <Pencil className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  title="Move folder"
                  aria-label={`Move folder ${f.name}`}
                  onClick={() => setMovingFolder(f)}
                  className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground"
                >
                  <FolderInput className="h-3 w-3" />
                </button>
              </>
            )}
            {canManageFolders && (
              <button
                type="button"
                disabled={busyId === f.id}
                title={f.status === 'ARCHIVED' ? 'Restore folder' : 'Archive folder'}
                aria-label={f.status === 'ARCHIVED' ? `Restore folder ${f.name}` : `Archive folder ${f.name}`}
                onClick={() => void handleArchiveToggle(f)}
                className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground"
              >
                {f.status === 'ARCHIVED' ? <RotateCcw className="h-3 w-3" /> : <Archive className="h-3 w-3" />}
              </button>
            )}
          </div>
        </div>
        {hasKids && isExpanded && node.children.map((child) => renderFolderNode(child))}
      </div>
    );
  };

  if (!canViewFolders && taskLists.length === 0) return null;

  return (
    <section className={cn(premiumCard, 'space-y-3 p-3.5')}>
      {/* Breadcrumb bar & controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
        <nav aria-label="Folder breadcrumbs" className="flex flex-wrap items-center gap-1 text-xs">
          <button
            type="button"
            onClick={() => {
              onSelectFolder(null);
              onSelectTaskList(null);
            }}
            className={cn(
              'rounded px-1.5 py-0.5 font-medium transition-colors',
              !selectedFolderId && !selectedTaskListId
                ? 'bg-primary/10 text-primary-ink'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {projectName}
          </button>
          {breadcrumbs.map((b) => (
            <React.Fragment key={b.id}>
              <ChevronRight className="h-3 w-3 text-muted-foreground" aria-hidden />
              <button
                type="button"
                onClick={() => {
                  onSelectFolder(b.id);
                  onSelectTaskList(null);
                }}
                className={cn(
                  'rounded px-1.5 py-0.5 font-medium',
                  selectedFolderId === b.id && !selectedTaskListId
                    ? 'bg-primary/10 text-primary-ink'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {b.name}
              </button>
            </React.Fragment>
          ))}
          {selectedTaskListId && (
            <>
              <ChevronRight className="h-3 w-3 text-muted-foreground" aria-hidden />
              <span className="rounded bg-primary/10 px-1.5 py-0.5 font-semibold text-primary-ink">
                {taskLists.find((l) => l.id === selectedTaskListId)?.name || 'Task list'}
              </span>
            </>
          )}
        </nav>

        <div className="flex flex-wrap items-center gap-2">
          {folders.some((f) => f.status === 'ARCHIVED') && (
            <label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={showArchived}
                onChange={(e) => setShowArchived(e.target.checked)}
              />
              Show archived
            </label>
          )}
          {canManageFolders && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setFolderModal({ mode: 'create', parentFolderId: selectedFolderId })}
              disabled={selectedFolderId ? !canCreateChildFolder(fullTree.byId, selectedFolderId).allowed : false}
            >
              <FolderPlus className="mr-1.5 h-3.5 w-3.5" aria-hidden />
              {selectedFolderId ? 'New subfolder' : 'New folder'}
            </Button>
          )}
          {canManageLists && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setListModal({ mode: 'create', folderId: selectedFolderId })}
            >
              <Plus className="mr-1.5 h-3.5 w-3.5" aria-hidden /> New task list
            </Button>
          )}
        </div>
      </div>

      {actionError && (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive-ink">
          {actionError}
        </p>
      )}
      {detailError && (
        <p role="alert" className="rounded-lg bg-warning/10 px-3 py-2 text-xs text-warning-ink">
          {detailError}
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
        {/* Nested Folder Navigation */}
        {canViewFolders && (
          <div className="space-y-1 rounded-xl border border-border bg-background/60 p-2">
            <div
              onDragOver={(e) => {
                if (!dragPayload) return;
                e.preventDefault();
                setDropTargetKey('__root__');
              }}
              onDragLeave={() => dropTargetKey === '__root__' && setDropTargetKey(null)}
              onDrop={(e) => {
                e.preventDefault();
                void handleDropOnTarget(null);
              }}
              className={cn(
                'flex items-center justify-between rounded-lg px-2 py-1.5 text-xs',
                !selectedFolderId ? 'bg-primary/10 font-semibold text-foreground' : 'text-muted-foreground hover:bg-muted/50',
                dropTargetKey === '__root__' && 'ring-2 ring-primary bg-primary/5',
              )}
            >
              <button
                type="button"
                onClick={() => {
                  onSelectFolder(null);
                  onSelectTaskList(null);
                }}
                className="flex flex-1 items-center gap-1.5 text-left"
              >
                <FolderOpen className="h-3.5 w-3.5 text-primary-ink" aria-hidden />
                <span>All folders &amp; lists (Root)</span>
              </button>
              <span className="font-mono text-[10px] tabular-nums">{visibleFolders.length}</span>
            </div>

            {roots.length === 0 ? (
              <p className="px-2 py-3 text-[11px] text-muted-foreground">
                No folders created yet. Max depth is {MAX_FOLDER_DEPTH} levels.
              </p>
            ) : (
              <div className="max-h-72 space-y-0.5 overflow-y-auto pr-0.5">
                {roots.map((n) => renderFolderNode(n))}
              </div>
            )}
          </div>
        )}

        {/* Lists inside selected folder (or project overview) */}
        <div className="space-y-2.5">
          {selectedFolderId && folderDetail && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background/60 px-3 py-2 text-xs">
              <div>
                <span className="font-semibold text-foreground">{folderDetail.name}</span>
                {folderDetail.description && (
                  <p className="text-muted-foreground">{folderDetail.description}</p>
                )}
              </div>
              <div className="flex items-center gap-2">
                <StatusPill tone={folderDetail.status === 'ARCHIVED' ? 'warning' : 'success'}>
                  {folderDetail.status === 'ARCHIVED' ? 'Archived' : 'Active'}
                </StatusPill>
                <span className="text-muted-foreground">
                  {folderDetail.subFolders.length} subfolder(s) · {folderDetail.taskLists.length} list(s)
                </span>
              </div>
            </div>
          )}

          {listsInCurrentView.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
              No task lists in {selectedFolderId ? 'this folder' : 'this view'} yet.
            </div>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {listsInCurrentView.map((list) => {
                const isSelectedList = selectedTaskListId === list.id;
                return (
                  <div
                    key={list.id}
                    className={cn(
                      'flex flex-col justify-between gap-2 rounded-xl border p-3 text-xs transition-colors',
                      isSelectedList
                        ? 'border-primary bg-primary/[0.04]'
                        : 'border-border bg-background/60 hover:border-border-strong',
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        {canManageLists && (
                          <span
                            draggable
                            onDragStart={() => setDragPayload({ kind: 'list', id: list.id })}
                            onDragEnd={() => {
                              setDragPayload(null);
                              setDropTargetKey(null);
                            }}
                            aria-label={`Drag task list ${list.name}`}
                            className="cursor-grab touch-none select-none rounded p-0.5 text-muted-foreground/60 hover:text-foreground"
                            title="Drag list onto a folder in the tree"
                          >
                            <GripVertical className="h-3.5 w-3.5" aria-hidden />
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => onSelectTaskList(isSelectedList ? null : list.id)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex items-center gap-1.5 font-semibold text-foreground">
                            <ListChecks className="h-3.5 w-3.5 shrink-0" style={{ color: list.color || '#3b82f6' }} aria-hidden />
                            <span className="truncate">{list.name}</span>
                          </div>
                          {list.folder?.name && (
                            <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                              Folder: {list.folder.name}
                            </p>
                          )}
                        </button>
                      </div>
                      <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-muted-foreground">
                        {list._count?.tasks ?? 0}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-1 border-t border-border/60 pt-2">
                      <div className="flex gap-1">
                        {canCreateTasks && list.status !== 'ARCHIVED' && (
                          <Button size="sm" variant="ghost" onClick={() => onCreateTaskInList(list.id)}>
                            + Task
                          </Button>
                        )}
                      </div>
                      {canManageLists && (
                        <div className="flex gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={`Edit task list ${list.name}`}
                            onClick={() => setListModal({ mode: 'edit', list })}
                          >
                            <Pencil className="h-3 w-3" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={`Move task list ${list.name}`}
                            onClick={() => setListModal({ mode: 'move', list })}
                          >
                            <FolderInput className="h-3 w-3" />
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {folderModal && (
        <FolderFormDialog
          projectId={projectId}
          modal={folderModal}
          onClose={() => setFolderModal(null)}
          onSaved={() => {
            setFolderModal(null);
            onChanged();
          }}
        />
      )}

      {movingFolder && (
        <MoveFolderDialog
          workspaceId={workspaceId}
          projectId={projectId}
          folders={folders}
          folder={movingFolder}
          onClose={() => setMovingFolder(null)}
          onMoved={() => {
            setMovingFolder(null);
            onChanged();
          }}
        />
      )}

      {listModal && (
        <TaskListDialog
          workspaceId={workspaceId}
          projectId={projectId}
          folders={folders}
          modal={listModal}
          onClose={() => setListModal(null)}
          onSaved={() => {
            setListModal(null);
            onChanged();
          }}
        />
      )}
    </section>
  );
}

function FolderFormDialog({
  projectId,
  modal,
  onClose,
  onSaved,
}: {
  projectId: string;
  modal: { mode: 'create'; parentFolderId: string | null } | { mode: 'edit'; folder: ProjectFolder };
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(modal.mode === 'edit' ? modal.folder.name : '');
  const [description, setDescription] = useState(modal.mode === 'edit' ? modal.folder.description || '' : '');
  const [color, setColor] = useState(modal.mode === 'edit' ? modal.folder.color || '#4f46e5' : '#4f46e5');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Folder name is required.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (modal.mode === 'create') {
        await foldersApi.createFolder(projectId, {
          name: name.trim(),
          description: description.trim() || undefined,
          parentFolderId: modal.parentFolderId || undefined,
          color,
        });
      } else {
        await foldersApi.updateFolder(modal.folder.id, {
          name: name.trim(),
          description: description.trim() || undefined,
          color,
        });
      }
      onSaved();
    } catch (err: any) {
      setError(err?.detail || err?.message || 'Unable to save folder.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      isOpen
      onClose={onClose}
      variant="center"
      title={modal.mode === 'create' ? 'Create folder' : `Edit folder "${modal.folder.name}"`}
      className="max-w-md"
    >
      <form onSubmit={submit} className="space-y-3 p-5">
        <Input label="Folder name *" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required />
        <Input label="Description" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} />
        <div>
          <span className="mb-1.5 block text-xs font-medium text-foreground">Folder color</span>
          <div className="flex flex-wrap gap-2">
            {FOLDER_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Color ${c}`}
                onClick={() => setColor(c)}
                className={cn('h-6 w-6 rounded-full border-2', color === c ? 'border-foreground scale-110' : 'border-transparent')}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
        </div>
        {error && <p role="alert" className="rounded-lg bg-destructive/10 p-2.5 text-xs text-destructive-ink">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={saving} disabled={saving}>{modal.mode === 'create' ? 'Create folder' : 'Save changes'}</Button>
        </div>
      </form>
    </Dialog>
  );
}

function MoveFolderDialog({
  workspaceId,
  projectId,
  folders,
  folder,
  onClose,
  onMoved,
}: {
  workspaceId: string;
  projectId: string;
  folders: ProjectFolder[];
  folder: ProjectFolder;
  onClose: () => void;
  onMoved: () => void;
}) {
  const [authorizedProjects, setAuthorizedProjects] = useState<Project[]>([]);
  const [targetProjectId, setTargetProjectId] = useState(projectId);
  const [targetProjectFolders, setTargetProjectFolders] = useState<ProjectFolder[]>(folders);
  const [targetParentFolderId, setTargetParentFolderId] = useState<string>(folder.parentFolderId || '');
  const [moving, setMoving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    projectsApi
      .getProjects(workspaceId)
      .then((list) => {
        const eligible = (list || []).filter(
          (p) =>
            p.status !== 'ARCHIVED' &&
            (p.id === projectId ||
              (resolveProjectActionPermissions(p).canManageGroups &&
                resolveProjectActionPermissions(p).canCreateEditTasks)),
        );
        setAuthorizedProjects(eligible);
      })
      .catch(() => setAuthorizedProjects([]));
  }, [workspaceId, projectId]);

  useEffect(() => {
    if (targetProjectId === projectId) {
      setTargetProjectFolders(folders);
      return;
    }
    setTargetParentFolderId('');
    foldersApi
      .listByProject(targetProjectId)
      .then(setTargetProjectFolders)
      .catch(() => setTargetProjectFolders([]));
  }, [targetProjectId, projectId, folders]);

  const sourceTree = useMemo(() => buildFolderTree(folders), [folders]);
  const targetTree = useMemo(() => buildFolderTree(targetProjectFolders), [targetProjectFolders]);
  const movingHeight = sourceTree.byId.get(folder.id)?.subtreeHeight || 1;
  const forbiddenSameProjectIds = useMemo(() => {
    const set = new Set<string>([folder.id]);
    sourceTree.byId.get(folder.id)?.descendantIds.forEach((d) => set.add(d));
    return set;
  }, [sourceTree.byId, folder.id]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const parentVal = targetParentFolderId || null;

    if (targetProjectId === projectId) {
      const check = validateFolderMove({
        byId: sourceTree.byId,
        folderId: folder.id,
        sourceProjectId: projectId,
        targetProjectId,
        targetParentFolderId: parentVal,
      });
      if (!check.valid) {
        setError(check.reason || 'Invalid folder move.');
        return;
      }
    } else if (parentVal) {
      const targetParent = targetTree.byId.get(parentVal);
      if (!targetParent || targetParent.folder.status === 'ARCHIVED') {
        setError('Destination parent folder is invalid or archived.');
        return;
      }
      if (targetParent.depth + movingHeight > MAX_FOLDER_DEPTH) {
        setError(`Moving here would exceed the maximum ${MAX_FOLDER_DEPTH}-level folder depth.`);
        return;
      }
    }

    setMoving(true);
    try {
      await foldersApi.moveFolder(folder.id, {
        targetProjectId,
        targetParentFolderId: parentVal,
      });
      onMoved();
    } catch (err: any) {
      setError(err?.detail || err?.message || 'Unable to move folder.');
    } finally {
      setMoving(false);
    }
  };

  return (
    <Dialog
      isOpen
      onClose={onClose}
      variant="center"
      title={`Move "${folder.name}"`}
      description="Preventing circular nesting, depth overflow (>5), and unauthorized cross-project moves."
      className="max-w-md"
    >
      <form onSubmit={submit} className="space-y-3 p-5">
        {authorizedProjects.length > 1 && (
          <div>
            <label htmlFor="mv-proj" className="mb-1 block text-xs font-medium text-muted-foreground">
              Destination project
            </label>
            <select
              id="mv-proj"
              value={targetProjectId}
              onChange={(e) => setTargetProjectId(e.target.value)}
              className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"
            >
              {authorizedProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}{p.id === projectId ? ' (current)' : ''}
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label htmlFor="mv-parent" className="mb-1 block text-xs font-medium text-muted-foreground">
            Destination parent folder
          </label>
          <select
            id="mv-parent"
            value={targetParentFolderId}
            onChange={(e) => setTargetParentFolderId(e.target.value)}
            className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"
          >
            <option value="">Project Root (top level)</option>
            {targetProjectFolders
              .filter((f) => f.status === 'ACTIVE')
              .map((candidate) => {
                const depth = targetTree.byId.get(candidate.id)?.depth || 1;
                const invalidSelfOrDescendant =
                  targetProjectId === projectId && forbiddenSameProjectIds.has(candidate.id);
                const tooDeep = depth + movingHeight > MAX_FOLDER_DEPTH;
                const disabled = invalidSelfOrDescendant || tooDeep;
                return (
                  <option key={candidate.id} value={candidate.id} disabled={disabled}>
                    {'— '.repeat(Math.max(0, depth - 1))}
                    {candidate.name}
                    {invalidSelfOrDescendant ? ' (invalid cycle)' : tooDeep ? ' (max depth)' : ''}
                  </option>
                );
              })}
          </select>
        </div>

        {error && <p role="alert" className="rounded-lg bg-destructive/10 p-2.5 text-xs text-destructive-ink">{error}</p>}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={moving} disabled={moving}>Move folder</Button>
        </div>
      </form>
    </Dialog>
  );
}

function TaskListDialog({
  workspaceId,
  projectId,
  folders,
  modal,
  onClose,
  onSaved,
}: {
  workspaceId: string;
  projectId: string;
  folders: ProjectFolder[];
  modal:
    | { mode: 'create'; folderId: string | null }
    | { mode: 'edit'; list: ProjectTaskListRecord }
    | { mode: 'move'; list: ProjectTaskListRecord };
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(modal.mode === 'edit' ? modal.list.name : '');
  const [description, setDescription] = useState(modal.mode === 'edit' ? modal.list.description || '' : '');
  const [targetProjectId, setTargetProjectId] = useState(projectId);
  const [targetProjects, setTargetProjects] = useState<Project[]>([]);
  const [targetFolders, setTargetFolders] = useState<ProjectFolder[]>(folders);
  const [folderId, setFolderId] = useState<string>(
    modal.mode === 'create'
      ? modal.folderId || ''
      : modal.mode === 'move'
        ? modal.list.folderId || ''
        : '',
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (modal.mode !== 'move') return;
    projectsApi
      .getProjects(workspaceId)
      .then((list) =>
        setTargetProjects(
          (list || []).filter(
            (p) =>
              p.status !== 'ARCHIVED' &&
              (p.id === projectId ||
                (resolveProjectActionPermissions(p).canManageGroups &&
                  resolveProjectActionPermissions(p).canCreateEditTasks)),
          ),
        ),
      )
      .catch(() => setTargetProjects([]));
  }, [modal.mode, workspaceId, projectId]);

  useEffect(() => {
    if (modal.mode !== 'move') return;
    if (targetProjectId === projectId) {
      setTargetFolders(folders);
      return;
    }
    setFolderId('');
    foldersApi.listByProject(targetProjectId).then(setTargetFolders).catch(() => setTargetFolders([]));
  }, [modal.mode, targetProjectId, projectId, folders]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (modal.mode === 'create') {
        await foldersApi.createTaskList(projectId, {
          name: name.trim(),
          description: description.trim() || undefined,
          folderId: folderId || undefined,
        });
      } else if (modal.mode === 'edit') {
        await foldersApi.updateTaskList(modal.list.id, {
          name: name.trim(),
          description: description.trim() || undefined,
        });
      } else {
        await foldersApi.moveTaskList(modal.list.id, {
          targetProjectId,
          targetFolderId: folderId || null,
        });
      }
      onSaved();
    } catch (err: any) {
      setError(err?.detail || err?.message || 'Task list action failed.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      isOpen
      onClose={onClose}
      variant="center"
      title={
        modal.mode === 'create'
          ? 'Create task list'
          : modal.mode === 'edit'
            ? `Edit list "${modal.list.name}"`
            : `Move list "${modal.list.name}"`
      }
      className="max-w-md"
    >
      <form onSubmit={submit} className="space-y-3 p-5">
        {modal.mode !== 'move' && (
          <>
            <Input label="List name *" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required />
            <Input label="Description" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} />
          </>
        )}
        {modal.mode === 'move' && targetProjects.length > 1 && (
          <div>
            <label htmlFor="tl-proj" className="mb-1 block text-xs font-medium text-muted-foreground">Target project</label>
            <select
              id="tl-proj"
              value={targetProjectId}
              onChange={(e) => setTargetProjectId(e.target.value)}
              className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"
            >
              {targetProjects.map((p) => (
                <option key={p.id} value={p.id}>{p.name}{p.id === projectId ? ' (current)' : ''}</option>
              ))}
            </select>
          </div>
        )}
        {modal.mode !== 'edit' && (
          <div>
            <label htmlFor="tl-folder" className="mb-1 block text-xs font-medium text-muted-foreground">Parent folder</label>
            <select
              id="tl-folder"
              value={folderId}
              onChange={(e) => setFolderId(e.target.value)}
              className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"
            >
              <option value="">No folder (Project root)</option>
              {targetFolders
                .filter((f) => f.status === 'ACTIVE')
                .map((f) => (
                  <option key={f.id} value={f.id}>{f.name}</option>
                ))}
            </select>
          </div>
        )}
        {error && <p role="alert" className="rounded-lg bg-destructive/10 p-2.5 text-xs text-destructive-ink">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={saving} disabled={saving}>
            {modal.mode === 'create' ? 'Create list' : modal.mode === 'edit' ? 'Save' : 'Move list'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
