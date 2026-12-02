'use client';

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import {
  Activity,
  Archive,
  ArchiveRestore,
  Building2,
  Check,
  ChevronRight,
  Copy,
  Download,
  Edit3,
  Eye,
  Globe,
  LayoutTemplate,
  Lock,
  MoreHorizontal,
  Shield,
  Trash2,
  UserCog,
  Users,
} from 'lucide-react';
import { Project, projectsApi } from '@/lib/api/projects.api';
import { KANBAN_STATUS_COLUMNS, getStatusMeta } from '@/components/projects/ProjectEmblem';
import {
  ArchiveProjectModal,
  IncompleteTasksCompletionModal,
} from '@/components/projects/ProjectLifecycleModals';
import { cn } from '@/lib/utils';

interface ProjectActionMenuProps {
  project: Project;
  canCreateProject?: boolean;
  onEdit: (project: Project) => void;
  onManageMembers?: (project: Project) => void;
  onManageDepartments?: (project: Project) => void;
  onDuplicate: (project: Project) => void;
  onSaveTemplate: (project: Project) => void;
  onChangeOwner: (project: Project) => void;
  onArchive?: (project: Project) => void;
  onDelete: (project: Project) => void;
  onRefresh: () => void;
  onNotify?: (tone: 'success' | 'error', message: string) => void;
  align?: 'left' | 'right';
  triggerClassName?: string;
}

const VISIBILITY_OPTIONS: Array<{
  value: 'PUBLIC' | 'PRIVATE' | 'RESTRICTED';
  label: string;
  hint: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  { value: 'PUBLIC', label: 'Workspace public', hint: 'All workspace members', Icon: Globe },
  { value: 'PRIVATE', label: 'Private', hint: 'Invited project members', Icon: Lock },
  { value: 'RESTRICTED', label: 'Restricted', hint: 'Selected roles & teams', Icon: Shield },
];

