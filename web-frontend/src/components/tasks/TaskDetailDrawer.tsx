'use client';

import { DictateButton } from '@/components/voice/DictateButton';
import React, { useState, useEffect, useRef } from 'react';
import dynamic from 'next/dynamic';
import { queryCache } from '@/lib/data/query-cache';
import { TaskFieldsCard } from './fields/TaskFieldsCard';
import { timeLabel } from '@/lib/tasks/custom-fields';
import { formatFileUploadError, validateClientFileForUpload } from '@/lib/files/uploadValidation';
import { useRouter } from 'next/navigation';
import {
  X,
  Maximize2,
  Minimize2,
  Share2,
  Star,
  MoreVertical,
  Calendar,
  Clock,
  Play,
  Square,
  CheckCircle2,
  Circle,
  Plus,
  Trash2,
  Paperclip,
  MessageSquare,
  History,
  Tag,
  Link2,
  User,
  Users,
  ChevronDown,
  Building2,
  AlertCircle,
  FolderInput,
  Folder,
  ExternalLink,
  Copy,
  Archive,
  Check,
  Layers,
  Flag,
  Repeat,
  FileCheck2,
  Pencil,
  ChevronUp,
  GripVertical,
  ArchiveRestore,
  MapPin,
  Bell,
  GitBranch,
  Download,
  Loader2,
  Camera,
  Video,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Avatar } from '@/components/ui/Avatar';
import { Skeleton } from '@/components/ui/Skeleton';
import {
  tasksApi,
  TaskItem,
  TaskStatus,
  Checklist,
  TaskDependency,
  TaskComment,
  TaskAttachment,
  TaskActivity,
  TimeEntry,
} from '@/lib/api/tasks.api';
import { workspacesApi, WorkspaceMember } from '@/lib/api/workspaces.api';
import {
  projectsApi,
  ProjectTaskGroup,
  ProjectMilestone,
} from '@/lib/api/projects.api';
import { TaskApprovalSection } from '@/components/approvals/TaskApprovalSection';
import { taskSettingsApi } from '@/lib/api/task-settings.api';
import { Dialog } from '@/components/ui/Dialog';
import { TaskMoreActionsMenu } from './TaskMoreActionsMenu';
import type { UploadedVoiceAttachment } from './VoiceNoteRecorder';
import { VoiceCommentPlayer } from './VoiceCommentPlayer';
import { useTaskCompletionAction } from '@/hooks/useTaskCompletionAction';
import {
  extractDateAndTimeInTimezone,
  formatTimeInTimezone,
  formatRecurrenceSummary,
} from '@/lib/tasks/scheduling-helpers';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { useTaskPresence } from '@/lib/realtime/usePresence';
import { useRealtimeChannel } from '@/lib/realtime/useRealtime';

interface TaskDetailDrawerProps {
  taskId: string | null;
  isOpen: boolean;
  onClose: () => void;
  workspaceId: string;
  onTaskUpdated?: (task: TaskItem) => void;
  isFullPage?: boolean;
}

// Parts most people never open on a given task load only when used (map, recorder, task form, modals)
const TaskLocationPanel = dynamic(() => import('./TaskLocationPanel').then((m) => m.TaskLocationPanel), { ssr: false });
const TaskResourcesPanel = dynamic(() => import('./TaskResourcesPanel').then((m) => m.TaskResourcesPanel), { ssr: false });
const VoiceNoteRecorder = dynamic(() => import('./VoiceNoteRecorder').then((m) => m.VoiceNoteRecorder), { ssr: false });
const LogTimeModal = dynamic(() => import('./LogTimeModal').then((m) => m.LogTimeModal), { ssr: false });
const TaskMoveModal = dynamic(() => import('./TaskMoveModal').then((m) => m.TaskMoveModal), { ssr: false });
const TaskDuplicateModal = dynamic(() => import('./TaskDuplicateModal').then((m) => m.TaskDuplicateModal), { ssr: false });
const AdvancedAddTaskModal = dynamic(() => import('./AdvancedAddTaskModal').then((m) => m.AdvancedAddTaskModal), { ssr: false });

