'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import dynamic from 'next/dynamic';
import { projectHealthToken } from '@/lib/ui/status-tokens';
import { StatusPill } from '@/components/workspace-ui/StatusPill';
import { DetailPageSkeleton, ListSkeleton } from '@/components/workspace-ui/Skeletons';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { resolveProjectActionPermissions } from '@/lib/workspace/project-permissions';
import {
  ChevronRight,
  FolderKanban,
  Plus,
  Star,
  Bell,
  Share2,
  UserPlus,
  Building2,
  Briefcase,
  Search,
  Bookmark,
  Lock,
  Globe,
  Shield,
  Calendar,
  Sliders,
  Check,
  AlertTriangle,
  BarChart3,
  Layers,
  Kanban,
  Table as TableIcon,
  Clock,
  MessageSquare,
  Paperclip,
  Flag,
  Activity,
  Settings,
  Users,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Avatar } from '@/components/ui/Avatar';
import { Card } from '@/components/ui/Card';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { useTaskCompletionAction } from '@/hooks/useTaskCompletionAction';
import { projectsApi, Project, ProjectTaskGroup, ProjectMilestone, ProjectProgressStatus, ProjectNotificationPreference } from '@/lib/api/projects.api';
import { foldersApi, type ProjectFolder, type ProjectTaskListRecord } from '@/lib/api/folders.api';
import { buildFolderTree, collectSubtreeFolderIds } from '@/lib/projects/folder-tree';
import { ProjectFoldersPanel } from '@/components/projects/ProjectFoldersPanel';
import { tasksApi, TaskItem, TaskStatus } from '@/lib/api/tasks.api';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { useRealtimeChannel } from '@/lib/realtime/useRealtime';
import { BulkActionToolbar } from '@/components/tasks/BulkActionToolbar';
import { FilterBuilder, FilterCondition } from '@/components/tasks/FilterBuilder';
import { ProjectActionMenu } from '@/components/projects/ProjectActionMenu';
import { ProjectEmblem } from '@/components/projects/ProjectEmblem';
import { ProjectOverviewTab } from '@/components/projects/tabs/ProjectOverviewTab';

// Overview is the first tab and stays in the page; every other tab, the task drawer and the modals load when
// first opened (premium UI phase 4).
const tabLoading = () => <ListSkeleton rows={6} />;
const ProjectTasksSectionsTab = dynamic(() => import('@/components/projects/tabs/ProjectTasksSectionsTab').then((m) => m.ProjectTasksSectionsTab), { ssr: false, loading: tabLoading });
const ProjectTimelineTab = dynamic(() => import('@/components/projects/tabs/ProjectTimelineTab').then((m) => m.ProjectTimelineTab), { ssr: false, loading: tabLoading });
const ProjectMilestonesTab = dynamic(() => import('@/components/projects/tabs/ProjectMilestonesTab').then((m) => m.ProjectMilestonesTab), { ssr: false, loading: tabLoading });
const ProjectPeopleTab = dynamic(() => import('@/components/projects/tabs/ProjectPeopleTab').then((m) => m.ProjectPeopleTab), { ssr: false, loading: tabLoading });
const ProjectWorkloadTab = dynamic(() => import('@/components/projects/tabs/ProjectWorkloadTab').then((m) => m.ProjectWorkloadTab), { ssr: false, loading: tabLoading });
const ProjectFilesTab = dynamic(() => import('@/components/projects/tabs/ProjectFilesTab').then((m) => m.ProjectFilesTab), { ssr: false, loading: tabLoading });
const ProjectCommentsTab = dynamic(() => import('@/components/projects/tabs/ProjectCommentsTab').then((m) => m.ProjectCommentsTab), { ssr: false, loading: tabLoading });
const ProjectActivityTab = dynamic(() => import('@/components/projects/tabs/ProjectActivityReportsSettingsTabs').then((m) => m.ProjectActivityTab), { ssr: false, loading: tabLoading });
const ProjectSettingsTab = dynamic(() => import('@/components/projects/tabs/ProjectActivityReportsSettingsTabs').then((m) => m.ProjectSettingsTab), { ssr: false, loading: tabLoading });
const TaskDetailDrawer = dynamic(() => import('@/components/tasks/TaskDetailDrawer').then((m) => m.TaskDetailDrawer), { ssr: false });
const QuickCreateTaskModal = dynamic(() => import('@/components/tasks/QuickCreateTaskModal').then((m) => m.QuickCreateTaskModal), { ssr: false });
const SavedViewsModal = dynamic(() => import('@/components/tasks/SavedViewsModal').then((m) => m.SavedViewsModal), { ssr: false });
const ProjectFormModal = dynamic(() => import('@/components/projects/ProjectFormModal').then((m) => m.ProjectFormModal), { ssr: false });
const lifecycle = () => import('@/components/projects/ProjectLifecycleModals');
const DuplicateProjectModal = dynamic(() => lifecycle().then((m) => m.DuplicateProjectModal), { ssr: false });
const SaveProjectTemplateModal = dynamic(() => lifecycle().then((m) => m.SaveProjectTemplateModal), { ssr: false });
const DeleteProjectModal = dynamic(() => lifecycle().then((m) => m.DeleteProjectModal), { ssr: false });
const ChangeOwnerModal = dynamic(() => lifecycle().then((m) => m.ChangeOwnerModal), { ssr: false });
const ArchiveProjectModal = dynamic(() => lifecycle().then((m) => m.ArchiveProjectModal), { ssr: false });
const IncompleteTasksCompletionModal = dynamic(() => lifecycle().then((m) => m.IncompleteTasksCompletionModal), { ssr: false });
const team = () => import('@/components/projects/ProjectTeamModals');
const ManageProjectMembersModal = dynamic(() => team().then((m) => m.ManageProjectMembersModal), { ssr: false });
const ManageProjectDepartmentsModal = dynamic(() => team().then((m) => m.ManageProjectDepartmentsModal), { ssr: false });

type ProjectTab =
  | 'overview'
  | 'tasks'
  | 'people'
  | 'comments'
  | 'files'
  | 'milestones'
  | 'activity'
  | 'settings';

