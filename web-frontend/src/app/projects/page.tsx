'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import {
  FolderKanban,
  Plus,
  Search,
  CheckCircle2,
  LayoutGrid,
  List,
  Table as TableIcon,
  Kanban,
  Clock,
  Archive,
  AlertTriangle,
  PauseCircle,
  CalendarClock,
  Layers,
  Lock,
  Globe,
  Shield,
  SlidersHorizontal,
  ArrowUpDown,
  Star,
  Briefcase,
} from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Avatar } from '@/components/ui/Avatar';
import { Skeleton } from '@/components/ui/Skeleton';
import { projectsApi, Project, ProjectSummaryStats } from '@/lib/api/projects.api';
import { workspacesApi, WorkspaceMember } from '@/lib/api/workspaces.api';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { useRealtimeChannel } from '@/lib/realtime/useRealtime';
import { ProjectFormModal } from '@/components/projects/ProjectFormModal';
import { ProjectActionMenu } from '@/components/projects/ProjectActionMenu';
import {
  DuplicateProjectModal,
  SaveProjectTemplateModal,
  DeleteProjectModal,
  ChangeOwnerModal,
} from '@/components/projects/ProjectLifecycleModals';

type ProjectsViewMode = 'grid' | 'list' | 'table' | 'kanban' | 'timeline' | 'archived';

const STATUS_LABELS: Record<string, string> = {
  PLANNING: 'Planning',
  NOT_STARTED: 'Not Started',
  IN_PROGRESS: 'In Progress',
  ACTIVE: 'In Progress',
  ON_HOLD: 'On Hold',
  UNDER_REVIEW: 'Under Review',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
  ARCHIVED: 'Archived',
};

const PRIORITY_COLORS: Record<string, string> = {
  URGENT: 'text-destructive border-destructive/30 bg-destructive/10',
  HIGH: 'text-amber-600 border-amber-500/30 bg-amber-500/10',
  MEDIUM: 'text-primary border-primary/30 bg-primary/10',
  LOW: 'text-muted-foreground border-border bg-muted/40',
};