export function TaskDetailDrawer({
  taskId,
  isOpen,
  onClose,
  workspaceId,
  onTaskUpdated,
  isFullPage = false,
}: TaskDetailDrawerProps) {
  const router = useRouter();
  const { user: currentUser } = useAuth();
  const { activeWorkspace, hasPermission } = useWorkspace();
  const [task, setTask] = useState<TaskItem | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  // Comments, activity, files, time, dependencies… arrive after the task itself is on screen
  const [relatedLoading, setRelatedLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const actionCaps = task?.actionCapabilities;
  const canUpdateTask = actionCaps ? actionCaps.canUpdate : hasPermission('task.update');
  const canCompleteTask = actionCaps ? actionCaps.canComplete : hasPermission('task.complete');
  const canReopenTask = actionCaps ? actionCaps.canReopen : hasPermission('task.reopen');
  const canCommentTask = actionCaps ? actionCaps.canComment : hasPermission('comment.create');
  const canDeleteOwnCommentTask = actionCaps
    ? actionCaps.canDeleteOwnComment
    : hasPermission('comment.create') || hasPermission('comment.delete');
  const canModerateCommentsTask = actionCaps ? actionCaps.canModerateComments : hasPermission('comment.delete');
  const canUploadAttachmentTask = actionCaps ? actionCaps.canUploadAttachment : hasPermission('attachment.create');
  const canDeleteOwnAttachmentTask = actionCaps
    ? actionCaps.canDeleteOwnAttachment
    : hasPermission('attachment.create') || hasPermission('attachment.delete');
  const canModerateAttachmentsTask = actionCaps ? actionCaps.canModerateAttachments : hasPermission('attachment.delete');
  const canManageChecklistsTask = actionCaps
    ? actionCaps.canManageChecklists
    : hasPermission('checklist.manage') || hasPermission('checklist.configure') || hasPermission('task.update');
  const canSubmitChecklistProofTask = actionCaps
    ? actionCaps.canSubmitChecklistProof
    : hasPermission('checklist.submit_proof') || hasPermission('checklist.complete') || hasPermission('task.complete');
  const canReviewChecklistTask = actionCaps
    ? actionCaps.canReviewChecklist
    : hasPermission('checklist.review') || hasPermission('task.approve');
  const canSubmitProofTask = actionCaps
    ? actionCaps.canSubmitProof
    : hasPermission('checklist.submit_proof') || hasPermission('task.complete') || hasPermission('task.update');
  const canApproveGovernance = actionCaps
    ? actionCaps.canApproveTask || actionCaps.canReviewProof
    : hasPermission('task.approve') || hasPermission('approval.decide');

  // Collaborative presence and realtime channel
  const { viewers, typingUsers, startTyping, stopTyping } = useTaskPresence(isOpen && task?.id ? task.id : null);

  useRealtimeChannel(isOpen && task?.id ? `task:${task.id}` : null, {
    'comment.created': () => {
      if (task?.id) {
        tasksApi.getTaskComments(task.id).then(setComments).catch(() => { });
      }
    },
    'comment.reaction.added': () => {
      if (task?.id) {
        tasksApi.getTaskComments(task.id).then(setComments).catch(() => { });
      }
    },
    'task.status.changed': () => {
      if (task?.id) {
        loadTask(task.id);
      }
    },
    'task.updated': () => {
      if (task?.id) {
        loadTask(task.id);
      }
    },
  });

  const handleToggleReaction = async (commentId: string, emoji: string) => {
    if (!task?.id) return;
    try {
      await tasksApi.toggleCommentReaction(task.id, commentId, emoji);
      const updated = await tasksApi.getTaskComments(task.id);
      setComments(updated);
    } catch {
      // Ignore
    }
  };

  // Editable fields state
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [isEditingDesc, setIsEditingDesc] = useState(false);

  // Metadata state
  const [statuses, setStatuses] = useState<TaskStatus[]>([]);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [labels, setLabels] = useState<Array<{ id: string; name: string; color: string }>>([]);
  const [projectGroups, setProjectGroups] = useState<ProjectTaskGroup[]>([]);
  const [projectMilestones, setProjectMilestones] = useState<ProjectMilestone[]>([]);

  // Sections data
  const [dependencies, setDependencies] = useState<{ predecessors: TaskDependency[]; successors: TaskDependency[] }>({
    predecessors: [],
    successors: [],
  });
  const [timeEntries, setTimeEntries] = useState<TimeEntry[]>([]);
  const [comments, setComments] = useState<TaskComment[]>([]);
  const [attachments, setAttachments] = useState<TaskAttachment[]>([]);
  const [activity, setActivity] = useState<TaskActivity[]>([]);

  // Subtask & Checklist quick adds
  const [newSubtaskTitle, setNewSubtaskTitle] = useState('');
  const [newChecklistTitle, setNewChecklistTitle] = useState('');
  const [newItemTitleByChecklist, setNewItemTitleByChecklist] = useState<Record<string, string>>({});

  // Active Timer state
  const [activeTimer, setActiveTimer] = useState<TimeEntry | null>(null);
  const [timerSeconds, setTimerSeconds] = useState(0);

  // Comments Composer
  const [newComment, setNewComment] = useState('');
  const [voiceComment, setVoiceComment] = useState<UploadedVoiceAttachment | null>(null);
  const [transcribeVoice, setTranscribeVoice] = useState(true);
  const [voiceRecorderKey, setVoiceRecorderKey] = useState(0);
  const [commentVisibility, setCommentVisibility] = useState<'INTERNAL_ONLY' | 'CLIENT_VISIBLE'>('INTERNAL_ONLY');
  const [isSubmittingComment, setIsSubmittingComment] = useState(false);

  // Attachment upload simulator
  const [attachmentVisibility, setAttachmentVisibility] = useState<'INTERNAL_ONLY' | 'CLIENT_VISIBLE'>('INTERNAL_ONLY');
  const [isUploadingAttachment, setIsUploadingAttachment] = useState(false);
  const [attachmentUploadProgress, setAttachmentUploadProgress] = useState<{ fileName: string; percent: number } | null>(null);
  const [failedAttachmentFiles, setFailedAttachmentFiles] = useState<File[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Active bottom tab
  const [activeTab, setActiveTab] = useState<'comments' | 'activity'>('comments');

  // Submodals & Inline Editors
  const [showLogTimeModal, setShowLogTimeModal] = useState(false);
  const [showMoveModal, setShowMoveModal] = useState(false);
  const [showDuplicateModal, setShowDuplicateModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [showAssigneePicker, setShowAssigneePicker] = useState(false);
  const [showLabelPicker, setShowLabelPicker] = useState(false);
  const [assigneeSearch, setAssigneeSearch] = useState('');
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [isFavorite, setIsFavorite] = useState(false);
  const [proofNotes, setProofNotes] = useState('');
  const [submittingTaskProof, setSubmittingTaskProof] = useState(false);

  // Full Checklist Inline Editor & Archived Items State
  const [editingChecklistId, setEditingChecklistId] = useState<string | null>(null);
  const [editingChecklistTitle, setEditingChecklistTitle] = useState('');
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editingItemDraft, setEditingItemDraft] = useState<{
    title: string;
    instructions: string;
    isRequired: boolean;
    assignedUserId: string;
    dueDate: string;
    approvalRequired: boolean;
    proofRequired: boolean;
    proofTypes: string[];
    proofPrompt: string;
  } | null>(null);
  const [showArchivedChecklistItems, setShowArchivedChecklistItems] = useState(false);
  const [fullChecklistsWithArchived, setFullChecklistsWithArchived] = useState<Checklist[] | null>(null);
  const [dragChecklistId, setDragChecklistId] = useState<string | null>(null);
  const [dragItemInfo, setDragItemInfo] = useState<{ checklistId: string; itemId: string } | null>(null);

  // Part 23: Custom Fields, Checklist Proof/Review, Recurrence & Policy State
  const [taskPolicyBundle, setTaskPolicyBundle] = useState<any | null>(null);
  const [proofModalItem, setProofModalItem] = useState<any | null>(null);
  const [proofType, setProofType] = useState<'COMMENT' | 'PHOTO' | 'VIDEO' | 'DOCUMENT' | 'VOICE_NOTE' | 'FILE'>('COMMENT');
  const [proofComment, setProofComment] = useState('');
  const [proofUploadedAttachments, setProofUploadedAttachments] = useState<
    Array<{
      attachmentId?: string;
      fileName: string;
      mimeType: string;
      sizeBytes: number;
      storageKey?: string;
      mediaType?: string;
    }>
  >([]);
  const [uploadingChecklistProofFile, setUploadingChecklistProofFile] = useState(false);
  const [submittingProof, setSubmittingProof] = useState(false);
  const [itemSubmissionsModal, setItemSubmissionsModal] = useState<{ item: any; rows: any[] } | null>(null);
  const [governanceNotice, setGovernanceNotice] = useState<string | null>(null);

  // Part 08B Drawer States: Reminders/Delivery Logs, Dependencies Search, Recurrence Scope & Location/Proof Gate Hook
  const [taskReminders, setTaskReminders] = useState<any[]>([]);
  const [reminderDeliveryLogs, setReminderDeliveryLogs] = useState<any[]>([]);
  const [depSearchQuery, setDepSearchQuery] = useState('');
  const [depSearchResults, setDepSearchResults] = useState<TaskItem[]>([]);
  const [depDirectionChoice, setDepDirectionChoice] = useState<'BLOCKED_BY' | 'BLOCKING' | 'RELATED_TO'>('BLOCKED_BY');
  const [depLagHours, setDepLagHours] = useState<number>(0);
  const [addingDep, setAddingDep] = useState(false);
  const [editingDuration, setEditingDuration] = useState<string>('');
  const [drawerEditScope, setDrawerEditScope] = useState<'THIS_ONLY' | 'THIS_AND_FOLLOWING' | 'ENTIRE_SERIES'>('THIS_ONLY');

  // Fetch task and dependencies
  const loadTask = async (id: string) => {
    const cacheKey = [workspaceId || activeWorkspace?.id || '', 'task', id];
    const showTask = (data: TaskItem) => {
      setTask(data);
      setTitle(data.title);
      setDescription(data.description || '');
      setEditingDuration(data.estimatedMinutes != null ? String(data.estimatedMinutes) : '');
    };
    try {
      setError(null);
      // A row hovered in the list may already have loaded this task: show it at once, then refresh
      const cached = queryCache.get<TaskItem>(cacheKey);
      if (cached) showTask(cached.data);
      // Only a different (or first) task replaces the drawer with the skeleton; a reload keeps it on screen
      if (!cached && task?.id !== id) setIsLoading(true);
      const data = await queryCache.fetch(cacheKey, () => tasksApi.getTask(id), { force: true });
      showTask(data);
      setIsLoading(false);

      // Related items load in parallel behind the visible task
      setRelatedLoading(true);
      const [deps, time, comms, atts, acts, groups, milestones, remBundle] = await Promise.all([
        tasksApi.getDependencies(id).catch(() => ({ predecessors: [], successors: [] })),
        tasksApi.getTaskTimeEntries(id).catch(() => []),
        tasksApi.getTaskComments(id).catch(() => []),
        tasksApi.getTaskAttachments(id).catch(() => []),
        tasksApi.getTaskActivity(id).catch(() => []),
        data.projectId ? projectsApi.getTaskGroups(data.projectId).catch(() => []) : Promise.resolve([]),
        data.projectId ? projectsApi.getMilestones(data.projectId).catch(() => []) : Promise.resolve([]),
        tasksApi.getTaskReminders(id).catch(() => ({ reminders: data.reminders || [], deliveryLogs: [] })),
      ]);

      setDependencies(deps);
      setTimeEntries(time);
      setComments(comms);
      setAttachments(atts);
      setActivity(acts);
      setProjectGroups(groups);
      setProjectMilestones(milestones);
      setTaskReminders(Array.isArray(remBundle?.reminders) ? remBundle.reminders : data.reminders || []);
      setReminderDeliveryLogs(Array.isArray(remBundle?.deliveryLogs) ? remBundle.deliveryLogs : []);
    } catch (err: any) {
      setError(err?.message || 'Failed to load task details');
    } finally {
      setIsLoading(false);
      setRelatedLoading(false);
    }
  };

  const completionGate = useTaskCompletionAction({
    canReviewProof: canApproveGovernance,
    canApproveLocationException: canApproveGovernance,
    onCompleted: (updated) => {
      if (task && updated.id === task.id) {
        setTask(updated);
      }
      if (task?.id) {
        void loadTask(task.id);
      }
      onTaskUpdated?.(updated);
    },
    onTaskUpdated: (tid) => {
      if (task?.id === tid) {
        void loadTask(tid);
      }
    },
    onOpenEditTask: () => setShowEditModal(true),
    onError: (msg) => setGovernanceNotice(msg),
  });

  useEffect(() => {
    const q = depSearchQuery.trim();
    if (!q || !workspaceId) {
      setDepSearchResults([]);
      return;
    }
    const timer = window.setTimeout(() => {
      tasksApi
        .queryTasks({ workspaceId, search: q, limit: 8 })
        .then((res) => {
          const rows = Array.isArray(res?.data) ? res.data : [];
          setDepSearchResults(rows.filter((r: TaskItem) => r.id !== task?.id));
        })
        .catch(() => setDepSearchResults([]));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [depSearchQuery, workspaceId, task?.id]);

  useEffect(() => {
    if (isOpen && taskId) {
      loadTask(taskId);
    } else {
      setTask(null);
    }
  }, [isOpen, taskId]);

  // Load workspace statuses and eligible assignees only when the drawer or full page is open
  useEffect(() => {
    if (!workspaceId || (!isOpen && !isFullPage)) return;
    const canReadMembers = Boolean(activeWorkspace?.isOwner) || hasPermission('workspace.members.read');
    const fallbackMembers = () =>
      canReadMembers ? workspacesApi.getMembers(workspaceId).catch(() => []) : Promise.resolve([]);
    const fetchMetadata = async () => {
      try {
        const [statusList, memberList, labelList, currentTimer] = await Promise.all([
          tasksApi.getWorkspaceStatuses(workspaceId, task?.projectId || undefined).catch(() => []),
          task?.projectId
            ? projectsApi.getEligibleAssignees(task.projectId).then((r) => r.members || []).catch(fallbackMembers)
            : fallbackMembers(),
          tasksApi.getWorkspaceLabels(workspaceId).catch(() => []),
          tasksApi.getActiveTimer().catch(() => null),
        ]);
        setStatuses(statusList);
        setMembers(memberList);
        setLabels(labelList);
        if (currentTimer && currentTimer.taskId === taskId) {
          setActiveTimer(currentTimer);
          const elapsed = Math.floor((Date.now() - new Date(currentTimer.startedAt).getTime()) / 1000);
          setTimerSeconds(elapsed > 0 ? elapsed : 0);
        } else {
          setActiveTimer(null);
        }
      } catch {
        // Soft fail
      }
    };
    fetchMetadata();
  }, [workspaceId, taskId, task?.projectId, isOpen, isFullPage, activeWorkspace?.isOwner, hasPermission]);

  // Timer interval
  useEffect(() => {
    if (!activeTimer) return;
    const interval = setInterval(() => {
      setTimerSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [activeTimer]);

  // Title save
  const handleTitleBlur = async () => {
    if (!task || title.trim() === task.title) return;
    try {
      const updated = await tasksApi.updateTask(task.id, { title: title.trim() });
      setTask(updated);
      onTaskUpdated?.(updated);
    } catch (err) {
      setTitle(task.title);
    }
  };

  // Description save
  useEffect(() => {
    if (!task?.id || !workspaceId) return;
    let cancelled = false;
    (async () => {
      try {
        const bundle = await taskSettingsApi.getBundle(workspaceId).catch(() => null);
        if (!cancelled) setTaskPolicyBundle(bundle);
      } catch {
        // Non-blocking task policy enrichment
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [task?.id, task?.projectId, task?.version, workspaceId]);

  const handleOpenProofModal = (item: any) => {
    const allowed: string[] = item.proofTypes?.length
      ? item.proofTypes
      : taskPolicyBundle?.effective?.checklistAllowedProofTypes || [
        'COMMENT',
        'PHOTO',
        'VIDEO',
        'DOCUMENT',
        'VOICE_NOTE',
        'FILE',
      ];
    const defaultType =
      item.proofType && item.proofType !== 'NO_PROOF' && item.proofType !== 'MULTI'
        ? item.proofType
        : allowed[0] || 'COMMENT';
    setProofType(
      (['COMMENT', 'PHOTO', 'VIDEO', 'DOCUMENT', 'VOICE_NOTE', 'FILE'].includes(defaultType)
        ? defaultType
        : 'COMMENT') as any,
    );
    setProofComment('');
    setProofUploadedAttachments([]);
    setProofModalItem(item);
  };

  const handleUploadChecklistProofFiles = async (files: FileList | null) => {
    if (!files || !task) return;
    setUploadingChecklistProofFile(true);
    setGovernanceNotice(null);
    try {
      for (const file of Array.from(files)) {
        const uploaded = await tasksApi.uploadTaskAttachment(task.id, file, {
          fileName: file.name,
        });
        const mime = uploaded.mimeType || file.type || 'application/octet-stream';
        const mediaType = mime.startsWith('image/')
          ? 'PHOTO'
          : mime.startsWith('video/')
            ? 'VIDEO'
            : mime.startsWith('audio/')
              ? 'VOICE_NOTE'
              : 'DOCUMENT';
        setProofUploadedAttachments((prev) => [
          ...prev,
          {
            attachmentId: uploaded.id,
            fileName: uploaded.originalFileName || file.name,
            mimeType: mime,
            sizeBytes: uploaded.sizeBytes || file.size,
            storageKey: uploaded.storageKey,
            mediaType,
          },
        ]);
      }
    } catch (err: any) {
      setGovernanceNotice(err?.message || 'Failed to upload checklist proof file.');
    } finally {
      setUploadingChecklistProofFile(false);
    }
  };

  const handleSubmitChecklistProof = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!proofModalItem || !task) return;
    try {
      setSubmittingProof(true);
      setGovernanceNotice(null);
      await tasksApi.submitChecklistItemProof(proofModalItem.id, {
        proofType,
        comment: proofComment.trim() || undefined,
        submitForReview: true,
        attachments: proofUploadedAttachments.length > 0 ? proofUploadedAttachments : undefined,
      });
      setProofModalItem(null);
      setProofUploadedAttachments([]);
      await loadTask(task.id);
    } catch (err: any) {
      setGovernanceNotice(err?.detail || err?.message || 'Proof submission failed validation.');
    } finally {
      setSubmittingProof(false);
    }
  };

  const handleReviewChecklistItem = async (itemId: string, decision: 'APPROVE' | 'REQUEST_CHANGES') => {
    if (!task) return;
    let rejectionReason: string | undefined;
    if (decision === 'REQUEST_CHANGES') {
      const promptInput = window.prompt('Enter required revision notes for the assignee:');
      if (!promptInput || !promptInput.trim()) return;
      rejectionReason = promptInput.trim();
    }
    try {
      setGovernanceNotice(null);
      await tasksApi.reviewChecklistItem(itemId, {
        decision,
        rejectionReason,
        comment: rejectionReason,
      });
      await loadTask(task.id);
    } catch (err: any) {
      setGovernanceNotice(err?.detail || err?.message || 'Checklist review failed.');
    }
  };

  const handleViewSubmissions = async (item: any) => {
    try {
      const rows = await tasksApi.getChecklistItemSubmissions(item.id);
      setItemSubmissionsModal({ item, rows: Array.isArray(rows) ? rows : [] });
    } catch {
      setItemSubmissionsModal({ item, rows: [] });
    }
  };

  const handleGenerateNextOccurrence = async () => {
    if (!task) return;
    try {
      setGovernanceNotice(null);
      const nextTask = await tasksApi.generateNextRecurrenceOccurrence(task.id);
      setGovernanceNotice(`Generated next recurring occurrence: ${nextTask?.taskKey || nextTask?.title || 'Created'}`);
      await loadTask(task.id);
      if (nextTask) onTaskUpdated?.(nextTask);
    } catch (err: any) {
      setGovernanceNotice(err?.detail || err?.message || 'Could not generate next recurring occurrence.');
    }
  };

  const handleDecideTimeEntry = async (entryId: string, decision: 'APPROVE' | 'REJECT') => {
    if (!task) return;
    try {
      setGovernanceNotice(null);
      await tasksApi.decideTimeEntryApproval(entryId, {
        decision,
        rejectionReason: decision === 'REJECT' ? 'Adjustment requested by manager' : undefined,
      });
      const entries = await tasksApi.getTaskTimeEntries(task.id);
      setTimeEntries(entries);
    } catch (err: any) {
      setGovernanceNotice(err?.detail || err?.message || 'Failed to review time log.');
      await tasksApi.getTaskTimeEntries(task.id).then(setTimeEntries).catch(() => { });
    }
  };

  const handleDescriptionSave = async () => {
    if (!task) return;
    try {
      const updated = await tasksApi.updateTask(task.id, { description: description.trim() });
      setTask(updated);
      setIsEditingDesc(false);
      onTaskUpdated?.(updated);
    } catch (err) {
      // rollback
    }
  };

  // Status update (routes structured 8-gate DONE transition blockers into TaskCompletionGateModal)
  const handleStatusChange = async (statusId: string) => {
    if (!task || task.status.id === statusId) return;
    try {
      setGovernanceNotice(null);
      const updated = await tasksApi.updateTask(task.id, { statusId });
      setTask(updated);
      onTaskUpdated?.(updated);
    } catch (err: any) {
      const handled = await completionGate.handleStructuredBlockerError(task, err);
      if (!handled) {
        setGovernanceNotice(
          err?.detail || err?.message || 'Status change blocked by active task governance rules.',
        );
      }
    }
  };

  // Priority update
  const handlePriorityChange = async (priority: string) => {
    if (!task) return;
    try {
      const updated = await tasksApi.updateTask(task.id, { priority: priority as any });
      setTask(updated);
      onTaskUpdated?.(updated);
    } catch (err) {
      // error handling
    }
  };

  // Due date update (explicit null removes due date & clears dependent relative reminders)
  const handleDueDateChange = async (dueDate: string) => {
    if (!task) return;
    try {
      setGovernanceNotice(null);
      const updated = await tasksApi.updateTask(task.id, {
        dueDate: dueDate || null,
        expectedVersion: task.version,
      });
      setTask(updated);
      onTaskUpdated?.(updated);
    } catch (err: any) {
      setGovernanceNotice(err?.detail || err?.message || 'Failed to update due date.');
    }
  };

  // Project task group update
  const handleTaskGroupChange = async (taskGroupId: string) => {
    if (!task) return;
    try {
      const updated = await tasksApi.updateTask(task.id, {
        taskGroupId: taskGroupId || null,
      });
      setTask(updated);
      onTaskUpdated?.(updated);
    } catch {
      // error handling
    }
  };

  // Project milestone update
  const handleMilestoneChange = async (milestoneId: string) => {
    if (!task) return;
    try {
      const updated = await tasksApi.updateTask(task.id, {
        milestoneId: milestoneId || null,
      });
      setTask(updated);
      onTaskUpdated?.(updated);
    } catch {
      // error handling
    }
  };

  // Until Done toggle
  const handleToggleUntilDone = async () => {
    if (!task) return;
    try {
      const updated = await tasksApi.updateTask(task.id, {
        untilDone: !task.untilDone,
      });
      setTask(updated);
      onTaskUpdated?.(updated);
    } catch {
      // error handling
    }
  };

  // Assignee add/remove
  const handleToggleAssignee = async (userId: string) => {
    if (!task) return;
    const isAssigned = task.assignments?.some((a) => a.user.id === userId);
    try {
      if (isAssigned) {
        await tasksApi.removeAssignee(task.id, userId);
      } else {
        await tasksApi.assignUsers(task.id, [userId]);
      }
      const updated = await tasksApi.getTask(task.id);
      setTask(updated);
      onTaskUpdated?.(updated);
    } catch (err: any) {
      alert(err?.detail || err?.message || 'Assignee is restricted by project task assignment policy.');
    }
  };

  // Time tracking start / stop
  const handleToggleTimer = async () => {
    if (!task) return;
    try {
      if (activeTimer) {
        await tasksApi.stopTimer(activeTimer.id);
        setActiveTimer(null);
        setTimerSeconds(0);
      } else {
        const timer = await tasksApi.startTimer(task.id);
        setActiveTimer(timer);
        setTimerSeconds(0);
      }
      const entries = await tasksApi.getTaskTimeEntries(task.id);
      setTimeEntries(entries);
    } catch (err: any) {
      alert(err?.message || 'Timer operation failed');
    }
  };

  // Subtask quick add
  const handleAddSubtask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!task || !newSubtaskTitle.trim()) return;
    try {
      await tasksApi.createSubtask(task.id, { title: newSubtaskTitle.trim() });
      setNewSubtaskTitle('');
      const updated = await tasksApi.getTask(task.id);
      setTask(updated);
      onTaskUpdated?.(updated);
    } catch (err: any) {
      alert('Failed to add subtask');
    }
  };

  // Subtask status toggle
  const handleToggleSubtask = async (subtaskId: string, isCompleted: boolean) => {
    if (!task) return;
    const subObj = (task.subtasks || []).find((s) => s.id === subtaskId) as any;
    try {
      if (isCompleted) {
        await completionGate.attemptReopen(subObj || ({ id: subtaskId, title: 'Subtask' } as TaskItem));
      } else {
        await completionGate.attemptComplete(subObj || ({ id: subtaskId, title: 'Subtask' } as TaskItem));
      }
      const updated = await tasksApi.getTask(task.id);
      setTask(updated);
      onTaskUpdated?.(updated);
    } catch (err: any) {
      setGovernanceNotice(err?.message || 'Unable to update subtask status.');
    }
  };

  // Checklist quick add
  const handleAddChecklist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!task || !newChecklistTitle.trim()) return;
    try {
      await tasksApi.createChecklist(task.id, newChecklistTitle.trim());
      setNewChecklistTitle('');
      const updated = await tasksApi.getTask(task.id);
      setTask(updated);
      onTaskUpdated?.(updated);
    } catch (err) {
      alert('Failed to add checklist');
    }
  };

  // Checklist item quick add
  const handleAddChecklistItem = async (checklistId: string) => {
    const itemTitle = newItemTitleByChecklist[checklistId]?.trim();
    if (!itemTitle) return;
    try {
      await tasksApi.createChecklistItem(checklistId, itemTitle);
      setNewItemTitleByChecklist((prev) => ({ ...prev, [checklistId]: '' }));
      if (task) {
        const updated = await tasksApi.getTask(task.id);
        setTask(updated);
        onTaskUpdated?.(updated);
      }
    } catch (err) {
      alert('Failed to add item');
    }
  };

  // Checklist item toggle (surfaces proof requirements instead of swallowing errors)
  const handleToggleChecklistItem = async (item: any) => {
    try {
      setGovernanceNotice(null);
      await tasksApi.updateChecklistItem(item.id, { isCompleted: !item.isCompleted });
      if (task) {
        const updated = await tasksApi.getTask(task.id);
        setTask(updated);
        onTaskUpdated?.(updated);
      }
    } catch (err: any) {
      if (err?.code === 'CHECKLIST_PROOF_REQUIRED') {
        setGovernanceNotice(err?.detail || err?.message || 'Submit required proof before completing this checklist item.');
        handleOpenProofModal(item);
      } else {
        setGovernanceNotice(err?.detail || err?.message || 'Could not update checklist item.');
      }
    }
  };

  const handleStartEditChecklistItem = (item: any) => {
    setEditingItemId(item.id);
    setEditingItemDraft({
      title: item.title || '',
      instructions: item.instructions || '',
      isRequired: item.isRequired !== false,
      assignedUserId: item.assignedUserId || '',
      dueDate: item.dueDate ? String(item.dueDate).slice(0, 10) : '',
      approvalRequired: Boolean(item.approvalRequired),
      proofRequired: Boolean(item.proofRequired),
      proofTypes: item.proofTypes?.length ? item.proofTypes : item.proofType ? [item.proofType] : ['COMMENT'],
      proofPrompt: item.proofPrompt || '',
    });
  };

  const handleSaveChecklistItemEdit = async () => {
    if (!task || !editingItemId || !editingItemDraft || !editingItemDraft.title.trim()) return;
    try {
      setGovernanceNotice(null);
      await tasksApi.updateChecklistItem(editingItemId, {
        title: editingItemDraft.title.trim(),
        instructions: editingItemDraft.instructions.trim() || null,
        isRequired: editingItemDraft.isRequired,
        assignedUserId: editingItemDraft.assignedUserId || null,
        dueDate: editingItemDraft.dueDate || null,
        approvalRequired: editingItemDraft.approvalRequired,
        proofRequired: editingItemDraft.proofRequired,
        proofTypes: editingItemDraft.proofRequired ? editingItemDraft.proofTypes : [],
        proofType: editingItemDraft.proofRequired ? editingItemDraft.proofTypes[0] || 'COMMENT' : null,
        proofPrompt: editingItemDraft.proofPrompt.trim() || null,
      });
      setEditingItemId(null);
      setEditingItemDraft(null);
      await loadTask(task.id);
      if (showArchivedChecklistItems) {
        const all = await tasksApi.getTaskChecklists(task.id, true).catch(() => null);
        if (all) setFullChecklistsWithArchived(all);
      }
    } catch (err: any) {
      setGovernanceNotice(err?.detail || err?.message || 'Failed to update checklist item.');
    }
  };

  const handleReorderChecklistItems = async (checklistId: string, orderedIds: string[]) => {
    if (!task) return;
    try {
      await tasksApi.reorderChecklistItems(checklistId, orderedIds);
      await loadTask(task.id);
    } catch (err: any) {
      setGovernanceNotice(err?.detail || err?.message || 'Failed to reorder items.');
    }
  };

  const handleReorderChecklists = async (orderedIds: string[]) => {
    if (!task) return;
    try {
      await tasksApi.reorderChecklists(task.id, orderedIds);
      await loadTask(task.id);
    } catch (err: any) {
      setGovernanceNotice(err?.detail || err?.message || 'Failed to reorder checklists.');
    }
  };

  const handleToggleArchivedItemsView = async () => {
    if (!task) return;
    const next = !showArchivedChecklistItems;
    setShowArchivedChecklistItems(next);
    if (next) {
      const all = await tasksApi.getTaskChecklists(task.id, true).catch(() => []);
      setFullChecklistsWithArchived(all);
    } else {
      setFullChecklistsWithArchived(null);
    }
  };

  const handleToggleTaskLabel = async (labelId: string) => {
    if (!task) return;
    const currentIds = (task.labels || []).map((l) => l.labelId || l.label?.id || l.id || '').filter(Boolean);
    const exists = currentIds.includes(labelId);
    const nextIds = exists ? currentIds.filter((id) => id !== labelId) : [...currentIds, labelId];
    try {
      await tasksApi.setTaskLabels(task.id, nextIds);
      await loadTask(task.id);
    } catch (err: any) {
      setGovernanceNotice(err?.detail || err?.message || 'Failed to update task labels.');
    }
  };

  // Comments submit
  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!task || (!newComment.trim() && !voiceComment?.attachmentId)) return;
    try {
      setIsSubmittingComment(true);
      await tasksApi.createTaskComment(
        task.id,
        newComment.trim(),
        undefined,
        commentVisibility,
        undefined,
        voiceComment?.attachmentId
          ? { attachmentId: voiceComment.attachmentId, durationSeconds: voiceComment.durationSeconds, transcribe: transcribeVoice }
          : undefined,
      );
      setNewComment('');
      setVoiceComment(null);
      setVoiceRecorderKey((k) => k + 1);
      const comms = await tasksApi.getTaskComments(task.id);
      setComments(comms);
    } catch (err: any) {
      alert('Failed to post comment');
    } finally {
      setIsSubmittingComment(false);
    }
  };

  // Real binary multipart attachment upload & authorized download
  const uploadSelectedTaskFiles = async (files: File[]) => {
    if (!task || files.length === 0) return;
    const validFiles: File[] = [];
    for (const file of files) {
      const check = validateClientFileForUpload(file);
      if (!check.valid) {
        setGovernanceNotice(check.message || 'Unsupported or disallowed file.');
        return;
      }
      validFiles.push(file);
    }
    const failed: File[] = [];
    try {
      setIsUploadingAttachment(true);
      setGovernanceNotice(null);
      setFailedAttachmentFiles([]);
      for (const file of validFiles) {
        try {
          setAttachmentUploadProgress({ fileName: file.name, percent: 5 });
          await tasksApi.uploadTaskAttachment(task.id, file, {
            fileName: file.name,
            visibility: attachmentVisibility,
            onProgress: (pct) => setAttachmentUploadProgress({ fileName: file.name, percent: pct }),
          });
        } catch (fileErr: any) {
          failed.push(file);
          setGovernanceNotice(formatFileUploadError(fileErr, `Failed to attach "${file.name}".`));
        }
      }
      setFailedAttachmentFiles(failed);
      const atts = await tasksApi.getTaskAttachments(task.id);
      setAttachments(atts);
    } catch (err: any) {
      setGovernanceNotice(formatFileUploadError(err, 'Failed to attach file.'));
    } finally {
      setIsUploadingAttachment(false);
      setAttachmentUploadProgress(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!task || !e.target.files || e.target.files.length === 0) return;
    await uploadSelectedTaskFiles(Array.from(e.target.files));
  };

  const handleDownloadTaskAttachment = async (att: { id?: string; attachmentId?: string; originalFileName?: string; fileName?: string }) => {
    const id = att.id || att.attachmentId;
    if (!id) return;
    try {
      const { blob } = await tasksApi.downloadTaskAttachmentBlob(id, false);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = att.originalFileName || att.fileName || 'attachment';
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err: any) {
      setGovernanceNotice(err?.message || 'Unable to download attachment.');
    }
  };

  const handleAddDrawerDependency = async (targetTask: TaskItem) => {
    if (!task) return;
    setAddingDep(true);
    setGovernanceNotice(null);
    try {
      if (depDirectionChoice === 'BLOCKED_BY') {
        await tasksApi.addDependency(targetTask.id, {
          successorTaskId: task.id,
          dependencyType: 'BLOCKS',
          lagMinutes: depLagHours * 60,
        });
      } else {
        await tasksApi.addDependency(task.id, {
          successorTaskId: targetTask.id,
          dependencyType: depDirectionChoice === 'RELATED_TO' ? 'RELATED_TO' : 'BLOCKS',
          lagMinutes: depDirectionChoice === 'RELATED_TO' ? 0 : depLagHours * 60,
        });
      }
      setDepSearchQuery('');
      setDepSearchResults([]);
      await loadTask(task.id);
    } catch (err: any) {
      setGovernanceNotice(err?.message || 'Unable to link task dependency.');
    } finally {
      setAddingDep(false);
    }
  };

  // Copy Task URL
  const handleCopyUrl = () => {
    const url = `${window.location.origin}/tasks/${task?.id}`;
    navigator.clipboard.writeText(url);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 2000);
  };

  // Total time formatted
  const totalLoggedSeconds = timeEntries.reduce((acc, curr) => acc + (curr.durationSeconds || 0), 0) + (activeTimer ? timerSeconds : 0);
  const totalHours = Math.floor(totalLoggedSeconds / 3600);
  const totalMins = Math.floor((totalLoggedSeconds % 3600) / 60);

  // Subtask progress
  const completedSubtasksCount = task?.subtasks?.filter((s) => s.status.category === 'DONE').length || 0;
  const totalSubtasksCount = task?.subtasks?.length || 0;
  const subtasksProgress = totalSubtasksCount > 0 ? Math.round((completedSubtasksCount / totalSubtasksCount) * 100) : 0;

  // Format timer
  const formatTimerTime = (seconds: number) => {
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;
    return `${hrs.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const handleCompleteTask = async () => {
    if (!task) return;
    setGovernanceNotice(null);
    await completionGate.attemptComplete(task);
  };

  const handleReopenTask = async () => {
    if (!task) return;
    setGovernanceNotice(null);
    await completionGate.attemptReopen(task);
  };

  const getDueDateLabel = (dueDateStr?: string) => {
    if (!dueDateStr) return null;
    const due = new Date(dueDateStr);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const dueDateOnly = new Date(due.getFullYear(), due.getMonth(), due.getDate());
    const diffTime = dueDateOnly.getTime() - today.getTime();
    const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));

    if (diffDays < 0) {
      return { text: `Overdue by ${Math.abs(diffDays)}d`, variant: 'destructive' as const };
    } else if (diffDays === 0) {
      return { text: 'Due Today', variant: 'warning' as const };
    } else if (diffDays === 1) {
      return { text: 'Due Tomorrow', variant: 'primary' as const };
    } else if (diffDays <= 7) {
      return { text: `Due in ${diffDays}d`, variant: 'outline' as const };
    } else {
      return { text: due.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), variant: 'outline' as const };
    }
  };

  // Esc closes the side drawer, unless a dialog opened from inside it (edit, move, proof…) is on top
  useEffect(() => {
    if (!isOpen || isFullPage) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelectorAll('[role="dialog"], [role="alertdialog"]').length > 1) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, isFullPage, onClose]);

  if (!isOpen) return null;

  const containerClasses = isFullPage
    ? 'w-full max-w-6xl mx-auto py-6 px-4 md:px-8 text-foreground'
    : 'fixed inset-y-0 right-0 z-50 w-full sm:w-[640px] md:w-[760px] lg:w-[860px] xl:w-[940px] border-l border-border bg-background shadow-2xl flex flex-col animate-in slide-in-from-right duration-200 text-foreground';

  return (
    <>
      {!isFullPage && (
        <div
          onClick={onClose}
          className="fixed inset-0 z-40 bg-slate-900/60 transition-opacity duration-200"
        />
      )}

      <div
        className={containerClasses}
        {...(!isFullPage ? { role: 'dialog', 'aria-modal': true, 'aria-label': task?.title || 'Task details' } : {})}
      >
        {/* Solid Header Bar (Zero Glass Effect) */}
        <div className="flex items-center justify-between border-b border-border px-6 py-3.5 bg-card sticky top-0 z-20">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex items-center font-mono text-xs font-bold px-2.5 py-1 rounded-md bg-primary/10 text-primary border border-primary/25 tracking-wide">
              {task?.taskKey || 'TASK'}
            </span>
            {task?.project && (
              <button
                type="button"
                onClick={() => router.push(`/projects/${task.projectId}`)}
                className="text-xs text-muted-foreground hover:text-foreground font-medium flex items-center gap-1.5 truncate transition-colors max-w-[220px]"
                title={`Project: ${task.project.name}`}
              >
                <span className="text-muted-foreground/60">/</span>
                <Folder className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate">{task.project.name}</span>
              </button>
            )}
            {task?.department && (
              <span className="text-[11px] px-2 py-0.5 rounded-md bg-muted text-foreground font-semibold border border-border/80 flex items-center gap-1 shrink-0">
                <Building2 className="h-3 w-3 text-muted-foreground" />
                {task.department.code || task.department.name}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Live Presence Viewers */}
            {viewers && viewers.length > 0 && (
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-[11px] text-emerald-600 dark:text-emerald-400 font-medium mr-1">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                <span>{viewers.length} viewing</span>
                <div className="flex -space-x-1.5 ml-0.5">
                  {viewers.slice(0, 3).map((v) => (
                    <Avatar key={v.id} name={v.displayName} src={v.avatarUrl || undefined} size="sm" className="h-4 w-4 ring-1 ring-background" />
                  ))}
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => setIsFavorite(!isFavorite)}
              className={`h-8 w-8 rounded-lg border border-border bg-card flex items-center justify-center transition-colors ${isFavorite ? 'text-amber-500 border-amber-500/40 bg-amber-500/10' : 'text-muted-foreground hover:text-foreground hover:bg-muted'
                }`}
              title={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
            >
              <Star className="h-4 w-4" fill={isFavorite ? 'currentColor' : 'none'} />
            </button>

            <button
              type="button"
              onClick={handleCopyUrl}
              className="h-8 w-8 rounded-lg border border-border bg-card flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
              title="Copy task link"
            >
              {copiedUrl ? <Check className="h-4 w-4 text-emerald-500" /> : <Share2 className="h-4 w-4" />}
            </button>

            {!isFullPage ? (
              <button
                type="button"
                onClick={() => router.push(`/tasks/${task?.id}`)}
                className="h-8 w-8 rounded-lg border border-border bg-card flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                title="Open full page"
              >
                <Maximize2 className="h-4 w-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => router.back()}
                className="h-8 w-8 rounded-lg border border-border bg-card flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                title="Back"
              >
                <Minimize2 className="h-4 w-4" />
              </button>
            )}

            {/* Edit Full Task Modal Trigger */}
            {task && canUpdateTask && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setShowEditModal(true)}
                className="h-8 px-2.5 text-xs font-semibold gap-1.5"
                title="Edit all task properties and checklists"
              >
                <Pencil className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Edit Task</span>
              </Button>
            )}

            {/* 23-Action Shared More Menu Dropdown */}
            {task && (
              <TaskMoreActionsMenu
                task={task}
                workspaceId={workspaceId}
                statuses={statuses}
                actionCapabilities={actionCaps}
                triggerClassName="h-8 w-8 rounded-lg border border-border bg-card flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                isFavorite={isFavorite}
                onToggleFavorite={() => setIsFavorite((v) => !v)}
                onOpenEditModal={() => setShowEditModal(true)}
                onOpenDuplicateModal={() => setShowDuplicateModal(true)}
                onOpenMoveModal={() => setShowMoveModal(true)}
                onOpenLogTimeModal={() => setShowLogTimeModal(true)}
                onOpenProofModal={() => completionGate.openProofModal(task)}
                onNotify={(msg) => setGovernanceNotice(msg)}
                onTaskChanged={async (updated) => {
                  if (updated?.id === task.id) {
                    const refreshed = await tasksApi.getTask(task.id).catch(() => updated);
                    setTask(refreshed);
                    onTaskUpdated?.(refreshed);
                  } else {
                    await loadTask(task.id);
                    onTaskUpdated?.(task);
                  }
                }}
                onTaskRemoved={() => {
                  onTaskUpdated?.(task);
                  onClose();
                }}
              />
            )}

            {!isFullPage && (
              <button
                type="button"
                onClick={onClose}
                className="h-8 w-8 rounded-lg border border-border bg-card flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors ml-1"
                title="Close drawer"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {/* Loading / Error States */}
        {isLoading ? (
          <div className="flex-1 p-6 space-y-6">
            <div className="space-y-3">
              <Skeleton className="h-9 w-3/4" />
              <Skeleton className="h-5 w-1/3" />
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-8 space-y-4">
                <Skeleton className="h-32 w-full rounded-xl" />
                <Skeleton className="h-48 w-full rounded-xl" />
              </div>
              <div className="lg:col-span-4 space-y-4">
                <Skeleton className="h-64 w-full rounded-xl" />
              </div>
            </div>
          </div>
        ) : error ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
            <div className="p-3 rounded-full bg-destructive/10 text-destructive">
              <AlertCircle className="h-8 w-8" />
            </div>
            <h3 className="text-base font-semibold text-foreground">Could not load task</h3>
            <p className="text-sm text-muted-foreground max-w-sm">{error}</p>
            <Button variant="outline" size="sm" onClick={() => taskId && loadTask(taskId)} className="mt-2">
              Retry Loading
            </Button>
          </div>
        ) : task ? (
          <>
            {/* Quick Action Ribbon (1-Click Complete, Status Dot, Urgency Priority, Due Date) */}
            <div className="border-b border-border bg-muted/40 px-6 py-2.5 flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2.5 flex-wrap">
                {/* 1-Click Complete / Reopen Toggle */}
                {task.status?.category === 'DONE' ? (
                  canReopenTask && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={handleReopenTask}
                      className="h-7 px-2.5 text-xs font-semibold rounded-lg border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 gap-1.5 shadow-xs"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Completed
                    </Button>
                  )
                ) : (
                  canCompleteTask && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={handleCompleteTask}
                      className="h-7 px-2.5 text-xs font-medium rounded-lg border-border bg-background hover:border-emerald-500 hover:text-emerald-600 dark:hover:text-emerald-400 gap-1.5 shadow-xs transition-colors"
                    >
                      <Circle className="h-3.5 w-3.5 text-muted-foreground" />
                      Mark Complete
                    </Button>
                  )
                )}

                {/* Status Dropdown with Dot */}
                <div className="relative flex items-center">
                  <select
                    value={task.status.id}
                    disabled={!canUpdateTask}
                    onChange={(e) => handleStatusChange(e.target.value)}
                    className="h-7 rounded-lg border border-border bg-background pl-6 pr-6 text-xs font-semibold text-foreground focus:outline-none focus:ring-1 focus:ring-primary appearance-none cursor-pointer hover:border-border/80 transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    {statuses
                      .filter((s) => s.id === task.status.id || s.category !== 'DONE' || canCompleteTask)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                  </select>
                  <span
                    className={`absolute left-2 w-2 h-2 rounded-full pointer-events-none ${task.status?.category === 'DONE'
                        ? 'bg-emerald-500'
                        : task.status?.category === 'ACTIVE'
                          ? 'bg-blue-500'
                          : task.status?.category === 'CANCELLED'
                            ? 'bg-rose-500'
                            : 'bg-slate-400'
                      }`}
                  />
                  <ChevronDown className="absolute right-1.5 h-3 w-3 text-muted-foreground pointer-events-none" />
                </div>

                {/* Priority Selector */}
                <div className="relative flex items-center">
                  <select
                    value={task.priority}
                    disabled={!canUpdateTask}
                    onChange={(e) => handlePriorityChange(e.target.value)}
                    className={`h-7 rounded-lg border pl-6 pr-6 text-xs font-semibold appearance-none cursor-pointer transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${task.priority === 'URGENT'
                        ? 'border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400'
                        : task.priority === 'HIGH'
                          ? 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                          : task.priority === 'MEDIUM'
                            ? 'border-blue-500/40 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                            : 'border-border bg-background text-foreground'
                      }`}
                  >
                    <option value="URGENT">Urgent</option>
                    <option value="HIGH">High</option>
                    <option value="MEDIUM">Medium</option>
                    <option value="LOW">Low</option>
                    <option value="NONE">None</option>
                  </select>
                  <AlertCircle className={`absolute left-2 h-3 w-3 pointer-events-none ${task.priority === 'URGENT' ? 'text-rose-500' : task.priority === 'HIGH' ? 'text-amber-500' : task.priority === 'MEDIUM' ? 'text-blue-500' : 'text-muted-foreground'
                    }`} />
                  <ChevronDown className="absolute right-1.5 h-3 w-3 text-muted-foreground pointer-events-none" />
                </div>
              </div>

              {/* Due Date Indicator Badge */}
              {task.dueDate && (
                <div className="flex items-center gap-1.5 text-xs">
                  <Calendar className="h-3.5 w-3.5 text-muted-foreground" />
                  {(() => {
                    const label = getDueDateLabel(task.dueDate);
                    if (!label) return null;
                    return (
                      <span
                        className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${label.variant === 'destructive'
                            ? 'border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400'
                            : label.variant === 'warning'
                              ? 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                              : 'border-border bg-background text-muted-foreground'
                          }`}
                      >
                        {label.text}
                      </span>
                    );
                  })()}
                </div>
              )}
            </div>

            {/* Scrollable Main Area */}
            <div className="flex-1 overflow-y-auto bg-background">
              <div className="p-6 space-y-6">
                {/* Task Title (Seamless, prominent, instant-save) */}
                <div>
                  <input
                    type="text"
                    value={title}
                    disabled={!canUpdateTask}
                    onChange={(e) => setTitle(e.target.value)}
                    onBlur={handleTitleBlur}
                    onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                    placeholder="Task title"
                    className="w-full bg-transparent text-2xl font-bold tracking-tight text-foreground placeholder:text-muted-foreground/50 border-0 border-b border-transparent hover:border-border/80 focus:border-primary focus:ring-0 focus:outline-none transition-colors px-0 py-1 disabled:opacity-80"
                  />
                </div>

                {/* Governance / Policy Feedback Banner */}
                {governanceNotice && (
                  <div className="p-3.5 rounded-xl border border-amber-500/40 bg-amber-500/10 flex items-center justify-between gap-3 text-xs text-amber-800 dark:text-amber-300">
                    <div className="flex items-center gap-2">
                      <AlertCircle className="h-4 w-4 shrink-0 text-amber-600" />
                      <span className="font-medium">{governanceNotice}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setGovernanceNotice(null)}
                      className="p-1 hover:opacity-70 rounded-md"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                {workspaceId && (
                  <TaskApprovalSection
                    taskId={task.id}
                    workspaceId={workspaceId}
                    refreshKey={`${task.version}:${task.approvalStatus}:${task.status?.id}`}
                    onChanged={() => {
                      void loadTask(task.id);
                      onTaskUpdated?.(task);
                    }}
                  />
                )}

                {/* Two-Column Structured Layout (Desktop 8/4, Mobile Stacked) */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                  {/* Left / Primary Work Column */}
                  <div className="lg:col-span-7 xl:col-span-8 space-y-6 min-w-0">
                    {/* Description Card */}
                    <div className="rounded-xl border border-border bg-card p-5 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                          Description
                        </span>
                        {!isEditingDesc ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setIsEditingDesc(true)}
                            className="h-7 px-2.5 text-xs text-muted-foreground hover:text-foreground"
                          >
                            Edit
                          </Button>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setIsEditingDesc(false)}
                              className="h-7 px-2 text-xs"
                            >
                              Cancel
                            </Button>
                            <Button
                              size="sm"
                              onClick={handleDescriptionSave}
                              className="h-7 px-3 text-xs"
                            >
                              Save
                            </Button>
                          </div>
                        )}
                      </div>

                      {isEditingDesc ? (
                        <textarea
                          value={description}
                          onChange={(e) => setDescription(e.target.value)}
                          rows={5}
                          placeholder="Write a clear task description in Markdown..."
                          className="w-full rounded-lg border border-border bg-background p-3 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-primary leading-relaxed"
                        />
                      ) : (
                        <div
                          onClick={() => setIsEditingDesc(true)}
                          className="min-h-[72px] rounded-lg border border-border/60 bg-muted/20 p-3.5 text-sm text-foreground/90 whitespace-pre-wrap cursor-pointer hover:border-border transition-colors leading-relaxed"
                        >
                          {description ? (
                            description
                          ) : (
                            <span className="text-muted-foreground/70 italic">
                              Add a detailed description or acceptance criteria...
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Instructions & Links Card (if present) */}
                    {(task.instructions || (Array.isArray(task.links) && task.links.length > 0) || (typeof task.links === 'string' && task.links !== '[]' && task.links.trim().length > 2)) && (
                      <div className="rounded-xl border border-border bg-card p-5 space-y-3">
                        <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground block">
                          Instructions &amp; Reference Links
                        </span>
                        {task.instructions && (
                          <p className="text-xs text-foreground/90 whitespace-pre-wrap leading-relaxed bg-muted/20 p-3 rounded-lg border border-border/60">
                            {task.instructions}
                          </p>
                        )}
                        {(() => {
                          const parsedLinks: Array<{ label: string; url: string }> = Array.isArray(task.links)
                            ? task.links
                            : typeof task.links === 'string'
                              ? (() => {
                                try {
                                  return JSON.parse(task.links);
                                } catch {
                                  return [];
                                }
                              })()
                              : [];
                          if (!parsedLinks.length) return null;
                          return (
                            <div className="flex flex-wrap gap-2">
                              {parsedLinks.map((lnk, idx) => (
                                <a
                                  key={idx}
                                  href={lnk.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-border bg-background hover:bg-muted text-xs font-medium text-primary"
                                >
                                  <Link2 className="h-3.5 w-3.5" />
                                  <span>{lnk.label || lnk.url}</span>
                                  <ExternalLink className="h-3 w-3 text-muted-foreground" />
                                </a>
                              ))}
                            </div>
                          );
                        })()}
                      </div>
                    )}

                    {/* Subtasks Section */}
                    <div className="rounded-xl border border-border bg-card p-5 space-y-3.5">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                            Subtasks
                          </span>
                          {totalSubtasksCount > 0 && (
                            <span className="text-xs text-muted-foreground font-mono">
                              {completedSubtasksCount}/{totalSubtasksCount} ({subtasksProgress}%)
                            </span>
                          )}
                        </div>
                      </div>

                      {totalSubtasksCount > 0 && (
                        <div className="w-full bg-muted rounded-full h-1.5 overflow-hidden">
                          <div
                            className="bg-primary h-full transition-all duration-300"
                            style={{ width: `${subtasksProgress}%` }}
                          />
                        </div>
                      )}

                      <div className="space-y-1.5">
                        {task.subtasks?.map((subtask) => {
                          const isDone = subtask.status.category === 'DONE';
                          return (
                            <div
                              key={subtask.id}
                              className="group flex items-center justify-between p-2.5 rounded-lg border border-border/70 bg-background hover:bg-muted/40 transition-colors"
                            >
                              <div className="flex items-center gap-2.5 flex-1 min-w-0">
                                <button
                                  type="button"
                                  onClick={() => handleToggleSubtask(subtask.id, isDone)}
                                  className="text-muted-foreground hover:text-primary transition-colors shrink-0"
                                >
                                  {isDone ? (
                                    <CheckCircle2 className="h-4 w-4 text-emerald-500 fill-emerald-500/20" />
                                  ) : (
                                    <Circle className="h-4 w-4" />
                                  )}
                                </button>
                                <span className="text-xs font-mono font-semibold text-muted-foreground shrink-0">
                                  {subtask.taskKey}
                                </span>
                                <span
                                  className={`text-xs font-medium text-foreground truncate ${isDone ? 'line-through text-muted-foreground' : ''
                                    }`}
                                >
                                  {subtask.title}
                                </span>
                              </div>
                              <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 uppercase shrink-0">
                                {subtask.priority}
                              </Badge>
                            </div>
                          );
                        })}
                      </div>

                      <form onSubmit={handleAddSubtask} className="flex gap-2 pt-1">
                        <input
                          type="text"
                          value={newSubtaskTitle}
                          onChange={(e) => setNewSubtaskTitle(e.target.value)}
                          placeholder="+ Add subtask (press Enter)"
                          className="flex-1 h-8 rounded-lg border border-border bg-background px-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                        />
                      </form>
                    </div>

                    {/* Checklists Section */}
                    <div className="rounded-xl border border-border bg-card p-5 space-y-4">
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                            Checklists
                          </span>
                          <button
                            type="button"
                            onClick={handleToggleArchivedItemsView}
                            className="text-[11px] font-medium text-primary hover:underline"
                          >
                            {showArchivedChecklistItems ? 'Hide Archived Items' : 'Show Archived'}
                          </button>
                        </div>
                        {taskPolicyBundle?.effective && (
                          <div className="flex items-center flex-wrap gap-1.5 text-[10px]">
                            {taskPolicyBundle.effective.checklistBlockCompletionOpen && (
                              <Badge variant="outline">Blocks completion if open</Badge>
                            )}
                            {taskPolicyBundle.effective.checklistRequireApprovalItem && (
                              <Badge variant="outline">Per-check approval required</Badge>
                            )}
                            {taskPolicyBundle.effective.checklistRequireProof && (
                              <Badge variant="outline">Proof required</Badge>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Checklist Item Proof & Reviewer Actions Bar */}
                      {task.checklists?.some((c) => c.items.length > 0) &&
                        (taskPolicyBundle?.effective?.checklistRequireProof ||
                          taskPolicyBundle?.effective?.checklistRequireApprovalItem ||
                          task.checklists?.some((c) =>
                            c.items.some((it: any) => it.proofRequired || it.approvalRequired || (it.approvalStatus && it.approvalStatus !== 'NONE')),
                          )) && (
                          <div className="p-3.5 rounded-xl border border-border bg-muted/30 space-y-2">
                            <div className="text-[11px] font-semibold text-foreground">
                              Checklist Proof &amp; Approval Verification
                            </div>
                            <div className="space-y-1.5">
                              {task.checklists
                                ?.flatMap((c) => c.items)
                                .map((item: any) => (
                                  <div
                                    key={item.id}
                                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-border bg-card text-xs"
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      <span className="truncate font-medium text-foreground">{item.title}</span>
                                      <Badge variant="outline" className="text-[10px] shrink-0">
                                        {item.approvalStatus && item.approvalStatus !== 'NONE'
                                          ? item.approvalStatus
                                          : item.isCompleted
                                            ? 'DONE'
                                            : 'OPEN'}
                                      </Badge>
                                    </div>
                                    <div className="flex items-center gap-1.5 shrink-0">
                                      {canSubmitChecklistProofTask && (
                                        <Button
                                          type="button"
                                          size="sm"
                                          variant="outline"
                                          className="h-6 px-2 text-[10px]"
                                          onClick={() => handleOpenProofModal(item)}
                                        >
                                          Submit Proof
                                        </Button>
                                      )}
                                      {item.approvalStatus === 'SUBMITTED_FOR_REVIEW' &&
                                        canReviewChecklistTask &&
                                        item.completedBy !== currentUser?.id && (
                                          <>
                                            <Button
                                              type="button"
                                              size="sm"
                                              variant="primary"
                                              className="h-6 px-2 text-[10px]"
                                              onClick={() => handleReviewChecklistItem(item.id, 'APPROVE')}
                                            >
                                              Approve
                                            </Button>
                                            <Button
                                              type="button"
                                              size="sm"
                                              variant="outline"
                                              className="h-6 px-2 text-[10px]"
                                              onClick={() => handleReviewChecklistItem(item.id, 'REQUEST_CHANGES')}
                                            >
                                              Revise
                                            </Button>
                                          </>
                                        )}
                                      <button
                                        type="button"
                                        onClick={() => handleViewSubmissions(item)}
                                        className="text-[10px] text-primary hover:underline px-1 font-medium"
                                      >
                                        History
                                      </button>
                                    </div>
                                  </div>
                                ))}
                            </div>
                          </div>
                        )}

                      {(showArchivedChecklistItems && fullChecklistsWithArchived
                        ? fullChecklistsWithArchived
                        : task.checklists
                      )?.map((checklist, clIdx, clArr) => {
                        const activeItems = (checklist.items || []).filter((i) => !i.isArchived);
                        const completedItems = activeItems.filter((i) => i.isCompleted).length;
                        const totalItems = activeItems.length;
                        const progress = totalItems > 0 ? Math.round((completedItems / totalItems) * 100) : 0;

                        return (
                          <div
                            key={checklist.id}
                            draggable
                            onDragStart={() => setDragChecklistId(checklist.id)}
                            onDragOver={(e) => e.preventDefault()}
                            onDrop={async () => {
                              if (!dragChecklistId || dragChecklistId === checklist.id) return;
                              const ids = (task.checklists || []).map((c) => c.id);
                              const from = ids.indexOf(dragChecklistId);
                              const to = ids.indexOf(checklist.id);
                              if (from < 0 || to < 0) return;
                              const reordered = [...ids];
                              const [moved] = reordered.splice(from, 1);
                              reordered.splice(to, 0, moved);
                              setDragChecklistId(null);
                              await handleReorderChecklists(reordered);
                            }}
                            className="p-3.5 rounded-xl border border-border bg-background space-y-2.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 flex-1 min-w-0">
                                <GripVertical className="h-3.5 w-3.5 text-muted-foreground cursor-grab shrink-0" />
                                {editingChecklistId === checklist.id ? (
                                  <input
                                    type="text"
                                    value={editingChecklistTitle}
                                    autoFocus
                                    onChange={(e) => setEditingChecklistTitle(e.target.value)}
                                    onBlur={async () => {
                                      const next = editingChecklistTitle.trim();
                                      setEditingChecklistId(null);
                                      if (next && next !== checklist.title) {
                                        await tasksApi.updateChecklist(checklist.id, { title: next });
                                        await loadTask(task.id);
                                      }
                                    }}
                                    onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                                    className="flex-1 h-7 rounded border border-primary bg-card px-2 text-xs font-semibold"
                                  />
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingChecklistId(checklist.id);
                                      setEditingChecklistTitle(checklist.title);
                                    }}
                                    className="text-xs font-semibold text-foreground hover:text-primary text-left truncate"
                                    title="Click to rename checklist"
                                  >
                                    {checklist.title}
                                  </button>
                                )}
                                <span className="text-[11px] font-mono text-muted-foreground shrink-0">
                                  {completedItems}/{totalItems}
                                </span>
                              </div>
                              {canManageChecklistsTask && (
                                <div className="flex items-center gap-0.5 shrink-0">
                                  {clIdx > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const ids = clArr.map((c) => c.id);
                                        const [m] = ids.splice(clIdx, 1);
                                        ids.splice(clIdx - 1, 0, m);
                                        handleReorderChecklists(ids);
                                      }}
                                      className="p-1 text-muted-foreground hover:text-foreground"
                                      title="Move checklist up"
                                    >
                                      <ChevronUp className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                  {clIdx < clArr.length - 1 && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const ids = clArr.map((c) => c.id);
                                        const [m] = ids.splice(clIdx, 1);
                                        ids.splice(clIdx + 1, 0, m);
                                        handleReorderChecklists(ids);
                                      }}
                                      className="p-1 text-muted-foreground hover:text-foreground"
                                      title="Move checklist down"
                                    >
                                      <ChevronDown className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await tasksApi.duplicateChecklist(checklist.id);
                                      await loadTask(task.id);
                                    }}
                                    className="p-1 text-muted-foreground hover:text-primary"
                                    title="Duplicate checklist"
                                  >
                                    <Copy className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await tasksApi.deleteChecklist(checklist.id);
                                      const updated = await tasksApi.getTask(task.id);
                                      setTask(updated);
                                      onTaskUpdated?.(updated);
                                    }}
                                    className="text-muted-foreground hover:text-destructive p-1 transition-colors"
                                    title="Delete checklist"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              )}
                            </div>

                            {totalItems > 0 && (
                              <div className="w-full bg-muted rounded-full h-1 overflow-hidden">
                                <div className="bg-primary h-full transition-all duration-300" style={{ width: `${progress}%` }} />
                              </div>
                            )}

                            <div className="space-y-1.5">
                              {checklist.items.map((item, iIdx, iArr) => {
                                const isEditingThis = editingItemId === item.id && editingItemDraft;
                                const assignedMember = members.find((m) => m.user.id === item.assignedUserId);
                                return (
                                  <div
                                    key={item.id}
                                    draggable={!item.isArchived}
                                    onDragStart={() => setDragItemInfo({ checklistId: checklist.id, itemId: item.id })}
                                    onDragOver={(e) => e.preventDefault()}
                                    onDrop={async () => {
                                      if (!dragItemInfo || dragItemInfo.checklistId !== checklist.id || dragItemInfo.itemId === item.id) return;
                                      const ids = activeItems.map((it) => it.id);
                                      const from = ids.indexOf(dragItemInfo.itemId);
                                      const to = ids.indexOf(item.id);
                                      if (from < 0 || to < 0) return;
                                      const reordered = [...ids];
                                      const [m] = reordered.splice(from, 1);
                                      reordered.splice(to, 0, m);
                                      setDragItemInfo(null);
                                      await handleReorderChecklistItems(checklist.id, reordered);
                                    }}
                                    className={`rounded-lg border px-2.5 py-1.5 transition-colors ${item.isArchived
                                        ? 'border-border/40 bg-muted/30 opacity-70'
                                        : 'border-border/50 bg-card/50 hover:border-border'
                                      }`}
                                  >
                                    <div className="flex items-center justify-between gap-2 group">
                                      <label className="flex items-center gap-2 flex-1 min-w-0 cursor-pointer">
                                        {!item.isArchived && (
                                          <GripVertical className="h-3 w-3 text-muted-foreground/60 cursor-grab shrink-0" />
                                        )}
                                        <input
                                          type="checkbox"
                                          checked={item.isCompleted}
                                          disabled={Boolean(item.isArchived)}
                                          onChange={() => handleToggleChecklistItem(item)}
                                          className="h-3.5 w-3.5 rounded border-border text-primary focus:ring-primary cursor-pointer shrink-0"
                                        />
                                        <div className="min-w-0 flex-1">
                                          <div className="flex items-center gap-1.5 flex-wrap">
                                            <span
                                              className={`text-xs ${item.isCompleted ? 'line-through text-muted-foreground' : 'text-foreground font-medium'
                                                }`}
                                            >
                                              {item.title}
                                            </span>
                                            {item.isRequired === false && (
                                              <Badge variant="outline" className="text-[9px] px-1 py-0 h-4">
                                                Optional
                                              </Badge>
                                            )}
                                            {item.approvalRequired && (
                                              <Badge variant="outline" className="text-[9px] px-1 py-0 h-4">
                                                Approval: {item.approvalStatus || 'PENDING'}
                                              </Badge>
                                            )}
                                            {item.proofRequired && (
                                              <Badge variant="outline" className="text-[9px] px-1 py-0 h-4">
                                                Proof: {(item.proofTypes?.length ? item.proofTypes.join('/') : item.proofType) || 'COMMENT'}
                                              </Badge>
                                            )}
                                            {assignedMember && (
                                              <span className="text-[10px] text-muted-foreground">
                                                • @{assignedMember.user.displayName}
                                              </span>
                                            )}
                                            {item.dueDate && (
                                              <span className="text-[10px] text-muted-foreground">
                                                • Due {new Date(item.dueDate).toLocaleDateString()}
                                              </span>
                                            )}
                                          </div>
                                          {item.instructions && (
                                            <p className="text-[11px] text-muted-foreground mt-0.5">{item.instructions}</p>
                                          )}
                                        </div>
                                      </label>

                                      {canManageChecklistsTask && (
                                        <div className="flex items-center gap-0.5 shrink-0">
                                          {item.isArchived ? (
                                            <button
                                              type="button"
                                              onClick={async () => {
                                                await tasksApi.restoreChecklistItem(item.id);
                                                await loadTask(task.id);
                                                const all = await tasksApi.getTaskChecklists(task.id, true).catch(() => null);
                                                if (all) setFullChecklistsWithArchived(all);
                                              }}
                                              className="p-1 text-primary hover:underline text-[10px] flex items-center gap-1"
                                              title="Restore item"
                                            >
                                              <ArchiveRestore className="h-3 w-3" /> Restore
                                            </button>
                                          ) : (
                                            <>
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  isEditingThis ? setEditingItemId(null) : handleStartEditChecklistItem(item)
                                                }
                                                className="opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-primary p-0.5 transition-opacity"
                                                title="Edit checklist item properties"
                                              >
                                                <Pencil className="h-3 w-3" />
                                              </button>
                                              {iIdx > 0 && (
                                                <button
                                                  type="button"
                                                  onClick={() => {
                                                    const ids = iArr.filter((x) => !x.isArchived).map((x) => x.id);
                                                    const pos = ids.indexOf(item.id);
                                                    if (pos > 0) {
                                                      const [m] = ids.splice(pos, 1);
                                                      ids.splice(pos - 1, 0, m);
                                                      handleReorderChecklistItems(checklist.id, ids);
                                                    }
                                                  }}
                                                  className="opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-foreground p-0.5 transition-opacity"
                                                  title="Move up"
                                                >
                                                  <ChevronUp className="h-3 w-3" />
                                                </button>
                                              )}
                                              <button
                                                type="button"
                                                onClick={async () => {
                                                  await tasksApi.duplicateChecklistItem(item.id);
                                                  await loadTask(task.id);
                                                }}
                                                className="opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-primary p-0.5 transition-opacity"
                                                title="Duplicate item"
                                              >
                                                <Copy className="h-3 w-3" />
                                              </button>
                                              <button
                                                type="button"
                                                onClick={async () => {
                                                  await tasksApi.archiveChecklistItem(item.id);
                                                  await loadTask(task.id);
                                                }}
                                                className="opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-amber-600 p-0.5 transition-opacity"
                                                title="Archive item safely"
                                              >
                                                <Archive className="h-3 w-3" />
                                              </button>
                                              <button
                                                type="button"
                                                onClick={async () => {
                                                  await tasksApi.deleteChecklistItem(item.id);
                                                  const updated = await tasksApi.getTask(task.id);
                                                  setTask(updated);
                                                  onTaskUpdated?.(updated);
                                                }}
                                                className="opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-destructive p-0.5 transition-opacity"
                                                title="Delete item"
                                              >
                                                <X className="h-3 w-3" />
                                              </button>
                                            </>
                                          )}
                                        </div>
                                      )}
                                    </div>

                                    {isEditingThis && editingItemDraft && (
                                      <div className="mt-2 pt-2 border-t border-border/60 space-y-2 text-xs">
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                          <input
                                            type="text"
                                            value={editingItemDraft.title}
                                            onChange={(e) =>
                                              setEditingItemDraft({ ...editingItemDraft, title: e.target.value })
                                            }
                                            placeholder="Item title..."
                                            className="h-7 px-2 rounded border border-border bg-input text-xs font-medium"
                                          />
                                          <input
                                            type="text"
                                            value={editingItemDraft.instructions}
                                            onChange={(e) =>
                                              setEditingItemDraft({ ...editingItemDraft, instructions: e.target.value })
                                            }
                                            placeholder="Instructions / guidance..."
                                            className="h-7 px-2 rounded border border-border bg-input text-xs"
                                          />
                                        </div>
                                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-center">
                                          <select
                                            value={editingItemDraft.assignedUserId}
                                            onChange={(e) =>
                                              setEditingItemDraft({ ...editingItemDraft, assignedUserId: e.target.value })
                                            }
                                            className="h-7 px-1.5 rounded border border-border bg-input text-[11px]"
                                          >
                                            <option value="">Any assignee</option>
                                            {members.map((m) => (
                                              <option key={m.user.id} value={m.user.id}>
                                                {m.user.displayName}
                                              </option>
                                            ))}
                                          </select>
                                          <input
                                            type="date"
                                            value={editingItemDraft.dueDate}
                                            onChange={(e) =>
                                              setEditingItemDraft({ ...editingItemDraft, dueDate: e.target.value })
                                            }
                                            className="h-7 px-1.5 rounded border border-border bg-input text-[11px]"
                                          />
                                          <label className="flex items-center gap-1 text-[11px]">
                                            <input
                                              type="checkbox"
                                              checked={editingItemDraft.isRequired}
                                              onChange={(e) =>
                                                setEditingItemDraft({ ...editingItemDraft, isRequired: e.target.checked })
                                              }
                                            />
                                            Required
                                          </label>
                                          <label className="flex items-center gap-1 text-[11px]">
                                            <input
                                              type="checkbox"
                                              checked={editingItemDraft.approvalRequired}
                                              onChange={(e) =>
                                                setEditingItemDraft({ ...editingItemDraft, approvalRequired: e.target.checked })
                                              }
                                            />
                                            Approval Req
                                          </label>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-1.5">
                                          <label className="flex items-center gap-1 text-[11px] mr-2">
                                            <input
                                              type="checkbox"
                                              checked={editingItemDraft.proofRequired}
                                              onChange={(e) =>
                                                setEditingItemDraft({ ...editingItemDraft, proofRequired: e.target.checked })
                                              }
                                            />
                                            Proof Required:
                                          </label>
                                          {editingItemDraft.proofRequired &&
                                            (['COMMENT', 'PHOTO', 'VIDEO', 'DOCUMENT', 'VOICE_NOTE', 'FILE'] as const).map(
                                              (pt) => {
                                                const active = editingItemDraft.proofTypes.includes(pt);
                                                return (
                                                  <button
                                                    key={pt}
                                                    type="button"
                                                    onClick={() => {
                                                      const next = active
                                                        ? editingItemDraft.proofTypes.filter((x) => x !== pt)
                                                        : [...editingItemDraft.proofTypes, pt];
                                                      setEditingItemDraft({
                                                        ...editingItemDraft,
                                                        proofTypes: next.length ? next : ['COMMENT'],
                                                      });
                                                    }}
                                                    className={`px-1.5 py-0.5 rounded border text-[9px] ${active
                                                        ? 'bg-primary text-primary-foreground border-primary'
                                                        : 'bg-input border-border text-muted-foreground'
                                                      }`}
                                                  >
                                                    {pt.replace('_', ' ')}
                                                  </button>
                                                );
                                              },
                                            )}
                                        </div>
                                        {editingItemDraft.proofRequired && (
                                          <input
                                            type="text"
                                            value={editingItemDraft.proofPrompt}
                                            onChange={(e) =>
                                              setEditingItemDraft({ ...editingItemDraft, proofPrompt: e.target.value })
                                            }
                                            placeholder="Proof instructions / prompt..."
                                            className="w-full h-7 px-2 rounded border border-border bg-input text-[11px]"
                                          />
                                        )}
                                        <div className="flex items-center justify-end gap-1.5">
                                          <Button
                                            type="button"
                                            size="sm"
                                            variant="ghost"
                                            className="h-6 px-2 text-[11px]"
                                            onClick={() => {
                                              setEditingItemId(null);
                                              setEditingItemDraft(null);
                                            }}
                                          >
                                            Cancel
                                          </Button>
                                          <Button
                                            type="button"
                                            size="sm"
                                            variant="primary"
                                            className="h-6 px-2.5 text-[11px]"
                                            onClick={handleSaveChecklistItemEdit}
                                          >
                                            Save Item
                                          </Button>
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>

                            <div className="flex gap-2 pt-1">
                              <input
                                type="text"
                                placeholder="+ Add item (press Enter)..."
                                value={newItemTitleByChecklist[checklist.id] || ''}
                                onChange={(e) =>
                                  setNewItemTitleByChecklist({ ...newItemTitleByChecklist, [checklist.id]: e.target.value })
                                }
                                onKeyDown={(e) => e.key === 'Enter' && handleAddChecklistItem(checklist.id)}
                                className="flex-1 h-7 rounded-md border border-border bg-card px-2.5 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                              />
                            </div>
                          </div>
                        );
                      })}

                      <form onSubmit={handleAddChecklist} className="flex gap-2 pt-1">
                        <input
                          type="text"
                          value={newChecklistTitle}
                          onChange={(e) => setNewChecklistTitle(e.target.value)}
                          placeholder="+ Create new checklist..."
                          className="flex-1 h-8 rounded-lg border border-border bg-background px-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                        />
                      </form>
                    </div>

                    {/* Dependencies & Relationships */}
                    {/* Dependencies & Relationships */}
                    <div className="rounded-xl border border-border bg-card p-5 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                          <GitBranch className="h-3.5 w-3.5 text-primary" /> Dependencies &amp; Relationships
                        </span>
                      </div>

                      {/* Searchable Quick Dependency Linker */}
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                        <select
                          aria-label="Dependency relationship type"
                          value={depDirectionChoice}
                          onChange={(e) => setDepDirectionChoice(e.target.value as any)}
                          className="h-8 rounded-lg border border-border bg-background px-2 text-xs text-foreground"
                        >
                          <option value="BLOCKED_BY">Blocked by</option>
                          <option value="BLOCKING">Blocks task</option>
                          <option value="RELATED_TO">Related to</option>
                        </select>
                        <input
                          type="number"
                          min={0}
                          max={720}
                          aria-label="Dependency lag hours"
                          value={depLagHours}
                          onChange={(e) => setDepLagHours(Math.max(0, Number(e.target.value) || 0))}
                          placeholder="Lag hrs"
                          className="h-8 rounded-lg border border-border bg-background px-2 text-xs text-foreground"
                        />
                        <input
                          type="text"
                          value={depSearchQuery}
                          onChange={(e) => setDepSearchQuery(e.target.value)}
                          placeholder="Search task to link..."
                          className="sm:col-span-2 h-8 rounded-lg border border-border bg-background px-2.5 text-xs text-foreground"
                        />
                      </div>

                      {depSearchResults.length > 0 && (
                        <div className="max-h-32 overflow-y-auto rounded-lg border border-border bg-background divide-y divide-border/50">
                          {depSearchResults.map((candidate) => (
                            <button
                              key={candidate.id}
                              type="button"
                              disabled={addingDep}
                              onClick={() => void handleAddDrawerDependency(candidate)}
                              className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs hover:bg-muted"
                            >
                              <span className="truncate">
                                <span className="font-mono text-primary mr-1.5">{candidate.taskKey}</span>
                                {candidate.title}
                                {candidate.status?.name ? ` (${candidate.status.name})` : ''}
                              </span>
                              <span className="text-primary font-semibold shrink-0">+ Link</span>
                            </button>
                          ))}
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="p-3.5 rounded-lg border border-border bg-background space-y-2">
                          <span className="text-[11px] font-semibold text-muted-foreground uppercase flex items-center justify-between">
                            <span>Blocked by</span>
                            <Badge variant="outline" className="text-[10px]">{dependencies.predecessors.length}</Badge>
                          </span>
                          {dependencies.predecessors.length === 0 ? (
                            <p className="text-xs text-muted-foreground italic">No blocking tasks.</p>
                          ) : (
                            dependencies.predecessors.map((dep) => {
                              const pred = dep.predecessor || dep.predecessorTask;
                              const isDone = (pred?.status as any)?.category === 'DONE';
                              return (
                                <div key={dep.id} className="flex items-center justify-between text-xs py-1 border-b border-border/50 last:border-0 gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => router.push(`/tasks/${dep.predecessorTaskId}`)}
                                    className="font-mono font-semibold text-primary hover:underline shrink-0"
                                  >
                                    {pred?.taskKey || dep.predecessorTaskId}
                                  </button>
                                  <span className="truncate flex-1 text-foreground">{pred?.title || 'Task'}</span>
                                  <Badge variant={isDone ? 'success' : 'warning'} className="text-[9px] shrink-0">
                                    {(dep as any).dependencyType === 'RELATED_TO'
                                      ? 'Related'
                                      : isDone
                                        ? 'Done'
                                        : (pred?.status as any)?.name || 'Open'}
                                  </Badge>
                                  <button
                                    type="button"
                                    aria-label="Remove dependency"
                                    onClick={async () => {
                                      await tasksApi.removeDependency(dep.id);
                                      loadTask(task.id);
                                    }}
                                    className="text-muted-foreground hover:text-destructive px-1"
                                  >
                                    ×
                                  </button>
                                </div>
                              );
                            })
                          )}
                        </div>

                        <div className="p-3.5 rounded-lg border border-border bg-background space-y-2">
                          <span className="text-[11px] font-semibold text-muted-foreground uppercase flex items-center justify-between">
                            <span>Blocking / Related</span>
                            <Badge variant="outline" className="text-[10px]">{dependencies.successors.length}</Badge>
                          </span>
                          {dependencies.successors.length === 0 ? (
                            <p className="text-xs text-muted-foreground italic">Not blocking any tasks.</p>
                          ) : (
                            dependencies.successors.map((dep) => {
                              const succ = dep.successor || dep.successorTask;
                              const isRel = (dep as any).dependencyType === 'RELATED_TO';
                              return (
                                <div key={dep.id} className="flex items-center justify-between text-xs py-1 border-b border-border/50 last:border-0 gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => router.push(`/tasks/${dep.successorTaskId}`)}
                                    className="font-mono font-semibold text-primary hover:underline shrink-0"
                                  >
                                    {succ?.taskKey || dep.successorTaskId}
                                  </button>
                                  <span className="truncate flex-1 text-foreground">{succ?.title || 'Task'}</span>
                                  <Badge variant="outline" className="text-[9px] shrink-0">
                                    {isRel ? 'Related' : (succ?.status as any)?.name || 'Waiting'}
                                  </Badge>
                                  <button
                                    type="button"
                                    aria-label="Remove relationship"
                                    onClick={async () => {
                                      await tasksApi.removeDependency(dep.id);
                                      loadTask(task.id);
                                    }}
                                    className="text-muted-foreground hover:text-destructive px-1"
                                  >
                                    ×
                                  </button>
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Attachments Section */}
                    <div className="rounded-xl border border-border bg-card p-5 space-y-3.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                          Attachments ({attachments.length})
                        </span>
                        {canUploadAttachmentTask && (
                          <div className="flex items-center gap-2">
                            {task.projectId && (
                              <select
                                value={attachmentVisibility}
                                onChange={(e) => setAttachmentVisibility(e.target.value as any)}
                                className="h-7 rounded-md border border-border bg-background px-2 text-[11px] text-foreground font-medium"
                              >
                                <option value="INTERNAL_ONLY">Internal</option>
                                <option value="CLIENT_VISIBLE">Client Visible</option>
                              </select>
                            )}
                            <input
                              type="file"
                              multiple
                              ref={fileInputRef}
                              onChange={handleFileUpload}
                              className="hidden"
                            />
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => fileInputRef.current?.click()}
                              disabled={isUploadingAttachment}
                              className="h-7 text-xs gap-1 text-primary hover:text-primary font-medium"
                            >
                              {isUploadingAttachment ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Paperclip className="h-3.5 w-3.5" />
                              )}
                              Upload File
                            </Button>
                          </div>
                        )}
                      </div>

                      {attachmentUploadProgress && (
                        <div className="mb-2 rounded-lg border border-border bg-card p-2 text-xs space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="truncate font-medium">Uploading {attachmentUploadProgress.fileName}</span>
                            <span className="text-muted-foreground">{attachmentUploadProgress.percent}%</span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                            <div className="h-full bg-primary transition-all" style={{ width: `${attachmentUploadProgress.percent}%` }} />
                          </div>
                        </div>
                      )}
                      {failedAttachmentFiles.length > 0 && !isUploadingAttachment && (
                        <div className="mb-2 flex justify-end">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => void uploadSelectedTaskFiles(failedAttachmentFiles)}
                            className="h-7 text-xs"
                          >
                            Retry failed attachment{failedAttachmentFiles.length > 1 ? 's' : ''} ({failedAttachmentFiles.length})
                          </Button>
                        </div>
                      )}
                      {attachments.length === 0 ? (
                        canUploadAttachmentTask ? (
                          <div
                            onClick={() => fileInputRef.current?.click()}
                            className="p-6 rounded-xl border border-dashed border-border text-center cursor-pointer hover:bg-muted/30 transition-colors"
                          >
                            <Paperclip className="h-6 w-6 text-muted-foreground mx-auto mb-1.5" />
                            <p className="text-xs font-medium text-foreground">Click or drop files to attach documentation</p>
                            <p className="text-[11px] text-muted-foreground mt-0.5">Images, PDFs, audio/video, or archives (max 25 MB)</p>
                          </div>
                        ) : (
                          <p className="text-xs text-muted-foreground italic py-3 text-center">No attachments on this task.</p>
                        )
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {attachments.map((att) => (
                            <div
                              key={att.id}
                              className="flex items-center justify-between p-3 rounded-lg border border-border bg-background text-xs gap-2"
                            >
                              <div className="flex items-center gap-2.5 truncate">
                                <Paperclip className="h-4 w-4 text-primary shrink-0" />
                                <div className="truncate">
                                  <p className="font-semibold text-foreground truncate">{att.originalFileName}</p>
                                  <p className="text-[10px] text-muted-foreground">
                                    {Math.max(1, Math.round(att.sizeBytes / 1024))} KB
                                  </p>
                                </div>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  aria-label={`Download ${att.originalFileName}`}
                                  onClick={() => void handleDownloadTaskAttachment(att)}
                                  className="text-muted-foreground hover:text-primary p-1 transition-colors"
                                >
                                  <Download className="h-3.5 w-3.5" />
                                </button>
                                {(canModerateAttachmentsTask ||
                                  (att.uploadedBy === currentUser?.id && canDeleteOwnAttachmentTask)) && (
                                    <button
                                      type="button"
                                      aria-label={`Delete ${att.originalFileName}`}
                                      onClick={async () => {
                                        await tasksApi.deleteTaskAttachment(att.id);
                                        setAttachments(attachments.filter((a) => a.id !== att.id));
                                      }}
                                      className="text-muted-foreground hover:text-destructive p-1 transition-colors"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Bottom Tabs: Comments & Activity History */}
                    <div className="rounded-xl border border-border bg-card p-5 space-y-4">
                      <div className="flex items-center gap-6 border-b border-border pb-1">
                        <button
                          type="button"
                          onClick={() => setActiveTab('comments')}
                          className={`flex items-center gap-2 pb-2.5 text-xs font-bold transition-colors border-b-2 -mb-1 ${activeTab === 'comments'
                              ? 'border-primary text-primary'
                              : 'border-transparent text-muted-foreground hover:text-foreground'
                            }`}
                        >
                          <MessageSquare className="h-3.5 w-3.5" />
                          Comments ({comments.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveTab('activity')}
                          className={`flex items-center gap-2 pb-2.5 text-xs font-bold transition-colors border-b-2 -mb-1 ${activeTab === 'activity'
                              ? 'border-primary text-primary'
                              : 'border-transparent text-muted-foreground hover:text-foreground'
                            }`}
                        >
                          <History className="h-3.5 w-3.5" />
                          Activity History ({activity.length})
                        </button>
                      </div>

                      {activeTab === 'comments' ? (
                        <div className="space-y-4">
                          {/* Comments List */}
                          <div className="space-y-3.5">
                            {comments.length === 0 && relatedLoading ? (
                              <p className="py-3 text-center text-xs text-muted-foreground" aria-live="polite">Loading comments…</p>
                            ) : comments.length === 0 ? (
                              <p className="text-xs text-muted-foreground italic py-3 text-center">
                                No comments yet. Start the conversation below.
                              </p>
                            ) : (
                              comments.map((comment) => (
                                <div key={comment.id} className="flex gap-3 text-xs">
                                  <Avatar name={comment.author.displayName} size="sm" className="h-8 w-8 shrink-0" />
                                  <div className="flex-1 space-y-1.5">
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-semibold text-foreground">{comment.author.displayName}</span>
                                      <div className="flex items-center gap-2">
                                        <span className="text-[10px] text-muted-foreground">
                                          {new Date(comment.createdAt).toLocaleDateString()} {new Date(comment.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                        </span>
                                        {(canModerateCommentsTask ||
                                          (comment.authorId === currentUser?.id && canDeleteOwnCommentTask)) && (
                                            <button
                                              type="button"
                                              aria-label="Delete comment"
                                              onClick={async () => {
                                                await tasksApi.deleteTaskComment(comment.id);
                                                setComments((prev) => prev.filter((c) => c.id !== comment.id));
                                              }}
                                              className="text-muted-foreground hover:text-destructive p-0.5 transition-colors"
                                              title="Delete comment"
                                            >
                                              <Trash2 className="h-3 w-3" />
                                            </button>
                                          )}
                                      </div>
                                    </div>
                                    {comment.content ? (
                                      <div className="p-3 rounded-lg bg-background border border-border text-foreground whitespace-pre-wrap leading-relaxed">
                                        {comment.content}
                                      </div>
                                    ) : null}
                                    {comment.voiceAttachmentId ? (
                                      <VoiceCommentPlayer
                                        attachmentId={comment.voiceAttachmentId}
                                        durationSeconds={comment.voiceDurationSeconds}
                                        transcript={comment.transcript}
                                        transcriptStatus={comment.transcriptStatus}
                                        taskId={task.id}
                                        commentId={comment.id}
                                        segments={comment.transcriptSegments}
                                        edited={Boolean(comment.transcriptEditedAt)}
                                        canEdit={comment.authorId === currentUser?.id}
                                        onChanged={() => {
                                          void tasksApi.getTaskComments(task.id).then(setComments).catch(() => { });
                                        }}
                                      />
                                    ) : null}

                                    {/* Reactions Row */}
                                    <div className="flex items-center flex-wrap gap-1.5 pt-0.5">
                                      {(comment.reactions || []).reduce((acc: Array<{ emoji: string; count: number; reacted: boolean }>, r: any) => {
                                        const existing = acc.find((item) => item.emoji === r.emoji);
                                        if (existing) {
                                          existing.count += 1;
                                          if (r.userId === currentUser?.id) existing.reacted = true;
                                        } else {
                                          acc.push({ emoji: r.emoji, count: 1, reacted: r.userId === currentUser?.id });
                                        }
                                        return acc;
                                      }, []).map((rx) => (
                                        <button
                                          key={rx.emoji}
                                          type="button"
                                          onClick={() => handleToggleReaction(comment.id, rx.emoji)}
                                          className={`inline-flex items-center space-x-1 px-2 py-0.5 rounded-md text-[11px] border transition-colors ${rx.reacted
                                              ? 'bg-primary/10 border-primary text-primary font-bold'
                                              : 'bg-background border-border text-muted-foreground hover:bg-muted'
                                            }`}
                                        >
                                          <span>{rx.emoji}</span>
                                          <span>{rx.count}</span>
                                        </button>
                                      ))}
                                      <div className="flex items-center space-x-1 ml-1">
                                        {['👍', '❤️', '🚀', '👀'].map((emoji) => (
                                          <button
                                            key={emoji}
                                            type="button"
                                            onClick={() => handleToggleReaction(comment.id, emoji)}
                                            className="px-1.5 py-0.5 text-xs opacity-50 hover:opacity-100 hover:scale-110 transition-all rounded hover:bg-muted"
                                            title={`React with ${emoji}`}
                                          >
                                            {emoji}
                                          </button>
                                        ))}
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              ))
                            )}
                          </div>

                          {/* Comment Composer */}
                          {canCommentTask && (
                            <form onSubmit={handleAddComment} className="space-y-2.5 pt-2">
                              <DictateButton
                                workspaceId={workspaceId}
                                label="Dictate comment"
                                onText={(t) => setNewComment((c) => (c.trim() ? `${c.trim()} ${t}` : t))}
                              />
                              <textarea
                                value={newComment}
                                onChange={(e) => {
                                  setNewComment(e.target.value);
                                  startTyping();
                                }}
                                onBlur={() => stopTyping()}
                                placeholder="Write a comment... (use @ to mention members)"
                                rows={3}
                                className="w-full rounded-lg border border-border bg-background p-3 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary leading-relaxed"
                              />

                              <div className="flex flex-wrap items-center gap-3">
                                <VoiceNoteRecorder
                                  key={voiceRecorderKey}
                                  taskId={task.id}
                                  maxSeconds={300}
                                  onCaptured={(v) => setVoiceComment(v)}
                                  onCleared={() => setVoiceComment(null)}
                                />
                                {voiceComment ? (
                                  <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                                    <input
                                      type="checkbox"
                                      checked={transcribeVoice}
                                      onChange={(e) => setTranscribeVoice(e.target.checked)}
                                    />
                                    Add a transcript (uses AI credits)
                                  </label>
                                ) : null}
                              </div>

                              {/* Typing indicator */}
                              {typingUsers.length > 0 && (
                                <div className="flex items-center space-x-1.5 text-[11px] text-muted-foreground animate-pulse py-0.5">
                                  <div className="flex space-x-0.5">
                                    <span className="w-1.5 h-1.5 rounded-full bg-primary animate-bounce" />
                                    <span className="w-1.5 h-1.5 rounded-full bg-primary animate-bounce [animation-delay:0.2s]" />
                                    <span className="w-1.5 h-1.5 rounded-full bg-primary animate-bounce [animation-delay:0.4s]" />
                                  </div>
                                  <span>
                                    {typingUsers.map((u) => u.displayName).join(', ')} {typingUsers.length === 1 ? 'is' : 'are'} typing...
                                  </span>
                                </div>
                              )}

                              <div className="flex items-center justify-between gap-2">
                                {task.projectId ? (
                                  <select
                                    value={commentVisibility}
                                    onChange={(e) => setCommentVisibility(e.target.value as any)}
                                    className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs text-foreground font-medium"
                                  >
                                    <option value="INTERNAL_ONLY">🔒 Internal Only</option>
                                    <option value="CLIENT_VISIBLE">🌐 Visible to Client</option>
                                  </select>
                                ) : <span />}
                                <Button type="submit" size="sm" isLoading={isSubmittingComment} disabled={!newComment.trim() && !voiceComment?.attachmentId}>
                                  Send Comment
                                </Button>
                              </div>
                            </form>
                          )}
                        </div>
                      ) : (
                        /* Activity Timeline */
                        <div className="space-y-3 max-h-80 overflow-y-auto pr-1">
                          {activity.length === 0 && relatedLoading ? (
                            <p className="py-3 text-center text-xs text-muted-foreground" aria-live="polite">Loading activity…</p>
                          ) : activity.length === 0 ? (
                            <p className="text-xs text-muted-foreground italic py-3 text-center">No activity recorded yet.</p>
                          ) : (
                            activity.map((act) => (
                              <div key={act.id} className="flex items-start gap-2.5 text-xs py-1.5 border-b border-border/50 last:border-0">
                                <div className="h-2 w-2 rounded-full bg-primary mt-1.5 shrink-0" />
                                <div className="flex-1">
                                  <span className="font-semibold text-foreground">{act.actor?.displayName || 'User'} </span>
                                  {act.activityType === 'task.custom_field.updated' ? (
                                    <span className="text-foreground/80">
                                      {act.changedField?.startsWith('customField:') ? (
                                        <>
                                          <span className="font-semibold text-foreground">{act.changedField.slice(12)}</span>{' '}
                                          {act.previousValue || act.newValue
                                            ? `changed from ${act.previousValue || 'empty'} to ${act.newValue || 'empty'}`
                                            : 'was changed'}
                                        </>
                                      ) : (
                                        'changed a restricted field'
                                      )}
                                    </span>
                                  ) : (
                                    <>
                                      <span className="text-muted-foreground">
                                        {(act.activityType || act.action || 'updated').toLowerCase().replace(/[_.]/g, ' ')}{' '}
                                      </span>
                                      {(act.changedField || act.fieldChanged) && (
                                        <span className="font-semibold text-foreground">
                                          ({act.changedField || act.fieldChanged})
                                        </span>
                                      )}
                                      {act.newValue && (
                                        <span className="text-foreground/80"> → {act.newValue}</span>
                                      )}
                                    </>
                                  )}
                                  <div className="text-[10px] text-muted-foreground mt-0.5">
                                    {new Date(act.createdAt).toLocaleString()}
                                  </div>
                                </div>
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Right / Properties Sidebar Column */}
                  <div className="lg:col-span-5 xl:col-span-4 space-y-4">
                    {/* Core Properties Card */}
                    <div className="rounded-xl border border-border bg-card p-4 space-y-3.5">
                      <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground block border-b border-border pb-2">
                        Properties
                      </span>

                      {/* Status */}
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-muted-foreground font-medium flex items-center gap-1.5">
                          <Circle className="h-3.5 w-3.5" /> Status
                        </span>
                        <select
                          value={task.status.id}
                          onChange={(e) => handleStatusChange(e.target.value)}
                          className="h-8 max-w-[170px] rounded-lg border border-border bg-background px-2.5 text-xs font-semibold text-foreground focus:outline-none cursor-pointer"
                        >
                          {statuses.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name} ({s.category})
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* Priority */}
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-muted-foreground font-medium flex items-center gap-1.5">
                          <AlertCircle className="h-3.5 w-3.5" /> Priority
                        </span>
                        <select
                          value={task.priority}
                          onChange={(e) => handlePriorityChange(e.target.value)}
                          className="h-8 max-w-[170px] rounded-lg border border-border bg-background px-2.5 text-xs font-semibold text-foreground focus:outline-none cursor-pointer"
                        >
                          <option value="URGENT">🔴 Urgent</option>
                          <option value="HIGH">🟠 High</option>
                          <option value="MEDIUM">🟡 Medium</option>
                          <option value="LOW">🔵 Low</option>
                          <option value="NONE">⚪ None</option>
                        </select>
                      </div>

                      {/* Assignees */}
                      <div className="flex items-start justify-between gap-2 pt-1 border-t border-border">
                        <span className="text-xs text-muted-foreground font-medium flex items-center gap-1.5 mt-1">
                          <Users className="h-3.5 w-3.5" /> Assignees
                        </span>
                        <div className="flex items-center gap-1.5 flex-wrap justify-end max-w-[210px]">
                          {task.assignments && task.assignments.length > 0 ? (
                            task.assignments.map((a) => (
                              <div
                                key={a.user.id}
                                className="flex items-center gap-1 bg-muted px-2 py-0.5 rounded-full text-xs font-medium"
                              >
                                <Avatar name={a.user.displayName} src={a.user.avatarUrl || undefined} size="sm" className="h-4 w-4" />
                                <span className="text-foreground truncate max-w-[80px]">{a.user.displayName}</span>
                                <button
                                  type="button"
                                  onClick={() => handleToggleAssignee(a.user.id)}
                                  className="text-muted-foreground hover:text-foreground ml-0.5 font-bold"
                                >
                                  ×
                                </button>
                              </div>
                            ))
                          ) : (
                            <span className="text-xs text-muted-foreground italic">Unassigned</span>
                          )}
                          <div className="relative">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => setShowAssigneePicker(!showAssigneePicker)}
                              className="h-6 px-1.5 text-xs gap-1 text-primary font-medium"
                            >
                              <Plus className="h-3 w-3" /> Assign
                            </Button>
                            {showAssigneePicker && (
                              <div className="absolute right-0 mt-1 w-56 rounded-xl border border-border bg-card p-2 shadow-xl z-30">
                                <input
                                  type="text"
                                  placeholder="Filter members..."
                                  value={assigneeSearch}
                                  onChange={(e) => setAssigneeSearch(e.target.value)}
                                  className="w-full h-7 rounded-md border border-border bg-background px-2 text-xs mb-2 focus:outline-none"
                                />
                                <div className="max-h-40 overflow-y-auto space-y-1">
                                  {members
                                    .filter((m) =>
                                      (m.user.displayName || m.user.phoneNumber || '')
                                        .toLowerCase()
                                        .includes(assigneeSearch.toLowerCase()),
                                    )
                                    .map((m) => {
                                      const isAssigned = task.assignments?.some((a) => a.user.id === m.user.id);
                                      return (
                                        <button
                                          key={m.user.id}
                                          type="button"
                                          onClick={() => handleToggleAssignee(m.user.id)}
                                          className={`flex w-full items-center justify-between px-2 py-1.5 rounded-lg text-xs hover:bg-muted ${isAssigned ? 'text-primary font-semibold' : 'text-foreground'
                                            }`}
                                        >
                                          <div className="flex items-center gap-1.5 truncate">
                                            <Avatar
                                              name={m.user.displayName || undefined}
                                              size="sm"
                                              className="h-4 w-4"
                                            />
                                            <span className="truncate">{m.user.displayName || m.user.phoneNumber || 'Member'}</span>
                                          </div>
                                          {isAssigned && <Check className="h-3.5 w-3.5 shrink-0" />}
                                        </button>
                                      );
                                    })}
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Scheduling: Start Date, Due Date/Time, Duration & Carry-Forward Telemetry */}
                      {(() => {
                        const tz = (task as any).dueTimezone || activeWorkspace?.timezone || 'UTC';
                        const startParts = extractDateAndTimeInTimezone(task.startDate, tz, Boolean(task.isAllDay));
                        const dueParts = extractDateAndTimeInTimezone(task.dueDate, tz, Boolean(task.isAllDay));
                        const carriedCount = Number((task as any).carriedForwardCount || 0);
                        const origDue = (task as any).originalDueDate;
                        return (
                          <>
                            <div className="space-y-2 pt-1 border-t border-border">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-xs text-muted-foreground font-medium flex items-center gap-1.5">
                                  <Calendar className="h-3.5 w-3.5" /> Start
                                </span>
                                <div className="flex items-center gap-1">
                                  <input
                                    type="date"
                                    aria-label="Task start date"
                                    value={startParts.date}
                                    onChange={async (e) => {
                                      const val = e.target.value;
                                      const updated = await tasksApi
                                        .updateTask(task.id, {
                                          startDate: val || null,
                                          expectedVersion: task.version,
                                        } as any)
                                        .catch((err) => {
                                          setGovernanceNotice(err?.message || 'Invalid start date');
                                          return null;
                                        });
                                      if (updated) {
                                        setTask(updated);
                                        onTaskUpdated?.(updated);
                                      }
                                    }}
                                    className="h-7 rounded-lg border border-border bg-background px-2 text-xs text-foreground"
                                  />
                                  <input
                                    type="time"
                                    aria-label="Task start time"
                                    value={startParts.time}
                                    disabled={!startParts.date || Boolean(task.isAllDay)}
                                    onChange={async (e) => {
                                      if (!startParts.date) return;
                                      const updated = await tasksApi
                                        .updateTask(task.id, {
                                          startDate: e.target.value ? `${startParts.date}T${e.target.value}` : startParts.date,
                                          expectedVersion: task.version,
                                        } as any)
                                        .catch((err) => {
                                          setGovernanceNotice(err?.message || 'The start time was not saved.');
                                          return null;
                                        });
                                      if (updated) {
                                        setTask(updated);
                                        onTaskUpdated?.(updated);
                                      }
                                    }}
                                    className="h-7 rounded-lg border border-border bg-background px-1.5 text-xs text-foreground disabled:opacity-50"
                                  />
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-xs text-muted-foreground font-medium flex items-center gap-1.5">
                                  <Calendar className="h-3.5 w-3.5" /> Due ({tz})
                                </span>
                                <div className="flex items-center gap-1">
                                  <input
                                    type="date"
                                    aria-label="Task due date"
                                    value={dueParts.date}
                                    onChange={(e) => handleDueDateChange(e.target.value)}
                                    className="h-7 rounded-lg border border-border bg-background px-2 text-xs text-foreground"
                                  />
                                  <input
                                    type="time"
                                    aria-label="Task due time"
                                    value={task.dueDate && !task.isAllDay ? formatTimeInTimezone(task.dueDate, tz) : ''}
                                    disabled={!dueParts.date || Boolean(task.isAllDay)}
                                    onChange={async (e) => {
                                      if (!dueParts.date) return;
                                      const updated = await tasksApi
                                        .updateTask(task.id, {
                                          ...(e.target.value
                                            ? { dueDate: `${dueParts.date}T${e.target.value}`, hasExplicitTime: true }
                                            : { dueDate: dueParts.date, applyDefaultDueTime: true }),
                                          expectedVersion: task.version,
                                        } as any)
                                        .catch((err) => {
                                          setGovernanceNotice(err?.message || 'The due time was not saved.');
                                          return null;
                                        });
                                      if (updated) {
                                        setTask(updated);
                                        onTaskUpdated?.(updated);
                                      }
                                    }}
                                    className="h-7 rounded-lg border border-border bg-background px-1.5 text-xs text-foreground disabled:opacity-50"
                                  />
                                </div>
                              </div>

                              {task.dueDate &&
                                !task.isAllDay &&
                                taskPolicyBundle?.effective?.defaultDueTime &&
                                formatTimeInTimezone(task.dueDate, tz) !== taskPolicyBundle.effective.defaultDueTime && (
                                  <button
                                    type="button"
                                    className="block w-full text-right text-[11px] font-semibold text-primary hover:underline"
                                    onClick={async () => {
                                      const updated = await tasksApi
                                        .updateTask(task.id, { dueDate: dueParts.date, applyDefaultDueTime: true, expectedVersion: task.version } as any)
                                        .catch((err) => {
                                          setGovernanceNotice(err?.message || 'The due time was not saved.');
                                          return null;
                                        });
                                      if (updated) {
                                        setTask(updated);
                                        onTaskUpdated?.(updated);
                                      }
                                    }}
                                  >
                                    Use default time ({timeLabel(taskPolicyBundle.effective.defaultDueTime)})
                                  </button>
                                )}

                              {(carriedCount > 0 || origDue) && (
                                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-300 space-y-0.5">
                                  {carriedCount > 0 && (
                                    <p className="font-semibold">
                                      Carried forward {carriedCount} day{carriedCount === 1 ? '' : 's'}
                                    </p>
                                  )}
                                  {origDue && (
                                    <p>Original deadline: {extractDateAndTimeInTimezone(origDue, tz, false).date}</p>
                                  )}
                                </div>
                              )}

                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs text-muted-foreground font-medium">Est. Duration (min)</span>
                                <input
                                  type="number"
                                  min={0}
                                  value={editingDuration}
                                  onChange={(e) => setEditingDuration(e.target.value)}
                                  onBlur={async () => {
                                    const mins = editingDuration ? Number(editingDuration) : null;
                                    if (mins === (task.estimatedMinutes ?? null)) return;
                                    const updated = await tasksApi
                                      .updateTask(task.id, { estimatedMinutes: mins } as any)
                                      .catch(() => null);
                                    if (updated) {
                                      setTask(updated);
                                      onTaskUpdated?.(updated);
                                    }
                                  }}
                                  placeholder="e.g. 60"
                                  className="h-7 w-24 rounded-lg border border-border bg-background px-2 text-xs text-foreground text-right"
                                />
                              </div>
                            </div>

                            {/* Until Done & Recurrence Controls */}
                            <div className="space-y-2 pt-1 border-t border-border">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs text-muted-foreground font-medium flex items-center gap-1.5">
                                  <Repeat className="h-3.5 w-3.5" /> Until Done
                                </span>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={handleToggleUntilDone}
                                    className={`h-7 rounded-lg border px-2.5 text-xs font-semibold transition-colors ${task.untilDone
                                        ? 'border-amber-500/40 bg-amber-500/10 text-amber-600'
                                        : 'border-border bg-background text-muted-foreground hover:text-foreground'
                                      }`}
                                  >
                                    {task.untilDone ? 'Enabled' : 'Disabled'}
                                  </button>
                                  {((task as any).isRecurrenceOccurrence || (task as any).recurrenceSeriesId || task.recurrenceRule) && (
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      onClick={handleGenerateNextOccurrence}
                                      className="h-7 text-[10px] px-2"
                                      title="Create next recurring task instance"
                                    >
                                      Next Instance
                                    </Button>
                                  )}
                                </div>
                              </div>

                              {(task.recurrenceRule || (task as any).isRecurrenceOccurrence) && (
                                <div className="rounded-lg border border-border bg-background p-2.5 text-[11px] space-y-1.5">
                                  <div className="flex items-center justify-between gap-1">
                                    <span className="font-semibold text-foreground flex items-center gap-1">
                                      <Repeat className="h-3 w-3 text-primary" />
                                      Recurring Rule
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => setShowEditModal(true)}
                                      className="text-primary font-medium hover:underline"
                                    >
                                      Edit Series
                                    </button>
                                  </div>
                                  {task.recurrenceRule ? (
                                    <p className="text-muted-foreground">
                                      {formatRecurrenceSummary(task.recurrenceRule as any)}
                                    </p>
                                  ) : (
                                    <p className="text-muted-foreground">Part of recurring series</p>
                                  )}
                                  <select
                                    aria-label="Series edit scope"
                                    value={drawerEditScope}
                                    onChange={(e) => setDrawerEditScope(e.target.value as any)}
                                    className="h-7 w-full rounded border border-border bg-card px-2 text-[11px]"
                                  >
                                    <option value="THIS_ONLY">Scope: This instance only</option>
                                    <option value="THIS_AND_FOLLOWING">Scope: This &amp; following</option>
                                    <option value="ENTIRE_SERIES">Scope: Entire series</option>
                                  </select>
                                </div>
                              )}
                            </div>

                            {/* Reminders & WhatsApp Delivery Logs */}
                            <div className="space-y-2 pt-1 border-t border-border">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs text-muted-foreground font-medium flex items-center gap-1.5">
                                  <Bell className="h-3.5 w-3.5" /> Reminders ({task.remindersDisabled ? 'Off' : taskReminders.length})
                                </span>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      const nextDisabled = !task.remindersDisabled;
                                      await tasksApi.updateTaskReminders(task.id, {
                                        remindersDisabled: nextDisabled,
                                      });
                                      await loadTask(task.id);
                                    }}
                                    className="text-[11px] font-medium text-primary hover:underline"
                                  >
                                    {task.remindersDisabled ? 'Enable' : 'Mute'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setShowEditModal(true)}
                                    className="text-[11px] text-muted-foreground hover:text-foreground"
                                  >
                                    Configure
                                  </button>
                                </div>
                              </div>
                              {taskReminders.length > 0 && !task.remindersDisabled && (
                                <div className="flex flex-wrap gap-1">
                                  {taskReminders.map((r: any, idx: number) => (
                                    <Badge key={r.id || idx} variant="outline" className="text-[10px]">
                                      {r.reminderType === 'SPECIFIC_TIME'
                                        ? new Date(r.scheduledAt).toLocaleString()
                                        : r.offsetMinutes === 0
                                          ? 'At due'
                                          : `${r.offsetMinutes}m before`}
                                      {r.status === 'SENT' ? ' ✓' : r.status === 'FAILED' ? ' ✕' : ''}
                                    </Badge>
                                  ))}
                                </div>
                              )}
                              {reminderDeliveryLogs.length > 0 && (
                                <div className="max-h-24 overflow-y-auto space-y-1 rounded-lg border border-border bg-background p-2 text-[10px]">
                                  {reminderDeliveryLogs.slice(0, 5).map((log: any, idx: number) => (
                                    <div key={log.id || idx} className="flex items-center justify-between gap-2">
                                      <span className="truncate text-foreground">
                                        {log.channel} → {log.recipientName || log.recipientPhone || log.recipientUserId}
                                      </span>
                                      <Badge
                                        variant={
                                          log.status === 'SENT'
                                            ? 'success'
                                            : log.status === 'FAILED'
                                              ? 'destructive'
                                              : 'secondary'
                                        }
                                        className="text-[9px] shrink-0"
                                      >
                                        {log.status}
                                      </Badge>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </>
                        );
                      })()}

                      {/* Project Specific Controls */}
                      {task.projectId && (
                        <>
                          <div className="flex items-center justify-between gap-2 pt-1 border-t border-border">
                            <span className="text-xs text-muted-foreground font-medium flex items-center gap-1.5">
                              <Layers className="h-3.5 w-3.5" /> Group
                            </span>
                            <select
                              value={task.taskGroupId || ''}
                              onChange={(e) => handleTaskGroupChange(e.target.value)}
                              className="h-8 max-w-[170px] rounded-lg border border-border bg-background px-2 text-xs font-medium text-foreground focus:outline-none cursor-pointer"
                            >
                              <option value="">Ungrouped</option>
                              {projectGroups
                                .filter((g) => !g.isArchived)
                                .map((group) => (
                                  <option key={group.id} value={group.id}>
                                    {group.name}
                                  </option>
                                ))}
                            </select>
                          </div>

                          <div className="flex items-center justify-between gap-2 pt-1 border-t border-border">
                            <span className="text-xs text-muted-foreground font-medium flex items-center gap-1.5">
                              <Flag className="h-3.5 w-3.5" /> Milestone
                            </span>
                            <select
                              value={task.milestoneId || ''}
                              onChange={(e) => handleMilestoneChange(e.target.value)}
                              className="h-8 max-w-[170px] rounded-lg border border-border bg-background px-2 text-xs font-medium text-foreground focus:outline-none cursor-pointer"
                            >
                              <option value="">No milestone</option>
                              {projectMilestones.map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.title}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="flex items-center justify-between gap-2 pt-1 border-t border-border">
                            <span className="text-xs text-muted-foreground font-medium">Client Visibility</span>
                            <select
                              value={task.visibility || 'INTERNAL_ONLY'}
                              onChange={async (e) => {
                                const updated = await tasksApi.updateTask(task.id, { visibility: e.target.value as any });
                                setTask(updated);
                                onTaskUpdated?.(updated);
                              }}
                              className="h-8 max-w-[170px] rounded-lg border border-border bg-background px-2 text-xs font-medium text-foreground"
                            >
                              <option value="INTERNAL_ONLY">🔒 Internal Only</option>
                              <option value="CLIENT_VISIBLE">🌐 Client Visible</option>
                            </select>
                          </div>

                          <div className="flex items-center justify-between gap-2 pt-1 border-t border-border">
                            <span className="text-xs text-muted-foreground font-medium">Client Sign-off</span>
                            <button
                              type="button"
                              disabled={Boolean(task.requiresClientApproval) && actionCaps?.canChangeCompletionRules === false}
                              title={
                                task.requiresClientApproval && actionCaps?.canChangeCompletionRules === false
                                  ? 'Only a lead or the person who set this task up can remove the client sign-off.'
                                  : undefined
                              }
                              onClick={async () => {
                                const updated = await tasksApi.updateTask(task.id, {
                                  requiresClientApproval: !task.requiresClientApproval,
                                  ...(!task.requiresClientApproval ? { visibility: 'CLIENT_VISIBLE' } : {}),
                                });
                                setTask(updated);
                                onTaskUpdated?.(updated);
                              }}
                              className={`h-7 rounded-lg border px-2.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-70 ${task.requiresClientApproval
                                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-600'
                                  : 'border-border bg-background text-muted-foreground'
                                }`}
                            >
                              {task.requiresClientApproval ? `Required (${task.clientApprovalStatus || 'PENDING'})` : 'Not Required'}
                            </button>
                          </div>
                        </>
                      )}

                      {/* Labels & Tags */}
                      <div className="flex items-start justify-between gap-2 pt-1 border-t border-border">
                        <span className="text-xs text-muted-foreground font-medium flex items-center gap-1.5 mt-1">
                          <Tag className="h-3.5 w-3.5" /> Labels
                        </span>
                        <div className="flex items-center gap-1 flex-wrap justify-end max-w-[210px] relative">
                          {(task.labels || []).map((l) => {
                            const lbl = l.label || l;
                            const lid = l.labelId || lbl?.id;
                            return (
                              <span
                                key={lid}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border border-border bg-muted text-foreground"
                                style={{ borderColor: lbl?.color ? `${lbl.color}66` : undefined }}
                              >
                                <span
                                  className="w-1.5 h-1.5 rounded-full"
                                  style={{ backgroundColor: lbl?.color || '#4f46e5' }}
                                />
                                {lbl?.name || 'Tag'}
                              </span>
                            );
                          })}
                          <button
                            type="button"
                            onClick={() => setShowLabelPicker((v) => !v)}
                            className="text-xs text-primary hover:underline px-1"
                          >
                            + Tags
                          </button>
                          {showLabelPicker && (
                            <div className="absolute right-0 top-full mt-1 w-48 rounded-xl border border-border bg-card p-2 shadow-xl z-30 space-y-1 max-h-40 overflow-y-auto">
                              {labels.length === 0 ? (
                                <p className="text-[11px] text-muted-foreground p-1">No workspace labels yet.</p>
                              ) : (
                                labels.map((lbl) => {
                                  const selected = (task.labels || []).some(
                                    (tl) => (tl.labelId || tl.label?.id || tl.id) === lbl.id,
                                  );
                                  return (
                                    <button
                                      key={lbl.id}
                                      type="button"
                                      onClick={() => handleToggleTaskLabel(lbl.id)}
                                      className={`flex w-full items-center justify-between px-2 py-1 rounded text-xs hover:bg-muted ${selected ? 'font-bold text-primary' : 'text-foreground'
                                        }`}
                                    >
                                      <span className="flex items-center gap-1.5 truncate">
                                        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: lbl.color }} />
                                        {lbl.name}
                                      </span>
                                      {selected && <Check className="h-3 w-3" />}
                                    </button>
                                  );
                                })
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Location Verification Policy & Interactive Action */}
                      {task.requiresLocationVerification && (
                        <div className="space-y-2 pt-1 border-t border-border">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs text-muted-foreground font-medium flex items-center gap-1.5">
                              <MapPin className="h-3.5 w-3.5" /> On-Site Check-In
                            </span>
                            <Badge
                              variant={
                                (task as any).locationVerificationStatus === 'VERIFIED' ||
                                  (task as any).locationVerificationStatus === 'EXCEPTION_APPROVED'
                                  ? 'success'
                                  : (task as any).locationVerificationStatus === 'OUTSIDE_RADIUS' ||
                                    (task as any).locationVerificationStatus === 'PERMISSION_DENIED' ||
                                    (task as any).locationVerificationStatus === 'EXCEPTION_REJECTED'
                                    ? 'destructive'
                                    : 'warning'
                              }
                              className="text-[10px]"
                            >
                              {((task as any).locationVerificationStatus || 'PENDING').replace(/_/g, ' ')}
                            </Badge>
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => completionGate.openLocationModal(task)}
                            className="w-full h-7 text-xs gap-1.5"
                          >
                            <MapPin className="h-3.5 w-3.5 text-primary" />
                            {(task as any).locationVerificationStatus === 'VERIFIED' ||
                              (task as any).locationVerificationStatus === 'EXCEPTION_APPROVED'
                              ? 'View Location Check-In'
                              : 'Verify On-Site Location / Exception'}
                          </Button>
                        </div>
                      )}

                      {/* Time Tracking Widget */}
                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-border">
                        <span className="text-xs text-muted-foreground font-medium flex items-center gap-1.5">
                          <Clock className="h-3.5 w-3.5" /> Time
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-mono font-bold text-foreground">
                            {activeTimer ? formatTimerTime(timerSeconds) : `${totalHours}h ${totalMins}m`}
                          </span>
                          <Button
                            type="button"
                            variant={activeTimer ? 'destructive' : 'outline'}
                            size="sm"
                            onClick={handleToggleTimer}
                            className="h-7 px-2 text-xs gap-1 font-semibold"
                          >
                            {activeTimer ? <Square className="h-3 w-3 fill-current" /> : <Play className="h-3 w-3" />}
                            {activeTimer ? 'Stop' : 'Start'}
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setShowLogTimeModal(true)}
                            className="h-7 px-1.5 text-xs text-muted-foreground hover:text-foreground font-medium"
                            title="Log manual time"
                          >
                            +Log
                          </Button>
                        </div>
                      </div>
                    </div>

                    {/* Task location: view, directions, check-in / checkpoints / check-out */}
                    {task.locationVerificationConfig && (
                      <TaskLocationPanel taskId={task.id} onChanged={() => void loadTask(task.id)} />
                    )}

                    {/* Linked records and planned materials (only when the workspace switched them on) */}
                    <TaskResourcesPanel taskId={task.id} />

                    {/* Task Completion Proof Card (if required) */}
                    {task.requiresCompletionProof && (
                      <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/5 p-4 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                            <FileCheck2 className="h-4 w-4 text-primary" />
                            Completion Proof (
                            {Array.isArray((task as any).completionProofTypes) && (task as any).completionProofTypes.length > 0
                              ? (task as any).completionProofTypes.join(', ')
                              : task.completionProofType || 'COMMENT'}
                            )
                          </span>
                          <Badge
                            variant={
                              task.completionProofStatus === 'APPROVED' ||
                                task.completionProofStatus === 'SUBMITTED' ||
                                task.completionProofSubmittedAt
                                ? task.completionProofStatus === 'REJECTED' ||
                                  task.completionProofStatus === 'CHANGES_REQUESTED'
                                  ? 'destructive'
                                  : 'success'
                                : 'warning'
                            }
                            className="text-[10px]"
                          >
                            {(task.completionProofStatus ||
                              (task.completionProofSubmittedAt ? 'SUBMITTED' : 'REQUIRED')).replace(/_/g, ' ')}
                          </Badge>
                        </div>
                        {task.completionProofPrompt && (
                          <p className="text-xs text-muted-foreground">{task.completionProofPrompt}</p>
                        )}
                        {(task as any).completionProofReviewComment && (
                          <p className="rounded-lg bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive">
                            Review note: {(task as any).completionProofReviewComment}
                          </p>
                        )}
                        {task.completionProofSubmittedAt && (
                          <div className="p-3 rounded-lg bg-background border border-border text-xs space-y-1">
                            <p className="font-semibold text-foreground">
                              {task.completionProofNotes || 'Completion proof submitted.'}
                            </p>
                            <p className="text-[10px] text-muted-foreground">
                              Submitted at {new Date(task.completionProofSubmittedAt).toLocaleString()}
                            </p>
                          </div>
                        )}
                        {(canSubmitProofTask || (canApproveGovernance && Boolean(task.completionProofSubmittedAt))) && (
                          <div className="space-y-2">
                            <Button
                              type="button"
                              size="sm"
                              variant="primary"
                              className="w-full h-8 text-xs font-semibold"
                              onClick={() => completionGate.openProofModal(task)}
                            >
                              {task.completionProofStatus === 'REJECTED' ||
                                task.completionProofStatus === 'CHANGES_REQUESTED'
                                ? 'Resubmit Completion Proof'
                                : task.completionProofSubmittedAt
                                  ? 'View / Review Proof'
                                  : 'Submit Photo, Video, Audio, File or Link'}
                            </Button>
                          </div>
                        )}
                      </div>
                    )}

                    <TaskFieldsCard taskId={task.id} version={task.version} onSaved={() => loadTask(task.id)} />

                    {/* Time Entries History */}
                    {timeEntries.length > 0 && (
                      <div className="rounded-xl border border-border bg-card p-4 space-y-2.5">
                        <div className="flex items-center justify-between border-b border-border pb-2">
                          <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                            Time Logs ({timeEntries.length})
                          </span>
                          <span className="text-xs font-mono font-semibold text-foreground">
                            Total: {totalHours}h {totalMins}m
                          </span>
                        </div>
                        <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                          {timeEntries.map((entry: any) => (
                            <div
                              key={entry.id}
                              className="flex items-center justify-between gap-2 p-2 rounded-lg border border-border bg-background text-xs"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-mono font-semibold text-foreground">
                                    {Math.floor((entry.durationSeconds || 0) / 60)}m
                                  </span>
                                  <Badge variant="outline" className="text-[9px]">
                                    {entry.entryType || 'MANUAL'}
                                  </Badge>
                                  {entry.approvalStatus && entry.approvalStatus !== 'NONE' && (
                                    <Badge
                                      variant={entry.approvalStatus === 'APPROVED' ? 'default' : entry.approvalStatus === 'REJECTED' ? 'destructive' : 'outline'}
                                      className="text-[9px]"
                                    >
                                      {entry.approvalStatus}
                                    </Badge>
                                  )}
                                </div>
                                {entry.description && (
                                  <p className="text-[11px] text-muted-foreground truncate mt-0.5">{entry.description}</p>
                                )}
                              </div>
                              {entry.approvalStatus === 'PENDING_APPROVAL' && (
                                <div className="flex items-center gap-1 shrink-0">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="primary"
                                    className="h-6 px-2 text-[10px]"
                                    onClick={() => handleDecideTimeEntry(entry.id, 'APPROVE')}
                                  >
                                    Approve
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="h-6 px-2 text-[10px]"
                                    onClick={() => handleDecideTimeEntry(entry.id, 'REJECT')}
                                  >
                                    Reject
                                  </Button>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </>
        ) : null}
      </div>

      {/* Submodals */}
      {task && (
        <>
          {showLogTimeModal && (
            <LogTimeModal
              isOpen
              onClose={() => setShowLogTimeModal(false)}
              taskId={task.id}
              taskTitle={task.title}
              onTimeLogged={() => loadTask(task.id)}
            />
          )}

          {showMoveModal && (
            <TaskMoveModal
              isOpen
              onClose={() => setShowMoveModal(false)}
              taskId={task.id}
              taskTitle={task.title}
              workspaceId={workspaceId}
              onMoved={() => {
                onClose();
                if (onTaskUpdated && task) onTaskUpdated(task);
              }}
            />
          )}

          {showDuplicateModal && (
            <TaskDuplicateModal
              isOpen
              onClose={() => setShowDuplicateModal(false)}
              taskId={task.id}
              originalTitle={task.title}
              onDuplicated={(newTask) => {
                if (onTaskUpdated) onTaskUpdated(newTask);
              }}
            />
          )}

          <Dialog
            isOpen={Boolean(proofModalItem)}
            onClose={() => setProofModalItem(null)}
            title="Submit Checklist Proof"
            description={proofModalItem ? `Provide verification evidence for "${proofModalItem.title}"` : undefined}
          >
            <form onSubmit={handleSubmitChecklistProof} className="space-y-3">
              <div>
                <label className="text-xs font-medium text-foreground block mb-1">Proof Type</label>
                <select
                  value={proofType}
                  onChange={(e) => setProofType(e.target.value as any)}
                  className="w-full h-9 rounded-lg border border-border bg-input px-2.5 text-xs text-foreground"
                >
                  <option value="COMMENT">Comment / Note</option>
                  <option value="PHOTO">Photo Evidence</option>
                  <option value="VIDEO">Video Evidence</option>
                  <option value="DOCUMENT">Document Attachment</option>
                  <option value="FILE">File Attachment</option>
                  <option value="VOICE_NOTE">Voice Note Recording</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-foreground block mb-1">Verification Notes</label>
                <textarea
                  value={proofComment}
                  onChange={(e) => setProofComment(e.target.value)}
                  rows={3}
                  placeholder="Describe completion evidence or verification notes..."
                  className="w-full rounded-lg border border-border bg-input p-2.5 text-xs text-foreground"
                />
              </div>

              {proofType === 'VOICE_NOTE' ? (
                <VoiceNoteRecorder
                  taskId={task.id}
                  uploadOnStop={true}
                  onCaptured={(voice: UploadedVoiceAttachment) => {
                    setProofUploadedAttachments((prev) => [
                      ...prev,
                      {
                        attachmentId: voice.attachmentId,
                        fileName: voice.originalFileName,
                        mimeType: voice.mimeType,
                        sizeBytes: voice.sizeBytes,
                        storageKey: voice.storageKey,
                        mediaType: 'VOICE_NOTE',
                      },
                    ]);
                  }}
                />
              ) : null}

              {proofType !== 'COMMENT' && (
                <div className="space-y-2">
                  <label className="text-xs font-medium text-foreground block">
                    Upload Media / Evidence File
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs hover:bg-muted">
                      <Camera className="h-3.5 w-3.5 text-primary" />
                      <span>Photo / Camera</span>
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        multiple
                        className="hidden"
                        onChange={(e) => {
                          void handleUploadChecklistProofFiles(e.target.files);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs hover:bg-muted">
                      <Video className="h-3.5 w-3.5 text-primary" />
                      <span>Video</span>
                      <input
                        type="file"
                        accept="video/*"
                        capture="environment"
                        className="hidden"
                        onChange={(e) => {
                          void handleUploadChecklistProofFiles(e.target.files);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs hover:bg-muted">
                      <Paperclip className="h-3.5 w-3.5 text-primary" />
                      <span>Choose File</span>
                      <input
                        type="file"
                        multiple
                        className="hidden"
                        onChange={(e) => {
                          void handleUploadChecklistProofFiles(e.target.files);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>
                  {uploadingChecklistProofFile && (
                    <p className="text-[11px] text-primary flex items-center gap-1">
                      <Loader2 className="h-3 w-3 animate-spin" /> Uploading file...
                    </p>
                  )}
                  {proofUploadedAttachments.length > 0 && (
                    <div className="space-y-1">
                      {proofUploadedAttachments.map((att, idx) => (
                        <div
                          key={att.attachmentId || idx}
                          className="flex items-center justify-between rounded-lg border border-border bg-muted/30 px-2.5 py-1.5 text-[11px]"
                        >
                          <span className="truncate font-medium">
                            {att.fileName} ({Math.max(1, Math.round(att.sizeBytes / 1024))} KB)
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setProofUploadedAttachments((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="text-muted-foreground hover:text-destructive ml-2"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setProofModalItem(null)}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  isLoading={submittingProof}
                  disabled={uploadingChecklistProofFile}
                >
                  Submit Proof for Review
                </Button>
              </div>
            </form>
          </Dialog>

          <Dialog
            isOpen={Boolean(itemSubmissionsModal)}
            onClose={() => setItemSubmissionsModal(null)}
            title="Checklist Proof Revision History"
            description={itemSubmissionsModal?.item?.title}
          >
            <div className="space-y-2.5 max-h-72 overflow-y-auto">
              {itemSubmissionsModal?.rows.length === 0 ? (
                <p className="text-xs text-muted-foreground py-3 text-center">No proof submissions yet.</p>
              ) : (
                itemSubmissionsModal?.rows.map((sub: any) => (
                  <div key={sub.id} className="p-2.5 rounded-lg border border-border bg-muted/20 text-xs space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-foreground">
                        Revision #{sub.version || sub.versionNumber || 1} ({sub.proofType})
                      </span>
                      <Badge variant="outline" className="text-[10px]">
                        {sub.status || sub.reviewStatus || 'SUBMITTED'}
                      </Badge>
                    </div>
                    {sub.comment && <p className="text-muted-foreground">{sub.comment}</p>}
                    {(sub.reviewNotes || sub.rejectionReason) && (
                      <p className="text-destructive text-[11px]">Revision note: {sub.reviewNotes || sub.rejectionReason}</p>
                    )}
                    {Array.isArray(sub.attachments) && sub.attachments.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {sub.attachments.map((att: any, idx: number) => (
                          <button
                            key={att.attachmentId || idx}
                            type="button"
                            onClick={() =>
                              att.attachmentId
                                ? void handleDownloadTaskAttachment({
                                  id: att.attachmentId,
                                  fileName: att.fileName,
                                })
                                : undefined
                            }
                            className="inline-flex items-center gap-1 rounded border border-border bg-card px-2 py-0.5 text-[10px] hover:bg-muted"
                          >
                            <Download className="h-3 w-3 text-primary" />
                            <span>{att.fileName}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
            {itemSubmissionsModal?.item && canSubmitChecklistProofTask && (
              <div className="flex justify-end gap-2 pt-3 border-t border-border mt-3">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    const target = itemSubmissionsModal.item;
                    setItemSubmissionsModal(null);
                    handleOpenProofModal(target);
                  }}
                >
                  Resubmit Proof
                </Button>
              </div>
            )}
          </Dialog>

          {showEditModal && (
            <AdvancedAddTaskModal
              isOpen={showEditModal}
              onClose={() => setShowEditModal(false)}
              mode="edit"
              taskId={task.id}
              initialTask={task}
              workspaceId={workspaceId}
              onUpdated={async (updated) => {
                setShowEditModal(false);
                const fresh = await tasksApi.getTask(updated.id).catch(() => updated);
                setTask(fresh);
                await loadTask(fresh.id);
                onTaskUpdated?.(fresh);
              }}
            />
          )}
        </>
      )}
      {completionGate.renderGateModals()}
    </>
  );
}
