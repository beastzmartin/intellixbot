'use client';

import type { ProjectsViewMode } from './constants';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, CalendarClock, CheckCircle2, FolderKanban, Kanban, Layers, PauseCircle, Search } from 'lucide-react';
import { projectsApi, Project, ProjectSummaryStats, ProjectTemplate } from '@/lib/api/projects.api';
import { workspacesApi, WorkspaceMember } from '@/lib/api/workspaces.api';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { useRealtimeChannel } from '@/lib/realtime/useRealtime';
import { getClientClassification, getPriorityMeta, getStatusMeta, getVisibilityMeta } from '@/components/projects/ProjectEmblem';

/**
 * State, data loading, filters and actions of the Projects page (moved out of app/projects/page.tsx unchanged).
 * The page and its parts read what they need from the returned object.
 */
export function useProjectsHub() {
  const router = useRouter();
  const { user } = useAuth();
  const {
    activeWorkspace: workspace,
    activeWorkspaceId,
    activePermissions,
    activePermissionMatrix,
    workspaceEpoch,
  } = useWorkspace();

  const [projects, setProjects] = useState<Project[]>([]);
  const [summary, setSummary] = useState<ProjectSummaryStats>({
    totalProjects: 0,
    activeProjects: 0,
    completedProjects: 0,
    overdueProjects: 0,
    onHoldProjects: 0,
    upcomingDeadlines: 0,
  });
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [departments, setDepartments] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Views, tabs & filters
  const [viewMode, setViewMode] = useState<ProjectsViewMode>('grid');
  const [quickFilter, setQuickFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [filterOwner, setFilterOwner] = useState('');
  const [filterDepartment, setFilterDepartment] = useState('');
  const [filterMember, setFilterMember] = useState('');
  const [filterPriority, setFilterPriority] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterVisibility, setFilterVisibility] = useState('');
  const [filterProjectType, setFilterProjectType] = useState<'ALL' | 'CLIENT' | 'INTERNAL'>('ALL');
  const [filterProgressMin, setFilterProgressMin] = useState('');
  const [filterStartFrom, setFilterStartFrom] = useState('');
  const [filterDueBefore, setFilterDueBefore] = useState('');
  const [sortBy, setSortBy] = useState('createdAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const [showFiltersPanel, setShowFiltersPanel] = useState(false);
  const [moreViewsOpen, setMoreViewsOpen] = useState(false);
  const moreViewsRef = useRef<HTMLDivElement>(null);

  // Kanban drag-and-drop
  const [draggingProjectId, setDraggingProjectId] = useState<string | null>(null);
  const [dragOverColumn, setDragOverColumn] = useState<string | null>(null);
  const [pendingStatusPrompt, setPendingStatusPrompt] = useState<{
    project: Project;
    status: string;
    incompleteCount: number;
  } | null>(null);

  // Notice toast
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; message: string } | null>(null);
  const notify = useCallback((tone: 'success' | 'error', message: string) => {
    setNotice({ tone, message });
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 3800);
    return () => window.clearTimeout(t);
  }, [notice]);

  // Modals
  const [formOpen, setFormOpen] = useState(false);
  const [initialTemplateId, setInitialTemplateId] = useState<string | undefined>(undefined);
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [duplicatingProject, setDuplicatingProject] = useState<Project | null>(null);
  const [templateProject, setTemplateProject] = useState<Project | null>(null);
  const [deletingProject, setDeletingProject] = useState<Project | null>(null);
  const [ownerProject, setOwnerProject] = useState<Project | null>(null);
  const [archivingProject, setArchivingProject] = useState<Project | null>(null);
  const [membersProject, setMembersProject] = useState<Project | null>(null);
  const [departmentsProject, setDepartmentsProject] = useState<Project | null>(null);

  // Templates Picker Modal
  const [templatesModalOpen, setTemplatesModalOpen] = useState(false);
  const [workspaceTemplates, setWorkspaceTemplates] = useState<ProjectTemplate[]>([]);
  const [templatesLoading, setTemplatesLoading] = useState(false);

  const canCreateProject = useMemo(() => {
    if (activePermissionMatrix?.isOwner) return true;
    if (!activePermissionMatrix && activePermissions.length === 0) return true;
    return (
      activePermissions.includes('project.create') ||
      activePermissions.includes('*')
    );
  }, [activePermissionMatrix, activePermissions]);

  // Close More Views on outside click or Escape
  useEffect(() => {
    if (!moreViewsOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (moreViewsRef.current && !moreViewsRef.current.contains(e.target as Node)) {
        setMoreViewsOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreViewsOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [moreViewsOpen]);

  // Load persisted preferences per workspace
  useEffect(() => {
    if (!workspace?.id || typeof window === 'undefined') return;
    try {
      const saved = localStorage.getItem(`atmp_projects_prefs_${workspace.id}`);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.viewMode) setViewMode(parsed.viewMode);
        if (parsed.quickFilter) setQuickFilter(parsed.quickFilter);
        if (parsed.sortBy) setSortBy(parsed.sortBy);
        if (parsed.sortDir) setSortDir(parsed.sortDir);
        if (parsed.filterStatus) setFilterStatus(parsed.filterStatus);
        if (parsed.filterPriority) setFilterPriority(parsed.filterPriority);
        if (parsed.filterVisibility) setFilterVisibility(parsed.filterVisibility);
        if (parsed.filterProjectType) setFilterProjectType(parsed.filterProjectType);
      }
    } catch {
      // Ignore corrupt local preferences
    }
  }, [workspace?.id]);

  useEffect(() => {
    if (!workspace?.id || typeof window === 'undefined') return;
    try {
      localStorage.setItem(
        `atmp_projects_prefs_${workspace.id}`,
        JSON.stringify({
          viewMode,
          quickFilter,
          sortBy,
          sortDir,
          filterStatus,
          filterPriority,
          filterVisibility,
          filterProjectType,
        }),
      );
    } catch {
      // Ignore storage quota issues
    }
  }, [
    workspace?.id,
    viewMode,
    quickFilter,
    sortBy,
    sortDir,
    filterStatus,
    filterPriority,
    filterVisibility,
    filterProjectType,
  ]);

  const fetchAll = useCallback(
    async (silent = false) => {
      if (!activeWorkspaceId) {
        setProjects([]);
        setMembers([]);
        setDepartments([]);
        setIsLoading(false);
        return;
      }
      try {
        if (silent) setIsRefreshing(true);
        else setIsLoading(true);
        setError(null);

        const apiQuickFilter =
          viewMode === 'archived'
            ? 'archived'
            : quickFilter === 'clients' || quickFilter === 'recent'
              ? quickFilter
              : quickFilter;

        const [projList, sumStats, wsMems, wsDepts] = await Promise.all([
          projectsApi.getProjects(activeWorkspaceId, {
            quickFilter: apiQuickFilter,
            includeArchived: viewMode === 'archived' || quickFilter === 'archived',
          }),
          projectsApi.getWorkspaceSummary(activeWorkspaceId).catch(() => null),
          workspacesApi.getMembers(activeWorkspaceId).catch(() => []),
          workspacesApi.getDepartments(activeWorkspaceId).catch(() => []),
        ]);

        setProjects(Array.isArray(projList) ? projList : []);
        if (sumStats) setSummary(sumStats);
        setMembers(Array.isArray(wsMems) ? wsMems : []);
        setDepartments(Array.isArray(wsDepts) ? wsDepts : []);
      } catch (err: any) {
        setError(err?.message || 'Unable to load workspace projects.');
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [activeWorkspaceId, viewMode, quickFilter],
  );

  useEffect(() => {
    fetchAll();
  }, [fetchAll, workspaceEpoch]);

  useRealtimeChannel(workspace?.id ? `workspace:${workspace.id}` : null, {
    'project.created': () => fetchAll(true),
    'project.updated': () => fetchAll(true),
    'project.status.changed': () => fetchAll(true),
    'project.completed': () => fetchAll(true),
  });

  const openTemplatesPicker = async () => {
    setTemplatesModalOpen(true);
    if (!activeWorkspaceId) return;
    setTemplatesLoading(true);
    try {
      const tpls = await projectsApi.getTemplates(activeWorkspaceId);
      setWorkspaceTemplates(Array.isArray(tpls) ? tpls : []);
    } catch {
      setWorkspaceTemplates([]);
    } finally {
      setTemplatesLoading(false);
    }
  };

  const resetAllFilters = () => {
    setQuickFilter('all');
    setSearchQuery('');
    setFilterOwner('');
    setFilterDepartment('');
    setFilterMember('');
    setFilterPriority('');
    setFilterStatus('');
    setFilterVisibility('');
    setFilterProjectType('ALL');
    setFilterProgressMin('');
    setFilterStartFrom('');
    setFilterDueBefore('');
    if (viewMode === 'archived') setViewMode('grid');
  };

  const filteredProjects = useMemo(() => {
    const now = new Date();
    const in14Days = new Date(now.getTime() + 14 * 86400000);

    const list = projects.filter((p) => {
      if (viewMode === 'archived' || quickFilter === 'archived') {
        if (p.status !== 'ARCHIVED') return false;
      } else if (p.status === 'ARCHIVED') {
        return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const clientNames = (p.projectClients || [])
          .map((pc) => `${pc.client?.name || ''} ${pc.client?.companyName || ''}`)
          .join(' ')
          .toLowerCase();
        const match =
          p.name.toLowerCase().includes(q) ||
          p.identifierPrefix.toLowerCase().includes(q) ||
          (p.description || '').toLowerCase().includes(q) ||
          clientNames.includes(q);
        if (!match) return false;
      }

      if (filterOwner && p.ownerId !== filterOwner) return false;
      if (filterPriority && p.priority !== filterPriority) return false;

      if (filterProjectType !== 'ALL') {
        const isClient = getClientClassification(p).isClient;
        if (filterProjectType === 'CLIENT' && !isClient) return false;
        if (filterProjectType === 'INTERNAL' && isClient) return false;
      }

      if (filterStatus) {
        if (filterStatus === 'OVERDUE') {
          if (
            !p.dueDate ||
            new Date(p.dueDate) >= now ||
            ['COMPLETED', 'CANCELLED', 'ARCHIVED'].includes(p.status)
          ) {
            return false;
          }
        } else if (filterStatus === 'UPCOMING_DEADLINES') {
          if (
            !p.dueDate ||
            new Date(p.dueDate) < now ||
            new Date(p.dueDate) > in14Days ||
            ['COMPLETED', 'CANCELLED', 'ARCHIVED'].includes(p.status)
          ) {
            return false;
          }
        } else if (filterStatus === 'ACTIVE_GROUP') {
          if (!['ACTIVE', 'IN_PROGRESS', 'UNDER_REVIEW', 'PLANNING', 'NOT_STARTED'].includes(p.status)) {
            return false;
          }
        } else if (
          p.status !== filterStatus &&
          !(filterStatus === 'IN_PROGRESS' && p.status === 'ACTIVE')
        ) {
          return false;
        }
      }

      if (filterVisibility) {
        const vis = p.visibility === 'WORKSPACE' ? 'PUBLIC' : p.visibility;
        if (vis !== filterVisibility) return false;
      }
      if (filterDepartment && !p.departments?.some((d) => d.departmentId === filterDepartment)) {
        return false;
      }
      if (filterMember && !p.members?.some((m) => m.userId === filterMember)) {
        return false;
      }
      if (filterProgressMin !== '' && Number(p.progress ?? 0) < Number(filterProgressMin)) {
        return false;
      }
      if (filterStartFrom && (!p.startDate || new Date(p.startDate) < new Date(filterStartFrom))) {
        return false;
      }
      if (filterDueBefore && (!p.dueDate || new Date(p.dueDate) > new Date(`${filterDueBefore}T23:59:59`))) {
        return false;
      }
      return true;
    });

    const dir = sortDir === 'asc' ? 1 : -1;
    const priorityRank: Record<string, number> = { URGENT: 4, HIGH: 3, MEDIUM: 2, LOW: 1, NONE: 0 };

    return [...list].sort((a, b) => {
      if (sortBy === 'name') return a.name.localeCompare(b.name) * dir;
      if (sortBy === 'progress') return ((a.progress ?? 0) - (b.progress ?? 0)) * dir;
      if (sortBy === 'priority') return ((priorityRank[a.priority] || 0) - (priorityRank[b.priority] || 0)) * dir;
      if (sortBy === 'dueDate') {
        const da = a.dueDate ? new Date(a.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
        const db = b.dueDate ? new Date(b.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
        return (da - db) * dir;
      }
      if (sortBy === 'updatedAt') {
        return (
          (new Date(a.updatedAt || 0).getTime() - new Date(b.updatedAt || 0).getTime()) * dir
        );
      }
      return (new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime()) * dir;
    });
  }, [
    projects,
    viewMode,
    quickFilter,
    searchQuery,
    filterOwner,
    filterPriority,
    filterStatus,
    filterVisibility,
    filterProjectType,
    filterDepartment,
    filterMember,
    filterProgressMin,
    filterStartFrom,
    filterDueBefore,
    sortBy,
    sortDir,
  ]);

  const activeFilterChips = useMemo(() => {
    const chips: Array<{ key: string; label: string; clear: () => void }> = [];
    if (searchQuery.trim()) {
      chips.push({ key: 'search', label: `Search: "${searchQuery.trim()}"`, clear: () => setSearchQuery('') });
    }
    if (filterStatus) {
      const label =
        filterStatus === 'ACTIVE_GROUP'
          ? 'Active'
          : filterStatus === 'OVERDUE'
            ? 'Overdue'
            : filterStatus === 'UPCOMING_DEADLINES'
              ? 'Due within 14d'
              : getStatusMeta(filterStatus).label;
      chips.push({ key: 'status', label: `Status: ${label}`, clear: () => setFilterStatus('') });
    }
    if (filterPriority) {
      chips.push({
        key: 'priority',
        label: `Priority: ${getPriorityMeta(filterPriority).label}`,
        clear: () => setFilterPriority(''),
      });
    }
    if (filterProjectType !== 'ALL') {
      chips.push({
        key: 'type',
        label: `Type: ${filterProjectType === 'CLIENT' ? 'Client' : 'Internal'}`,
        clear: () => setFilterProjectType('ALL'),
      });
    }
    if (filterVisibility) {
      chips.push({
        key: 'visibility',
        label: `Visibility: ${getVisibilityMeta(filterVisibility).label}`,
        clear: () => setFilterVisibility(''),
      });
    }
    if (filterOwner) {
      const ownerName = members.find((m) => m.userId === filterOwner)?.user?.displayName || 'Selected owner';
      chips.push({ key: 'owner', label: `Owner: ${ownerName}`, clear: () => setFilterOwner('') });
    }
    if (filterDepartment) {
      const deptName = departments.find((d) => d.id === filterDepartment)?.name || 'Department';
      chips.push({ key: 'dept', label: `Department: ${deptName}`, clear: () => setFilterDepartment('') });
    }
    if (filterMember) {
      const memName = members.find((m) => m.userId === filterMember)?.user?.displayName || 'Member';
      chips.push({ key: 'member', label: `Member: ${memName}`, clear: () => setFilterMember('') });
    }
    if (filterProgressMin) {
      chips.push({ key: 'minProg', label: `Progress ≥ ${filterProgressMin}%`, clear: () => setFilterProgressMin('') });
    }
    if (filterStartFrom) {
      chips.push({ key: 'startFrom', label: `Start ≥ ${filterStartFrom}`, clear: () => setFilterStartFrom('') });
    }
    if (filterDueBefore) {
      chips.push({ key: 'dueTo', label: `Due ≤ ${filterDueBefore}`, clear: () => setFilterDueBefore('') });
    }
    return chips;
  }, [
    searchQuery,
    filterStatus,
    filterPriority,
    filterProjectType,
    filterVisibility,
    filterOwner,
    filterDepartment,
    filterMember,
    filterProgressMin,
    filterStartFrom,
    filterDueBefore,
    members,
    departments,
  ]);

  const handleToggleBookmark = async (p: Project, e?: React.MouseEvent) => {
    e?.stopPropagation();
    try {
      if (p.isBookmarked) {
        await projectsApi.unbookmarkProject(p.id);
        notify('success', `Removed ${p.name} from favorites.`);
      } else {
        await projectsApi.bookmarkProject(p.id);
        notify('success', `Added ${p.name} to favorites.`);
      }
      setProjects((prev) =>
        prev.map((x) => (x.id === p.id ? { ...x, isBookmarked: !p.isBookmarked } : x)),
      );
    } catch {
      notify('error', 'Unable to update favorite state.');
    }
  };

  const handleMoveProjectStatus = async (
    project: Project,
    targetStatus: string,
    confirmIncompleteTasks = false,
  ) => {
    const canEdit = project.currentUserPermissions
      ? Boolean(project.currentUserPermissions.edit_project ?? project.currentUserPermissions.canEditProject)
      : true;
    if (!canEdit) {
      notify('error', 'You do not have permission to change this project status.');
      return;
    }

    const sameColumn =
      project.status === targetStatus ||
      (targetStatus === 'IN_PROGRESS' &&
        (project.status === 'ACTIVE' || project.status === 'NOT_STARTED'));
    if (sameColumn) return;

    try {
      await projectsApi.updateProject(project.id, {
        status: targetStatus,
        ...(confirmIncompleteTasks ? { confirmIncompleteTasks: true } : {}),
      });
      notify('success', `${project.name} moved to ${getStatusMeta(targetStatus).label}.`);
      fetchAll(true);
    } catch (err: any) {
      if (err?.code === 'PROJECT_HAS_INCOMPLETE_TASKS') {
        setPendingStatusPrompt({
          project,
          status: targetStatus,
          incompleteCount: Number(err?.incompleteTaskCount || 1),
        });
      } else {
        notify('error', err?.message || 'Unable to move project status.');
      }
    }
  };

  const toggleTableSort = (col: string) => {
    if (sortBy === col) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir(col === 'name' || col === 'dueDate' ? 'asc' : 'desc');
    }
  };

  const metricCards = [
    {
      id: 'total',
      label: 'Total Projects',
      value: summary.totalProjects,
      Icon: Layers,
      active: filterStatus === '' && quickFilter === 'all' && viewMode !== 'archived',
      accentClass: 'text-foreground',
      onClick: () => {
        setFilterStatus('');
        setQuickFilter('all');
        if (viewMode === 'archived') setViewMode('grid');
      },
    },
    {
      id: 'active',
      label: 'Active Projects',
      value: summary.activeProjects,
      Icon: FolderKanban,
      active: filterStatus === 'ACTIVE_GROUP',
      accentClass: 'text-blue-600 dark:text-blue-400',
      onClick: () => {
        setFilterStatus(filterStatus === 'ACTIVE_GROUP' ? '' : 'ACTIVE_GROUP');
        if (viewMode === 'archived') setViewMode('grid');
      },
    },
    {
      id: 'completed',
      label: 'Completed Projects',
      value: summary.completedProjects,
      Icon: CheckCircle2,
      active: filterStatus === 'COMPLETED',
      accentClass: 'text-emerald-600 dark:text-emerald-400',
      onClick: () => {
        setFilterStatus(filterStatus === 'COMPLETED' ? '' : 'COMPLETED');
        if (viewMode === 'archived') setViewMode('grid');
      },
    },
    {
      id: 'overdue',
      label: 'Overdue Projects',
      value: summary.overdueProjects,
      Icon: AlertTriangle,
      active: filterStatus === 'OVERDUE',
      accentClass: summary.overdueProjects > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-muted-foreground',
      onClick: () => {
        setFilterStatus(filterStatus === 'OVERDUE' ? '' : 'OVERDUE');
        if (viewMode === 'archived') setViewMode('grid');
      },
    },
    {
      id: 'onhold',
      label: 'On Hold Projects',
      value: summary.onHoldProjects,
      Icon: PauseCircle,
      active: filterStatus === 'ON_HOLD',
      accentClass: summary.onHoldProjects > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground',
      onClick: () => {
        setFilterStatus(filterStatus === 'ON_HOLD' ? '' : 'ON_HOLD');
        if (viewMode === 'archived') setViewMode('grid');
      },
    },
    {
      id: 'upcoming',
      label: 'Upcoming Deadlines',
      value: summary.upcomingDeadlines,
      Icon: CalendarClock,
      active: filterStatus === 'UPCOMING_DEADLINES',
      accentClass: summary.upcomingDeadlines > 0 ? 'text-primary' : 'text-muted-foreground',
      onClick: () => {
        setFilterStatus(filterStatus === 'UPCOMING_DEADLINES' ? '' : 'UPCOMING_DEADLINES');
        if (viewMode === 'archived') setViewMode('grid');
      },
    },
  ];

  const isMoreViewSelected =
    viewMode === 'archived' ||
    quickFilter === 'recent' ||
    filterProjectType === 'INTERNAL' ||
    filterStatus === 'OVERDUE' ||
    filterStatus === 'COMPLETED';


  return {
    projects,
    setProjects,
    summary,
    setSummary,
    members,
    setMembers,
    departments,
    setDepartments,
    isLoading,
    setIsLoading,
    isRefreshing,
    setIsRefreshing,
    error,
    setError,
    viewMode,
    setViewMode,
    quickFilter,
    setQuickFilter,
    searchQuery,
    setSearchQuery,
    filterOwner,
    setFilterOwner,
    filterDepartment,
    setFilterDepartment,
    filterMember,
    setFilterMember,
    filterPriority,
    setFilterPriority,
    filterStatus,
    setFilterStatus,
    filterVisibility,
    setFilterVisibility,
    filterProjectType,
    setFilterProjectType,
    filterProgressMin,
    setFilterProgressMin,
    filterStartFrom,
    setFilterStartFrom,
    filterDueBefore,
    setFilterDueBefore,
    sortBy,
    setSortBy,
    sortDir,
    setSortDir,
    showFiltersPanel,
    setShowFiltersPanel,
    moreViewsOpen,
    setMoreViewsOpen,
    draggingProjectId,
    setDraggingProjectId,
    dragOverColumn,
    setDragOverColumn,
    pendingStatusPrompt,
    setPendingStatusPrompt,
    notice,
    setNotice,
    formOpen,
    setFormOpen,
    initialTemplateId,
    setInitialTemplateId,
    editingProject,
    setEditingProject,
    duplicatingProject,
    setDuplicatingProject,
    templateProject,
    setTemplateProject,
    deletingProject,
    setDeletingProject,
    ownerProject,
    setOwnerProject,
    archivingProject,
    setArchivingProject,
    membersProject,
    setMembersProject,
    departmentsProject,
    setDepartmentsProject,
    templatesModalOpen,
    setTemplatesModalOpen,
    workspaceTemplates,
    setWorkspaceTemplates,
    templatesLoading,
    setTemplatesLoading,
    router,
    moreViewsRef,
    notify,
    canCreateProject,
    fetchAll,
    openTemplatesPicker,
    resetAllFilters,
    filteredProjects,
    activeFilterChips,
    handleToggleBookmark,
    handleMoveProjectStatus,
    toggleTableSort,
    metricCards,
    isMoreViewSelected,
    user,
    workspace,
    activeWorkspaceId,
    activePermissions,
    activePermissionMatrix,
    workspaceEpoch,
  };
}

export type ProjectsHub = ReturnType<typeof useProjectsHub>;