export function ProjectActionMenu({
  project,
  canCreateProject = true,
  onEdit,
  onManageMembers,
  onManageDepartments,
  onDuplicate,
  onSaveTemplate,
  onChangeOwner,
  onArchive,
  onDelete,
  onRefresh,
  onNotify,
  align = 'right',
  triggerClassName,
}: ProjectActionMenuProps) {
  const router = useRouter();
  const menuId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const statusTriggerRef = useRef<HTMLButtonElement>(null);
  const visibilityTriggerRef = useRef<HTMLButtonElement>(null);

  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [activeSubmenu, setActiveSubmenu] = useState<'status' | 'visibility' | null>(null);
  const [menuCoords, setMenuCoords] = useState<{ top: number; left: number; openUp: boolean }>({
    top: 0,
    left: 0,
    openUp: false,
  });
  const [submenuCoords, setSubmenuCoords] = useState<{
    top: number;
    left: number;
    inline: boolean;
  }>({ top: 0, left: 0, inline: false });

  const [busyAction, setBusyAction] = useState(false);
  const [archiveModalOpen, setArchiveModalOpen] = useState(false);
  const [incompletePrompt, setIncompletePrompt] = useState<{
    targetStatus: string;
    incompleteCount: number;
  } | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  const perms = project.currentUserPermissions;
  const isOwner = project.currentUserRole === 'OWNER';
  const canEdit = perms ? Boolean(perms.edit_project ?? perms.canEditProject) : true;
  const canManageMembers = perms
    ? Boolean(perms.manage_members ?? perms.canManageMembers ?? canEdit)
    : true;
  const canManageDepartments = perms
    ? Boolean(perms.manage_members ?? perms.canManageDepartments ?? canEdit)
    : true;
  const canChangeOwner = perms
    ? Boolean(perms.manage_settings ?? perms.canManageAccess ?? isOwner)
    : true;
  const canManageAccess = perms
    ? Boolean(perms.manage_settings ?? perms.canManageAccess ?? canEdit)
    : true;
  const canExport = perms
    ? Boolean(perms.view_reports ?? perms.canExportReports ?? true)
    : true;
  const canArchive = perms
    ? Boolean(perms.archive_project ?? perms.canArchiveProject ?? canEdit)
    : true;
  const canDelete = perms
    ? Boolean(perms.delete_project ?? perms.canDeleteProject)
    : true;

  const currentVisibility =
    project.visibility === 'WORKSPACE' ? 'PUBLIC' : (project.visibility || 'PUBLIC');

  const computeMainPosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const menuWidth = 228;
    const estimatedHeight = 360;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = align === 'right' ? rect.right - menuWidth : rect.left;
    left = Math.max(8, Math.min(left, vw - menuWidth - 8));

    const spaceBelow = vh - rect.bottom - 8;
    const spaceAbove = rect.top - 8;
    const openUp = spaceBelow < estimatedHeight && spaceAbove > spaceBelow;
    const top = openUp
      ? Math.max(8, rect.top - Math.min(estimatedHeight, spaceAbove) - 4)
      : Math.min(vh - 16, rect.bottom + 4);

    setMenuCoords({ top, left, openUp });
  }, [align]);

  const computeSubmenuPosition = useCallback(
    (which: 'status' | 'visibility') => {
      const btn = which === 'status' ? statusTriggerRef.current : visibilityTriggerRef.current;
      const parentRect = menuRef.current?.getBoundingClientRect();
      if (!btn || !parentRect) return;
      const btnRect = btn.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const subWidth = which === 'visibility' ? 220 : 190;
      const subHeight = which === 'visibility' ? 168 : 210;

      if (vw < 640) {
        setSubmenuCoords({ top: btnRect.bottom, left: parentRect.left, inline: true });
        return;
      }

      const fitRight = vw - parentRect.right >= subWidth + 10;
      const fitLeft = parentRect.left >= subWidth + 10;
      if (!fitRight && !fitLeft) {
        setSubmenuCoords({ top: btnRect.bottom, left: parentRect.left, inline: true });
        return;
      }

      const left = fitRight ? parentRect.right + 4 : parentRect.left - subWidth - 4;
      const top = Math.max(8, Math.min(btnRect.top - 4, vh - subHeight - 8));
      setSubmenuCoords({ top, left, inline: false });
    },
    [],
  );

  const openMenu = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    if (open) {
      setOpen(false);
      setActiveSubmenu(null);
      return;
    }
    computeMainPosition();
    setActiveSubmenu(null);
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    computeMainPosition();

    const handleOutside = (ev: MouseEvent) => {
      const target = ev.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      const submenuEl = document.getElementById(`${menuId}-submenu`);
      if (submenuEl?.contains(target)) return;
      setOpen(false);
      setActiveSubmenu(null);
    };

    const handleKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        if (activeSubmenu) {
          setActiveSubmenu(null);
        } else {
          setOpen(false);
          triggerRef.current?.focus();
        }
      }
    };

    const handleReposition = () => {
      computeMainPosition();
      if (activeSubmenu) computeSubmenuPosition(activeSubmenu);
    };

    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [open, activeSubmenu, computeMainPosition, computeSubmenuPosition, menuId]);

  const openSubmenu = (which: 'status' | 'visibility') => {
    setActiveSubmenu(which);
    requestAnimationFrame(() => computeSubmenuPosition(which));
  };

  const handleMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const container = menuRef.current;
    if (!container) return;
    const items = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])'),
    );
    if (items.length === 0) return;
    const idx = items.indexOf(document.activeElement as HTMLButtonElement);

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = items[(idx + 1) % items.length];
      next?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = items[(idx - 1 + items.length) % items.length];
      prev?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      items[items.length - 1]?.focus();
    } else if (e.key === 'ArrowRight') {
      if (document.activeElement === statusTriggerRef.current) {
        e.preventDefault();
        openSubmenu('status');
      } else if (document.activeElement === visibilityTriggerRef.current) {
        e.preventDefault();
        openSubmenu('visibility');
      }
    } else if (e.key === 'ArrowLeft' && activeSubmenu) {
      e.preventDefault();
      const prevTrigger =
        activeSubmenu === 'status' ? statusTriggerRef.current : visibilityTriggerRef.current;
      setActiveSubmenu(null);
      prevTrigger?.focus();
    }
  };

  const handleStatusChange = async (status: string, confirmIncompleteTasks = false) => {
    setOpen(false);
    setActiveSubmenu(null);
    setBusyAction(true);
    try {
      await projectsApi.updateProject(project.id, {
        status,
        ...(confirmIncompleteTasks ? { confirmIncompleteTasks: true } : {}),
      });
      onNotify?.('success', `Status changed to ${getStatusMeta(status).label}.`);
      onRefresh();
    } catch (err: any) {
      if (err?.code === 'PROJECT_HAS_INCOMPLETE_TASKS') {
        setIncompletePrompt({
          targetStatus: status,
          incompleteCount: Number(err?.incompleteTaskCount || 1),
        });
      } else {
        onNotify?.('error', err?.message || 'Unable to update project status.');
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleVisibilityChange = async (visibility: 'PUBLIC' | 'PRIVATE' | 'RESTRICTED') => {
    setOpen(false);
    setActiveSubmenu(null);
    setBusyAction(true);
    try {
      await projectsApi.updateAccess(project.id, { visibility });
      onNotify?.('success', 'Project visibility updated.');
      onRefresh();
    } catch (err: any) {
      onNotify?.('error', err?.message || 'Unable to update project visibility.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleExportCsv = async () => {
    setOpen(false);
    setActiveSubmenu(null);
    setBusyAction(true);
    try {
      await projectsApi.downloadReportCsv(project.id, `${project.slug || project.id}-report.csv`);
      onNotify?.('success', `Exported CSV report for ${project.name}.`);
    } catch (err: any) {
      onNotify?.('error', err?.message || 'Unable to export project CSV.');
    } finally {
      setBusyAction(false);
    }
  };

  const renderStatusItems = (inline = false) => (
    <div className={cn(inline ? 'pl-6 pr-1 py-1 space-y-0.5 border-l border-border ml-3 my-1' : 'py-1')}>
      {KANBAN_STATUS_COLUMNS.map((col) => {
        const selected =
          project.status === col.key ||
          (col.key === 'IN_PROGRESS' && project.status === 'ACTIVE');
        return (
          <button
            key={col.key}
            type="button"
            role="menuitemradio"
            aria-checked={selected}
            onClick={(e) => {
              e.stopPropagation();
              handleStatusChange(col.key);
            }}
            className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-xs text-foreground hover:bg-muted/70 rounded-md transition-colors text-left"
          >
            <span className="flex items-center gap-2">
              <span
                className="h-2 w-2 rounded-full shrink-0"
                style={{ backgroundColor: col.dotColor }}
              />
              <span>{col.label}</span>
            </span>
            {selected && <Check className="h-3.5 w-3.5 text-primary shrink-0" />}
          </button>
        );
      })}
    </div>
  );

  const renderVisibilityItems = (inline = false) => (
    <div className={cn(inline ? 'pl-6 pr-1 py-1 space-y-0.5 border-l border-border ml-3 my-1' : 'py-1')}>
      {VISIBILITY_OPTIONS.map((opt) => {
        const selected = currentVisibility === opt.value;
        const Icon = opt.Icon;
        return (
          <button
            key={opt.value}
            type="button"
            role="menuitemradio"
            aria-checked={selected}
            onClick={(e) => {
              e.stopPropagation();
              handleVisibilityChange(opt.value);
            }}
            className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-xs text-foreground hover:bg-muted/70 rounded-md transition-colors text-left"
          >
            <span className="flex items-start gap-2 min-w-0">
              <Icon className="h-3.5 w-3.5 text-muted-foreground mt-0.5 shrink-0" />
              <span className="min-w-0">
                <span className="block font-medium text-foreground">{opt.label}</span>
                <span className="block text-[10px] text-muted-foreground">{opt.hint}</span>
              </span>
            </span>
            {selected && <Check className="h-3.5 w-3.5 text-primary shrink-0" />}
          </button>
        );
      })}
    </div>
  );

  const menuItemClass =
    'w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-md text-xs text-foreground hover:bg-muted/80 focus:bg-muted/80 focus:outline-none transition-colors text-left';

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={openMenu}
        disabled={busyAction}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`Project actions for ${project.name}`}
        className={cn(
          'inline-flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-muted-foreground hover:border-border hover:bg-muted/70 hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30',
          open && 'border-border bg-muted text-foreground',
          triggerClassName,
        )}
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>

      {mounted &&
        open &&
        createPortal(
          <>
            <div
              id={menuId}
              ref={menuRef}
              role="menu"
              aria-label={`Actions for ${project.name}`}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={handleMenuKeyDown}
              style={{
                position: 'fixed',
                top: menuCoords.top,
                left: menuCoords.left,
                zIndex: 80,
                width: 228,
              }}
              className="rounded-xl border border-border bg-surface p-1.5 shadow-lg shadow-black/[0.06] dark:shadow-black/30 max-h-[calc(100vh-16px)] overflow-y-auto animate-in fade-in-0 zoom-in-95 duration-100"
            >
              {/* Group 1: Open & Edit */}
              <div className="space-y-0.5">
                <button
                  type="button"
                  role="menuitem"
                  className={menuItemClass}
                  onClick={() => {
                    setOpen(false);
                    router.push(`/projects/${project.id}`);
                  }}
                >
                  <Eye className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>View project</span>
                </button>
                {canEdit && (
                  <button
                    type="button"
                    role="menuitem"
                    className={menuItemClass}
                    onClick={() => {
                      setOpen(false);
                      onEdit(project);
                    }}
                  >
                    <Edit3 className="h-3.5 w-3.5 text-muted-foreground" />
                    <span>Edit project</span>
                  </button>
                )}
              </div>

              {(canManageMembers || canManageDepartments || canChangeOwner) && (
                <div className="my-1.5 h-px bg-border-subtle" role="separator" />
              )}

              {/* Group 2: Team & Ownership */}
              {(canManageMembers || canManageDepartments || canChangeOwner) && (
                <div className="space-y-0.5">
                  {canManageMembers && (
                    <button
                      type="button"
                      role="menuitem"
                      className={menuItemClass}
                      onClick={() => {
                        setOpen(false);
                        if (onManageMembers) onManageMembers(project);
                        else router.push(`/projects/${project.id}?tab=people`);
                      }}
                    >
                      <Users className="h-3.5 w-3.5 text-muted-foreground" />
                      <span>Manage members</span>
                    </button>
                  )}
                  {canManageDepartments && (
                    <button
                      type="button"
                      role="menuitem"
                      className={menuItemClass}
                      onClick={() => {
                        setOpen(false);
                        if (onManageDepartments) onManageDepartments(project);
                        else router.push(`/projects/${project.id}?tab=people`);
                      }}
                    >
                      <Building2 className="h-3.5 w-3.5 text-muted-foreground" />
                      <span>Manage departments</span>
                    </button>
                  )}
                  {canChangeOwner && (
                    <button
                      type="button"
                      role="menuitem"
                      className={menuItemClass}
                      onClick={() => {
                        setOpen(false);
                        onChangeOwner(project);
                      }}
                    >
                      <UserCog className="h-3.5 w-3.5 text-muted-foreground" />
                      <span>Change owner</span>
                    </button>
                  )}
                </div>
              )}

              {(canEdit || canManageAccess) && (
                <>
                  <div className="my-1.5 h-px bg-border-subtle" role="separator" />

                  {/* Group 3: Status & Visibility submenus */}
                  <div className="space-y-0.5">
                    {canEdit && (
                      <div>
                        <button
                          ref={statusTriggerRef}
                          type="button"
                          role="menuitem"
                          aria-haspopup="menu"
                          aria-expanded={activeSubmenu === 'status'}
                          className={cn(
                            menuItemClass,
                            'justify-between',
                            activeSubmenu === 'status' && 'bg-muted/80',
                          )}
                          onMouseEnter={() => openSubmenu('status')}
                          onClick={() =>
                            activeSubmenu === 'status'
                              ? setActiveSubmenu(null)
                              : openSubmenu('status')
                          }
                        >
                          <span className="flex items-center gap-2.5">
                            <Activity className="h-3.5 w-3.5 text-muted-foreground" />
                            <span>Change status</span>
                          </span>
                          <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
                        </button>
                        {activeSubmenu === 'status' && submenuCoords.inline && renderStatusItems(true)}
                      </div>
                    )}

                    {canManageAccess && (
                      <div>
                        <button
                          ref={visibilityTriggerRef}
                          type="button"
                          role="menuitem"
                          aria-haspopup="menu"
                          aria-expanded={activeSubmenu === 'visibility'}
                          className={cn(
                            menuItemClass,
                            'justify-between',
                            activeSubmenu === 'visibility' && 'bg-muted/80',
                          )}
                          onMouseEnter={() => openSubmenu('visibility')}
                          onClick={() =>
                            activeSubmenu === 'visibility'
                              ? setActiveSubmenu(null)
                              : openSubmenu('visibility')
                          }
                        >
                          <span className="flex items-center gap-2.5">
                            <Lock className="h-3.5 w-3.5 text-muted-foreground" />
                            <span>Change visibility</span>
                          </span>
                          <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
                        </button>
                        {activeSubmenu === 'visibility' &&
                          submenuCoords.inline &&
                          renderVisibilityItems(true)}
                      </div>
                    )}
                  </div>
                </>
              )}

              {(canCreateProject || canExport) && (
                <>
                  <div className="my-1.5 h-px bg-border-subtle" role="separator" />
                  {/* Group 4: Templates, Duplicate & Export */}
                  <div className="space-y-0.5">
                    {canCreateProject && (
                      <button
                        type="button"
                        role="menuitem"
                        className={menuItemClass}
                        onClick={() => {
                          setOpen(false);
                          onDuplicate(project);
                        }}
                      >
                        <Copy className="h-3.5 w-3.5 text-muted-foreground" />
                        <span>Duplicate project</span>
                      </button>
                    )}
                    {canCreateProject && (
                      <button
                        type="button"
                        role="menuitem"
                        className={menuItemClass}
                        onClick={() => {
                          setOpen(false);
                          onSaveTemplate(project);
                        }}
                      >
                        <LayoutTemplate className="h-3.5 w-3.5 text-muted-foreground" />
                        <span>Save as template</span>
                      </button>
                    )}
                    {canExport && (
                      <button
                        type="button"
                        role="menuitem"
                        className={menuItemClass}
                        onClick={handleExportCsv}
                      >
                        <Download className="h-3.5 w-3.5 text-muted-foreground" />
                        <span>Export project (CSV)</span>
                      </button>
                    )}
                  </div>
                </>
              )}

              {(canArchive || canDelete) && (
                <>
                  <div className="my-1.5 h-px bg-border-subtle" role="separator" />
                  {/* Group 5: Archive & Delete */}
                  <div className="space-y-0.5">
                    {canArchive && (
                      <button
                        type="button"
                        role="menuitem"
                        className={menuItemClass}
                        onClick={() => {
                          setOpen(false);
                          if (onArchive) onArchive(project);
                          else setArchiveModalOpen(true);
                        }}
                      >
                        {project.status === 'ARCHIVED' ? (
                          <>
                            <ArchiveRestore className="h-3.5 w-3.5 text-emerald-600" />
                            <span>Restore project</span>
                          </>
                        ) : (
                          <>
                            <Archive className="h-3.5 w-3.5 text-muted-foreground" />
                            <span>Archive project</span>
                          </>
                        )}
                      </button>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        role="menuitem"
                        className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-md text-xs text-destructive hover:bg-destructive/10 focus:bg-destructive/10 focus:outline-none transition-colors text-left"
                        onClick={() => {
                          setOpen(false);
                          onDelete(project);
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Delete project</span>
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>

            {activeSubmenu && !submenuCoords.inline && (
              <div
                id={`${menuId}-submenu`}
                role="menu"
                onClick={(e) => e.stopPropagation()}
                style={{
                  position: 'fixed',
                  top: submenuCoords.top,
                  left: submenuCoords.left,
                  zIndex: 85,
                  width: activeSubmenu === 'visibility' ? 220 : 190,
                }}
                className="rounded-xl border border-border bg-surface p-1 shadow-lg shadow-black/[0.08] dark:shadow-black/35 animate-in fade-in-0 zoom-in-95 duration-100"
              >
                {activeSubmenu === 'status'
                  ? renderStatusItems(false)
                  : renderVisibilityItems(false)}
              </div>
            )}
          </>,
          document.body,
        )}

      {!onArchive && (
        <ArchiveProjectModal
          isOpen={archiveModalOpen}
          onClose={() => setArchiveModalOpen(false)}
          project={project}
          onCompleted={() => onRefresh()}
        />
      )}

      <IncompleteTasksCompletionModal
        isOpen={Boolean(incompletePrompt)}
        onClose={() => setIncompletePrompt(null)}
        projectName={project.name}
        incompleteCount={incompletePrompt?.incompleteCount || 0}
        onConfirmComplete={() =>
          handleStatusChange(incompletePrompt?.targetStatus || 'COMPLETED', true)
        }
      />
    </>
  );
}