export default function ProjectsPage() {
  const router = useRouter();
  const { user } = useAuth();

  const [projects, setProjects] = useState<Project[]>([]);
  const [summary, setSummary] = useState<ProjectSummaryStats>({
    totalProjects: 0,
    activeProjects: 0,
    completedProjects: 0,
    overdueProjects: 0,
    onHoldProjects: 0,
    upcomingDeadlines: 0,
  });
  const { activeWorkspace: workspace, activeWorkspaceId, workspaceEpoch } = useWorkspace();
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [departments, setDepartments] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Views & Filters
  const [viewMode, setViewMode] = useState<ProjectsViewMode>('grid');
  const [quickFilter, setQuickFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [filterOwner, setFilterOwner] = useState('');
  const [filterDepartment, setFilterDepartment] = useState('');
  const [filterMember, setFilterMember] = useState('');
  const [filterPriority, setFilterPriority] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterVisibility, setFilterVisibility] = useState('');
  const [filterProgressMin, setFilterProgressMin] = useState('');
  const [filterDueBefore, setFilterDueBefore] = useState('');
  const [sortBy, setSortBy] = useState('createdAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [showFiltersPanel, setShowFiltersPanel] = useState(false);

  // Modals
  const [formOpen, setFormOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [duplicatingProject, setDuplicatingProject] = useState<Project | null>(null);
  const [templateProject, setTemplateProject] = useState<Project | null>(null);
  const [deletingProject, setDeletingProject] = useState<Project | null>(null);
  const [ownerProject, setOwnerProject] = useState<Project | null>(null);

  // Load saved preferences once workspace is known
  useEffect(() => {
    if (!workspace?.id || typeof window === 'undefined') return;
    try {
      const saved = localStorage.getItem(`atmp_projects_prefs_${workspace.id}`);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.viewMode) setViewMode(parsed.viewMode);
        if (parsed.sortBy) setSortBy(parsed.sortBy);
        if (parsed.sortDir) setSortDir(parsed.sortDir);
        if (parsed.filterStatus) setFilterStatus(parsed.filterStatus);
        if (parsed.filterPriority) setFilterPriority(parsed.filterPriority);
      }
    } catch {
      // Ignore invalid local storage
    }
  }, [workspace?.id]);

  useEffect(() => {
    if (!workspace?.id || typeof window === 'undefined') return;
    try {
      localStorage.setItem(
        `atmp_projects_prefs_${workspace.id}`,
        JSON.stringify({ viewMode, sortBy, sortDir, filterStatus, filterPriority }),
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [workspace?.id, viewMode, sortBy, sortDir, filterStatus, filterPriority]);

  const fetchAll = async () => {
    if (!activeWorkspaceId) {
      setProjects([]);
      setMembers([]);
      setDepartments([]);
      setIsLoading(false);
      return;
    }
    try {
      setIsLoading(true);
      setError(null);

      const [projList, sumStats, wsMems, wsDepts] = await Promise.all([
        projectsApi.getProjects(activeWorkspaceId, {
          quickFilter: viewMode === 'archived' ? 'archived' : quickFilter,
          includeArchived: viewMode === 'archived' || quickFilter === 'archived',
        }),
        projectsApi.getWorkspaceSummary(activeWorkspaceId).catch(() => summary),
        workspacesApi.getMembers(activeWorkspaceId).catch(() => []),
        workspacesApi.getDepartments(activeWorkspaceId).catch(() => []),
      ]);

      setProjects(projList);
      setSummary(sumStats);
      setMembers(wsMems);
      setDepartments(wsDepts);
    } catch (err: any) {
      setError(err?.message || 'Unable to load projects');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchAll();
  }, [viewMode === 'archived', quickFilter, activeWorkspaceId, workspaceEpoch]);

  useRealtimeChannel(workspace?.id ? `workspace:${workspace.id}` : null, {
    'project.created': () => fetchAll(),
    'project.updated': () => fetchAll(),
    'project.status.changed': () => fetchAll(),
    'project.completed': () => fetchAll(),
  });

  const filteredProjects = useMemo(() => {
    const now = new Date();
    const list = projects.filter((p) => {
      if (viewMode === 'archived' || quickFilter === 'archived') {
        if (p.status !== 'ARCHIVED') return false;
      } else if (p.status === 'ARCHIVED') {
        return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const match =
          p.name.toLowerCase().includes(q) ||
          p.identifierPrefix.toLowerCase().includes(q) ||
          (p.description || '').toLowerCase().includes(q);
        if (!match) return false;
      }
      if (filterOwner && p.ownerId !== filterOwner) return false;
      if (filterPriority && p.priority !== filterPriority) return false;
      if (filterStatus) {
        if (filterStatus === 'OVERDUE') {
          if (!p.dueDate || new Date(p.dueDate) >= now || ['COMPLETED', 'CANCELLED'].includes(p.status)) {
            return false;
          }
        } else if (filterStatus === 'ACTIVE_GROUP') {
          if (!['ACTIVE', 'IN_PROGRESS', 'UNDER_REVIEW', 'PLANNING', 'NOT_STARTED'].includes(p.status)) {
            return false;
          }
        } else if (p.status !== filterStatus && !(filterStatus === 'IN_PROGRESS' && p.status === 'ACTIVE')) {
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
      if (filterProgressMin && (p.progress ?? 0) < Number(filterProgressMin)) return false;
      if (filterDueBefore && (!p.dueDate || new Date(p.dueDate) > new Date(filterDueBefore))) return false;
      return true;
    });

    return [...list].sort((a, b) => {
      let cmp = 0;
      if (sortBy === 'name') cmp = a.name.localeCompare(b.name);
      else if (sortBy === 'progress') cmp = (a.progress ?? 0) - (b.progress ?? 0);
      else if (sortBy === 'priority') {
        const rank: Record<string, number> = { URGENT: 4, HIGH: 3, MEDIUM: 2, LOW: 1, NONE: 0 };
        cmp = (rank[a.priority] || 0) - (rank[b.priority] || 0);
      } else if (sortBy === 'status') cmp = (a.status || '').localeCompare(b.status || '');
      else if (sortBy === 'startDate') {
        cmp = (a.startDate ? new Date(a.startDate).getTime() : 0) - (b.startDate ? new Date(b.startDate).getTime() : 0);
      } else if (sortBy === 'dueDate') {
        cmp = (a.dueDate ? new Date(a.dueDate).getTime() : Infinity) - (b.dueDate ? new Date(b.dueDate).getTime() : Infinity);
      } else {
        cmp = new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [
    projects,
    viewMode,
    searchQuery,
    filterOwner,
    filterDepartment,
    filterMember,
    filterPriority,
    filterStatus,
    filterVisibility,
    filterProgressMin,
    filterDueBefore,
    sortBy,
    sortDir,
  ]);

  const visibilityIcon = (vis: string) => {
    const normalized = vis === 'WORKSPACE' ? 'PUBLIC' : vis;
    if (normalized === 'PRIVATE') return <Lock className="w-3 h-3 text-amber-500" />;
    if (normalized === 'RESTRICTED') return <Shield className="w-3 h-3 text-purple-500" />;
    return <Globe className="w-3 h-3 text-emerald-500" />;
  };

  const viewButtons: Array<{ id: ProjectsViewMode; label: string; icon: any }> = [
    { id: 'grid', label: 'Grid', icon: LayoutGrid },
    { id: 'list', label: 'List', icon: List },
    { id: 'table', label: 'Table', icon: TableIcon },
    { id: 'kanban', label: 'Kanban', icon: Kanban },
    { id: 'timeline', label: 'Timeline', icon: Clock },
    { id: 'archived', label: 'Archived', icon: Archive },
  ];

  const summaryCards = [
    { label: 'Total Projects', value: summary.totalProjects, icon: Layers, color: 'text-foreground', onClick: () => setFilterStatus('') },
    { label: 'Active Projects', value: summary.activeProjects, icon: FolderKanban, color: 'text-primary', onClick: () => setFilterStatus('ACTIVE_GROUP') },
    { label: 'Completed Projects', value: summary.completedProjects, icon: CheckCircle2, color: 'text-emerald-500', onClick: () => setFilterStatus('COMPLETED') },
    { label: 'Overdue Projects', value: summary.overdueProjects, icon: AlertTriangle, color: 'text-destructive', onClick: () => setFilterStatus('OVERDUE') },
    { label: 'On Hold Projects', value: summary.onHoldProjects, icon: PauseCircle, color: 'text-amber-500', onClick: () => setFilterStatus('ON_HOLD') },
    { label: 'Upcoming Deadlines', value: summary.upcomingDeadlines, icon: CalendarClock, color: 'text-info', onClick: () => setSortBy('dueDate') },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-foreground tracking-tight flex items-center gap-2.5">
            <FolderKanban className="w-6 h-6 text-primary" />
            <span>Projects</span>
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Organize projects, manage teams, track milestones and monitor progress from one place.
          </p>
        </div>

        <Button
          size="sm"
          onClick={() => {
            setEditingProject(null);
            setFormOpen(true);
          }}
          className="gap-1.5 text-xs font-semibold self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>New Project</span>
        </Button>
      </div>

      {/* 6 Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {summaryCards.map((card) => {
          const Icon = card.icon;
          return (
            <Card
              key={card.label}
              onClick={card.onClick}
              className="p-3.5 cursor-pointer hover:border-primary/50 transition-all"
            >
              <div className="flex items-center justify-between text-muted-foreground mb-1">
                <span className="text-[10px] font-bold uppercase tracking-wider truncate">{card.label}</span>
                <Icon className={`w-3.5 h-3.5 shrink-0 ${card.color}`} />
              </div>
              <p className={`text-xl font-extrabold ${card.color}`}>{card.value}</p>
            </Card>
          );
        })}
      </div>

      {/* Toolbar: Quick Filters, Search, View Switcher, Filters, Sort */}
      <div className="rounded-2xl border border-border bg-card p-3 space-y-3">
        <div className="flex flex-wrap items-center gap-1.5 border-b border-border/60 pb-2.5">
          {[
            { id: 'all', label: 'All Projects' },
            { id: 'my', label: 'My Projects' },
            { id: 'managed', label: 'Managed by Me' },
            { id: 'favorites', label: '★ Favorites' },
            { id: 'recent', label: 'Recently Viewed' },
            { id: 'active', label: 'Active' },
            { id: 'client_projects', label: 'Client Projects' },
            { id: 'internal_projects', label: 'Internal Only' },
            { id: 'overdue', label: 'Overdue' },
            { id: 'completed', label: 'Completed' },
          ].map((qf) => (
            <button
              key={qf.id}
              type="button"
              onClick={() => {
                setQuickFilter(qf.id);
                if (viewMode === 'archived') setViewMode('grid');
              }}
              className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors ${
                quickFilter === qf.id && viewMode !== 'archived'
                  ? 'bg-primary text-primary-foreground shadow-xs'
                  : 'bg-muted/60 text-muted-foreground hover:text-foreground hover:bg-muted'
              }`}
            >
              {qf.label}
            </button>
          ))}
        </div>

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 absolute left-3 top-2.5 text-muted-foreground" />
            <input
              type="text"
              placeholder="Search projects by name, key, or description..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full h-9 rounded-xl border border-border bg-input pl-9 pr-4 text-xs text-foreground placeholder:text-muted-foreground focus:outline-hidden focus:ring-1 focus:ring-primary"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* 6 View Modes */}
            <div className="flex items-center rounded-xl border border-border bg-muted/40 p-0.5 overflow-x-auto">
              {viewButtons.map((vb) => {
                const Icon = vb.icon;
                return (
                  <button
                    key={vb.id}
                    type="button"
                    onClick={() => setViewMode(vb.id)}
                    className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap ${
                      viewMode === vb.id
                        ? 'bg-primary text-primary-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{vb.label}</span>
                  </button>
                );
              })}
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShowFiltersPanel(!showFiltersPanel)}
              className="h-8 text-xs gap-1"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Filters</span>
            </Button>

            <div className="flex items-center gap-1">
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                className="h-8 rounded-lg border border-border bg-input px-2 text-xs text-foreground"
              >
                <option value="createdAt">Sort: Recent</option>
                <option value="name">Sort: Name</option>
                <option value="progress">Sort: Progress</option>
                <option value="priority">Sort: Priority</option>
                <option value="status">Sort: Status</option>
                <option value="startDate">Sort: Start Date</option>
                <option value="dueDate">Sort: Due Date</option>
              </select>
              <button
                type="button"
                onClick={() => setSortDir(sortDir === 'asc' ? 'desc' : 'asc')}
                className="h-8 px-2 rounded-lg border border-border bg-input text-xs hover:bg-muted"
                title="Toggle Sort Direction"
              >
                <ArrowUpDown className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Expanded Filter Panel */}
        {showFiltersPanel && (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 pt-2 border-t border-border">
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="h-8 rounded-lg border border-border bg-input px-2 text-xs"
            >
              <option value="">All Statuses</option>
              <option value="PLANNING">Planning</option>
              <option value="NOT_STARTED">Not Started</option>
              <option value="IN_PROGRESS">In Progress</option>
              <option value="ON_HOLD">On Hold</option>
              <option value="UNDER_REVIEW">Under Review</option>
              <option value="COMPLETED">Completed</option>
              <option value="CANCELLED">Cancelled</option>
              <option value="OVERDUE">Overdue</option>
            </select>

            <select
              value={filterPriority}
              onChange={(e) => setFilterPriority(e.target.value)}
              className="h-8 rounded-lg border border-border bg-input px-2 text-xs"
            >
              <option value="">All Priorities</option>
              <option value="URGENT">Urgent</option>
              <option value="HIGH">High</option>
              <option value="MEDIUM">Medium</option>
              <option value="LOW">Low</option>
            </select>

            <select
              value={filterVisibility}
              onChange={(e) => setFilterVisibility(e.target.value)}
              className="h-8 rounded-lg border border-border bg-input px-2 text-xs"
            >
              <option value="">All Visibility</option>
              <option value="PUBLIC">Public</option>
              <option value="PRIVATE">Private</option>
              <option value="RESTRICTED">Restricted</option>
            </select>

            <select
              value={filterOwner}
              onChange={(e) => setFilterOwner(e.target.value)}
              className="h-8 rounded-lg border border-border bg-input px-2 text-xs"
            >
              <option value="">All Owners</option>
              {members.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.user.displayName || m.user.phoneNumber}
                </option>
              ))}
            </select>

            <select
              value={filterDepartment}
              onChange={(e) => setFilterDepartment(e.target.value)}
              className="h-8 rounded-lg border border-border bg-input px-2 text-xs"
            >
              <option value="">All Departments</option>
              {departments.map((d: any) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>

            <select
              value={filterMember}
              onChange={(e) => setFilterMember(e.target.value)}
              className="h-8 rounded-lg border border-border bg-input px-2 text-xs"
            >
              <option value="">Any Member</option>
              {members.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.user.displayName || m.user.phoneNumber}
                </option>
              ))}
            </select>

            <input
              type="number"
              min="0"
              max="100"
              placeholder="Min % progress"
              value={filterProgressMin}
              onChange={(e) => setFilterProgressMin(e.target.value)}
              className="h-8 rounded-lg border border-border bg-input px-2 text-xs"
            />

            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setFilterOwner('');
                setFilterDepartment('');
                setFilterMember('');
                setFilterPriority('');
                setFilterStatus('');
                setFilterVisibility('');
                setFilterProgressMin('');
                setFilterDueBefore('');
                setSearchQuery('');
              }}
              className="h-8 text-xs"
            >
              Reset
            </Button>
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-xs text-destructive">
          {error}
        </div>
      )}

      {/* Main Content */}
      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-48 rounded-2xl" />
          ))}
        </div>
      ) : filteredProjects.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border p-12 text-center bg-card/40">
          <FolderKanban className="w-10 h-10 text-muted-foreground mx-auto mb-2 opacity-50" />
          <h3 className="text-sm font-semibold text-foreground">
            {viewMode === 'archived' ? 'No archived projects' : 'No projects found'}
          </h3>
          <p className="text-xs text-muted-foreground mt-1 max-w-sm mx-auto">
            {viewMode === 'archived'
              ? 'Archived projects will appear here and can be restored anytime.'
              : 'Create a project or adjust your filters to view projects.'}
          </p>
          {viewMode !== 'archived' && (
            <Button
              size="sm"
              onClick={() => {
                setEditingProject(null);
                setFormOpen(true);
              }}
              className="mt-4 gap-1.5 text-xs"
            >
              <Plus className="w-4 h-4" />
              <span>Create Project</span>
            </Button>
          )}
        </div>
      ) : viewMode === 'grid' || viewMode === 'archived' ? (
        /* GRID / ARCHIVED CARD VIEW */
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredProjects.map((p) => {
            const pct = Math.round(p.progress ?? 0);
            return (
              <Card
                key={p.id}
                onClick={() => router.push(`/projects/${p.id}`)}
                className="p-5 hover:shadow-md hover:border-primary/50 transition-all cursor-pointer flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className="w-10 h-10 rounded-xl flex items-center justify-center text-white text-lg shadow-xs shrink-0"
                        style={{ backgroundColor: p.color || '#4f46e5' }}
                      >
                        {p.icon || p.identifierPrefix.slice(0, 2)}
                      </div>
                      <div className="min-w-0">
                        <h3 className="font-bold text-foreground text-sm truncate">{p.name}</h3>
                        <div className="flex items-center gap-1.5 mt-0.5">
                          <span className="text-[10px] font-mono font-bold text-muted-foreground">
                            {p.identifierPrefix}
                          </span>
                          {visibilityIcon(p.visibility)}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={async (e) => {
                          e.stopPropagation();
                          if (p.isBookmarked) await projectsApi.unbookmarkProject(p.id);
                          else await projectsApi.bookmarkProject(p.id);
                          fetchAll();
                        }}
                        className={`p-1 rounded-md hover:bg-muted transition-colors ${
                          p.isBookmarked ? 'text-amber-500' : 'text-muted-foreground'
                        }`}
                        title={p.isBookmarked ? 'Remove favorite' : 'Favorite project'}
                      >
                        <Star className={`w-3.5 h-3.5 ${p.isBookmarked ? 'fill-amber-400' : ''}`} />
                      </button>
                      <Badge variant="outline" className={`text-[10px] ${PRIORITY_COLORS[p.priority] || ''}`}>
                        {p.priority}
                      </Badge>
                      <ProjectActionMenu
                        project={p}
                        onEdit={(proj) => {
                          setEditingProject(proj);
                          setFormOpen(true);
                        }}
                        onDuplicate={setDuplicatingProject}
                        onSaveTemplate={setTemplateProject}
                        onChangeOwner={setOwnerProject}
                        onDelete={setDeletingProject}
                        onRefresh={fetchAll}
                      />
                    </div>
                  </div>

                  <p className="text-xs text-muted-foreground mt-3 line-clamp-2 min-h-[32px]">
                    {(p.description || 'No description provided.').replace(/<[^>]+>/g, ' ')}
                  </p>

                  {p.departments && p.departments.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-2">
                      {p.departments.slice(0, 3).map((d) => (
                        <span
                          key={d.departmentId}
                          className="px-1.5 py-0.5 rounded bg-muted text-[10px] font-medium text-muted-foreground"
                        >
                          {d.department.name}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="mt-4 pt-3 border-t border-border space-y-2.5">
                  <div>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-muted-foreground font-medium">
                        {STATUS_LABELS[p.status] || p.status}
                      </span>
                      <span className="font-bold text-foreground">{pct}%</span>
                    </div>
                    <div className="h-1.5 w-full bg-muted rounded-full overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{ width: `${pct}%`, backgroundColor: p.color || '#4f46e5' }}
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <div className="flex items-center -space-x-1.5">
                      {(p.members || []).slice(0, 4).map((m) => (
                        <Avatar
                          key={m.userId}
                          name={m.user?.displayName || 'M'}
                          src={m.user?.avatarUrl || undefined}
                          size="sm"
                          className="h-5 w-5 border border-card"
                        />
                      ))}
                      {(p.memberCount || 0) > 4 && (
                        <span className="pl-2 text-[10px] font-semibold">
                          +{(p.memberCount || 0) - 4}
                        </span>
                      )}
                    </div>

                    <span>
                      {p.completedTaskCount || 0}/{p.taskCount || 0} tasks
                      {(p.clientCount || 0) > 0 ? ` · ${p.clientCount} client${p.clientCount === 1 ? '' : 's'}` : ''}
                      {p.dueDate ? ` · Due ${new Date(p.dueDate).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : ''}
                    </span>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      ) : viewMode === 'list' ? (
        /* LIST VIEW */
        <div className="rounded-2xl border border-border bg-card divide-y divide-border overflow-hidden">
          {filteredProjects.map((p) => (
            <div
              key={p.id}
              onClick={() => router.push(`/projects/${p.id}`)}
              className="flex items-center justify-between p-4 hover:bg-muted/40 transition-colors cursor-pointer gap-4"
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <div
                  className="w-9 h-9 rounded-xl flex items-center justify-center text-white font-bold text-sm shrink-0"
                  style={{ backgroundColor: p.color || '#4f46e5' }}
                >
                  {p.icon || p.identifierPrefix.slice(0, 2)}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h4 className="text-sm font-bold text-foreground truncate">{p.name}</h4>
                    <span className="text-[10px] font-mono text-muted-foreground">{p.identifierPrefix}</span>
                    {visibilityIcon(p.visibility)}
                  </div>
                  <p className="text-xs text-muted-foreground truncate">
                    {(p.description || 'No description').replace(/<[^>]+>/g, ' ')}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-4 shrink-0">
                <div className="hidden md:block w-28">
                  <div className="flex justify-between text-[10px] mb-1">
                    <span className="text-muted-foreground">{p.completedTaskCount || 0}/{p.taskCount || 0}</span>
                    <span className="font-bold">{Math.round(p.progress ?? 0)}%</span>
                  </div>
                  <div className="h-1.5 bg-muted rounded-full overflow-hidden">
                    <div className="h-full bg-primary" style={{ width: `${Math.round(p.progress ?? 0)}%` }} />
                  </div>
                </div>
                <Badge variant="outline" className={`text-[10px] hidden sm:inline-flex ${PRIORITY_COLORS[p.priority] || ''}`}>
                  {p.priority}
                </Badge>
                <Badge variant="secondary" className="text-[10px]">
                  {STATUS_LABELS[p.status] || p.status}
                </Badge>
                <ProjectActionMenu
                  project={p}
                  onEdit={(proj) => {
                    setEditingProject(proj);
                    setFormOpen(true);
                  }}
                  onDuplicate={setDuplicatingProject}
                  onSaveTemplate={setTemplateProject}
                  onChangeOwner={setOwnerProject}
                  onDelete={setDeletingProject}
                  onRefresh={fetchAll}
                />
              </div>
            </div>
          ))}
        </div>
      ) : viewMode === 'table' ? (
        /* TABLE VIEW */
        <div className="rounded-2xl border border-border bg-card overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-muted/40 border-b border-border text-muted-foreground uppercase font-semibold">
              <tr>
                <th className="p-3">Project</th>
                <th className="p-3">Owner</th>
                <th className="p-3">Status</th>
                <th className="p-3">Priority</th>
                <th className="p-3">Visibility</th>
                <th className="p-3">Progress</th>
                <th className="p-3">Start Date</th>
                <th className="p-3">Due Date</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredProjects.map((p) => (
                <tr
                  key={p.id}
                  onClick={() => router.push(`/projects/${p.id}`)}
                  className="hover:bg-muted/30 cursor-pointer"
                >
                  <td className="p-3 font-semibold text-foreground flex items-center gap-2">
                    <span>{p.icon || '📁'}</span>
                    <span>{p.name}</span>
                    <span className="font-mono text-[10px] text-muted-foreground">({p.identifierPrefix})</span>
                  </td>
                  <td className="p-3 text-muted-foreground">{p.owner?.displayName || '—'}</td>
                  <td className="p-3">
                    <Badge variant="secondary" className="text-[10px]">
                      {STATUS_LABELS[p.status] || p.status}
                    </Badge>
                  </td>
                  <td className="p-3">
                    <Badge variant="outline" className={`text-[10px] ${PRIORITY_COLORS[p.priority] || ''}`}>
                      {p.priority}
                    </Badge>
                  </td>
                  <td className="p-3">
                    <span className="inline-flex items-center gap-1">
                      {visibilityIcon(p.visibility)}
                      <span>{p.visibility === 'WORKSPACE' ? 'PUBLIC' : p.visibility}</span>
                    </span>
                  </td>
                  <td className="p-3 font-mono font-semibold">{Math.round(p.progress ?? 0)}%</td>
                  <td className="p-3 font-mono text-muted-foreground">
                    {p.startDate ? new Date(p.startDate).toLocaleDateString() : '—'}
                  </td>
                  <td className="p-3 font-mono text-muted-foreground">
                    {p.dueDate ? new Date(p.dueDate).toLocaleDateString() : '—'}
                  </td>
                  <td className="p-3 text-right">
                    <ProjectActionMenu
                      project={p}
                      onEdit={(proj) => {
                        setEditingProject(proj);
                        setFormOpen(true);
                      }}
                      onDuplicate={setDuplicatingProject}
                      onSaveTemplate={setTemplateProject}
                      onChangeOwner={setOwnerProject}
                      onDelete={setDeletingProject}
                      onRefresh={fetchAll}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : viewMode === 'kanban' ? (
        /* KANBAN VIEW BY PROJECT STATUS */
        <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-4 overflow-x-auto">
          {(['PLANNING', 'IN_PROGRESS', 'ON_HOLD', 'UNDER_REVIEW', 'COMPLETED'] as const).map((colStatus) => {
            const colProjects = filteredProjects.filter(
              (p) => p.status === colStatus || (colStatus === 'IN_PROGRESS' && (p.status === 'ACTIVE' || p.status === 'NOT_STARTED')),
            );
            return (
              <div key={colStatus} className="rounded-2xl border border-border bg-muted/20 p-3 min-h-[420px] flex flex-col">
                <div className="flex items-center justify-between pb-2 mb-2 border-b border-border">
                  <span className="text-xs font-bold uppercase tracking-wider">{STATUS_LABELS[colStatus]}</span>
                  <span className="px-2 py-0.5 rounded-full bg-muted text-[10px] font-bold">{colProjects.length}</span>
                </div>
                <div className="space-y-2.5 flex-1">
                  {colProjects.map((p) => (
                    <Card
                      key={p.id}
                      onClick={() => router.push(`/projects/${p.id}`)}
                      className="p-3 cursor-pointer hover:border-primary/50 space-y-2"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold truncate">{p.icon || '📁'} {p.name}</span>
                        <Badge variant="outline" className="text-[9px]">{p.priority}</Badge>
                      </div>
                      <div className="h-1.5 bg-muted rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full"
                          style={{ width: `${Math.round(p.progress ?? 0)}%`, backgroundColor: p.color || '#4f46e5' }}
                        />
                      </div>
                      <div className="flex justify-between text-[10px] text-muted-foreground">
                        <span>{Math.round(p.progress ?? 0)}%</span>
                        <span>{p.dueDate ? new Date(p.dueDate).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : 'No due date'}</span>
                      </div>
                    </Card>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* TIMELINE VIEW */
        <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-border pb-3">
            <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Portfolio Project Timeline
            </span>
            <span className="text-xs text-muted-foreground">Spanning project start and due dates</span>
          </div>
          {(() => {
            const dated = filteredProjects.map((p) => {
              const s = p.startDate ? new Date(p.startDate).getTime() : p.createdAt ? new Date(p.createdAt).getTime() : Date.now();
              const e = p.dueDate ? new Date(p.dueDate).getTime() : s + 14 * 86400000;
              return { p, s, e: Math.max(e, s + 86400000) };
            });
            const minTs = Math.min(...dated.map((d) => d.s));
            const maxTs = Math.max(...dated.map((d) => d.e));
            const span = Math.max(maxTs - minTs, 86400000);

            return (
              <div className="space-y-3">
                {dated.map(({ p, s, e }) => {
                  const leftPct = Math.max(0, Math.min(85, ((s - minTs) / span) * 100));
                  const widthPct = Math.max(8, Math.min(100 - leftPct, ((e - s) / span) * 100));
                  return (
                    <div key={p.id} className="flex items-center gap-4 text-xs">
                      <button
                        type="button"
                        onClick={() => router.push(`/projects/${p.id}`)}
                        className="w-44 truncate text-left font-semibold hover:text-primary"
                      >
                        {p.icon || '📁'} {p.name}
                      </button>
                      <div className="flex-1 bg-muted/40 h-7 rounded-lg relative overflow-hidden">
                        <div
                          onClick={() => router.push(`/projects/${p.id}`)}
                          className="absolute top-1 bottom-1 rounded-md text-white text-[10px] px-2 flex items-center justify-between font-semibold cursor-pointer hover:opacity-90"
                          style={{
                            left: `${leftPct}%`,
                            width: `${widthPct}%`,
                            backgroundColor: p.color || '#4f46e5',
                          }}
                        >
                          <span className="truncate">{p.identifierPrefix}</span>
                          <span>{Math.round(p.progress ?? 0)}%</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()}
        </div>
      )}

      {/* Modals */}
      {workspace && (
        <>
          <ProjectFormModal
            isOpen={formOpen}
            onClose={() => {
              setFormOpen(false);
              setEditingProject(null);
            }}
            workspaceId={workspace.id}
            project={editingProject}
            currentUserId={user?.id}
            onSaved={(savedProj) => {
              if (!editingProject && savedProj?.id) {
                router.push(`/projects/${savedProj.id}`);
              } else {
                fetchAll();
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
            onSaved={() => alert('Project saved as template!')}
          />
          <DeleteProjectModal
            isOpen={Boolean(deletingProject)}
            onClose={() => setDeletingProject(null)}
            project={deletingProject}
            onDeleted={fetchAll}
          />
          <ChangeOwnerModal
            isOpen={Boolean(ownerProject)}
            onClose={() => setOwnerProject(null)}
            project={ownerProject}
            workspaceId={workspace.id}
            onUpdated={fetchAll}
          />
        </>
      )}
    </div>
  );
}
