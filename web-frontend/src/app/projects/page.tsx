'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  Briefcase,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  FolderKanban,
  Kanban,
  Layers,
  LayoutGrid,
  LayoutTemplate,
  List,
  PauseCircle,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Star,
  Table as TableIcon,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/Dialog';
import { EmptyStatePanel } from '@/components/ui/EmptyIllustration';
import { Skeleton } from '@/components/ui/Skeleton';
import { cn } from '@/lib/utils';
import {
  projectsApi,
  Project,
  ProjectSummaryStats,
  ProjectTemplate,
} from '@/lib/api/projects.api';
import { workspacesApi, WorkspaceMember } from '@/lib/api/workspaces.api';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { useRealtimeChannel } from '@/lib/realtime/useRealtime';
import { ProjectEmblem, KANBAN_STATUS_COLUMNS, computeDeadlineState, formatCompactDate, getClientClassification, getPriorityMeta, getStatusMeta, getVisibilityMeta } from '@/components/projects/ProjectEmblem';
import { ProjectCard } from '@/components/projects/ProjectCard';
import { ProjectActionMenu } from '@/components/projects/ProjectActionMenu';
import { ProjectFormModal } from '@/components/projects/ProjectFormModal';
import {
  ArchiveProjectModal,
  ChangeOwnerModal,
  DeleteProjectModal,
  DuplicateProjectModal,
  IncompleteTasksCompletionModal,
  SaveProjectTemplateModal,
} from '@/components/projects/ProjectLifecycleModals';
import {
  ManageProjectDepartmentsModal,
  ManageProjectMembersModal,
} from '@/components/projects/ProjectTeamModals';

type ProjectsViewMode = 'grid' | 'list' | 'table' | 'kanban' | 'timeline' | 'archived';

const PRIMARY_TABS: Array<{ id: string; label: string }> = [
  { id: 'all', label: 'All Projects' },
  { id: 'my', label: 'My Projects' },
  { id: 'managed', label: 'Managed by Me' },
  { id: 'favorites', label: 'Favorites' },
  { id: 'active', label: 'Active' },
  { id: 'clients', label: 'Client Projects' },
];