type TasksSubView = 'sections' | 'board' | 'table' | 'timeline' | 'workload';


export default function ProjectDetailPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { user } = useAuth();
  const { activeWorkspaceId, workspaceEpoch, hasPermission } = useWorkspace();
  const projectId = params.projectId as string;

  const [project, setProject] = useState<Project | null>(null);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [taskGroups, setTaskGroups] = useState<ProjectTaskGroup[]>([]);
  const [folders, setFolders] = useState<ProjectFolder[]>([]);
  const [taskLists, setTaskLists] = useState<ProjectTaskListRecord[]>([]);
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(searchParams.get('folderId'));
  const [selectedTaskListId, setSelectedTaskListId] = useState<string | null>(searchParams.get('listId'));
  const [milestones, setMilestones] = useState<ProjectMilestone[]>([]);
  const [statuses, setStatuses] = useState<TaskStatus[]>([]);
  const [commentCount, setCommentCount] = useState<number>(0);
  const [fileCount, setFileCount] = useState<number>(0);

  const initialTab = (searchParams.get('view') as ProjectTab) || 'overview';
  const [activeTab, setActiveTab] = useState<ProjectTab>(
    ['overview', 'tasks', 'people', 'comments', 'files', 'milestones', 'activity', 'settings'].includes(initialTab)
      ? initialTab
      : 'overview',
  );
  const [tasksSubView, setTasksSubView] = useState<TasksSubView>('sections');
  const [peopleInitialSubTab, setPeopleInitialSubTab] = useState<'team' | 'clients'>('team');
  const [peopleModalTrigger, setPeopleModalTrigger] = useState<
    'add-member' | 'add-department' | 'add-client' | null
  >(null);

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [taskQuickFilter, setTaskQuickFilter] = useState<'all' | 'overdue'>('all');
  const [activeFilters, setActiveFilters] = useState<FilterCondition[]>([]);

  // Modals & Popovers
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [showCreateTaskModal, setShowCreateTaskModal] = useState(false);

  const completionGate = useTaskCompletionAction({
    onCompleted: () => void fetchProjectData(),
    onTaskUpdated: () => void fetchProjectData(),
    onOpenTaskDetail: (t) => setSelectedTaskId(t.id),
    onError: (msg) => setError(msg),
  });
  const [createTaskGroupId, setCreateTaskGroupId] = useState<string | null>(null);
  const [createTaskListId, setCreateTaskListId] = useState<string | null>(null);
  const [showSavedViewsModal, setShowSavedViewsModal] = useState(false);

  const [editProjectOpen, setEditProjectOpen] = useState(false);
  const [duplicateOpen, setDuplicateOpen] = useState(false);
  const [saveTemplateOpen, setSaveTemplateOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [changeOwnerOpen, setChangeOwnerOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [manageMembersOpen, setManageMembersOpen] = useState(false);
  const [manageDeptsOpen, setManageDeptsOpen] = useState(false);
  const [pendingStatusPrompt, setPendingStatusPrompt] = useState<{
    status: string;
    incompleteCount: number;
  } | null>(null);
  const [actionNotice, setActionNotice] = useState<{
    tone: 'success' | 'error';
    message: string;
  } | null>(null);

  useEffect(() => {
    if (!actionNotice) return;
    const t = window.setTimeout(() => setActionNotice(null), 3800);
    return () => window.clearTimeout(t);
  }, [actionNotice]);

  // Header Interactive Controls
  const [manualProgressOpen, setManualProgressOpen] = useState(false);
  const [manualPctDraft, setManualPctDraft] = useState(0);
  const [manualStatusDraft, setManualStatusDraft] = useState<ProjectProgressStatus>('IN_PROGRESS');
  const [manualNoteDraft, setManualNoteDraft] = useState('');

  const [notifOpen, setNotifOpen] = useState(false);
  const [notifPref, setNotifPref] = useState<ProjectNotificationPreference>({
    inAppEnabled: true,
    emailEnabled: true,
    whatsappEnabled: false,
    frequency: 'INSTANT',
  });
  const [copiedShare, setCopiedShare] = useState(false);

  // Bulk Selection
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);
  const [isBulkOperating, setIsBulkOperating] = useState(false);

  const fetchProjectData = useCallback(async () => {
    if (!projectId) return;
    try {
      setIsLoading((prev) => (!project ? true : prev));
      setError(null);

      const proj = await projectsApi.getProject(projectId);
      if (activeWorkspaceId && proj?.workspaceId && proj.workspaceId !== activeWorkspaceId) {
        router.replace('/projects');
        return;
      }
      setProject(proj);
      setCommentCount(proj.commentCount ?? 0);
      setFileCount(proj.fileCount ?? 0);

      const [taskRes, groupList, msList, statusList, prefs, folderList, listRes] = await Promise.all([
        tasksApi.queryTasks({ projectId, limit: 200 }).catch(() => ({ data: [] })),
        projectsApi.getTaskGroups(projectId).catch(() => []),
        projectsApi.getMilestones(projectId).catch(() => []),
        tasksApi.getWorkspaceStatuses(proj.workspaceId, projectId).catch(() => []),
        projectsApi.getNotificationPreferences(projectId).catch(() => null),
        hasPermission('folder.read') ? foldersApi.listByProject(projectId).catch(() => []) : Promise.resolve([]),
        hasPermission('task_list.read') ? foldersApi.listProjectTaskLists(projectId).catch(() => []) : Promise.resolve([]),
      ]);

      setTasks(taskRes.data || []);
      setTaskGroups(groupList || []);
      setFolders(folderList || []);
      setTaskLists(listRes || []);
      setMilestones(msList || []);
      setStatuses(statusList || []);
      if (prefs) setNotifPref(prefs);
      setManualPctDraft(Math.round(proj.progress ?? 0));
      setManualStatusDraft((proj.progressStatus as ProjectProgressStatus) || 'IN_PROGRESS');
    } catch (err: any) {
      setError(err?.message || 'Unable to load project workspace');
    } finally {
      setIsLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    fetchProjectData();
  }, [fetchProjectData]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onChanged = () => fetchProjectData();
    window.addEventListener('task:created', onChanged);
    window.addEventListener('task:updated', onChanged);
    return () => {
      window.removeEventListener('task:created', onChanged);
      window.removeEventListener('task:updated', onChanged);
    };
  }, [fetchProjectData]);

  useRealtimeChannel(project ? `project:${project.id}` : null, {
    'project.updated': () => fetchProjectData(),
    'project.status.changed': () => fetchProjectData(),
    'project.task.created': () => fetchProjectData(),
    'project.task.updated': () => fetchProjectData(),
  });

  useRealtimeChannel(activeWorkspaceId ? `workspace:${activeWorkspaceId}` : null, {
    'task.created': () => fetchProjectData(),
    'task.updated': () => fetchProjectData(),
    'task.deleted': () => fetchProjectData(),
    'task.status.changed': () => fetchProjectData(),
    'checklist.updated': () => fetchProjectData(),
  });

  const handleTabChange = (tab: ProjectTab) => {
    setActiveTab(tab);
    if (typeof window !== 'undefined') {
      const p = new URLSearchParams(window.location.search);
      p.set('view', tab);
      window.history.replaceState(null, '', `?${p.toString()}`);
    }
  };

  const handleToggleBookmark = async () => {
    if (!project) return;
    if (project.isBookmarked) {
      await projectsApi.unbookmarkProject(project.id);
    } else {
      await projectsApi.bookmarkProject(project.id);
    }
    fetchProjectData();
  };

  const handleInlineUpdate = async (patch: Record<string, any>) => {
    if (!project) return;
    try {
      await projectsApi.updateProject(project.id, patch);
      await fetchProjectData();
    } catch (err: any) {
      if (err?.code === 'PROJECT_HAS_INCOMPLETE_TASKS' && patch.status) {
        setPendingStatusPrompt({
          status: String(patch.status),
          incompleteCount: Number(err?.incompleteTaskCount || 1),
        });
      } else {
        setActionNotice({ tone: 'error', message: err?.message || 'Update failed' });
      }
    }
  };

  const handleToggleTask = async (task: TaskItem) => {
    if (task.status.category === 'DONE') {
      await completionGate.attemptReopen(task);
    } else {
      await completionGate.attemptComplete(task);
    }
  };

  const handleBulkStatusChange = async (statusId: string) => {
    try {
      setIsBulkOperating(true);
      await tasksApi.bulkOperations({ taskIds: selectedTaskIds, statusId });
      setSelectedTaskIds([]);
      await fetchProjectData();
    } finally {
      setIsBulkOperating(false);
    }
  };

  const handleBulkPriorityChange = async (priority: string) => {
    try {
      setIsBulkOperating(true);
      await tasksApi.bulkOperations({ taskIds: selectedTaskIds, priority });
      setSelectedTaskIds([]);
      await fetchProjectData();
    } finally {
      setIsBulkOperating(false);
    }
  };

  const handleBulkDueDateChange = async (dueDate: string | null) => {
    try {
      setIsBulkOperating(true);
      await tasksApi.bulkOperations({ taskIds: selectedTaskIds, dueDate });
      setSelectedTaskIds([]);
      await fetchProjectData();
    } finally {
      setIsBulkOperating(false);
    }
  };

  const handleBulkArchive = async () => {
    try {
      setIsBulkOperating(true);
      await tasksApi.bulkOperations({ taskIds: selectedTaskIds, isArchived: true });
      setSelectedTaskIds([]);
      await fetchProjectData();
    } finally {
      setIsBulkOperating(false);
    }
  };

  const handleBulkDelete = async () => {
    try {
      setIsBulkOperating(true);
      await tasksApi.bulkOperations({ taskIds: selectedTaskIds, moveToTrash: true });
      setSelectedTaskIds([]);
      await fetchProjectData();
    } finally {
      setIsBulkOperating(false);
    }
  };

  const folderTree = useMemo(() => buildFolderTree(folders), [folders]);

  const activeFolderListIds = useMemo(() => {
    if (!selectedFolderId) return null;
    const ids = collectSubtreeFolderIds(folderTree.byId, selectedFolderId);
    return new Set(taskLists.filter((l) => l.folderId && ids.has(l.folderId)).map((l) => l.id));
  }, [selectedFolderId, folderTree.byId, taskLists]);

  const filteredTasks = useMemo(() => {
    const now = new Date();
    return tasks.filter((t) => {
      if (selectedTaskListId && (t.taskListId || t.taskList?.id) !== selectedTaskListId) return false;
      if (!selectedTaskListId && activeFolderListIds) {
        const listId = t.taskListId || t.taskList?.id;
        if (!listId || !activeFolderListIds.has(listId)) return false;
      }
      if (taskQuickFilter === 'overdue') {
        if (t.status.category === 'DONE' || !t.dueDate || new Date(t.dueDate) >= now) return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        if (!t.title.toLowerCase().includes(q) && !t.taskKey.toLowerCase().includes(q)) return false;
      }
      for (const f of activeFilters) {
        if (f.field === 'priority' && f.value && t.priority !== f.value) return false;
        if (f.field === 'statusCategory' && f.value && t.status.category !== f.value) return false;
        if (f.field === 'search' && f.value && !t.title.toLowerCase().includes(f.value.toLowerCase())) return false;
      }
      return true;
    });
  }, [tasks, searchQuery, activeFilters, taskQuickFilter, selectedTaskListId, activeFolderListIds]);

  const projPerms = resolveProjectActionPermissions(project);
  const canEditProject = projPerms.canEdit;
  const canManageMembers = projPerms.canManageMembers;
  const canManageClients = hasPermission('project.manage_clients');
  const canManageSettings = projPerms.canManageSettings;
  const canCreateEditTasks = projPerms.canCreateEditTasks;
  const canAssignTasks = projPerms.canAssignTasks;
  const canManageGroups = projPerms.canManageGroups;
  const canCommentProject = projPerms.canComment;
  const canManageFiles = projPerms.canManageFiles;
  const canManageMilestones = projPerms.canManageMilestones;
  const progressPercent = Math.round(project?.progress ?? 0);

  if (isLoading && !project) {
    return (
      <DetailPageSkeleton label="Loading project" />
    );
  }

  if (error || !project) {
    return (
      <div className="rounded-xl border border-destructive/20 bg-destructive/5 p-8 text-center space-y-3">
        <AlertTriangle className="w-8 h-8 text-destructive mx-auto" />
        <p className="text-sm font-semibold text-destructive">{error || 'Project not found or unauthorized'}</p>
        <Button size="sm" variant="outline" onClick={() => router.push('/projects')}>
          Back to Projects
        </Button>
      </div>
    );
  }

  const peopleCount = (project.memberCount ?? project.members?.length ?? 0) + (project.clientCount ?? 0);
  const tabs: Array<{ id: ProjectTab; label: string; count?: number; icon: any }> = [
    { id: 'overview', label: 'Overview', icon: BarChart3 },
    { id: 'tasks', label: 'Tasks', count: tasks.length, icon: Layers },
    { id: 'people', label: 'People', count: peopleCount, icon: Users },
    { id: 'comments', label: 'Comments', count: commentCount, icon: MessageSquare },
    { id: 'files', label: 'Files', count: fileCount, icon: Paperclip },
    { id: 'milestones', label: 'Milestones', count: milestones.length, icon: Flag },
    ...(hasPermission('activity.view')
      ? [{ id: 'activity' as const, label: 'Activity', icon: Activity }]
      : []),
    ...(canManageSettings
      ? [{ id: 'settings' as const, label: 'Settings', icon: Settings }]
      : []),
  ];

  const progressStatus = project.progressStatus || 'IN_PROGRESS';

  return (
    <div className="space-y-5">
      {/* Breadcrumb + Top Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Link href="/projects" className="hover:text-foreground font-medium flex items-center gap-1">
            <FolderKanban className="w-3.5 h-3.5" />
            <span>Projects</span>
          </Link>
          <ChevronRight className="w-3.5 h-3.5" />
          <span className="font-semibold text-foreground truncate max-w-[260px]">{project.name}</span>
        </nav>

        <div className="flex flex-wrap items-center gap-1.5">
          {canCreateEditTasks && (
            <Button
              size="sm"
              onClick={() => {
                setCreateTaskGroupId(null);
                setCreateTaskListId(selectedTaskListId);
                setShowCreateTaskModal(true);
              }}
              className="h-8 text-xs gap-1 shadow-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Task</span>
            </Button>
          )}
          {canManageMembers && (
            <>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setPeopleInitialSubTab('team');
                  setPeopleModalTrigger('add-member');
                  handleTabChange('people');
                }}
                className="h-8 text-xs gap-1"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Add Members</span>
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setPeopleInitialSubTab('team');
                  setPeopleModalTrigger('add-department');
                  handleTabChange('people');
                }}
                className="h-8 text-xs gap-1"
              >
                <Building2 className="w-3.5 h-3.5" />
                <span className="hidden lg:inline">Add Department</span>
              </Button>
            </>
          )}
          {canManageClients && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setPeopleInitialSubTab('clients');
                setPeopleModalTrigger('add-client');
                handleTabChange('people');
              }}
              className="h-8 text-xs gap-1"
            >
              <Briefcase className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Add Client</span>
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            onClick={handleToggleBookmark}
            className={`h-8 w-8 p-0 ${project.isBookmarked ? 'text-amber-500' : 'text-muted-foreground'}`}
            title={project.isBookmarked ? 'Remove bookmark' : 'Favorite project'}
          >
            <Star className={`w-4 h-4 ${project.isBookmarked ? 'fill-amber-400' : ''}`} />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setNotifOpen(true)}
            className="h-8 w-8 p-0 text-muted-foreground"
            title="Project notification preferences"
          >
            <Bell className="w-4 h-4" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              navigator.clipboard.writeText(window.location.href);
              setCopiedShare(true);
              setTimeout(() => setCopiedShare(false), 1800);
            }}
            className="h-8 text-xs gap-1 text-muted-foreground"
            title="Copy project share link"
          >
            {copiedShare ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Share2 className="w-3.5 h-3.5" />}
            <span className="hidden xl:inline">{copiedShare ? 'Copied' : 'Share'}</span>
          </Button>
          {(hasPermission('reports.view') || hasPermission('reports.view_own')) && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => router.push(`/reports?tab=tasks&view=projects&projectId=${project.id}`)}
              className="h-8 text-xs gap-1"
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">View Reports</span>
            </Button>
          )}
          <ProjectActionMenu
            project={project}
            onEdit={() => setEditProjectOpen(true)}
            onManageMembers={() => setManageMembersOpen(true)}
            onManageDepartments={() => setManageDeptsOpen(true)}
            onDuplicate={() => setDuplicateOpen(true)}
            onSaveTemplate={() => setSaveTemplateOpen(true)}
            onChangeOwner={() => setChangeOwnerOpen(true)}
            onArchive={() => setArchiveOpen(true)}
            onDelete={() => setDeleteOpen(true)}
            onRefresh={fetchProjectData}
            onNotify={(tone, message) => setActionNotice({ tone, message })}
          />
        </div>
      </div>

      {/* Project Header Workspace Card */}
      <Card className="p-5 bg-surface border border-border rounded-xl space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          {/* Identity & Inline Badges */}
          <div className="flex items-start gap-3.5 min-w-0">
            <ProjectEmblem
              icon={project.icon}
              color={project.color}
              name={project.name}
              size="lg"
            />
            <div className="min-w-0 space-y-1.5">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-xl font-semibold text-foreground tracking-tight truncate">
                  {project.name}
                </h1>
                <Badge variant="outline" className="font-mono text-[10px]">
                  {project.identifierPrefix}
                </Badge>

                {/* Inline Workflow Status */}
                <select
                  value={project.status}
                  disabled={!canEditProject}
                  onChange={(e) => handleInlineUpdate({ status: e.target.value })}
                  className="h-6 rounded-md border border-border bg-muted/50 px-2 text-[11px] font-medium cursor-pointer"
                  title="Project Workflow Status"
                >
                  {project.status === 'ACTIVE' && <option value="ACTIVE">Active</option>}
                  <option value="PLANNING">Planning</option>
                  <option value="IN_PROGRESS">In progress</option>
                  <option value="ON_HOLD">On hold</option>
                  <option value="UNDER_REVIEW">Under review</option>
                  <option value="COMPLETED">Completed</option>
                  <option value="CANCELLED">Cancelled</option>
                  <option value="ARCHIVED">Archived</option>
                </select>

                {/* Progress Health Status Pill */}
                {(() => {
                  const health = projectHealthToken(progressStatus);
                  return health ? <StatusPill tone={health.tone} label={health.label} /> : null;
                })()}

                {/* Progress Mode Toggle */}
                <button
                  type="button"
                  onClick={() => {
                    if (!canEditProject) return;
                    if (project.progressCalculationMode === 'MANUAL') {
                      setManualProgressOpen(true);
                    } else {
                      handleInlineUpdate({ progressCalculationMode: 'MANUAL' }).then(() =>
                        setManualProgressOpen(true),
                      );
                    }
                  }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-border bg-background hover:bg-muted/60 text-[10.5px] font-medium text-muted-foreground transition-colors"
                  title="Click to update manual progress or switch progress mode"
                >
                  <Sliders className="w-2.5 h-2.5" />
                  <span>{project.progressCalculationMode === 'MANUAL' ? 'Manual progress' : 'Auto progress'}</span>
                </button>
              </div>

              {/* Metadata Row */}
              <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
                <button
                  type="button"
                  onClick={() => canEditProject && setChangeOwnerOpen(true)}
                  className="flex items-center gap-1.5 hover:text-foreground"
                  title="Change Project Owner"
                >
                  <Avatar name={project.owner?.displayName || 'O'} size="sm" className="h-4 w-4" />
                  <span>Owner: <strong className="font-medium text-foreground">{project.owner?.displayName || 'Owner'}</strong></span>
                </button>

                <span className="flex items-center gap-1 font-mono text-[11px] tabular-nums">
                  <Calendar className="w-3.5 h-3.5" />
                  {project.startDate ? new Date(project.startDate).toLocaleDateString() : 'Start TBD'}
                  {' → '}
                  {project.dueDate ? new Date(project.dueDate).toLocaleDateString() : 'Due TBD'}
                </span>

                {/* Inline Priority */}
                <select
                  value={project.priority === 'NONE' ? 'MEDIUM' : project.priority}
                  disabled={!canEditProject}
                  onChange={(e) => handleInlineUpdate({ priority: e.target.value })}
                  className="h-6 rounded-md border border-border bg-surface px-1.5 text-[11px] font-medium text-foreground"
                  title="Project Priority"
                >
                  <option value="LOW">Priority: Low</option>
                  <option value="MEDIUM">Priority: Medium</option>
                  <option value="HIGH">Priority: High</option>
                  <option value="URGENT">Priority: Urgent</option>
                </select>

                {/* Inline Visibility */}
                <span className="inline-flex items-center gap-1">
                  {project.visibility === 'PRIVATE' ? (
                    <Lock className="w-3 h-3 text-amber-600" />
                  ) : project.visibility === 'RESTRICTED' ? (
                    <Shield className="w-3 h-3 text-violet-600" />
                  ) : (
                    <Globe className="w-3 h-3 text-emerald-600" />
                  )}
                  <select
                    value={project.visibility === 'WORKSPACE' ? 'PUBLIC' : project.visibility}
                    disabled={!canEditProject}
                    onChange={(e) => projectsApi.updateAccess(project.id, { visibility: e.target.value as any }).then(fetchProjectData)}
                    className="h-6 rounded-md border border-border bg-surface px-1.5 text-[11px] font-medium text-foreground"
                    title="Project Visibility"
                  >
                    <option value="PUBLIC">Workspace public</option>
                    <option value="PRIVATE">Private</option>
                    <option value="RESTRICTED">Restricted</option>
                  </select>
                </span>
              </div>
            </div>
          </div>

          {/* Right: Completion Progress Bar */}
          <div className="w-full lg:w-64 shrink-0 space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-muted-foreground">Completion</span>
              <div className="flex items-center gap-2">
                {project.progressCalculationMode === 'MANUAL' && canEditProject && (
                  <button
                    type="button"
                    onClick={() => setManualProgressOpen(true)}
                    className="text-[11px] text-primary hover:underline font-medium"
                  >
                    Edit %
                  </button>
                )}
                {tasks.length === 0 && project.progressCalculationMode !== 'MANUAL' ? (
                  <span className="text-xs font-medium text-muted-foreground">No tasks yet</span>
                ) : (
                  <span className="text-base font-semibold font-mono tabular-nums text-foreground">
                    {progressPercent}%
                  </span>
                )}
              </div>
            </div>
            <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${tasks.length === 0 && project.progressCalculationMode !== 'MANUAL' ? 0 : progressPercent}%`,
                  backgroundColor: project.color || '#4f46e5',
                }}
              />
            </div>
          </div>
        </div>

        {/* Enterprise Underline Navigation Tabs */}
        <div className="flex items-center gap-1 overflow-x-auto pt-1 border-t border-border-subtle">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleTabChange(tab.id)}
                className={`flex items-center gap-1.5 px-3 py-2 border-b-2 text-xs font-medium transition-colors whitespace-nowrap ${active
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
                  }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
                {tab.count !== undefined && (
                  <span
                    className={`px-1.5 py-0 rounded font-mono text-[10px] tabular-nums ${active ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'
                      }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </Card>

      {/* ==================== TAB WORKSPACES ==================== */}

      {activeTab === 'overview' && (
        <ProjectOverviewTab
          project={project}
          onSelectTask={setSelectedTaskId}
          onNavigate={(tab, subTarget) => {
            if (tab === 'people' && (subTarget === 'clients' || subTarget === 'team')) {
              setPeopleInitialSubTab(subTarget);
            }
            if (tab === 'tasks' && subTarget === 'overdue') {
              setTaskQuickFilter('overdue');
            } else if (tab === 'tasks') {
              setTaskQuickFilter('all');
            }
            handleTabChange(tab as ProjectTab);
          }}
          onQuickAction={(act) => {
            if (act === 'add-task') setShowCreateTaskModal(true);
            if (act === 'add-member') {
              setPeopleInitialSubTab('team');
              setPeopleModalTrigger('add-member');
              handleTabChange('people');
            }
            if (act === 'add-client') {
              setPeopleInitialSubTab('clients');
              setPeopleModalTrigger('add-client');
              handleTabChange('people');
            }
            if (act === 'add-milestone') handleTabChange('milestones');
          }}
        />
      )}

      {activeTab === 'tasks' && (
        <div className="space-y-4">
          <ProjectFoldersPanel
            workspaceId={project.workspaceId}
            projectId={project.id}
            projectName={project.name}
            folders={folders}
            taskLists={taskLists}
            selectedFolderId={selectedFolderId}
            selectedTaskListId={selectedTaskListId}
            canViewFolders={hasPermission('folder.read')}
            canManageFolders={canManageGroups && hasPermission('folder.create')}
            canManageLists={canManageGroups && hasPermission('task_list.create')}
            canCreateTasks={canCreateEditTasks}
            onSelectFolder={setSelectedFolderId}
            onSelectTaskList={setSelectedTaskListId}
            onCreateTaskInList={(listId) => {
              setCreateTaskGroupId(null);
              setCreateTaskListId(listId);
              setShowCreateTaskModal(true);
            }}
            onChanged={() => void fetchProjectData()}
          />
          {/* Tasks Sub-View Switcher + Filter Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card p-2.5">
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  { id: 'sections', label: 'Sections', icon: Layers },
                  { id: 'board', label: 'Board', icon: Kanban },
                  { id: 'table', label: 'Table', icon: TableIcon },
                  { id: 'timeline', label: 'Timeline', icon: Clock },
                  { id: 'workload', label: 'Workload', icon: Users },
                ] as const
              ).filter((sv) => sv.id !== 'workload' || hasPermission('workload.read')).map((sv) => {
                const Icon = sv.icon;
                return (
                  <button
                    key={sv.id}
                    type="button"
                    onClick={() => setTasksSubView(sv.id)}
                    className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold ${tasksSubView === sv.id
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:text-foreground hover:bg-muted'
                      }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{sv.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-muted-foreground" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search project tasks..."
                  className="h-8 rounded-lg border border-border bg-input pl-7 pr-3 text-xs"
                />
              </div>
              <button
                type="button"
                onClick={() => setTaskQuickFilter(taskQuickFilter === 'overdue' ? 'all' : 'overdue')}
                className={`h-8 px-2.5 rounded-lg border text-xs font-semibold ${taskQuickFilter === 'overdue'
                  ? 'border-destructive bg-destructive/10 text-destructive'
                  : 'border-border text-muted-foreground'
                  }`}
              >
                Overdue Only
              </button>
              <FilterBuilder
                statuses={statuses}
                activeFilters={activeFilters}
                onApplyFilters={setActiveFilters}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShowSavedViewsModal(true)}
                className="h-8 text-xs gap-1"
              >
                <Bookmark className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Save View</span>
              </Button>
            </div>
          </div>

          {tasksSubView === 'sections' && (
            <ProjectTasksSectionsTab
              projectId={project.id}
              groups={taskGroups}
              tasks={filteredTasks}
              selectedTaskIds={selectedTaskIds}
              onToggleSelectTask={(id) =>
                setSelectedTaskIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
              }
              onSelectTask={setSelectedTaskId}
              onToggleComplete={handleToggleTask}
              onOpenNewTaskInGroup={(gid) => {
                setCreateTaskGroupId(gid);
                setShowCreateTaskModal(true);
              }}
              onRefresh={fetchProjectData}
              canManageGroups={canManageGroups}
            />
          )}

          {tasksSubView === 'board' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {(['NOT_STARTED', 'ACTIVE', 'DONE'] as const).map((category) => {
                const colTasks = filteredTasks.filter((t) => t.status.category === category);
                const titles = { NOT_STARTED: 'To Do', ACTIVE: 'In Progress', DONE: 'Done' };
                return (
                  <div key={category} className="rounded-xl border border-border bg-background/60 p-3 flex flex-col min-h-[420px]">
                    <div className="flex items-center justify-between pb-2.5 mb-2 border-b border-border-subtle">
                      <span className="text-xs font-semibold text-foreground">{titles[category]}</span>
                      <span className="px-2 py-0.5 rounded-md border border-border bg-surface font-mono text-[11px] tabular-nums text-muted-foreground">{colTasks.length}</span>
                    </div>
                    <div className="space-y-2 flex-1 overflow-y-auto">
                      {colTasks.map((task) => (
                        <div
                          key={task.id}
                          onClick={() => setSelectedTaskId(task.id)}
                          className="rounded-xl border border-border bg-surface p-3 hover:border-primary/50 cursor-pointer space-y-2 transition-colors"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-mono text-[11px] font-medium text-muted-foreground">{task.taskKey}</span>
                            <div className="flex items-center gap-1">
                              {task.visibility && task.visibility !== 'INTERNAL_ONLY' && (
                                <Badge variant="outline" className="text-[9.5px] border-amber-500/40 text-amber-700 dark:text-amber-400">
                                  Client shared
                                </Badge>
                              )}
                              <Badge variant="outline" className="text-[10px]">{task.priority}</Badge>
                            </div>
                          </div>
                          <p className="text-xs font-medium text-foreground line-clamp-2">{task.title}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {tasksSubView === 'table' && (
            <div className="rounded-xl border border-border bg-surface overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-muted/35 border-b border-border text-muted-foreground font-medium">
                  <tr>
                    <th className="p-3 font-medium">Key</th>
                    <th className="p-3 font-medium">Task title</th>
                    <th className="p-3 font-medium">Status</th>
                    <th className="p-3 font-medium">Priority</th>
                    <th className="p-3 font-medium">Visibility</th>
                    <th className="p-3 font-medium">Due date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {filteredTasks.map((t) => (
                    <tr key={t.id} onClick={() => setSelectedTaskId(t.id)} className="hover:bg-muted/30 cursor-pointer transition-colors">
                      <td className="p-3 font-mono text-muted-foreground">{t.taskKey}</td>
                      <td className="p-3 font-medium text-foreground">{t.title}</td>
                      <td className="p-3"><Badge variant="secondary" className="text-[10px]">{t.status.name}</Badge></td>
                      <td className="p-3"><Badge variant="outline" className="text-[10px]">{t.priority}</Badge></td>
                      <td className="p-3">
                        <span className="inline-flex items-center gap-1 text-muted-foreground">
                          {t.visibility === 'CLIENT_VISIBLE' ? (
                            <>
                              <Globe className="h-3 w-3 text-indigo-600" />
                              <span>Client</span>
                            </>
                          ) : (
                            <>
                              <Lock className="h-3 w-3" />
                              <span>Internal</span>
                            </>
                          )}
                        </span>
                      </td>
                      <td className="p-3 font-mono tabular-nums text-muted-foreground">
                        {t.dueDate ? new Date(t.dueDate).toLocaleDateString() : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {tasksSubView === 'timeline' && (
            <ProjectTimelineTab
              project={project}
              tasks={filteredTasks}
              groups={taskGroups}
              milestones={milestones}
              canReschedule={canCreateEditTasks}
              onSelectTask={setSelectedTaskId}
              onRefresh={fetchProjectData}
            />
          )}

          {tasksSubView === 'workload' && hasPermission('workload.read') && (
            <ProjectWorkloadTab
              projectId={project.id}
              departments={project.departments || []}
              canAssignTasks={canAssignTasks}
              onSelectTask={setSelectedTaskId}
              onRefresh={fetchProjectData}
            />
          )}
        </div>
      )}

      {activeTab === 'people' && (
        <ProjectPeopleTab
          project={project}
          workspaceId={project.workspaceId}
          canManageMembers={canManageMembers}
          canManageClients={canManageClients}
          initialSubTab={peopleInitialSubTab}
          externalModalTrigger={peopleModalTrigger}
          onModalTriggerHandled={() => setPeopleModalTrigger(null)}
          onRefresh={fetchProjectData}
        />
      )}

      {activeTab === 'comments' && (
        <ProjectCommentsTab
          projectId={project.id}
          canComment={canCommentProject}
          canModerate={canManageMembers}
          onCountChanged={setCommentCount}
        />
      )}

      {activeTab === 'files' && (
        <ProjectFilesTab
          projectId={project.id}
          canManageFiles={canManageFiles}
          milestones={milestones}
          onCountChanged={setFileCount}
        />
      )}

      {activeTab === 'milestones' && (
        <ProjectMilestonesTab
          projectId={project.id}
          tasks={tasks}
          members={project.members || []}
          canManage={canManageMilestones}
          onSelectTask={setSelectedTaskId}
          onRefresh={fetchProjectData}
        />
      )}

      {activeTab === 'activity' && hasPermission('activity.view') && <ProjectActivityTab projectId={project.id} />}

      {activeTab === 'settings' && canManageSettings && (
        <ProjectSettingsTab
          project={project}
          canManageSettings
          onUpdated={fetchProjectData}
          onDuplicate={() => setDuplicateOpen(true)}
          onSaveTemplate={() => setSaveTemplateOpen(true)}
          onDelete={() => setDeleteOpen(true)}
        />
      )}

      {/* Bulk Action Bar */}
      <BulkActionToolbar
        selectedCount={selectedTaskIds.length}
        onClearSelection={() => setSelectedTaskIds([])}
        statuses={statuses}
        onBulkStatusChange={handleBulkStatusChange}
        onBulkPriorityChange={handleBulkPriorityChange}
        onBulkDueDateChange={handleBulkDueDateChange}
        onBulkArchive={handleBulkArchive}
        onBulkDelete={handleBulkDelete}
        isOperating={isBulkOperating}
      />

      {/* Task Drawer */}
      {selectedTaskId && (
        <TaskDetailDrawer
          taskId={selectedTaskId}
          isOpen
          onClose={() => setSelectedTaskId(null)}
          workspaceId={project.workspaceId}
          onTaskUpdated={() => fetchProjectData()}
        />
      )}

      {/* Create Task Modal */}
      {showCreateTaskModal && (
        <QuickCreateTaskModal
          isOpen
          onClose={() => {
            setShowCreateTaskModal(false);
            setCreateTaskListId(null);
          }}
          workspaceId={project.workspaceId}
          defaultProjectId={project.id}
          defaultTaskGroupId={createTaskGroupId}
          defaultTaskListId={createTaskListId || selectedTaskListId || undefined}
          onTaskCreated={() => fetchProjectData()}
        />
      )}

      {/* Saved View Modal */}
      {showSavedViewsModal && (
        <SavedViewsModal
          isOpen
          onClose={() => setShowSavedViewsModal(false)}
          workspaceId={project.workspaceId}
          projectId={project.id}
          currentViewType={activeTab}
          filters={activeFilters}
          onViewSaved={() => { }}
        />
      )}

      {/* Manual Progress Dialog */}
      <Dialog open={manualProgressOpen} onOpenChange={(o) => !o && setManualProgressOpen(false)} className="max-w-md">
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-base">Update Project Progress Manually</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 mt-3 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="font-semibold block mb-1">Completion Percentage (%)</label>
                <Input
                  type="number"
                  min={0}
                  max={100}
                  value={manualPctDraft}
                  onChange={(e) => setManualPctDraft(Number(e.target.value))}
                />
              </div>
              <div>
                <label className="font-semibold block mb-1">Progress Health Status</label>
                <select
                  value={manualStatusDraft}
                  onChange={(e) => setManualStatusDraft(e.target.value as ProjectProgressStatus)}
                  className="w-full h-9 rounded-xl border border-border bg-input px-2.5"
                >
                  <option value="NOT_STARTED">Not Started</option>
                  <option value="IN_PROGRESS">In Progress</option>
                  <option value="ON_TRACK">On Track</option>
                  <option value="AT_RISK">At Risk</option>
                  <option value="DELAYED">Delayed</option>
                  <option value="COMPLETED">Completed</option>
                </select>
              </div>
            </div>
            <div>
              <label className="font-semibold block mb-1">Status Update Note (logged in history)</label>
              <Input
                value={manualNoteDraft}
                onChange={(e) => setManualNoteDraft(e.target.value)}
                placeholder="e.g., Phase 1 UAT signed off by client"
              />
            </div>
          </div>
          <DialogFooter className="flex-wrap justify-between gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={async () => {
                await handleInlineUpdate({ progressCalculationMode: 'AUTOMATIC' });
                setManualProgressOpen(false);
              }}
              className="text-xs"
            >
              Switch Back to Automatic
            </Button>
            <div className="flex gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setManualProgressOpen(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={async () => {
                  await projectsApi.updateManualProgress(project.id, {
                    progress: Number(manualPctDraft),
                    progressStatus: manualStatusDraft,
                    note: manualNoteDraft.trim() || undefined,
                  });
                  setManualNoteDraft('');
                  setManualProgressOpen(false);
                  fetchProjectData();
                }}
              >
                Save Progress
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Project Notification Preferences Dialog */}
      <Dialog open={notifOpen} onOpenChange={(o) => !o && setNotifOpen(false)} className="max-w-sm">
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-base">Project Notifications</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 mt-3 text-xs">
            <label className="flex items-center justify-between p-2 rounded-lg border border-border cursor-pointer">
              <span>In-App Notifications</span>
              <input
                type="checkbox"
                checked={notifPref.inAppEnabled}
                onChange={(e) => setNotifPref({ ...notifPref, inAppEnabled: e.target.checked })}
              />
            </label>
            <label className="flex items-center justify-between p-2 rounded-lg border border-border cursor-pointer">
              <span>Email Notifications</span>
              <input
                type="checkbox"
                checked={notifPref.emailEnabled}
                onChange={(e) => setNotifPref({ ...notifPref, emailEnabled: e.target.checked })}
              />
            </label>
            <label className="flex items-center justify-between p-2 rounded-lg border border-border cursor-pointer">
              <span>WhatsApp Updates</span>
              <input
                type="checkbox"
                checked={notifPref.whatsappEnabled}
                onChange={(e) => setNotifPref({ ...notifPref, whatsappEnabled: e.target.checked })}
              />
            </label>
            <div>
              <label className="font-semibold block mb-1">Delivery Cadence</label>
              <select
                value={notifPref.frequency}
                onChange={(e) => setNotifPref({ ...notifPref, frequency: e.target.value })}
                className="w-full h-9 rounded-xl border border-border bg-input px-3"
              >
                <option value="INSTANT">Instant Alerts</option>
                <option value="IMPORTANT_ONLY">Important Events Only</option>
                <option value="DAILY_SUMMARY">Daily Digest</option>
                <option value="WEEKLY_SUMMARY">Weekly Digest</option>
              </select>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setNotifOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={async () => {
                await projectsApi.updateNotificationPreferences(project.id, notifPref);
                setNotifOpen(false);
              }}
            >
              Save Preferences
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Lifecycle Modals */}
      {editProjectOpen && (
        <ProjectFormModal
          isOpen
          onClose={() => setEditProjectOpen(false)}
          workspaceId={project.workspaceId}
          project={project}
          currentUserId={user?.id}
          onSaved={() => fetchProjectData()}
        />
      )}
      {duplicateOpen && (
        <DuplicateProjectModal
          isOpen
          onClose={() => setDuplicateOpen(false)}
          project={project}
          onDuplicated={(newProj) => router.push(`/projects/${newProj.id}`)}
        />
      )}
      {saveTemplateOpen && (
        <SaveProjectTemplateModal
          isOpen
          onClose={() => setSaveTemplateOpen(false)}
          project={project}
          onSaved={() => { }}
        />
      )}
      {deleteOpen && (
        <DeleteProjectModal
          isOpen
          onClose={() => setDeleteOpen(false)}
          project={project}
          onDeleted={() => router.push('/projects')}
        />
      )}
      {changeOwnerOpen && (
        <ChangeOwnerModal
          isOpen
          onClose={() => setChangeOwnerOpen(false)}
          project={project}
          workspaceId={project.workspaceId}
          onUpdated={fetchProjectData}
        />
      )}
      {archiveOpen && (
        <ArchiveProjectModal
          isOpen
          onClose={() => setArchiveOpen(false)}
          project={project}
          onCompleted={() => {
            setActionNotice({
              tone: 'success',
              message: project.status === 'ARCHIVED' ? 'Project restored.' : 'Project archived.',
            });
            fetchProjectData();
          }}
        />
      )}
      {manageMembersOpen && (
        <ManageProjectMembersModal
          isOpen
          onClose={() => setManageMembersOpen(false)}
          project={project}
          workspaceId={project.workspaceId}
          canManage={canManageMembers}
          onUpdated={fetchProjectData}
        />
      )}
      {manageDeptsOpen && (
        <ManageProjectDepartmentsModal
          isOpen
          onClose={() => setManageDeptsOpen(false)}
          project={project}
          workspaceId={project.workspaceId}
          canManage={canEditProject}
          onUpdated={fetchProjectData}
        />
      )}
      {pendingStatusPrompt && (
        <IncompleteTasksCompletionModal
          isOpen
          onClose={() => setPendingStatusPrompt(null)}
          projectName={project.name}
          incompleteCount={pendingStatusPrompt?.incompleteCount || 0}
          onConfirmComplete={() =>
            pendingStatusPrompt
              ? handleInlineUpdate({ status: pendingStatusPrompt.status, confirmIncompleteTasks: true })
              : Promise.resolve()
          }
        />
      )}
      {actionNotice && (
        <div
          role="status"
          className={`fixed bottom-4 left-1/2 z-[90] -translate-x-1/2 rounded-xl border px-4 py-2.5 text-xs font-medium shadow-lg ${actionNotice.tone === 'error'
            ? 'border-destructive/30 bg-surface text-destructive'
            : 'border-border bg-surface text-foreground'
            }`}
        >
          {actionNotice.message}
        </div>
      )}
      {completionGate.renderGateModals()}
    </div>
  );
}