export default function ProjectsPage() {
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

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-5 space-y-5">
      {/* Header */}
      <header className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-foreground">
            Projects
          </h1>
          <p className="text-xs sm:text-[13px] text-muted-foreground mt-0.5 line-clamp-2 sm:truncate">
            {workspace?.name
              ? `Portfolio delivery, milestones, approvals, and team ownership across ${workspace.name}.`
              : 'Portfolio delivery, milestones, approvals, and team ownership.'}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => fetchAll(true)}
            disabled={isRefreshing}
            title="Refresh projects"
            className="h-8 px-2.5 bg-surface text-xs"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', isRefreshing && 'animate-spin')} />
            <span className="hidden md:inline">Refresh</span>
          </Button>

          <Button
            type="button"
            variant={viewMode === 'archived' ? 'secondary' : 'outline'}
            size="sm"
            onClick={() => setViewMode(viewMode === 'archived' ? 'grid' : 'archived')}
            className="h-8 px-2.5 bg-surface text-xs"
          >
            <Archive className="h-3.5 w-3.5" />
            <span>Archived</span>
          </Button>

          {canCreateProject && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={openTemplatesPicker}
              className="h-8 px-2.5 bg-surface text-xs"
            >
              <LayoutTemplate className="h-3.5 w-3.5 text-muted-foreground" />
              <span>Templates</span>
            </Button>
          )}

          {canCreateProject && (
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setEditingProject(null);
                setInitialTemplateId(undefined);
                setFormOpen(true);
              }}
              className="h-8 px-3 text-xs font-medium"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New project</span>
            </Button>
          )}
        </div>
      </header>

      {/* 6 Overview Metric Strip */}
      <section aria-label="Project overview metrics" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {metricCards.map((m) => {
          const Icon = m.Icon;
          return (
            <button
              key={m.id}
              type="button"
              onClick={m.onClick}
              aria-pressed={m.active}
              className={cn(
                'group text-left rounded-xl border bg-surface px-3.5 py-2.5 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30',
                m.active
                  ? 'border-primary/60 ring-1 ring-primary/20 bg-primary/[0.02]'
                  : 'border-border hover:border-border-strong',
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-medium text-muted-foreground truncate">
                  {m.label}
                </span>
                <Icon className={cn('h-3.5 w-3.5 shrink-0', m.accentClass)} />
              </div>
              <p className="mt-1 text-xl font-semibold font-mono tabular-nums tracking-tight text-foreground">
                {m.value}
              </p>
            </button>
          );
        })}
      </section>

      {/* Quick Navigation Tabs + Unified Search & View Toolbar */}
      <section className="rounded-xl border border-border bg-surface">
        {/* Primary Tabs + More Views */}
        <div className="flex items-center justify-between gap-2 px-3 pt-2 border-b border-border-subtle flex-wrap">
          <div className="flex items-center gap-0.5 overflow-x-auto no-scrollbar">
            {PRIMARY_TABS.map((tab) => {
              const selected = quickFilter === tab.id && viewMode !== 'archived';
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setQuickFilter(tab.id);
                    if (viewMode === 'archived') setViewMode('grid');
                  }}
                  className={cn(
                    'relative px-3 py-2 text-xs font-medium whitespace-nowrap transition-colors border-b-2 -mb-px',
                    selected
                      ? 'border-primary text-primary'
                      : 'border-transparent text-muted-foreground hover:text-foreground',
                  )}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Compact More Views Dropdown */}
          <div className="relative pb-1.5" ref={moreViewsRef}>
            <button
              type="button"
              onClick={() => setMoreViewsOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={moreViewsOpen}
              className={cn(
                'inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                isMoreViewSelected
                  ? 'border-primary/40 bg-primary/5 text-primary'
                  : 'border-border bg-background text-muted-foreground hover:text-foreground',
              )}
            >
              <span>More views</span>
              <ChevronDown className="h-3.5 w-3.5" />
            </button>

            {moreViewsOpen && (
              <div
                role="menu"
                className="absolute right-0 top-full mt-1 z-40 w-48 rounded-xl border border-border bg-surface p-1 shadow-lg text-xs"
              >
                {[
                  {
                    label: 'Recently Viewed',
                    active: quickFilter === 'recent' && viewMode !== 'archived',
                    onSelect: () => {
                      setQuickFilter('recent');
                      setFilterStatus('');
                      setFilterProjectType('ALL');
                      if (viewMode === 'archived') setViewMode('grid');
                    },
                  },
                  {
                    label: 'Internal Only',
                    active: filterProjectType === 'INTERNAL' && viewMode !== 'archived',
                    onSelect: () => {
                      setQuickFilter('all');
                      setFilterProjectType('INTERNAL');
                      if (viewMode === 'archived') setViewMode('grid');
                    },
                  },
                  {
                    label: 'Overdue Projects',
                    active: filterStatus === 'OVERDUE' && viewMode !== 'archived',
                    onSelect: () => {
                      setQuickFilter('all');
                      setFilterStatus('OVERDUE');
                      if (viewMode === 'archived') setViewMode('grid');
                    },
                  },
                  {
                    label: 'Completed Projects',
                    active: filterStatus === 'COMPLETED' && viewMode !== 'archived',
                    onSelect: () => {
                      setQuickFilter('all');
                      setFilterStatus('COMPLETED');
                      if (viewMode === 'archived') setViewMode('grid');
                    },
                  },
                  {
                    label: 'Archived Projects',
                    active: viewMode === 'archived',
                    onSelect: () => setViewMode('archived'),
                  },
                ].map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      opt.onSelect();
                      setMoreViewsOpen(false);
                    }}
                    className="w-full flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-foreground hover:bg-muted/70 transition-colors"
                  >
                    <span>{opt.label}</span>
                    {opt.active && <Check className="h-3.5 w-3.5 text-primary" />}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Search, View Switcher, Filter Trigger & Sorting */}
        <div className="p-3 flex flex-wrap items-center justify-between gap-2.5">
          {/* Search Input */}
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name, key prefix, summary, or client..."
              className="w-full h-8 rounded-lg border border-border bg-background pl-8 pr-8 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/20 focus:bg-surface"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Filters Toggle */}
            <button
              type="button"
              onClick={() => setShowFiltersPanel((v) => !v)}
              aria-expanded={showFiltersPanel}
              className={cn(
                'inline-flex items-center gap-1.5 h-8 rounded-lg border px-2.5 text-xs font-medium transition-colors',
                showFiltersPanel || activeFilterChips.length > 0
                  ? 'border-primary/40 bg-primary/5 text-primary'
                  : 'border-border bg-background text-foreground hover:bg-muted/50',
              )}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Filters</span>
              {activeFilterChips.length > 0 && (
                <span className="rounded-full bg-primary text-primary-foreground px-1.5 py-0 text-[10px] font-mono tabular-nums">
                  {activeFilterChips.length}
                </span>
              )}
            </button>

            {/* Sorting Select + Direction */}
            <div className="inline-flex items-center rounded-lg border border-border bg-background overflow-hidden">
              <select
                aria-label="Sort projects by"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                className="h-8 bg-transparent pl-2.5 pr-2 text-xs text-foreground focus:outline-none"
              >
                <option value="createdAt">Created</option>
                <option value="updatedAt">Updated</option>
                <option value="name">Name</option>
                <option value="dueDate">Due date</option>
                <option value="priority">Priority</option>
                <option value="progress">Progress</option>
              </select>
              <button
                type="button"
                onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
                title={`Sort order: ${sortDir === 'asc' ? 'Ascending' : 'Descending'}`}
                aria-label={`Sort ${sortDir === 'asc' ? 'ascending' : 'descending'}`}
                className="h-8 w-8 border-l border-border flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
              >
                {sortDir === 'asc' ? <ArrowUp className="h-3.5 w-3.5" /> : <ArrowDown className="h-3.5 w-3.5" />}
              </button>
            </div>

            {/* 6-Mode View Switcher */}
            <div className="inline-flex items-center rounded-lg border border-border bg-background p-0.5" role="group" aria-label="View layout">
              {(
                [
                  { id: 'grid', label: 'Grid', Icon: LayoutGrid },
                  { id: 'list', label: 'List', Icon: List },
                  { id: 'table', label: 'Table', Icon: TableIcon },
                  { id: 'kanban', label: 'Kanban', Icon: Kanban },
                  { id: 'timeline', label: 'Timeline', Icon: Clock },
                  { id: 'archived', label: 'Archived', Icon: Archive },
                ] as Array<{ id: ProjectsViewMode; label: string; Icon: React.ComponentType<{ className?: string }> }>
              ).map((v) => {
                const Icon = v.Icon;
                const active = viewMode === v.id;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setViewMode(v.id)}
                    title={`${v.label} view`}
                    aria-pressed={active}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors',
                      active
                        ? 'bg-surface text-foreground shadow-xs border border-border/80'
                        : 'text-muted-foreground hover:text-foreground border border-transparent',
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span className="hidden xl:inline">{v.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Collapsible Advanced Filters Drawer */}
        {showFiltersPanel && (
          <div className="border-t border-border-subtle bg-background/50 px-3 py-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
            <select
              aria-label="Filter by status"
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs text-foreground"
            >
              <option value="">All statuses</option>
              <option value="ACTIVE_GROUP">All active</option>
              <option value="PLANNING">Planning</option>
              <option value="IN_PROGRESS">In progress</option>
              <option value="ON_HOLD">On hold</option>
              <option value="UNDER_REVIEW">Under review</option>
              <option value="COMPLETED">Completed</option>
              <option value="OVERDUE">Overdue only</option>
              <option value="UPCOMING_DEADLINES">Due within 14 days</option>
            </select>

            <select
              aria-label="Filter by priority"
              value={filterPriority}
              onChange={(e) => setFilterPriority(e.target.value)}
              className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs text-foreground"
            >
              <option value="">All priorities</option>
              <option value="URGENT">Urgent</option>
              <option value="HIGH">High</option>
              <option value="MEDIUM">Medium</option>
              <option value="LOW">Low</option>
            </select>

            <select
              aria-label="Filter by classification"
              value={filterProjectType}
              onChange={(e) => setFilterProjectType(e.target.value as 'ALL' | 'CLIENT' | 'INTERNAL')}
              className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs text-foreground"
            >
              <option value="ALL">Client &amp; internal</option>
              <option value="CLIENT">Client projects</option>
              <option value="INTERNAL">Internal only</option>
            </select>

            <select
              aria-label="Filter by visibility"
              value={filterVisibility}
              onChange={(e) => setFilterVisibility(e.target.value)}
              className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs text-foreground"
            >
              <option value="">All visibility</option>
              <option value="PUBLIC">Workspace public</option>
              <option value="PRIVATE">Private</option>
              <option value="RESTRICTED">Restricted</option>
            </select>

            <select
              aria-label="Filter by owner"
              value={filterOwner}
              onChange={(e) => setFilterOwner(e.target.value)}
              className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs text-foreground"
            >
              <option value="">All owners</option>
              {members.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.user.displayName || m.user.email || m.user.phoneNumber}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by department"
              value={filterDepartment}
              onChange={(e) => setFilterDepartment(e.target.value)}
              className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs text-foreground"
            >
              <option value="">All departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by team member"
              value={filterMember}
              onChange={(e) => setFilterMember(e.target.value)}
              className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs text-foreground"
            >
              <option value="">Any team member</option>
              {members.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.user.displayName || m.user.email || m.user.phoneNumber}
                </option>
              ))}
            </select>

            <input
              type="date"
              aria-label="Start date on or after"
              title="Start date from"
              value={filterStartFrom}
              onChange={(e) => setFilterStartFrom(e.target.value)}
              className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs text-foreground"
            />

            <input
              type="date"
              aria-label="Due date on or before"
              title="Due date before"
              value={filterDueBefore}
              onChange={(e) => setFilterDueBefore(e.target.value)}
              className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs text-foreground"
            />

            <div className="flex items-center gap-2">
              <input
                type="number"
                min={0}
                max={100}
                aria-label="Minimum progress percentage"
                placeholder="Min % progress"
                value={filterProgressMin}
                onChange={(e) => setFilterProgressMin(e.target.value)}
                className="w-full h-8 rounded-lg border border-border bg-surface px-2.5 text-xs text-foreground"
              />
              <Button type="button" variant="ghost" size="sm" onClick={resetAllFilters} className="h-8 text-xs shrink-0">
                Reset
              </Button>
            </div>
          </div>
        )}

        {/* Active Filter Chips Row */}
        {activeFilterChips.length > 0 && (
          <div className="border-t border-border-subtle px-3 py-2 flex items-center justify-between gap-2 flex-wrap bg-muted/15">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[11px] font-medium text-muted-foreground mr-1">Active:</span>
              {activeFilterChips.map((chip) => (
                <button
                  key={chip.key}
                  type="button"
                  onClick={chip.clear}
                  className="inline-flex items-center gap-1 rounded-md border border-border bg-surface px-2 py-0.5 text-[11px] text-foreground hover:bg-muted/60 transition-colors"
                >
                  <span>{chip.label}</span>
                  <X className="h-3 w-3 text-muted-foreground" />
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={resetAllFilters}
              className="text-[11px] font-medium text-primary hover:underline shrink-0"
            >
              Clear all
            </button>
          </div>
        )}
      </section>

      {error && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-xs text-destructive">
          {error}
        </div>
      )}

      {/* Results Summary Line */}
      {!isLoading && filteredProjects.length > 0 && (
        <div className="flex items-center justify-between text-xs text-muted-foreground px-0.5">
          <span className="font-mono tabular-nums">
            Showing <strong className="font-medium text-foreground">{filteredProjects.length}</strong>{' '}
            {viewMode === 'archived' ? 'archived ' : ''}
            project{filteredProjects.length === 1 ? '' : 's'}
          </span>
          {viewMode === 'kanban' && (
            <span className="hidden sm:inline text-[11px]">
              Drag a card between columns or use its menu to update status
            </span>
          )}
        </div>
      )}

      {/* Main Content */}
      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4" aria-busy="true">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <Skeleton key={i} className="h-56 rounded-xl" />
          ))}
        </div>
      ) : filteredProjects.length === 0 ? (
        <EmptyStatePanel
          variant="projects"
          title={viewMode === 'archived' ? 'No archived projects' : 'No matching projects'}
          description={
            viewMode === 'archived'
              ? 'Projects archived by admins appear here and can be restored anytime.'
              : 'Adjust your search or filters, or start a fresh workspace project.'
          }
          action={
            viewMode !== 'archived' && canCreateProject ? (
              <div className="flex items-center gap-2">
                {activeFilterChips.length > 0 && (
                  <Button type="button" variant="outline" size="sm" onClick={resetAllFilters}>
                    Clear filters
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    setEditingProject(null);
                    setInitialTemplateId(undefined);
                    setFormOpen(true);
                  }}
                >
                  <Plus className="w-4 h-4" />
                  <span>New project</span>
                </Button>
              </div>
            ) : viewMode === 'archived' ? (
              <Button type="button" variant="outline" size="sm" onClick={() => setViewMode('grid')}>
                Return to active projects
              </Button>
            ) : undefined
          }
        />
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredProjects.map((p) => (
            <ProjectCard
              key={p.id}
              project={p}
              canCreateProject={canCreateProject}
              onToggleBookmark={handleToggleBookmark}
              onEdit={(proj) => {
                setEditingProject(proj);
                setFormOpen(true);
              }}
              onManageMembers={setMembersProject}
              onManageDepartments={setDepartmentsProject}
              onDuplicate={setDuplicatingProject}
              onSaveTemplate={setTemplateProject}
              onChangeOwner={setOwnerProject}
              onArchive={setArchivingProject}
              onDelete={setDeletingProject}
              onRefresh={() => fetchAll(true)}
              onNotify={notify}
            />
          ))}
        </div>
      ) : viewMode === 'archived' ? (
        <div className="space-y-3">
          {filteredProjects.map((p) => {
            const perms = p.currentUserPermissions;
            const canRestore = perms ? Boolean(perms.canArchiveProject ?? perms.canEditProject) : true;
            return (
              <div
                key={p.id}
                onClick={() => router.push(`/projects/${p.id}`)}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-border bg-surface p-4 hover:border-border-strong transition-colors cursor-pointer"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <ProjectEmblem icon={p.icon} color={p.color} name={p.name} size="md" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-sm text-foreground truncate">{p.name}</span>
                      <span className="rounded border border-border bg-muted/60 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                        {p.identifierPrefix}
                      </span>
                      <span className="rounded border border-zinc-200 bg-zinc-100 px-2 py-0.5 text-[11px] text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                        Archived
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground mt-0.5 truncate">
                      {p.description || 'No description'} · Archived {p.archivedAt ? formatCompactDate(p.archivedAt) : 'recently'}
                    </p>
                  </div>
                </div>

                <div
                  className="flex items-center gap-2 shrink-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  {canRestore && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setArchivingProject(p)}
                      className="h-8 text-xs gap-1.5"
                    >
                      <ArchiveRestore className="h-3.5 w-3.5 text-emerald-600" />
                      Restore
                    </Button>
                  )}
                  <ProjectActionMenu
                    project={p}
                    canCreateProject={canCreateProject}
                    onEdit={(proj) => {
                      setEditingProject(proj);
                      setFormOpen(true);
                    }}
                    onManageMembers={setMembersProject}
                    onManageDepartments={setDepartmentsProject}
                    onDuplicate={setDuplicatingProject}
                    onSaveTemplate={setTemplateProject}
                    onChangeOwner={setOwnerProject}
                    onArchive={setArchivingProject}
                    onDelete={setDeletingProject}
                    onRefresh={() => fetchAll(true)}
                    onNotify={notify}
                  />
                </div>
              </div>
            );
          })}
        </div>
      ) : viewMode === 'list' ? (
        <div className="rounded-xl border border-border bg-surface divide-y divide-border-subtle overflow-hidden">
          {filteredProjects.map((p) => {
            const statusMeta = getStatusMeta(p.status);
            const priorityMeta = getPriorityMeta(p.priority);
            const visMeta = getVisibilityMeta(p.visibility);
            const VisIcon = visMeta.Icon;
            const deadline = computeDeadlineState(p);
            const clientInfo = getClientClassification(p);
            const totalTasks = p.taskCount ?? 0;
            const completedTasks = p.completedTaskCount ?? 0;
            const progress = Math.max(0, Math.min(100, p.progress ?? 0));
            const hasTasks = totalTasks > 0 || (p.progressCalculationMode === 'MANUAL' && progress > 0);

            return (
              <div
                key={p.id}
                onClick={(e) => {
                  if ((e.target as HTMLElement).closest('button, a, [role="menu"]')) return;
                  router.push(`/projects/${p.id}`);
                }}
                className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 px-4 py-3 hover:bg-muted/25 transition-colors cursor-pointer"
              >
                <div className="flex items-start lg:items-center gap-3 min-w-0 flex-1">
                  <ProjectEmblem icon={p.icon} color={p.color} name={p.name} size="sm" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Link
                        href={`/projects/${p.id}`}
                        className="text-sm font-semibold text-foreground hover:text-primary truncate"
                      >
                        {p.name}
                      </Link>
                      <span className="rounded border border-border bg-muted/60 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                        {p.identifierPrefix}
                      </span>
                      <span className={cn('inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10.5px] font-medium', statusMeta.badgeClass)}>
                        <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: statusMeta.dotColor }} />
                        {statusMeta.label}
                      </span>
                      <span className={cn('inline-flex items-center rounded border px-1.5 py-0.5 text-[10.5px] font-medium', priorityMeta.badgeClass)}>
                        {priorityMeta.label}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground" title={visMeta.description}>
                        <VisIcon className="h-3 w-3" />
                        <span className="hidden sm:inline">{visMeta.label}</span>
                      </span>
                      {clientInfo.isClient && (
                        <span className="inline-flex items-center gap-1 rounded border border-indigo-200/80 bg-indigo-50/70 px-1.5 py-0.5 text-[10.5px] text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300">
                          <Briefcase className="h-2.5 w-2.5" />
                          {clientInfo.label}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground truncate mt-0.5">
                      {p.description || 'No project summary'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-4 flex-wrap lg:flex-nowrap shrink-0">
                  <div className="w-36 space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                      <span className="text-muted-foreground">
                        {hasTasks ? `${completedTasks}/${totalTasks} tasks` : 'No tasks yet'}
                      </span>
                      {hasTasks && <span className="font-medium text-foreground">{progress}%</span>}
                    </div>
                    <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${hasTasks ? progress : 0}%`,
                          backgroundColor: p.color || '#4f46e5',
                        }}
                      />
                    </div>
                  </div>

                  <div className="w-28 text-[11px] font-mono tabular-nums text-muted-foreground">
                    <span className={cn(deadline.tone === 'overdue' && 'text-rose-600 dark:text-rose-400 font-medium')}>
                      {deadline.label}
                    </span>
                  </div>

                  <div className="hidden md:block w-28 truncate text-xs text-foreground">
                    {p.owner?.displayName || 'Unassigned'}
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={(e) => handleToggleBookmark(p, e)}
                      aria-label={p.isBookmarked ? 'Remove favorite' : 'Add favorite'}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:text-amber-500 hover:bg-muted/70"
                    >
                      <Star className={cn('h-3.5 w-3.5', p.isBookmarked && 'fill-amber-400 text-amber-500')} />
                    </button>
                    <ProjectActionMenu
                      project={p}
                      canCreateProject={canCreateProject}
                      onEdit={(proj) => {
                        setEditingProject(proj);
                        setFormOpen(true);
                      }}
                      onManageMembers={setMembersProject}
                      onManageDepartments={setDepartmentsProject}
                      onDuplicate={setDuplicatingProject}
                      onSaveTemplate={setTemplateProject}
                      onChangeOwner={setOwnerProject}
                      onArchive={setArchivingProject}
                      onDelete={setDeletingProject}
                      onRefresh={() => fetchAll(true)}
                      onNotify={notify}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : viewMode === 'table' ? (
        <div className="rounded-xl border border-border bg-surface overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse min-w-[820px]">
            <thead className="bg-muted/35 text-muted-foreground border-b border-border">
              <tr>
                <th className="py-2.5 px-2.5 font-medium">
                  <button type="button" onClick={() => toggleTableSort('name')} className="inline-flex items-center gap-1 hover:text-foreground">
                    Project
                    {sortBy === 'name' && (sortDir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
                  </button>
                </th>
                <th className="py-2.5 px-2 font-medium">Owner</th>
                <th className="py-2.5 px-2 font-medium">Status</th>
                <th className="py-2.5 px-2 font-medium">
                  <button type="button" onClick={() => toggleTableSort('priority')} className="inline-flex items-center gap-1 hover:text-foreground">
                    Priority
                    {sortBy === 'priority' && (sortDir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
                  </button>
                </th>
                <th className="py-2.5 px-2 font-medium">Type</th>
                <th className="py-2.5 px-2 font-medium">Visibility</th>
                <th className="py-2.5 px-2 font-medium">
                  <button type="button" onClick={() => toggleTableSort('progress')} className="inline-flex items-center gap-1 hover:text-foreground">
                    Progress
                    {sortBy === 'progress' && (sortDir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
                  </button>
                </th>
                <th className="py-2.5 px-2 font-medium">Milestones</th>
                <th className="py-2.5 px-2 font-medium">
                  <button type="button" onClick={() => toggleTableSort('dueDate')} className="inline-flex items-center gap-1 hover:text-foreground">
                    Due date
                    {sortBy === 'dueDate' && (sortDir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
                  </button>
                </th>
                <th className="py-2.5 px-2.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {filteredProjects.map((p) => {
                const statusMeta = getStatusMeta(p.status);
                const priorityMeta = getPriorityMeta(p.priority);
                const visMeta = getVisibilityMeta(p.visibility);
                const VisIcon = visMeta.Icon;
                const deadline = computeDeadlineState(p);
                const clientInfo = getClientClassification(p);
                const totalTasks = p.taskCount ?? 0;
                const completedTasks = p.completedTaskCount ?? 0;
                const progress = Math.max(0, Math.min(100, p.progress ?? 0));
                const hasTasks = totalTasks > 0 || (p.progressCalculationMode === 'MANUAL' && progress > 0);

                return (
                  <tr
                    key={p.id}
                    onClick={(e) => {
                      if ((e.target as HTMLElement).closest('button, a, [role="menu"]')) return;
                      router.push(`/projects/${p.id}`);
                    }}
                    className="hover:bg-muted/30 transition-colors cursor-pointer"
                  >
                    <td className="py-2.5 px-2.5">
                      <div className="flex items-center gap-2 min-w-[165px]">
                        <ProjectEmblem icon={p.icon} color={p.color} name={p.name} size="xs" />
                        <div className="min-w-0">
                          <Link href={`/projects/${p.id}`} className="font-medium text-foreground hover:text-primary block truncate max-w-[180px]">
                            {p.name}
                          </Link>
                          <div className="flex items-center gap-1.5 text-[10.5px] text-muted-foreground font-mono">
                            <span>{p.identifierPrefix}</span>
                            {(p.overdueTaskCount ?? 0) > 0 && (
                              <span className="text-rose-600 dark:text-rose-400">· {p.overdueTaskCount} overdue</span>
                            )}
                            {(p.pendingApprovalCount ?? 0) > 0 && (
                              <span className="text-amber-700 dark:text-amber-400 inline-flex items-center gap-0.5">
                                <ShieldAlert className="h-2.5 w-2.5" />
                                {p.pendingApprovalCount}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-2.5 px-2 text-foreground whitespace-nowrap max-w-[130px] truncate">
                      {p.owner?.displayName || '—'}
                    </td>
                    <td className="py-2.5 px-2 whitespace-nowrap">
                      <span className={cn('inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium', statusMeta.badgeClass)}>
                        <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: statusMeta.dotColor }} />
                        {statusMeta.label}
                      </span>
                    </td>
                    <td className="py-2.5 px-2 whitespace-nowrap">
                      <span className={cn('inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium', priorityMeta.badgeClass)}>
                        {priorityMeta.label}
                      </span>
                    </td>
                    <td className="py-2.5 px-2 whitespace-nowrap text-muted-foreground max-w-[110px] truncate">
                      {clientInfo.isClient ? clientInfo.label : 'Internal'}
                    </td>
                    <td className="py-2.5 px-2 whitespace-nowrap text-muted-foreground">
                      <span className="inline-flex items-center gap-1" title={visMeta.description}>
                        <VisIcon className="h-3 w-3" />
                        <span className="hidden 2xl:inline">{visMeta.label}</span>
                        <span className="2xl:hidden">{visMeta.key === 'PUBLIC' ? 'Public' : visMeta.label}</span>
                      </span>
                    </td>
                    <td className="py-2.5 px-2 font-mono tabular-nums whitespace-nowrap">
                      {hasTasks ? (
                        <div className="flex items-center gap-1.5">
                          <div className="w-12 h-1.5 rounded-full bg-muted overflow-hidden">
                            <div
                              className="h-full rounded-full"
                              style={{ width: `${progress}%`, backgroundColor: p.color || '#4f46e5' }}
                            />
                          </div>
                          <span>{progress}%</span>
                          <span className="text-muted-foreground text-[10.5px]">({completedTasks}/{totalTasks})</span>
                        </div>
                      ) : (
                        <span className="text-muted-foreground text-[11px]">No tasks</span>
                      )}
                    </td>
                    <td className="py-2.5 px-2 font-mono tabular-nums text-muted-foreground whitespace-nowrap">
                      {(p.milestoneCount ?? 0) > 0
                        ? `${p.completedMilestoneCount ?? 0}/${p.milestoneCount}`
                        : '—'}
                    </td>
                    <td className="py-2.5 px-2 font-mono tabular-nums whitespace-nowrap">
                      <span className={cn(deadline.tone === 'overdue' ? 'text-rose-600 dark:text-rose-400 font-medium' : 'text-muted-foreground')}>
                        {p.dueDate ? formatCompactDate(p.dueDate) : '—'}
                      </span>
                    </td>
                    <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={(e) => handleToggleBookmark(p, e)}
                          aria-label={p.isBookmarked ? 'Remove favorite' : 'Add favorite'}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:text-amber-500 hover:bg-muted/70"
                        >
                          <Star className={cn('h-3.5 w-3.5', p.isBookmarked && 'fill-amber-400 text-amber-500')} />
                        </button>
                        <ProjectActionMenu
                          project={p}
                          canCreateProject={canCreateProject}
                          onEdit={(proj) => {
                            setEditingProject(proj);
                            setFormOpen(true);
                          }}
                          onManageMembers={setMembersProject}
                          onManageDepartments={setDepartmentsProject}
                          onDuplicate={setDuplicatingProject}
                          onSaveTemplate={setTemplateProject}
                          onChangeOwner={setOwnerProject}
                          onArchive={setArchivingProject}
                          onDelete={setDeletingProject}
                          onRefresh={() => fetchAll(true)}
                          onNotify={notify}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : viewMode === 'kanban' ? (
        <div className="flex gap-3.5 overflow-x-auto pb-2">
          {KANBAN_STATUS_COLUMNS.map((col) => {
            const colProjects = filteredProjects.filter(
              (p) =>
                p.status === col.key ||
                (col.key === 'IN_PROGRESS' && (p.status === 'ACTIVE' || p.status === 'NOT_STARTED')),
            );
            const isDropTarget = dragOverColumn === col.key;

            return (
              <div
                key={col.key}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverColumn(col.key);
                }}
                onDragLeave={() => setDragOverColumn((cur) => (cur === col.key ? null : cur))}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverColumn(null);
                  const id = e.dataTransfer.getData('text/plain') || draggingProjectId;
                  setDraggingProjectId(null);
                  const moved = projects.find((proj) => proj.id === id);
                  if (moved) handleMoveProjectStatus(moved, col.key);
                }}
                className={cn(
                  'w-[270px] shrink-0 xl:flex-1 xl:min-w-[252px] rounded-xl border bg-background/60 p-3 min-h-[440px] flex flex-col transition-colors',
                  isDropTarget ? 'border-primary bg-primary/[0.03]' : 'border-border',
                )}
              >
                <div className="flex items-center justify-between pb-2.5 mb-2.5 border-b border-border-subtle">
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: col.dotColor }} />
                    <span className="text-xs font-semibold text-foreground">{col.label}</span>
                  </div>
                  <span className="rounded-md border border-border bg-surface px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                    {colProjects.length}
                  </span>
                </div>

                <div className="space-y-2.5 flex-1">
                  {colProjects.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-border py-8 px-3 text-center text-[11px] text-muted-foreground">
                      No projects in {col.label.toLowerCase()}
                    </div>
                  ) : (
                    colProjects.map((p) => (
                      <ProjectCard
                        key={p.id}
                        project={p}
                        variant="kanban"
                        canCreateProject={canCreateProject}
                        draggable
                        onDragStart={(e, proj) => {
                          setDraggingProjectId(proj.id);
                          e.dataTransfer.setData('text/plain', proj.id);
                          e.dataTransfer.effectAllowed = 'move';
                        }}
                        onToggleBookmark={handleToggleBookmark}
                        onEdit={(proj) => {
                          setEditingProject(proj);
                          setFormOpen(true);
                        }}
                        onManageMembers={setMembersProject}
                        onManageDepartments={setDepartmentsProject}
                        onDuplicate={setDuplicatingProject}
                        onSaveTemplate={setTemplateProject}
                        onChangeOwner={setOwnerProject}
                        onArchive={setArchivingProject}
                        onDelete={setDeletingProject}
                        onRefresh={() => fetchAll(true)}
                        onNotify={notify}
                      />
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* TIMELINE VIEW */
        <div className="rounded-xl border border-border bg-surface overflow-hidden">
          {(() => {
            const dated = filteredProjects
              .filter((p) => p.startDate || p.dueDate)
              .map((p) => {
                const start = p.startDate ? new Date(p.startDate).getTime() : new Date(p.dueDate!).getTime() - 14 * 86400000;
                const end = p.dueDate ? new Date(p.dueDate).getTime() : start + 21 * 86400000;
                return { p, s: Math.min(start, end), e: Math.max(start, end) };
              });
            const undated = filteredProjects.filter((p) => !p.startDate && !p.dueDate);

            if (dated.length === 0) {
              return (
                <div className="py-12 px-6 text-center space-y-2">
                  <p className="text-sm font-medium text-foreground">No scheduled project timelines yet</p>
                  <p className="text-xs text-muted-foreground">
                    Add start or due dates to your projects to plot schedules and milestones on this timeline.
                  </p>
                </div>
              );
            }

            const nowTs = Date.now();
            const minTs = Math.min(...dated.map((d) => d.s), nowTs - 7 * 86400000);
            const maxTs = Math.max(...dated.map((d) => d.e), nowTs + 14 * 86400000);
            const span = Math.max(maxTs - minTs, 7 * 86400000);
            const todayPct = Math.max(0, Math.min(100, ((nowTs - minTs) / span) * 100));

            const tickCount = 5;
            const ticks = Array.from({ length: tickCount }, (_, i) => {
              const ts = minTs + (span * i) / (tickCount - 1);
              return { pct: (i / (tickCount - 1)) * 100, label: formatCompactDate(new Date(ts).toISOString()) };
            });

            return (
              <div className="overflow-x-auto">
                <div className="min-w-[780px]">
                  {/* Calendar Axis Header */}
                  <div className="flex items-center border-b border-border bg-muted/25 px-4 py-2.5 text-[11px] font-medium text-muted-foreground">
                    <div className="w-60 shrink-0 pr-4">Project &amp; Schedule</div>
                    <div className="flex-1 relative h-5">
                      {ticks.map((tk) => (
                        <span
                          key={tk.pct}
                          style={{ left: `${tk.pct}%` }}
                          className="absolute top-0 -translate-x-1/2 font-mono tabular-nums whitespace-nowrap"
                        >
                          {tk.label}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Tracks */}
                  <div className="divide-y divide-border-subtle">
                    {dated.map(({ p, s, e }) => {
                      const leftPct = Math.max(0, Math.min(92, ((s - minTs) / span) * 100));
                      const widthPct = Math.max(5, Math.min(100 - leftPct, ((e - s) / span) * 100));
                      const progress = Math.max(0, Math.min(100, p.progress ?? 0));
                      const deadline = computeDeadlineState(p);
                      const accent = p.color || '#4f46e5';

                      return (
                        <div key={p.id} className="flex items-center px-4 py-3 hover:bg-muted/20 transition-colors">
                          <div className="w-60 shrink-0 pr-4 min-w-0">
                            <button
                              type="button"
                              onClick={() => router.push(`/projects/${p.id}`)}
                              className="flex items-center gap-2 text-left w-full group"
                            >
                              <ProjectEmblem icon={p.icon} color={p.color} name={p.name} size="xs" />
                              <span className="truncate text-xs font-semibold text-foreground group-hover:text-primary">
                                {p.name}
                              </span>
                            </button>
                            <div className="flex items-center gap-2 mt-0.5 pl-8 text-[10.5px] font-mono tabular-nums text-muted-foreground">
                              <span>{p.identifierPrefix}</span>
                              <span className={cn(deadline.tone === 'overdue' && 'text-rose-600 dark:text-rose-400')}>
                                {deadline.label}
                              </span>
                            </div>
                          </div>

                          <div className="flex-1 relative h-9 rounded-lg bg-muted/30 border border-border-subtle">
                            {/* Today line */}
                            <span
                              title="Today"
                              style={{ left: `${todayPct}%` }}
                              className="absolute top-0 bottom-0 w-px bg-rose-500/70 z-10 pointer-events-none"
                            />

                            {/* Project Bar */}
                            <button
                              type="button"
                              onClick={() => router.push(`/projects/${p.id}`)}
                              title={`${p.name}: ${formatCompactDate(new Date(s).toISOString())} → ${formatCompactDate(new Date(e).toISOString())} (${progress}%)`}
                              style={{
                                left: `${leftPct}%`,
                                width: `${widthPct}%`,
                                backgroundColor: `color-mix(in srgb, ${accent} 18%, var(--surface))`,
                                borderColor: `color-mix(in srgb, ${accent} 45%, var(--border))`,
                              }}
                              className="absolute top-1.5 bottom-1.5 rounded-md border overflow-hidden flex items-center px-2 text-[11px] font-medium text-foreground cursor-pointer hover:brightness-95 transition-all"
                            >
                              <span
                                aria-hidden="true"
                                className="absolute left-0 top-0 bottom-0 opacity-25 pointer-events-none"
                                style={{ width: `${progress}%`, backgroundColor: accent }}
                              />
                              <span className="relative z-10 truncate font-mono tabular-nums">
                                {(p.taskCount ?? 0) > 0 ? `${progress}%` : 'Planned'}
                              </span>
                            </button>

                            {/* Milestone Diamond Markers */}
                            {(p.milestones || []).map((ms) => {
                              const msTs = new Date(ms.targetDate).getTime();
                              if (Number.isNaN(msTs)) return null;
                              const msPct = Math.max(1, Math.min(99, ((msTs - minTs) / span) * 100));
                              const done = ['COMPLETED', 'ACHIEVED'].includes(ms.status);
                              return (
                                <span
                                  key={ms.id}
                                  title={`Milestone: ${ms.title} (${formatCompactDate(ms.targetDate)})`}
                                  style={{ left: `${msPct}%` }}
                                  className={cn(
                                    'absolute top-1/2 -translate-y-1/2 -translate-x-1/2 h-2.5 w-2.5 rotate-45 border z-20',
                                    done
                                      ? 'bg-emerald-500 border-emerald-700'
                                      : ms.isOverdue
                                        ? 'bg-rose-500 border-rose-700'
                                        : 'bg-surface border-primary',
                                  )}
                                />
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {undated.length > 0 && (
                    <div className="border-t border-border bg-muted/15 px-4 py-3 flex items-center justify-between gap-3 flex-wrap text-xs">
                      <span className="text-muted-foreground">
                        {undated.length} unscheduled project{undated.length === 1 ? '' : 's'} without dates:
                      </span>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {undated.map((u) => (
                          <button
                            key={u.id}
                            type="button"
                            onClick={() => {
                              setEditingProject(u);
                              setFormOpen(true);
                            }}
                            className="rounded-md border border-border bg-surface px-2 py-1 text-[11px] font-medium text-foreground hover:border-primary/40"
                          >
                            {u.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* Templates Picker Modal */}
      <Dialog open={templatesModalOpen} onOpenChange={(o) => !o && setTemplatesModalOpen(false)} className="max-w-lg">
        <DialogContent className="bg-surface border border-border rounded-xl p-0 overflow-hidden">
          <DialogHeader className="px-5 py-4 border-b border-border bg-muted/20">
            <DialogTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
              <LayoutTemplate className="h-4 w-4 text-primary" />
              <span>Project templates</span>
            </DialogTitle>
            <p className="text-xs text-muted-foreground mt-0.5">
              Start a structured project with pre-configured task groups, tasks, and milestones.
            </p>
          </DialogHeader>
          <div className="p-5 max-h-[60vh] overflow-y-auto space-y-2.5">
            {templatesLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-14 rounded-lg" />
                <Skeleton className="h-14 rounded-lg" />
              </div>
            ) : workspaceTemplates.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border p-6 text-center text-xs text-muted-foreground space-y-2">
                <p>No reusable templates saved in this workspace yet.</p>
                <p>Open any project menu and select &ldquo;Save as template&rdquo; to create one.</p>
              </div>
            ) : (
              workspaceTemplates.map((tpl) => (
                <div
                  key={tpl.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background/60 p-3 hover:border-border-strong transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <ProjectEmblem icon={tpl.icon} color={tpl.color} name={tpl.name} size="sm" />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-foreground truncate">{tpl.name}</p>
                      <p className="text-[11px] text-muted-foreground truncate">
                        {tpl.description || `${tpl.category || 'general'} template`}
                      </p>
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setTemplatesModalOpen(false);
                      setEditingProject(null);
                      setInitialTemplateId(tpl.id);
                      setFormOpen(true);
                    }}
                    className="h-7 px-2.5 text-xs shrink-0"
                  >
                    Use template
                  </Button>
                </div>
              ))
            )}
          </div>
          <DialogFooter className="px-5 py-3 border-t border-border bg-muted/20 flex items-center justify-between sm:justify-between">
            <Link
              href="/templates"
              className="text-xs font-medium text-primary hover:underline"
              onClick={() => setTemplatesModalOpen(false)}
            >
              Open full template library
            </Link>
            <Button type="button" variant="outline" size="sm" onClick={() => setTemplatesModalOpen(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Core Workspace Modals */}
      {workspace && (
        <>
          <ProjectFormModal
            isOpen={formOpen}
            onClose={() => {
              setFormOpen(false);
              setEditingProject(null);
              setInitialTemplateId(undefined);
            }}
            workspaceId={workspace.id}
            project={editingProject}
            currentUserId={user?.id}
            initialTemplateId={initialTemplateId}
            onSaved={(savedProj) => {
              if (!editingProject && savedProj?.id) {
                router.push(`/projects/${savedProj.id}`);
              } else {
                fetchAll(true);
              }
            }}
          />
          <DuplicateProjectModal
            isOpen={Boolean(duplicatingProject)}
            onClose={() => setDuplicatingProject(null)}
            project={duplicatingProject}
            onDuplicated={(newProj) => router.push(`/projects/${newProj.id}`)}
          />
          <SaveProjectTemplateModal
            isOpen={Boolean(templateProject)}
            onClose={() => setTemplateProject(null)}
            project={templateProject}
            onSaved={() => notify('success', 'Project saved as a reusable template.')}
          />
          <ArchiveProjectModal
            isOpen={Boolean(archivingProject)}
            onClose={() => setArchivingProject(null)}
            project={archivingProject}
            onCompleted={(updated) => {
              notify(
                'success',
                updated?.status === 'ARCHIVED'
                  ? 'Project moved to Archive.'
                  : 'Project restored to active portfolio.',
              );
              fetchAll(true);
            }}
          />
          <DeleteProjectModal
            isOpen={Boolean(deletingProject)}
            onClose={() => setDeletingProject(null)}
            project={deletingProject}
            onDeleted={() => {
              notify('success', 'Project deleted.');
              fetchAll(true);
            }}
          />
          <ChangeOwnerModal
            isOpen={Boolean(ownerProject)}
            onClose={() => setOwnerProject(null)}
            project={ownerProject}
            workspaceId={workspace.id}
            onUpdated={() => {
              notify('success', 'Project owner updated.');
              fetchAll(true);
            }}
          />
          <ManageProjectMembersModal
            isOpen={Boolean(membersProject)}
            onClose={() => setMembersProject(null)}
            project={membersProject}
            workspaceId={workspace.id}
            workspaceMembers={members}
            onUpdated={() => fetchAll(true)}
          />
          <ManageProjectDepartmentsModal
            isOpen={Boolean(departmentsProject)}
            onClose={() => setDepartmentsProject(null)}
            project={departmentsProject}
            workspaceId={workspace.id}
            workspaceDepartments={departments}
            onUpdated={() => fetchAll(true)}
          />
        </>
      )}

      <IncompleteTasksCompletionModal
        isOpen={Boolean(pendingStatusPrompt)}
        onClose={() => setPendingStatusPrompt(null)}
        projectName={pendingStatusPrompt?.project.name || ''}
        incompleteCount={pendingStatusPrompt?.incompleteCount || 0}
        onConfirmComplete={() =>
          pendingStatusPrompt
            ? handleMoveProjectStatus(
                pendingStatusPrompt.project,
                pendingStatusPrompt.status,
                true,
              )
            : Promise.resolve()
        }
      />

      {notice && (
        <div
          role="status"
          className={cn(
            'fixed bottom-4 left-1/2 z-[90] -translate-x-1/2 rounded-xl border px-4 py-2.5 text-xs font-medium shadow-lg',
            notice.tone === 'error'
              ? 'border-destructive/30 bg-surface text-destructive'
              : 'border-border bg-surface text-foreground',
          )}
        >
          {notice.message}
        </div>
      )}
    </div>
  );
}
