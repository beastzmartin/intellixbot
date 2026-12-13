'use client';

import { EvidenceRulesEditor } from './EvidenceRulesEditor';
import { readRules as readEvidenceRules, type EvidenceRules } from '@/lib/tasks/evidence-rules';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TaskFormFields } from './fields/TaskFormFields';
import { ApplicableFields, customFieldsApi, fieldIssues } from '@/lib/api/custom-fields.api';
import { answersFor, dueSourceLabel, isEmptyValue, timeLabel, validateField, withDefaults } from '@/lib/tasks/custom-fields';
import {
  AlertTriangle,
  AlignLeft,
  Bell,
  Bookmark,
  Calendar,
  CheckCircle2,
  CheckSquare,
  Loader2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  CopyCheck,
  Eye,
  FileCheck2,
  Flag,
  FolderKanban,
  FolderPlus,
  GitBranch,
  GripVertical,
  Layers,
  Link2,
  ListTodo,
  Lock,
  MapPin,
  Paperclip,
  Plus,
  Repeat,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';

import { Badge } from '@/components/ui/Badge';
import { ProjectFormModal } from '@/components/projects/ProjectFormModal';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { AddPersonModal } from '@/components/people/AddPersonModal';
import {
  WorkspaceTaskSettingsBundle,
  taskSettingsApi,
} from '@/lib/api/task-settings.api';
import {
  Project,
  ProjectMilestone,
  ProjectTaskGroup,
  projectsApi,
} from '@/lib/api/projects.api';
import {
  TaskCreateContextResponse,
  TaskItem,
  tasksApi,
  type CreateUnifiedTaskPayload,
} from '@/lib/api/tasks.api';
import { workloadApi } from '@/lib/api/workload.api';
import { aiTasksApi, type AiTaskContext, type CreateResult, type DraftWarning, type TaskDraft } from '@/lib/api/ai-tasks.api';
import { draftToFormPatch, filledSummary, instructionFromForm } from '@/lib/tasks/draft-to-form';
import { queryCache } from '@/lib/data/query-cache';
import { ComposerAiBar, type AiFillNote } from './composer/ComposerAiBar';
import { AiDraftReviewPanel, type AiBatch } from './composer/AiDraftReviewPanel';
import {
  AddTaskModalTriggerContext,
  buildTaskUpdatePayload,
  buildUnifiedTaskPayload,
  computeExpectedCreatedTaskCount,
  validateTaskCreationForm,
} from '@/lib/tasks/task-creation-adapters';
import { TaskLocationEditor } from './TaskLocationEditor';
import {
  LocationPolicyInput,
  emptyPolicy,
  isEnforcedMode,
  policyFromTask,
  policyPayload,
  policyProblem,
} from '@/lib/tasks/task-location';
import {
  extractDateAndTimeInTimezone,
  formatTimeInTimezone,
  formatRecurrenceSummary,
  getSchedulingPresetDates,
  parseWeekdayIndices,
  PROOF_TYPE_OPTIONS,
  WEEKDAY_CODES,
  WEEKDAY_NAMES_SHORT,
} from '@/lib/tasks/scheduling-helpers';

export interface AdvancedAddTaskModalProps extends AddTaskModalTriggerContext {
  isOpen: boolean;
  onClose: () => void;
  onCreated?: () => void;
  onTaskCreated?: (task?: TaskItem) => void;
  mode?: 'create' | 'edit';
  taskId?: string;
  initialTask?: TaskItem | null;
  onUpdated?: (task: TaskItem) => void;
  /** Create the task through another module (for example idea conversion) instead of the task endpoint. */
  submitOverride?: (payload: CreateUnifiedTaskPayload) => Promise<{ primaryTask: TaskItem }>;
  submitLabel?: string;
  headerNote?: string;
  /**
   * Open with AI: `instruction` is what to work from (e.g. an idea's plan); with `autoRun` the AI fills the form
   * (or lists several tasks) straight away. Without AI access the instruction is put in the description.
   */
  aiStart?: { instruction: string; autoRun?: boolean };
  /** Called when several AI-drafted tasks were created from the composer (single tasks report through onTaskCreated). */
  onAiCreated?: (result: CreateResult) => void;
  /** Title to start with (e.g. typed in a list's quick-add line before pressing Tab). */
  defaultTitle?: string;
}

/** Form values "Fill with AI" may change, kept so the fill can be undone. */
interface AiFillSnapshot {
  title: string;
  description: string;
  priority: string;
  taskType: string;
  projectId: string;
  departmentIds: string[];
  assigneeIds: string[];
  startDate: string;
  dueDate: string;
  dueTime: string;
  isAllDay: boolean;
  estimatedMinutes: string;
  labelIds: string[];
  inlineTags: Array<{ name: string; color?: string }>;
  checklists: unknown[];
  subtasks: unknown[];
  recurrenceEnabled: boolean;
  recurrenceType: 'DAILY' | 'WEEKDAYS' | 'WEEKLY' | 'MONTHLY' | 'YEARLY' | 'CUSTOM';
  recurrenceFrequency: number;
  recurrenceDaysOfWeek: number[];
  recurrenceDayOfMonth: number;
  recurrenceEndMode: 'NEVER' | 'UNTIL_DATE' | 'COUNT';
  recurrenceEndsAt: string;
  recurrenceMaxOccurrences: number;
  customFieldValues: Record<string, string>;
  requiresCompletionProof: boolean;
  completionProofTypes: string[];
  completionProofType: string;
  completionProofMode: 'ANY_ONE' | 'ALL_SELECTED';
  completionProofMinAttachments: number;
  completionEvidenceRules: EvidenceRules | null;
}

const aiErrorText = (err: unknown) => {
  const e = err as { message?: string; code?: string };
  if (e?.code === 'REQUEST_TIMEOUT') return 'The AI took too long to answer. Your text is still here; try again.';
  if (e?.code === 'NETWORK_ERROR') return 'You seem to be offline. Check the connection and try again.';
  return e?.message || 'AI could not fill the form. Your text is still here; try again.';
};

const PRIORITY_OPTIONS = [
  { value: 'URGENT', label: 'Urgent', cls: 'border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400' },
  { value: 'HIGH', label: 'High', cls: 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400' },
  { value: 'MEDIUM', label: 'Medium', cls: 'border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400' },
  { value: 'LOW', label: 'Low', cls: 'border-slate-400/40 bg-slate-500/10 text-slate-600 dark:text-slate-300' },
  { value: 'NONE', label: 'None', cls: 'border-border bg-card text-muted-foreground' },
] as const;

const TASK_TYPE_OPTIONS = [
  { value: 'TASK', label: 'Task' },
  { value: 'BUG', label: 'Bug' },
  { value: 'FEATURE', label: 'Feature' },
  { value: 'STORY', label: 'Story' },
  { value: 'MILESTONE', label: 'Milestone Deliverable' },
  { value: 'REQUEST', label: 'Client Request' },
] as const;

const WORKLOAD_BADGE_MAP: Record<string, { label: string; variant: 'success' | 'default' | 'warning' | 'destructive' }> = {
  FREE: { label: 'Free', variant: 'success' },
  BALANCED: { label: 'Balanced', variant: 'default' },
  BUSY: { label: 'Busy', variant: 'warning' },
  OVERLOADED: { label: 'Overloaded', variant: 'destructive' },
};

const REPEAT_LABELS: Record<string, string> = {
  DAILY: 'Daily',
  WEEKDAYS: 'Weekdays',
  WEEKLY: 'Weekly',
  MONTHLY: 'Monthly',
  YEARLY: 'Yearly',
  CUSTOM: 'Custom',
};

const SELECTOR =
  'flex h-11 w-full items-center justify-between gap-2 rounded-xl border border-border bg-input px-3.5 text-left text-sm text-foreground transition-colors hover:border-primary focus:border-primary focus:outline-none';

type IconType = React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>;

function formatDay(day: string) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Quiet text label; the control itself carries the icon where one helps. */
function FieldLabel({ children }: { icon?: IconType; children: React.ReactNode }) {
  return <span className="block text-xs font-medium text-muted-foreground">{children}</span>;
}

function FieldButton({
  icon,
  label,
  value,
  empty,
  open,
  onClick,
}: {
  icon: IconType;
  label: string;
  value: string;
  empty: string;
  open: boolean;
  onClick: () => void;
}) {
  return (
    <div className="space-y-1.5">
      <FieldLabel icon={icon}>{label}</FieldLabel>
      <button type="button" aria-label={`${label}: ${value || empty}`} aria-expanded={open} onClick={onClick} className={SELECTOR}>
        <span className={value ? 'truncate font-medium' : 'truncate text-muted-foreground'}>{value || empty}</span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
    </div>
  );
}

/** Full-width editor under the pair of fields it belongs to. */
function humanizePolicy(v: string): string {
  const s = v.replace(/_/g, ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function Panel({ children }: { children: React.ReactNode }) {
  return <div className="animate-in fade-in space-y-3 rounded-xl border border-border bg-muted p-3 text-xs duration-150 sm:col-span-2">{children}</div>;
}

function RuleRow({
  icon: Icon,
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  icon: IconType;
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 text-sm">
      <span className="flex min-w-0 items-center gap-2.5">
        <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="min-w-0">
          <span className="block font-medium">{label}</span>
          {hint && <span className="block truncate text-xs text-muted-foreground">{hint}</span>}
        </span>
      </span>
      <Toggle checked={checked} disabled={disabled} onChange={onChange} label={label} />
    </label>
  );
}

function Toggle({
  checked,
  disabled,
  onChange,
  label,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <span className="relative inline-flex shrink-0">
      <input
        type="checkbox"
        role="switch"
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="peer sr-only"
      />
      <span className="h-5 w-9 rounded-full border border-border bg-muted transition-colors peer-checked:border-primary peer-checked:bg-primary peer-focus-visible:ring-2 peer-focus-visible:ring-primary" />
      <span className="absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-muted-foreground transition-transform peer-checked:translate-x-4 peer-checked:bg-white" />
    </span>
  );
}

function Disclosure({
  icon: Icon,
  label,
  count = 0,
  open,
  onToggle,
  children,
}: {
  icon: IconType;
  label: string;
  count?: number;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-border">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex h-11 w-full items-center justify-between gap-2 rounded-xl px-3.5 text-sm font-medium transition-colors hover:bg-surface-hover"
      >
        <span className="flex items-center gap-2">
          <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          {label}
          {count > 0 && <span className="text-xs tabular-nums text-muted-foreground">{count}</span>}
        </span>
        <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <div className="border-t border-border p-3.5 text-xs">{children}</div>}
    </div>
  );
}

function makeIdempotencyKey() {
  return `task_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function AdvancedAddTaskModal({
  isOpen,
  onClose,
  onCreated,
  onTaskCreated,
  mode = 'create',
  taskId: editTaskId,
  initialTask,
  onUpdated,
  workspaceId: propWorkspaceId,
  defaultProjectId,
  defaultTaskListId,
  defaultTaskGroupId,
  defaultMilestoneId,
  defaultDepartmentId,
  defaultEmployeeId,
  defaultClientId,
  defaultTemplateId,
  defaultDueDate,
  defaultStartDate,
  sourceModule,
  sourceRecordId,
  ideaDraft,
  submitOverride,
  submitLabel,
  headerNote,
  aiStart,
  onAiCreated,
  defaultTitle,
}: AdvancedAddTaskModalProps) {
  const { user } = useAuth();
  const { activeWorkspaceId, workspaces } = useWorkspace();
  const isEditMode = mode === 'edit' || Boolean(editTaskId || initialTask?.id);
  const targetEditTaskId = editTaskId || initialTask?.id || '';

  const resolvedWorkspaceId = useMemo(
    () => initialTask?.workspaceId || propWorkspaceId || activeWorkspaceId || workspaces[0]?.id || '',
    [initialTask?.workspaceId, propWorkspaceId, activeWorkspaceId, workspaces],
  );

  const isPersonalWorkspace = useMemo(
    () =>
      (workspaces.find((w) => w.id === resolvedWorkspaceId)?.type || '').toUpperCase() ===
      'PERSONAL',
    [workspaces, resolvedWorkspaceId],
  );

  const contextKey = useMemo(() => {
    // A converting idea keeps its own draft, so another form's draft is never offered here
    if (submitOverride && sourceRecordId) return `idea:${sourceRecordId}`;
    if (defaultProjectId) return `project:${defaultProjectId}`;
    if (defaultDepartmentId) return `department:${defaultDepartmentId}`;
    if (defaultEmployeeId) return `employee:${defaultEmployeeId}`;
    if (defaultClientId) return `client:${defaultClientId}`;
    return 'global';
  }, [defaultProjectId, defaultDepartmentId, defaultEmployeeId, defaultClientId, submitOverride, sourceRecordId]);

  const contextSeqRef = useRef(0);
  const idempotencyKeyRef = useRef(makeIdempotencyKey());
  // Upload state for files sent after the task is created (percent per file name).
  const [uploadProgress, setUploadProgress] = useState<Record<string, number>>({});
  const [attachmentNotice, setAttachmentNotice] = useState<string | null>(null);
  const wasInitializedRef = useRef(false);

  // Layout & UI state
  const [projectPickerOpen, setProjectPickerOpen] = useState(false);
  const [openField, setOpenField] = useState<string | null>(null);
  const [titleError, setTitleError] = useState<string | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!openField && !projectPickerOpen) return;
    // Escape closes the open picker first, and only then the dialog
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      setOpenField(null);
      setProjectPickerOpen(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [openField, projectPickerOpen]);

  const toggleField = (key: string) => {
    // One open editor at a time
    setProjectPickerOpen(false);
    setOpenField((v) => (v === key ? null : key));
  };
  const [openBlocks, setOpenBlocks] = useState({ checklist: false });
  const toggleBlock = (key: 'checklist') => setOpenBlocks((v) => ({ ...v, [key]: !v[key] }));
  const [isExpanded, setIsExpandedState] = useState(false);
  useEffect(() => {
    if (localStorage.getItem('atmp-task-form') === 'full') setIsExpandedState(true);
  }, []);
  const setIsExpanded = (next: boolean | ((v: boolean) => boolean)) =>
    setIsExpandedState((v) => {
      const value = typeof next === 'function' ? next(v) : next;
      localStorage.setItem('atmp-task-form', value ? 'full' : 'compact');
      return value;
    });
  const [loadingContext, setLoadingContext] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [versionConflict, setVersionConflict] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const baselineSnapshotRef = useRef<string>('');
  const [loadedEditTask, setLoadedEditTask] = useState<TaskItem | null>(null);
  const [expectedVersion, setExpectedVersion] = useState<number | undefined>(undefined);
  const [editScope, setEditScope] = useState<'THIS_ONLY' | 'THIS_AND_FOLLOWING' | 'ENTIRE_SERIES'>('ENTIRE_SERIES');
  const [ownerId, setOwnerId] = useState('');

  // Server context payload
  const [ctx, setCtx] = useState<TaskCreateContextResponse | null>(null);
  const [settingsBundle, setSettingsBundle] = useState<WorkspaceTaskSettingsBundle | null>(null);

  // Core Form Fields
  const [title, setTitle] = useState('');
  // AI inside the composer: undefined = still checking, null = not available to this person
  const [aiCtx, setAiCtx] = useState<AiTaskContext | null | undefined>(undefined);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiNote, setAiNote] = useState<AiFillNote | null>(null);
  const [aiSnapshot, setAiSnapshot] = useState<AiFillSnapshot | null>(null);
  const [aiBatch, setAiBatch] = useState<AiBatch | null>(null);
  const [aiBatchDone, setAiBatchDone] = useState(false);
  const [aiBatchCloseConfirm, setAiBatchCloseConfirm] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const aiStartDone = useRef(false);
  const [description, setDescription] = useState('');
  const [instructions, setInstructions] = useState('');
  const [links, setLinks] = useState<Array<{ label: string; url: string }>>([]);
  const [priority, setPriority] = useState('MEDIUM');
  const [taskType, setTaskType] = useState('TASK');
  const [category, setCategory] = useState('');
  const [statusId, setStatusId] = useState('');
  const [projectId, setProjectId] = useState('');
  const [taskListId, setTaskListId] = useState('');
  const [taskGroupId, setTaskGroupId] = useState('');
  const [milestoneId, setMilestoneId] = useState('');
  const [projectSearch, setProjectSearch] = useState('');

  // Departments & Assignees
  const [departmentIds, setDepartmentIds] = useState<string[]>([]);
  const [assignToDepartmentMembers, setAssignToDepartmentMembers] = useState(false);
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const [assigneeSearch, setAssigneeSearch] = useState('');
  const [assignmentMode, setAssignmentMode] = useState<'COLLABORATIVE' | 'INDIVIDUAL'>('COLLABORATIVE');
  const [primaryAssigneeId, setPrimaryAssigneeId] = useState('');
  const [watcherIds, setWatcherIds] = useState<string[]>([]);

  // Dates, Timezone, Estimate
  const [startDate, setStartDate] = useState('');
  const [startTime, setStartTime] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [dueTime, setDueTime] = useState('');
  const [isAllDay, setIsAllDay] = useState(false);
  const [estimatedMinutes, setEstimatedMinutes] = useState('');
  const [untilDone, setUntilDone] = useState(false);

  // Reminders & Recurrence
  const [reminderIntervals, setReminderIntervals] = useState<number[]>([]);
  const [specificReminderTimes, setSpecificReminderTimes] = useState<string[]>([]);
  const [newSpecificReminderTime, setNewSpecificReminderTime] = useState('');
  const [customReminderValue, setCustomReminderValue] = useState('45');
  const [customReminderUnit, setCustomReminderUnit] = useState<'MINUTES' | 'HOURS' | 'DAYS'>('MINUTES');
  const [remindersDisabled, setRemindersDisabled] = useState(false);
  const [reminderChannels, setReminderChannels] = useState<string[]>(['WHATSAPP', 'IN_APP']);
  const [useSmartReminderDefaults, setUseSmartReminderDefaults] = useState(true);
  const [recurrenceEnabled, setRecurrenceEnabled] = useState(false);
  const [recurrenceType, setRecurrenceType] = useState<'DAILY' | 'WEEKDAYS' | 'WEEKLY' | 'MONTHLY' | 'YEARLY' | 'CUSTOM'>('WEEKLY');
  const [recurrenceFrequency, setRecurrenceFrequency] = useState(1);
  const [recurrenceCustomUnit, setRecurrenceCustomUnit] = useState<'DAY' | 'WEEK' | 'MONTH'>('DAY');
  const [recurrenceDaysOfWeek, setRecurrenceDaysOfWeek] = useState<number[]>([1]);
  const [recurrenceDayOfMonth, setRecurrenceDayOfMonth] = useState<number>(1);
  const [recurrenceMonthDayPolicy, setRecurrenceMonthDayPolicy] = useState<'CLAMP' | 'LAST_DAY' | 'SKIP'>('CLAMP');
  const [recurrenceBehavior, setRecurrenceBehavior] = useState<'SCHEDULE_BASED' | 'COMPLETION_BASED'>('SCHEDULE_BASED');
  const [recurrenceEndMode, setRecurrenceEndMode] = useState<'NEVER' | 'UNTIL_DATE' | 'COUNT'>('NEVER');
  const [recurrenceStartsAt, setRecurrenceStartsAt] = useState('');
  const [recurrenceEndsAt, setRecurrenceEndsAt] = useState('');
  const [recurrenceMaxOccurrences, setRecurrenceMaxOccurrences] = useState<number>(10);
  const [recurrenceSkipMissed, setRecurrenceSkipMissed] = useState(false);

  // Checklists & Subtasks & Dependencies
  const [checklists, setChecklists] = useState<
    Array<{
      id?: string;
      title: string;
      items: Array<{
        id?: string;
        title: string;
        instructions?: string | null;
        isRequired?: boolean;
        assignedUserId?: string | null;
        dueDate?: string | null;
        sortOrder?: number;
        approvalRequired?: boolean | null;
        approvalStatus?: string;
        proofRequired?: boolean | null;
        proofType?: string | null;
        proofTypes?: string[];
        proofPrompt?: string | null;
        isCompleted?: boolean;
      }>;
    }>
  >([]);
  const [subtasks, setSubtasks] = useState<Array<{ id?: string; title: string; priority?: string; assigneeId?: string; dueDate?: string; statusId?: string }>>([]);
  const [dependencies, setDependencies] = useState<
    Array<{
      taskId: string;
      taskKey?: string;
      title?: string;
      direction: 'BLOCKED_BY' | 'BLOCKING' | 'RELATED_TO';
      lagHours?: number;
      projectName?: string;
      statusName?: string;
    }>
  >([]);
  const [newDepDirection, setNewDepDirection] = useState<'BLOCKED_BY' | 'BLOCKING' | 'RELATED_TO'>('BLOCKED_BY');
  const [newDepLagHours, setNewDepLagHours] = useState<number>(0);
  const [depSearch, setDepSearch] = useState('');
  const [depResults, setDepResults] = useState<TaskItem[]>([]);

  // Tags, Attachments, Custom Fields
  const [labelIds, setLabelIds] = useState<string[]>([]);
  const [inlineTags, setInlineTags] = useState<Array<{ name: string; color?: string }>>([]);
  const [newTagName, setNewTagName] = useState('');
  const [attachments, setAttachments] = useState<
    Array<{ id?: string; originalFileName: string; mimeType: string; sizeBytes: number; storageKey?: string; _file?: File }>
  >([]);
  const [customFieldValues, setCustomFieldValues] = useState<Record<string, string>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formFields, setFormFields] = useState<ApplicableFields | null>(null);
  const [fieldsLoading, setFieldsLoading] = useState(false);
  const [fieldsFailed, setFieldsFailed] = useState(false);
  const [fieldsAttempt, setFieldsAttempt] = useState(0);
  /** Fields the person edited: their default is never put back */
  const touchedFields = useRef<Set<string>>(new Set());
  const storedFields = useRef<Record<string, string>>({});
  const fieldsSeq = useRef(0);
  const initialDepartments = useRef('');
  /** Zone of the saved deadline, when editing */
  const [dueTimezone, setDueTimezone] = useState('');

  // Governance, Completion Proof, Location Verification & Client Portal
  const [requiresApproval, setRequiresApproval] = useState(false);
  const [approvalWorkflowId, setApprovalWorkflowId] = useState('');
  const [submitForApprovalOnCreate, setSubmitForApprovalOnCreate] = useState(false);
  const [requiresCompletionProof, setRequiresCompletionProof] = useState(false);
  const [completionProofType, setCompletionProofType] = useState('COMMENT');
  const [completionProofMode, setCompletionProofMode] = useState<'ANY_ONE' | 'ALL_SELECTED'>('ANY_ONE');
  const [completionProofTypes, setCompletionProofTypes] = useState<string[]>(['COMMENT']);
  const [completionProofMinAttachments, setCompletionProofMinAttachments] = useState<number>(0);
  const [completionProofPrompt, setCompletionProofPrompt] = useState('');
  const [completionEvidenceRules, setCompletionEvidenceRules] = useState<EvidenceRules | null>(null);
  const [locationPolicy, setLocationPolicy] = useState<LocationPolicyInput>(emptyPolicy);
  const requiresLocationVerification = isEnforcedMode(locationPolicy.mode);
  const [visibility, setVisibility] = useState<'INTERNAL_ONLY' | 'CLIENT_VISIBLE' | 'SELECTED_CLIENTS'>('INTERNAL_ONLY');
  const [visibleClientIds, setVisibleClientIds] = useState<string[]>([]);
  const [requiresClientApproval, setRequiresClientApproval] = useState(false);
  const [requestedByClientId, setRequestedByClientId] = useState('');

  // Workload, Draft & Template states
  const [workloadEval, setWorkloadEval] = useState<any>(null);
  const [confirmOverload, setConfirmOverload] = useState(false);
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [saveTemplateOpen, setSaveTemplateOpen] = useState(false);
  const [newTemplateName, setNewTemplateName] = useState('');
  const [newTemplateScope, setNewTemplateScope] = useState<'WORKSPACE' | 'PROJECT' | 'DEPARTMENT' | 'PERSONAL'>('WORKSPACE');
  const [draftSaving, setDraftSaving] = useState(false);
  const [draftId, setDraftId] = useState<string | undefined>(undefined);
  const [availableDraft, setAvailableDraft] = useState<any | null>(null);

  // Inline creation / member-linking modals (preserve task state!)
  const [inlineProjectModalOpen, setInlineProjectModalOpen] = useState(false);
  const [inlineAddMemberOpen, setInlineAddMemberOpen] = useState(false);
  const [inlineInvitePeopleOpen, setInlineInvitePeopleOpen] = useState(false);
  const [inlineMemberSelection, setInlineMemberSelection] = useState<string[]>([]);
  const [inlineDeptLinkId, setInlineDeptLinkId] = useState('');
  const [inlineLinkingBusy, setInlineLinkingBusy] = useState(false);

  const resetFormFields = useCallback(() => {
    setTitle(ideaDraft?.title || '');
    setDescription(ideaDraft?.description || '');
    setPriority(ideaDraft?.priority || 'MEDIUM');
    setTaskType(defaultClientId ? 'REQUEST' : 'TASK');
    setStatusId('');
    setProjectId(defaultProjectId || ideaDraft?.suggestedProjectId || '');
    setTaskListId(defaultTaskListId || '');
    setTaskGroupId(defaultTaskGroupId || '');
    setMilestoneId(defaultMilestoneId || '');
    const startingDepartment = defaultDepartmentId || ideaDraft?.departmentId;
    setDepartmentIds(startingDepartment ? [startingDepartment] : []);
    setAssignToDepartmentMembers(Boolean(ideaDraft?.assignToDepartmentMembers));
    setAssigneeIds(
      defaultEmployeeId
        ? [defaultEmployeeId]
        : ideaDraft?.suggestedAssigneeIds?.length
          ? [...ideaDraft.suggestedAssigneeIds]
          : [],
    );
    setAssignmentMode('COLLABORATIVE');
    setPrimaryAssigneeId(defaultEmployeeId || '');
    setWatcherIds([]);
    setStartDate(defaultStartDate || '');
    setStartTime('');
    setDueDate(defaultDueDate || '');
    setDueTime('');
    setIsAllDay(false);
    setEstimatedMinutes('');
    setUntilDone(false);
    setRemindersDisabled(false);
    setSpecificReminderTimes([]);
    setNewSpecificReminderTime('');
    setUseSmartReminderDefaults(true);
    setRecurrenceEnabled(false);
    setRecurrenceCustomUnit('DAY');
    setRecurrenceDaysOfWeek([1]);
    setRecurrenceDayOfMonth(1);
    setRecurrenceMonthDayPolicy('CLAMP');
    setRecurrenceStartsAt('');
    setRecurrenceEndsAt('');
    setRecurrenceSkipMissed(false);
    setChecklists([]);
    setSubtasks([]);
    setDependencies([]);
    setNewDepDirection('BLOCKED_BY');
    setNewDepLagHours(0);
    setLabelIds([]);
    setInlineTags(
      (ideaDraft?.tags || []).map((name) => ({ name, color: '#4f46e5' })),
    );
    setAttachments(ideaDraft?.attachments ? [...ideaDraft.attachments] : []);
    setCustomFieldValues({});
    setFieldErrors({});
    touchedFields.current = new Set();
    storedFields.current = {};
    setDueTimezone('');
    setRequiresApproval(false);
    setApprovalWorkflowId('');
    setSubmitForApprovalOnCreate(false);
    setRequiresCompletionProof(false);
    setCompletionProofType('COMMENT');
    setCompletionProofMode('ANY_ONE');
    setCompletionProofTypes(['COMMENT']);
    setCompletionProofMinAttachments(0);
    setCompletionProofPrompt('');
    setCompletionEvidenceRules(null);
    setVisibility(defaultClientId ? 'SELECTED_CLIENTS' : 'INTERNAL_ONLY');
    setVisibleClientIds(defaultClientId ? [defaultClientId] : []);
    setRequiresClientApproval(false);
    setRequestedByClientId(defaultClientId || '');
    setSelectedTemplateId(defaultTemplateId || '');
    setConfirmOverload(false);
    setWorkloadEval(null);
    setError(null);
    setVersionConflict(false);
    setNotice(null);
    setWarnings([]);
    setDraftId(undefined);
    setProjectPickerOpen(false);
    setInstructions('');
    setLinks([]);
    setLocationPolicy(emptyPolicy());
    setOwnerId('');
    setExpectedVersion(undefined);
    setLoadedEditTask(null);
    setEditScope('ENTIRE_SERIES');
    baselineSnapshotRef.current = '';
    idempotencyKeyRef.current = makeIdempotencyKey();
  }, [
    ideaDraft,
    defaultProjectId,
    defaultTaskListId,
    defaultTaskGroupId,
    defaultMilestoneId,
    defaultDepartmentId,
    defaultEmployeeId,
    defaultClientId,
    defaultTemplateId,
    defaultStartDate,
    defaultDueDate,
  ]);

  const populateFromTask = useCallback((t: TaskItem) => {
    setLoadedEditTask(t);
    setExpectedVersion(t.version);
    setTitle(t.title || '');
    setDescription(t.description || '');
    setInstructions(t.instructions || '');
    if (Array.isArray(t.links)) {
      setLinks(t.links);
    } else if (typeof t.links === 'string' && t.links) {
      try {
        setLinks(JSON.parse(t.links));
      } catch {
        setLinks([]);
      }
    } else {
      setLinks([]);
    }
    setPriority(t.priority || 'MEDIUM');
    setTaskType(t.taskType || 'TASK');
    setCategory(t.category || '');
    setStatusId(t.statusId || t.status?.id || '');
    setProjectId(t.projectId || '');
    setTaskListId(t.taskListId || '');
    setTaskGroupId(t.taskGroupId || '');
    setMilestoneId(t.milestoneId || '');
    setOwnerId(t.ownerId || t.owner?.id || '');

    const dIds = Array.from(
      new Set([
        ...(t.departmentId ? [t.departmentId] : []),
        ...((t.departments || []).map((d) => d.departmentId)),
      ].filter(Boolean)),
    );
    setDepartmentIds(dIds);
    initialDepartments.current = [...dIds].sort().join(',');

    const aIds = (t.assignments || []).map((a) => a.userId || a.user?.id).filter(Boolean);
    setAssigneeIds(aIds);
    setAssignmentMode(t.assignmentMode || 'COLLABORATIVE');
    setPrimaryAssigneeId(t.primaryAssigneeId || aIds[0] || '');
    setWatcherIds((t.watchers || []).map((w) => w.userId || w.user?.id).filter(Boolean));

    const taskTz =
      (t as any).dueTimezone ||
      ctx?.workspaceTimezone ||
      workspaces.find((w) => w.id === resolvedWorkspaceId)?.timezone ||
      'UTC';
    setDueTimezone((t as any).dueTimezone || '');
    const parsedStart = extractDateAndTimeInTimezone(t.startDate, taskTz, Boolean(t.isAllDay));
    setStartDate(parsedStart.date);
    setStartTime(parsedStart.time);
    const parsedDue = extractDateAndTimeInTimezone(t.dueDate, taskTz, Boolean(t.isAllDay));
    setDueDate(parsedDue.date);
    // A saved deadline is shown as it is, midnight included; the default never replaces it
    setDueTime(t.dueDate && !t.isAllDay ? formatTimeInTimezone(t.dueDate, taskTz) : '');
    setIsAllDay(Boolean(t.isAllDay));
    setEstimatedMinutes(t.estimatedMinutes != null ? String(t.estimatedMinutes) : '');
    setUntilDone(Boolean(t.untilDone));

    setRemindersDisabled(Boolean(t.remindersDisabled));
    if (Array.isArray(t.reminders) && t.reminders.length > 0) {
      const offsets = Array.from(
        new Set(
          t.reminders
            .filter((r: any) => r.reminderType !== 'SPECIFIC_TIME' && typeof r.offsetMinutes === 'number')
            .map((r: any) => r.offsetMinutes as number),
        ),
      );
      setReminderIntervals(offsets);
      const specTimes = t.reminders
        .filter((r: any) => r.reminderType === 'SPECIFIC_TIME' && r.scheduledAt)
        .map((r: any) => {
          const dt = new Date(r.scheduledAt);
          if (Number.isNaN(dt.getTime())) return '';
          const p = new Date(dt.getTime() - dt.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
          return p;
        })
        .filter(Boolean);
      setSpecificReminderTimes(specTimes);
      const firstChannels = (t.reminders[0] as any)?.channels;
      if (Array.isArray(firstChannels) && firstChannels.length > 0) {
        setReminderChannels(firstChannels);
      } else if (typeof firstChannels === 'string' && firstChannels.startsWith('[')) {
        try {
          setReminderChannels(JSON.parse(firstChannels));
        } catch {
          // keep defaults
        }
      }
    } else if (t.customReminderConfig) {
      try {
        const parsed = JSON.parse(t.customReminderConfig);
        if (Array.isArray(parsed)) {
          const offsets = parsed
            .map((x: any) => (typeof x === 'number' ? x : x?.offsetMinutes))
            .filter((n: any) => typeof n === 'number');
          setReminderIntervals(Array.from(new Set(offsets)));
        }
      } catch {
        setReminderIntervals([]);
      }
      setSpecificReminderTimes([]);
    } else {
      setReminderIntervals([]);
      setSpecificReminderTimes([]);
    }

    if (t.recurrenceRule) {
      setRecurrenceEnabled(true);
      setRecurrenceType((t.recurrenceRule.recurrenceType || 'WEEKLY') as any);
      setRecurrenceFrequency(t.recurrenceRule.frequency || 1);
      setRecurrenceCustomUnit(((t.recurrenceRule as any).customUnit || 'DAY') as any);
      const rawDays = (t.recurrenceRule as any).daysOfWeek;
      if (typeof rawDays === 'string' && rawDays.trim().startsWith('[')) {
        try {
          setRecurrenceDaysOfWeek(parseWeekdayIndices(JSON.parse(rawDays)));
        } catch {
          setRecurrenceDaysOfWeek(parseWeekdayIndices(rawDays));
        }
      } else {
        setRecurrenceDaysOfWeek(parseWeekdayIndices(rawDays));
      }
      setRecurrenceDayOfMonth((t.recurrenceRule as any).dayOfMonth || 1);
      setRecurrenceMonthDayPolicy(((t.recurrenceRule as any).monthDayPolicy || 'CLAMP') as any);
      setRecurrenceBehavior((t.recurrenceRule.behavior || 'SCHEDULE_BASED') as any);
      setRecurrenceEndMode((t.recurrenceRule.endMode || 'NEVER') as any);
      setRecurrenceStartsAt(
        (t.recurrenceRule as any).startsAt ? String((t.recurrenceRule as any).startsAt).slice(0, 10) : '',
      );
      setRecurrenceEndsAt(t.recurrenceRule.endsAt ? String(t.recurrenceRule.endsAt).slice(0, 10) : '');
      setRecurrenceMaxOccurrences(t.recurrenceRule.maxOccurrences || 10);
      setRecurrenceSkipMissed(Boolean((t.recurrenceRule as any).skipMissedOccurrences));
    } else {
      setRecurrenceEnabled(false);
    }

    setChecklists(
      (t.checklists || []).map((cl) => ({
        id: cl.id,
        title: cl.title,
        items: (cl.items || [])
          .filter((it) => !it.isArchived)
          .map((it) => ({
            id: it.id,
            title: it.title,
            instructions: it.instructions || '',
            isRequired: it.isRequired !== false,
            assignedUserId: it.assignedUserId || '',
            dueDate: it.dueDate ? String(it.dueDate).slice(0, 10) : '',
            sortOrder: it.sortOrder,
            approvalRequired: Boolean(it.approvalRequired),
            approvalStatus: it.approvalStatus,
            proofRequired: Boolean(it.proofRequired),
            proofType: it.proofType || 'COMMENT',
            proofTypes: it.proofTypes?.length ? it.proofTypes : it.proofType ? [it.proofType] : [],
            proofPrompt: it.proofPrompt || '',
            isCompleted: Boolean(it.isCompleted),
          })),
      })),
    );

    setSubtasks(
      (t.subtasks || []).map((s) => ({
        id: s.id,
        title: s.title,
        priority: s.priority || 'MEDIUM',
        assigneeId: s.assignments?.[0]?.userId || s.assignments?.[0]?.user?.id || '',
        dueDate: s.dueDate ? String(s.dueDate).slice(0, 10) : '',
        statusId: s.statusId || s.status?.id || undefined,
      })),
    );

    const mappedDeps: Array<{
      taskId: string;
      taskKey?: string;
      title?: string;
      direction: 'BLOCKED_BY' | 'BLOCKING' | 'RELATED_TO';
      lagHours?: number;
      projectName?: string;
      statusName?: string;
    }> = [
      ...(t.predecessors || []).map((d: any) => ({
        taskId: d.predecessorTaskId,
        taskKey: (d.predecessor || d.predecessorTask)?.taskKey,
        title: (d.predecessor || d.predecessorTask)?.title,
        direction: 'BLOCKED_BY' as const,
        lagHours: d.lagHours || 0,
        projectName: (d.predecessor || d.predecessorTask)?.project?.name,
        statusName: (d.predecessor || d.predecessorTask)?.status?.name,
      })),
      ...(t.successors || []).map((d: any) => ({
        taskId: d.successorTaskId,
        taskKey: (d.successor || d.successorTask)?.taskKey,
        title: (d.successor || d.successorTask)?.title,
        direction: 'BLOCKING' as const,
        lagHours: d.lagHours || 0,
        projectName: (d.successor || d.successorTask)?.project?.name,
        statusName: (d.successor || d.successorTask)?.status?.name,
      })),
    ];
    setDependencies(mappedDeps);

    setAttachments(
      (t.attachments || []).map((att: any) => ({
        id: att.id,
        originalFileName: att.originalFileName,
        mimeType: att.mimeType || 'application/octet-stream',
        sizeBytes: att.sizeBytes || 1,
        storageKey: att.storageKey,
      })),
    );

    setLabelIds(
      (t.labels || [])
        .map((l) => l.labelId || l.label?.id || l.id || '')
        .filter(Boolean),
    );

    const cfDrafts: Record<string, string> = {};
    (t.customValues || []).forEach((v) => {
      if (v.customFieldId) cfDrafts[v.customFieldId] = String(v.value ?? '');
    });
    setCustomFieldValues(cfDrafts);
    storedFields.current = cfDrafts;

    setRequiresApproval(Boolean(t.requiresApproval));
    setApprovalWorkflowId((t as any).approvalWorkflowId || '');
    setRequiresCompletionProof(Boolean(t.requiresCompletionProof));
    setCompletionProofType(t.completionProofType || 'COMMENT');
    setCompletionProofMode(((t as any).completionProofMode || 'ANY_ONE') as 'ANY_ONE' | 'ALL_SELECTED');
    const rawProofTypes = (t as any).completionProofTypes;
    if (Array.isArray(rawProofTypes) && rawProofTypes.length > 0) {
      setCompletionProofTypes(rawProofTypes);
    } else if (typeof rawProofTypes === 'string' && rawProofTypes.startsWith('[')) {
      try {
        const parsed = JSON.parse(rawProofTypes);
        setCompletionProofTypes(
          Array.isArray(parsed) && parsed.length > 0 ? parsed : [t.completionProofType || 'COMMENT'],
        );
      } catch {
        setCompletionProofTypes([t.completionProofType || 'COMMENT']);
      }
    } else {
      setCompletionProofTypes([t.completionProofType || 'COMMENT']);
    }
    setCompletionProofMinAttachments(Number((t as any).completionProofMinAttachments || 0));
    setCompletionProofPrompt(t.completionProofPrompt || '');
    setCompletionEvidenceRules(readEvidenceRules((t as any).completionEvidenceRules));

    setLocationPolicy(policyFromTask(t));

    setVisibility((t.visibility || 'INTERNAL_ONLY') as any);
    if (Array.isArray(t.visibleClientIds)) {
      setVisibleClientIds(t.visibleClientIds);
    } else if (typeof t.visibleClientIds === 'string' && t.visibleClientIds) {
      try {
        setVisibleClientIds(JSON.parse(t.visibleClientIds));
      } catch {
        setVisibleClientIds([]);
      }
    } else {
      setVisibleClientIds([]);
    }
    setRequiresClientApproval(Boolean(t.requiresClientApproval));
    setRequestedByClientId(t.requestedByClientId || '');
    setIsExpandedState(true);
    setOpenBlocks({ checklist: true });

    baselineSnapshotRef.current = JSON.stringify({
      title: t.title || '',
      description: t.description || '',
      priority: t.priority || 'MEDIUM',
      statusId: t.statusId || t.status?.id || '',
      projectId: t.projectId || '',
      dueDate: t.dueDate ? new Date(t.dueDate).toISOString().slice(0, 10) : '',
      checklistCount: (t.checklists || []).length,
    });
  }, [workspaces, resolvedWorkspaceId, ctx?.workspaceTimezone]);

  const loadCreateContext = useCallback(
    async (targetProjId?: string, targetDeptId?: string, tmplId?: string) => {
      if (!resolvedWorkspaceId) return;
      const reqSeq = ++contextSeqRef.current;
      try {
        setLoadingContext(true);
        const [contextData, bundleData] = await Promise.all([
          tasksApi.getCreateContext(resolvedWorkspaceId, {
            projectId: targetProjId || undefined,
            departmentId: targetDeptId || undefined,
            employeeId: defaultEmployeeId || undefined,
            clientId: defaultClientId || undefined,
            templateId: tmplId || undefined,
            taskType,
            contextKey,
          }),
          taskSettingsApi
            .getBundle(resolvedWorkspaceId, {
              projectId: targetProjId || undefined,
              departmentId: targetDeptId || undefined,
              templateId: tmplId || undefined,
            })
            .catch(() => null),
        ]);

        if (reqSeq !== contextSeqRef.current) return;

        setCtx(contextData);
        if (bundleData) setSettingsBundle(bundleData);

        if (!isEditMode) {
          const eff = bundleData?.effective || contextData.effectiveSettings;
          if (eff) {
            setRemindersDisabled(eff.maxRemindersPerTask === 0 || eff.defaultReminderMode === 'NO_REMINDER');
            setReminderIntervals(eff.defaultReminderIntervals || []);
            if (Array.isArray(eff.reminderChannels) && eff.reminderChannels.length > 0) {
              setReminderChannels(eff.reminderChannels);
            }
            if (eff.approvalMasterEnabled) {
              setRequiresApproval(true);
            }
          }
          if (contextData.draft && !wasInitializedRef.current) {
            setAvailableDraft(contextData.draft);
          }
          const eligibleSet = new Set((contextData.eligibleMembers || []).map((m: any) => m.userId));
          setAssigneeIds((prev) => prev.filter((id) => eligibleSet.has(id)));
        } else {
          // Prune assignees in Edit Mode ONLY if changing project away from initial task's project
          const eligibleSet = new Set((contextData.eligibleMembers || []).map((m: any) => m.userId));
          if (loadedEditTask && (targetProjId || '') !== (loadedEditTask.projectId || '')) {
            setAssigneeIds((prev) => prev.filter((id) => eligibleSet.has(id)));
          }
        }
      } catch (err: any) {
        if (reqSeq !== contextSeqRef.current) return;
        setError(err?.message || 'Failed to load task creation context.');
      } finally {
        if (reqSeq === contextSeqRef.current) {
          setLoadingContext(false);
        }
      }
    },
    [resolvedWorkspaceId, defaultEmployeeId, defaultClientId, taskType, contextKey, isEditMode, loadedEditTask],
  );

  // Initial modal open
  useEffect(() => {
    if (!isOpen) {
      wasInitializedRef.current = false;
      setConfirmDiscardOpen(false);
      setAiBusy(false);
      setAiError(null);
      setAiNote(null);
      setAiSnapshot(null);
      setAiBatch(null);
      setAiBatchDone(false);
      setAiBatchCloseConfirm(false);
      setVoiceOpen(false);
      aiStartDone.current = false;
      return;
    }
    resetFormFields();
    if (!isEditMode && defaultTitle) setTitle(defaultTitle);
    wasInitializedRef.current = true;

    if (isEditMode && targetEditTaskId) {
      if (initialTask) {
        populateFromTask(initialTask);
      }
      tasksApi
        .getTask(targetEditTaskId)
        .then((full) => {
          populateFromTask(full);
          return loadCreateContext(full.projectId || '', full.departmentId || '', undefined);
        })
        .catch((err: any) => {
          setError(err?.detail || err?.message || 'Failed to load task for editing.');
          loadCreateContext(initialTask?.projectId || '', initialTask?.departmentId || '', undefined);
        });
      return;
    }

    const initialProj = defaultProjectId || ideaDraft?.suggestedProjectId || '';
    const initialDept = defaultDepartmentId || ideaDraft?.departmentId || '';
    loadCreateContext(initialProj, initialDept, defaultTemplateId || undefined).then(() => {
      if (defaultTemplateId && resolvedWorkspaceId) {
        tasksApi
          .resolveTaskTemplate(resolvedWorkspaceId, defaultTemplateId, initialProj || undefined)
          .then((res) => applyResolvedTemplate(res))
          .catch(() => null);
      }
    });
  }, [isOpen, isEditMode, targetEditTaskId]);

  // Reload scoped context when Project or Primary Department changes
  useEffect(() => {
    if (!isOpen || !resolvedWorkspaceId) return;
    loadCreateContext(projectId, departmentIds[0] || '', selectedTemplateId || undefined);
  }, [projectId, departmentIds.join(','), resolvedWorkspaceId]);

  // Custom fields follow the project, departments and task type of the form
  useEffect(() => {
    if (!isOpen || !resolvedWorkspaceId) return;
    const seq = ++fieldsSeq.current;
    setFieldsLoading(true);
    const timer = setTimeout(() => {
      customFieldsApi
        .applicable(resolvedWorkspaceId, { projectId: projectId || undefined, departmentIds, taskType })
        .then((res) => {
          if (seq !== fieldsSeq.current) return;
          const fields = isEditMode ? res.fields : res.fields.filter((f) => f.showInQuickCreate !== false);
          setFormFields({ ...res, fields });
          setFieldsFailed(false);
          setFieldErrors({});
          if (!isEditMode) setCustomFieldValues((prev) => withDefaults(fields, prev, touchedFields.current));
        })
        .catch(() => seq === fieldsSeq.current && setFieldsFailed(true))
        .finally(() => seq === fieldsSeq.current && setFieldsLoading(false));
    }, 120);
    return () => clearTimeout(timer);
  }, [isOpen, resolvedWorkspaceId, projectId, departmentIds.join(','), taskType, isEditMode, fieldsAttempt]);

  // Live Workload Evaluation when assignees/priority change
  useEffect(() => {
    if (!isOpen || !resolvedWorkspaceId || assigneeIds.length === 0) {
      setWorkloadEval(null);
      return;
    }
    workloadApi
      .evaluateAssignment(resolvedWorkspaceId, {
        assigneeIds,
        priority,
        projectId: projectId || undefined,
        departmentId: departmentIds[0] || undefined,
      })
      .then(setWorkloadEval)
      .catch(() => setWorkloadEval(null));
  }, [isOpen, resolvedWorkspaceId, assigneeIds.join(','), priority, projectId, departmentIds.join(',')]);

  // Search existing workspace tasks for Dependency picker
  useEffect(() => {
    if (!isOpen || !resolvedWorkspaceId || !isExpanded || !depSearch.trim()) {
      setDepResults([]);
      return;
    }
    const timer = setTimeout(() => {
      tasksApi
        .queryTasks({
          workspaceId: resolvedWorkspaceId,
          projectId: projectId || undefined,
          search: depSearch.trim(),
          limit: 8,
        })
        .then((res) => setDepResults(res.data || []))
        .catch(() => setDepResults([]));
    }, 250);
    return () => clearTimeout(timer);
  }, [isOpen, resolvedWorkspaceId, isExpanded, depSearch, projectId]);

  const applyResolvedTemplate = (resolved: { template: any; resolvedFields: Record<string, any>; warnings: string[] }) => {
    const f = resolved.resolvedFields || {};
    if (f.title) setTitle(f.title);
    if (f.description !== undefined) setDescription(f.description || '');
    if (f.priority) setPriority(f.priority);
    if (f.taskType) setTaskType(f.taskType);
    if (f.projectId !== undefined) setProjectId(f.projectId || '');
    if (Array.isArray(f.departmentIds)) setDepartmentIds(f.departmentIds);
    if (Array.isArray(f.assigneeIds)) setAssigneeIds(f.assigneeIds);
    if (f.assignmentMode) setAssignmentMode(f.assignmentMode);
    if (f.estimatedMinutes != null) setEstimatedMinutes(String(f.estimatedMinutes));
    if (f.untilDone !== undefined) setUntilDone(Boolean(f.untilDone));
    if (Array.isArray(f.checklists)) setChecklists(f.checklists);
    if (Array.isArray(f.subtasks)) setSubtasks(f.subtasks);
    if (Array.isArray(f.inlineTags)) setInlineTags(f.inlineTags);
    if (f.requiresApproval !== undefined) setRequiresApproval(Boolean(f.requiresApproval));
    if (f.requiresCompletionProof !== undefined) setRequiresCompletionProof(Boolean(f.requiresCompletionProof));
    if (f.completionProofType) setCompletionProofType(f.completionProofType);
    if (f.completionProofPrompt) setCompletionProofPrompt(f.completionProofPrompt);
    if (f.completionProofMode === 'ALL_SELECTED' || f.completionProofMode === 'ANY_ONE') setCompletionProofMode(f.completionProofMode);
    if (Array.isArray(f.completionProofTypes) && f.completionProofTypes.length) setCompletionProofTypes(f.completionProofTypes);
    if (typeof f.completionProofMinAttachments === 'number') setCompletionProofMinAttachments(f.completionProofMinAttachments);
    if (f.completionEvidenceRules !== undefined) setCompletionEvidenceRules(readEvidenceRules(f.completionEvidenceRules));
    if (f.dueTime) setDueTime(f.dueTime);
    if (f.customFieldValues && Object.keys(f.customFieldValues).length > 0) {
      Object.keys(f.customFieldValues).forEach((id) => touchedFields.current.add(id));
      setCustomFieldValues((prev) => ({ ...prev, ...f.customFieldValues }));
    }
    if (resolved.warnings?.length) setWarnings(resolved.warnings);
    setNotice(`Applied template "${resolved.template?.name || 'Template'}".`);
  };

  const handleSelectTemplate = async (tmplId: string) => {
    setSelectedTemplateId(tmplId);
    if (!tmplId || !resolvedWorkspaceId) return;
    try {
      const res = await tasksApi.resolveTaskTemplate(resolvedWorkspaceId, tmplId, projectId || undefined);
      applyResolvedTemplate(res);
    } catch (err: any) {
      setError(err?.message || 'Failed to apply selected task template.');
    }
  };

  const handleResumeDraft = () => {
    if (!availableDraft?.parsedDraft) return;
    const d = availableDraft.parsedDraft;
    if (d.title !== undefined) setTitle(d.title);
    if (d.description !== undefined) setDescription(d.description);
    if (d.priority) setPriority(d.priority);
    if (d.taskType) setTaskType(d.taskType);
    if (d.category !== undefined) setCategory(d.category || '');
    if (d.projectId !== undefined) setProjectId(d.projectId || '');
    if (d.taskGroupId !== undefined) setTaskGroupId(d.taskGroupId || '');
    if (d.milestoneId !== undefined) setMilestoneId(d.milestoneId || '');
    if (Array.isArray(d.departmentIds)) setDepartmentIds(d.departmentIds);
    if (Array.isArray(d.assigneeIds)) setAssigneeIds(d.assigneeIds);
    if (d.assignmentMode) setAssignmentMode(d.assignmentMode);
    if (d.startDate) setStartDate(d.startDate);
    if (d.dueDate) setDueDate(d.dueDate);
    if (d.dueTime) setDueTime(d.dueTime);
    if (d.customFieldValues && typeof d.customFieldValues === 'object') {
      Object.keys(d.customFieldValues).forEach((id) => touchedFields.current.add(id));
      setCustomFieldValues((prev) => ({ ...prev, ...d.customFieldValues }));
    }
    if (d.estimatedMinutes) setEstimatedMinutes(d.estimatedMinutes);
    if (Array.isArray(d.checklists)) setChecklists(d.checklists);
    if (Array.isArray(d.subtasks)) setSubtasks(d.subtasks);
    setDraftId(availableDraft.id);
    setAvailableDraft(null);
    setNotice('Resumed saved draft.');
  };

  const handleDiscardDraft = async () => {
    setAvailableDraft(null);
    if (resolvedWorkspaceId) {
      await tasksApi.deleteTaskDraft(resolvedWorkspaceId, contextKey).catch(() => null);
    }
  };

  const handleSaveDraft = async () => {
    if (!resolvedWorkspaceId) return;
    try {
      setDraftSaving(true);
      const saved = await tasksApi.saveTaskDraft(resolvedWorkspaceId, {
        contextKey,
        title: title.trim() || 'Untitled Draft',
        draftData: {
          title,
          description,
          priority,
          taskType,
          category,
          projectId,
          taskGroupId,
          milestoneId,
          departmentIds,
          assigneeIds,
          assignmentMode,
          startDate,
          dueDate,
          dueTime,
          estimatedMinutes,
          checklists,
          subtasks,
          customFieldValues,
        },
      });
      setDraftId(saved?.id);
      setNotice('Task draft saved. You can safely close and resume anytime.');
    } catch (err: any) {
      setError(err?.message || 'Failed to save draft.');
    } finally {
      setDraftSaving(false);
    }
  };

  const handleSaveAsTemplate = async (): Promise<boolean> => {
    const name = newTemplateName.trim() || title.trim();
    if (!resolvedWorkspaceId || !name) return false;
    try {
      await tasksApi.createTaskTemplate(resolvedWorkspaceId, {
        name,
        scopeType: newTemplateScope,
        projectId: newTemplateScope === 'PROJECT' && projectId ? projectId : null,
        departmentId: newTemplateScope === 'DEPARTMENT' && departmentIds[0] ? departmentIds[0] : null,
        templateData: {
          title,
          description,
          priority,
          taskType,
          category,
          projectId: projectId || null,
          departmentIds,
          assigneeIds,
          assignmentMode,
          estimatedMinutes: estimatedMinutes ? Number(estimatedMinutes) : null,
          untilDone,
          checklists,
          subtasks,
          inlineTags,
          requiresApproval,
          requiresCompletionProof,
          completionProofType,
          completionProofPrompt,
          ...(requiresCompletionProof
            ? {
                completionProofMode,
                completionProofTypes,
                completionProofMinAttachments,
                completionEvidenceRules,
              }
            : {}),
          ...(dueTime && !isAllDay ? { dueTime } : {}),
          customFieldValues: Object.fromEntries(
            (formFields?.fields || [])
              .map((f) => [f.id, customFieldValues[f.id] ?? ''] as const)
              .filter(([, v]) => v !== ''),
          ),
        },
      });
      setSaveTemplateOpen(false);
      setNewTemplateName('');
      setNotice('Saved reusable Task Template.');
      loadCreateContext(projectId, departmentIds[0] || '', selectedTemplateId || undefined);
      return true;
    } catch (err: any) {
      setError(err?.message || 'Failed to save task template.');
      return false;
    }
  };

  const aiAvailable = Boolean(!isEditMode && aiCtx?.available && aiCtx.features?.draft?.available !== false);

  const takeAiSnapshot = (): AiFillSnapshot => ({
    title, description, priority, taskType, projectId, departmentIds, assigneeIds, startDate, dueDate, dueTime, isAllDay,
    estimatedMinutes, labelIds, inlineTags, checklists, subtasks, recurrenceEnabled, recurrenceType, recurrenceFrequency,
    recurrenceDaysOfWeek, recurrenceDayOfMonth, recurrenceEndMode, recurrenceEndsAt, recurrenceMaxOccurrences,
    customFieldValues, requiresCompletionProof, completionProofTypes, completionProofType, completionProofMode,
    completionProofMinAttachments, completionEvidenceRules,
  });

  const restoreAiSnapshot = (s: AiFillSnapshot) => {
    setTitle(s.title);
    setDescription(s.description);
    setPriority(s.priority);
    setTaskType(s.taskType);
    setProjectId(s.projectId);
    setDepartmentIds(s.departmentIds);
    setAssigneeIds(s.assigneeIds);
    setStartDate(s.startDate);
    setDueDate(s.dueDate);
    setDueTime(s.dueTime);
    setIsAllDay(s.isAllDay);
    setEstimatedMinutes(s.estimatedMinutes);
    setLabelIds(s.labelIds);
    setInlineTags(s.inlineTags);
    setChecklists(s.checklists as typeof checklists);
    setSubtasks(s.subtasks as typeof subtasks);
    setRecurrenceEnabled(s.recurrenceEnabled);
    setRecurrenceType(s.recurrenceType);
    setRecurrenceFrequency(s.recurrenceFrequency);
    setRecurrenceDaysOfWeek(s.recurrenceDaysOfWeek);
    setRecurrenceDayOfMonth(s.recurrenceDayOfMonth);
    setRecurrenceEndMode(s.recurrenceEndMode);
    setRecurrenceEndsAt(s.recurrenceEndsAt);
    setRecurrenceMaxOccurrences(s.recurrenceMaxOccurrences);
    setCustomFieldValues(s.customFieldValues);
    setRequiresCompletionProof(s.requiresCompletionProof);
    setCompletionProofTypes(s.completionProofTypes);
    setCompletionProofType(s.completionProofType);
    setCompletionProofMode(s.completionProofMode);
    setCompletionProofMinAttachments(s.completionProofMinAttachments);
    setCompletionEvidenceRules(s.completionEvidenceRules);
  };

  /** Puts one AI draft into this form's own fields. Every draft field is carried over (see draft-to-form.ts). */
  const applyAiDraft = (d: TaskDraft, extraWarnings: DraftWarning[]) => {
    setAiSnapshot(takeAiSnapshot());
    const p = draftToFormPatch(d, aiCtx?.defaultDueTime ?? null);
    if (p.title) setTitle(p.title);
    if (p.description) setDescription(p.description);
    if (p.priority) setPriority(p.priority);
    if (p.taskType) setTaskType(p.taskType);
    if (p.projectId) setProjectId(p.projectId);
    if (p.departmentIds) setDepartmentIds(p.departmentIds);
    if (p.assigneeIds) setAssigneeIds(p.assigneeIds);
    if (p.startDate) setStartDate(p.startDate);
    if (p.dueDate) {
      setDueDate(p.dueDate);
      if (p.dueTime) {
        setDueTime(p.dueTime);
        setIsAllDay(false);
      }
    }
    if (p.estimatedMinutes) setEstimatedMinutes(p.estimatedMinutes);
    if (p.labelIds.length) setLabelIds((cur) => Array.from(new Set(cur.concat(p.labelIds))));
    if (p.newTags.length) {
      setInlineTags((cur) => cur.concat(p.newTags.filter((n) => !cur.some((t) => t.name.toLowerCase() === n.toLowerCase())).map((name) => ({ name }))));
    }
    if (p.checklists.length) {
      setChecklists(p.checklists);
      setOpenBlocks((b) => ({ ...b, checklist: true }));
    }
    if (p.subtasks.length) setSubtasks(p.subtasks);
    if (p.recurrence) {
      setRecurrenceEnabled(true);
      setRecurrenceType(p.recurrence.type);
      setRecurrenceFrequency(p.recurrence.frequency);
      setRecurrenceDaysOfWeek(p.recurrence.daysOfWeek);
      setRecurrenceDayOfMonth(p.recurrence.dayOfMonth);
      setRecurrenceEndMode(p.recurrence.endMode);
      setRecurrenceEndsAt(p.recurrence.endsAt);
      setRecurrenceMaxOccurrences(p.recurrence.maxOccurrences);
    }
    const fieldIds = Object.keys(p.customFieldValues);
    if (fieldIds.length) {
      fieldIds.forEach((id) => touchedFields.current.add(id));
      setCustomFieldValues((cur) => ({ ...cur, ...p.customFieldValues }));
    }
    if (p.proof) {
      setRequiresCompletionProof(true);
      setCompletionProofTypes(p.proof.completionProofTypes);
      setCompletionProofType(p.proof.completionProofType);
      setCompletionProofMode(p.proof.completionProofMode);
      setCompletionProofMinAttachments(p.proof.completionProofMinAttachments);
      if (p.proof.completionEvidenceRules) setCompletionEvidenceRules(p.proof.completionEvidenceRules);
    }
    setTitleError(null);
    setAiNote({ summary: filledSummary(p.filled), warnings: extraWarnings.concat(d.warnings) });
  };

  /** "Fill with AI": drafts from what was typed (or an instruction passed in) and fills this form. */
  const runAiFill = async (override?: string) => {
    const instruction = (override ?? instructionFromForm(title, description)).trim();
    if (!instruction || !resolvedWorkspaceId || aiBusy) return;
    const max = aiCtx?.limits.maxInputChars;
    if (max && instruction.length > max) {
      setAiError(`That is longer than AI can read at once (${max} characters). Shorten it and try again.`);
      return;
    }
    setAiBusy(true);
    setAiError(null);
    try {
      const r = await aiTasksApi.drafts(resolvedWorkspaceId, {
        instruction,
        ...(projectId ? { projectId } : {}),
        ...(departmentIds[0] ? { departmentId: departmentIds[0] } : {}),
        // Converting an idea creates exactly one task through its own endpoint
        ...(submitOverride ? { maxTasks: 1 } : {}),
      });
      if (!r.drafts.length) {
        setAiError('AI could not find a task in that. Say what needs doing, and who or when if you know, then try again.');
      } else if (r.drafts.length === 1 || submitOverride) {
        applyAiDraft(r.drafts[0], r.warnings);
      } else {
        setAiBatchDone(false);
        setAiBatchCloseConfirm(false);
        setAiBatch({ instruction, drafts: r.drafts, warnings: r.warnings, requestId: r.meta.requestId });
      }
    } catch (err) {
      setAiError(aiErrorText(err));
    } finally {
      setAiBusy(false);
    }
  };

  // Is AI available to this person here? Hidden (not disabled) when it is not. Cached for a minute per workspace.
  useEffect(() => {
    if (!isOpen || isEditMode || !resolvedWorkspaceId) return;
    let live = true;
    setAiCtx(undefined);
    queryCache
      .fetch([resolvedWorkspaceId, 'ai', 'task-context'], () => aiTasksApi.context(resolvedWorkspaceId), { staleMs: 60_000 })
      .then((c) => live && setAiCtx(c))
      .catch(() => live && setAiCtx(null));
    return () => {
      live = false;
    };
  }, [isOpen, isEditMode, resolvedWorkspaceId]);

  // Opened with an instruction (e.g. an idea's plan): fill with AI right away, or keep the text in the description.
  useEffect(() => {
    if (!isOpen || isEditMode || aiStartDone.current || !aiStart?.instruction.trim() || aiCtx === undefined) return;
    aiStartDone.current = true;
    const text = aiStart.instruction.trim();
    if (aiAvailable && aiStart.autoRun) void runAiFill(text);
    else setDescription((cur) => (cur.trim() ? cur : text));
  }, [isOpen, isEditMode, aiStart, aiCtx, aiAvailable]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleAttemptClose = () => {
    // Several AI drafts are on screen and not created yet: ask before throwing them away
    if (aiBatch && !aiBatchDone && !aiBatchCloseConfirm) {
      setAiBatchCloseConfirm(true);
      return;
    }
    if (isEditMode) {
      const currentSnapshot = JSON.stringify({
        title: title.trim(),
        description,
        priority,
        statusId,
        projectId,
        dueDate,
        checklistCount: checklists.length,
      });
      const fieldsChanged = (formFields?.fields || []).some(
        (f) => (customFieldValues[f.id] ?? '') !== (storedFields.current[f.id] ?? ''),
      );
      if (baselineSnapshotRef.current && (fieldsChanged || currentSnapshot !== baselineSnapshotRef.current) && !submitting) {
        setConfirmDiscardOpen(true);
        return;
      }
      onClose();
      return;
    }

    const isDirty =
      title.trim().length > 0 ||
      description.trim().length > 0 ||
      subtasks.length > 0 ||
      checklists.length > 0 ||
      touchedFields.current.size > 0;
    if (isDirty && !submitting) {
      setConfirmDiscardOpen(true);
      return;
    }
    onClose();
  };

  const selectedProject: Project | null = useMemo(() => {
    if (!projectId || !ctx) return null;
    return (
      ctx.selectedProjectContext?.project ||
      ctx.projects.find((p: any) => p.id === projectId) ||
      null
    );
  }, [projectId, ctx]);

  const taskGroups: ProjectTaskGroup[] = ctx?.selectedProjectContext?.taskGroups || [];
  const milestones: ProjectMilestone[] = ctx?.selectedProjectContext?.milestones || [];
  const eligibleMembers = ctx?.eligibleMembers || [];
  const departments = ctx?.departments || [];
  const allWsDepartments = ctx?.allWorkspaceDepartments || departments;
  const allWsMembers = ctx?.allWorkspaceMembers || [];
  const clients = ctx?.clients || [];
  const statuses = ctx?.statuses || [];
  const labels = ctx?.labels || [];
  const workflows = ctx?.approvalWorkflows || [];
  const templates = ctx?.templates || [];
  const eff = settingsBundle?.effective || ctx?.effectiveSettings;
  const capabilities = ctx?.capabilities;

  const filteredEligibleMembers = useMemo(() => {
    const q = assigneeSearch.trim().toLowerCase();
    if (!q) return eligibleMembers;
    return eligibleMembers.filter(
      (m: any) =>
        m.user?.displayName?.toLowerCase().includes(q) ||
        m.user?.email?.toLowerCase().includes(q) ||
        m.user?.phoneNumber?.includes(q) ||
        m.employeeCode?.toLowerCase().includes(q) ||
        m.designation?.toLowerCase().includes(q),
    );
  }, [eligibleMembers, assigneeSearch]);

  const filterProjectBucket = useCallback(
    (list: any[]) => {
      const q = projectSearch.trim().toLowerCase();
      if (!q) return list;
      return list.filter(
        (p) =>
          p.name?.toLowerCase().includes(q) ||
          p.identifierPrefix?.toLowerCase().includes(q),
      );
    },
    [projectSearch],
  );

  // Project due date comparison warning
  const dueDateAfterProjectWarning = useMemo(() => {
    if (!dueDate || !selectedProject?.dueDate) return false;
    return new Date(dueDate).getTime() > new Date(selectedProject.dueDate).getTime();
  }, [dueDate, selectedProject]);

  // Estimated active dept member count preview when assignToDepartmentMembers is checked
  const selectedDeptExtraMemberCount = useMemo(() => {
    if (!assignToDepartmentMembers || departmentIds.length === 0) return 0;
    const eligibleDeptMemberIds = eligibleMembers
      .filter((m: any) =>
        departmentIds.includes(m.departmentId) ||
        (m.departmentMemberships || []).some((dm: any) => departmentIds.includes(dm.departmentId)),
      )
      .map((m: any) => m.userId);
    return new Set([...assigneeIds, ...eligibleDeptMemberIds]).size;
  }, [assignToDepartmentMembers, departmentIds, eligibleMembers, assigneeIds]);

  const effectiveAssigneeTotal = assignToDepartmentMembers
    ? Math.max(assigneeIds.length, selectedDeptExtraMemberCount)
    : assigneeIds.length;

  const expectedCreatedCount = computeExpectedCreatedTaskCount(assignmentMode, effectiveAssigneeTotal);

  const toggleReminderInterval = (mins: number) => {
    if (eff && !eff.allowCreatorReminderOverride) return;
    const maxAllowed = eff?.maxRemindersPerTask ?? 3;
    if (maxAllowed <= 0) return;
    setRemindersDisabled(false);
    setUseSmartReminderDefaults(false);
    if (reminderIntervals.includes(mins)) {
      setReminderIntervals(reminderIntervals.filter((x) => x !== mins));
    } else {
      setReminderIntervals([...reminderIntervals, mins].sort((a, b) => a - b).slice(0, maxAllowed));
    }
  };

  const handleLinkMembersToProject = async () => {
    if (!projectId || (inlineMemberSelection.length === 0 && !inlineDeptLinkId)) return;
    try {
      setInlineLinkingBusy(true);
      if (inlineMemberSelection.length > 0) {
        await projectsApi.addMembers(
          projectId,
          inlineMemberSelection.map((uid) => ({ userId: uid, role: 'MEMBER' })),
        );
      }
      if (inlineDeptLinkId) {
        await projectsApi.assignDepartments(projectId, [inlineDeptLinkId], 'MEMBER', {
          membershipMode: 'DYNAMIC',
        });
      }
      setInlineAddMemberOpen(false);
      await loadCreateContext(projectId, departmentIds[0] || '', selectedTemplateId || undefined);
      setAssigneeIds((prev) => Array.from(new Set([...prev, ...inlineMemberSelection])));
      setInlineMemberSelection([]);
      setInlineDeptLinkId('');
      setNotice('Updated project team eligibility without discarding your task draft.');
    } catch (err: any) {
      setError(err?.message || 'Failed to update project members.');
    } finally {
      setInlineLinkingBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (!resolvedWorkspaceId) {
      setError('Select an active workspace first.');
      return;
    }

    if (!title.trim()) {
      setTitleError('Enter a task title');
      titleRef.current?.focus();
      return;
    }

    const validationError = validateTaskCreationForm({
      title,
      startDate,
      startTime,
      dueDate,
      dueTime,
      isAllDay,
      estimatedMinutes,
      visibility,
      visibleClientIds,
      workloadBlocked: workloadEval?.blocked,
      workloadRequiresConfirm: workloadEval?.requiresConfirmation,
      confirmOverload,
      requiresCompletionProof,
      completionProofType: completionProofTypes[0] || completionProofType,
      completionProofTypes,
    });
    const locationError = policyProblem(locationPolicy);
    if (validationError || locationError) {
      setError(validationError || locationError);
      return;
    }
    if (fieldsLoading) {
      setError('Custom fields are still loading. Try again in a moment.');
      return;
    }
    const shownFields = formFields?.fields || [];
    const problems: Record<string, string> = {};
    for (const f of shownFields) {
      if (f.canEdit === false) continue;
      const value = customFieldValues[f.id] ?? '';
      const stored = isEditMode ? storedFields.current[f.id] ?? '' : undefined;
      // An older task is not held up by a field that became required later
      const lenient =
        isEditMode &&
        isEmptyValue(f.fieldType, value) &&
        isEmptyValue(f.fieldType, stored) &&
        (loadedEditTask?.projectId || '') === projectId &&
        initialDepartments.current === [...departmentIds].sort().join(',');
      const problem = lenient ? null : validateField(f, value, stored);
      if (problem) problems[f.id] = problem;
    }
    setFieldErrors(problems);
    if (Object.keys(problems).length > 0) {
      const first = shownFields.find((f) => problems[f.id]);
      setError(
        Object.keys(problems).length === 1
          ? `${first?.name}: ${problems[first!.id]}`
          : 'Some custom fields need attention.',
      );
      requestAnimationFrame(() => document.getElementById(`cf-${first?.id}`)?.focus());
      return;
    }
    const fieldAnswers = isEditMode
      ? shownFields
          .filter((f) => f.canEdit !== false && (customFieldValues[f.id] ?? '') !== (storedFields.current[f.id] ?? ''))
          .map((f) => ({ customFieldId: f.id, value: customFieldValues[f.id] ?? '' }))
      : answersFor(shownFields, customFieldValues);

    const pendingBinaryFiles = attachments.filter((a) => a._file).map((a) => a._file as File);
    const jsonAttachments = attachments
      .filter((a) => !a._file)
      .map(({ _file, ...rest }) => rest);

    const normalizedLocationCfg = policyPayload(locationPolicy);

    // A task keeps the zone its deadline was saved in
    const tzResolved =
      (isEditMode && dueTimezone) ||
      ctx?.workspaceTimezone ||
      workspaces.find((w) => w.id === resolvedWorkspaceId)?.timezone ||
      'UTC';

    try {
      setSubmitting(true);
      setError(null);
      setVersionConflict(false);

      if (isEditMode && targetEditTaskId) {
        const updatePayload = buildTaskUpdatePayload({
          title,
          description,
          priority,
          taskType,
          category,
          statusId: statusId || undefined,
          projectId: projectId || undefined,
          taskListId: taskListId || undefined,
          taskGroupId: taskGroupId || undefined,
          milestoneId: milestoneId || undefined,
          departmentIds,
          assigneeIds,
          assignmentMode,
          primaryAssigneeId: primaryAssigneeId || assigneeIds[0] || undefined,
          watcherIds,
          ownerId: ownerId || undefined,
          startDate: startDate || undefined,
          startTime: startTime || undefined,
          dueDate: dueDate || undefined,
          dueTime: dueTime || undefined,
          isAllDay,
          dueTimezone: tzResolved,
          estimatedMinutes: estimatedMinutes || undefined,
          untilDone,
          instructions,
          links,
          requiresLocationVerification,
          locationVerificationConfig: normalizedLocationCfg,
          remindersDisabled,
          reminderIntervals,
          specificReminderTimes,
          reminderChannels,
          checklists,
          subtasks,
          dependencies: dependencies.map((d) => ({
            taskId: d.taskId,
            direction: d.direction,
            lagHours: d.lagHours || 0,
          })),
          recurrenceEnabled,
          recurrenceType,
          recurrenceFrequency,
          recurrenceCustomUnit: recurrenceType === 'CUSTOM' ? recurrenceCustomUnit : undefined,
          recurrenceDaysOfWeek:
            recurrenceType === 'WEEKLY'
              ? recurrenceDaysOfWeek.map((idx) => WEEKDAY_CODES[idx]).filter(Boolean)
              : undefined,
          recurrenceDayOfMonth: recurrenceType === 'MONTHLY' ? recurrenceDayOfMonth : undefined,
          recurrenceMonthDayPolicy:
            recurrenceType === 'MONTHLY' ? recurrenceMonthDayPolicy : undefined,
          recurrenceBehavior,
          recurrenceEndMode,
          recurrenceStartsAt: recurrenceStartsAt || undefined,
          recurrenceEndsAt: recurrenceEndsAt || undefined,
          recurrenceMaxOccurrences,
          recurrenceSkipMissed,
          editScope: loadedEditTask?.isRecurrenceOccurrence ? editScope : undefined,
          customFieldValues: {},
          customFieldAnswers: fieldAnswers,
          labelIds,
          inlineTags,
          attachments: jsonAttachments,
          visibility,
          visibleClientIds,
          requiresClientApproval,
          requiresApproval: Boolean(requiresApproval || ctx?.matchedApprovalRule),
          approvalWorkflowId: approvalWorkflowId || ctx?.matchedApprovalRule?.workflowId || undefined,
          requiresCompletionProof,
          completionProofType: completionProofTypes[0] || completionProofType,
          completionProofMode,
          completionProofTypes: requiresCompletionProof ? completionProofTypes : [],
          completionProofMinAttachments: requiresCompletionProof ? completionProofMinAttachments : 0,
          completionProofPrompt,
          completionEvidenceRules: completionEvidenceRules as Record<string, unknown> | null,
          expectedVersion,
        });

        let updatedTask = await tasksApi.updateTask(targetEditTaskId, updatePayload);
        for (const file of pendingBinaryFiles) {
          await tasksApi.uploadTaskAttachment(targetEditTaskId, file, { visibility });
        }
        if (pendingBinaryFiles.length > 0) {
          updatedTask = await tasksApi.getTask(targetEditTaskId).catch(() => updatedTask);
        }
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('task:updated', { detail: updatedTask }));
        }
        onUpdated?.(updatedTask);
        onCreated?.();
        onClose();
        return;
      }

      const payload = buildUnifiedTaskPayload({
        title,
        description,
        priority,
        taskType,
        category,
        statusId: statusId || undefined,
        projectId: projectId || undefined,
        taskListId: taskListId || undefined,
        taskGroupId: taskGroupId || undefined,
        milestoneId: milestoneId || undefined,
        departmentIds,
        assignToDepartmentMembers,
        assigneeIds,
        assignmentMode,
        primaryAssigneeId: primaryAssigneeId || assigneeIds[0] || undefined,
        watcherIds,
        startDate: startDate || undefined,
        startTime: startTime || undefined,
        dueDate: dueDate || undefined,
        dueTime: dueTime || undefined,
        isAllDay,
        dueTimezone: tzResolved,
        estimatedMinutes: estimatedMinutes || undefined,
        untilDone,
        instructions,
        links,
        requiresLocationVerification,
        locationVerificationConfig: normalizedLocationCfg,
        remindersDisabled,
        reminderIntervals,
        specificReminderTimes,
        reminderChannels,
        useSmartReminderDefaults,
        checklists,
        subtasks,
        dependencies: dependencies.map((d) => ({
          taskId: d.taskId,
          direction: d.direction,
          lagHours: d.lagHours || 0,
        })),
        recurrenceEnabled,
        recurrenceType,
        recurrenceFrequency,
        recurrenceCustomUnit: recurrenceType === 'CUSTOM' ? recurrenceCustomUnit : undefined,
        recurrenceDaysOfWeek:
          recurrenceType === 'WEEKLY'
            ? recurrenceDaysOfWeek.map((idx) => WEEKDAY_CODES[idx]).filter(Boolean)
            : undefined,
        recurrenceDayOfMonth: recurrenceType === 'MONTHLY' ? recurrenceDayOfMonth : undefined,
        recurrenceMonthDayPolicy:
          recurrenceType === 'MONTHLY' ? recurrenceMonthDayPolicy : undefined,
        recurrenceBehavior,
        recurrenceEndMode,
        recurrenceStartsAt: recurrenceStartsAt || undefined,
        recurrenceEndsAt: recurrenceEndsAt || undefined,
        recurrenceMaxOccurrences,
        recurrenceSkipMissed,
        customFieldValues: {},
        customFieldAnswers: fieldAnswers,
        labelIds,
        inlineTags,
        attachments: jsonAttachments,
        visibility,
        visibleClientIds,
        requiresClientApproval,
        requestedByClientId: requestedByClientId || undefined,
        requiresApproval: Boolean(requiresApproval || ctx?.matchedApprovalRule),
        approvalWorkflowId: approvalWorkflowId || ctx?.matchedApprovalRule?.workflowId || undefined,
        submitForApprovalOnCreate,
        requiresCompletionProof,
        completionProofType: completionProofTypes[0] || completionProofType,
        completionProofMode,
        completionProofTypes: requiresCompletionProof ? completionProofTypes : [],
        completionProofMinAttachments: requiresCompletionProof ? completionProofMinAttachments : 0,
        completionProofPrompt,
        completionEvidenceRules: completionEvidenceRules as Record<string, unknown> | null,
        confirmOverload,
        idempotencyKey: idempotencyKeyRef.current,
        draftId,
        contextKey,
        sourceModule: sourceModule || (projectId ? 'PROJECT' : 'CENTRAL_TASKS'),
        sourceRecordId: sourceRecordId || projectId || departmentIds[0] || undefined,
        templateId: selectedTemplateId || undefined,
      });

      const result = submitOverride
        ? await submitOverride(payload)
        : await tasksApi.createUnifiedTask(resolvedWorkspaceId, payload);
      // The task exists from here on. A failed upload must not read as a failed create
      // (a retry would be a second task), so each file is uploaded and reported on its own.
      const failedUploads: string[] = [];
      if (pendingBinaryFiles.length > 0 && result.primaryTask?.id) {
        for (const file of pendingBinaryFiles) {
          try {
            await tasksApi.uploadTaskAttachment(result.primaryTask.id, file, {
              visibility,
              onProgress: (pct) => setUploadProgress((prev) => ({ ...prev, [file.name]: pct })),
            });
          } catch {
            failedUploads.push(file.name);
          }
        }
        setUploadProgress({});
      }
      const templateFailed = saveTemplateOpen && !(await handleSaveAsTemplate());
      resetFormFields();
      setOpenField(null);
      setOpenBlocks({ checklist: false });
      setSaveTemplateOpen(false);
      setNewTemplateName('');
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('task:created', { detail: result.primaryTask }));
      }
      onCreated?.();
      onTaskCreated?.(result.primaryTask);
      if (templateFailed || failedUploads.length > 0) {
        // The task exists; say so instead of closing over the problem
        setError(
          [
            templateFailed ? 'The task was created, but the template could not be saved.' : '',
            failedUploads.length > 0
              ? `The task was created, but ${failedUploads.length} file(s) did not upload: ${failedUploads.join(', ')}. Open the task to add them again.`
              : '',
          ]
            .filter(Boolean)
            .join(' '),
        );
        return;
      }
      onClose();
    } catch (err: any) {
      const issues = fieldIssues(err);
      if (Object.keys(issues).length > 0) setFieldErrors(issues);
      if (err?.code === 'CUSTOM_FIELD_CHANGED') setFieldsAttempt((n) => n + 1);
      else if (err?.code === 'TASK_VERSION_CONFLICT' || err?.status === 409) {
        setVersionConflict(true);
      }
      setError(err?.detail || err?.message || (isEditMode ? 'Failed to save changes.' : 'Failed to create task.'));
    } finally {
      setSubmitting(false);
    }
  };

  const defaultDueTime = eff?.defaultDueTime || '';
  const defaultDueSource = dueSourceLabel(settingsBundle?.sources?.defaultDueTime || 'WORKSPACE');
  const shownDueTime = dueTime || defaultDueTime;

  const assigneeNames = assigneeIds.map(
    (id) => eligibleMembers.find((m: any) => m.userId === id)?.user?.displayName || 'Teammate',
  );
  const assigneeSummary = [
    assigneeNames.length > 2
      ? `${assigneeNames.slice(0, 2).join(', ')} +${assigneeNames.length - 2}`
      : assigneeNames.join(', '),
    assignToDepartmentMembers && departmentIds.length > 0 ? `${departmentIds.length} department team` : '',
  ]
    .filter(Boolean)
    .join(', ');
  const tagNames = [
    ...labelIds.map((id) => labels.find((l) => l.id === id)?.name || ''),
    ...inlineTags.map((t) => t.name),
  ].filter(Boolean);
  const tagSummary = tagNames.length > 2 ? `${tagNames.slice(0, 2).join(', ')} +${tagNames.length - 2}` : tagNames.join(', ');

  return (
    <>
      <Dialog
        isOpen={isOpen}
        onClose={handleAttemptClose}
        variant="side"
        ariaLabel={isEditMode ? 'Edit task' : 'Assign new task'}
        className="max-w-3xl lg:max-w-5xl"
      >
        {/* Header Bar */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-b border-border bg-card">
          <div className="flex items-center gap-2.5">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold text-foreground">
                  {isEditMode ? 'Edit task' : 'New task'}
                  {isEditMode && loadedEditTask?.taskKey && (
                    <span className="ml-2 font-mono text-sm font-normal text-muted-foreground">{loadedEditTask.taskKey}</span>
                  )}
                </h2>
                {sourceModule && !isEditMode && (
                  <span className="text-xs text-muted-foreground">from {sourceModule.replace(/_/g, ' ').toLowerCase()}</span>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                {ctx?.workspace?.name || workspaces.find((w) => w.id === resolvedWorkspaceId)?.name || 'Workspace'}
                {ctx?.workspaceTimezone ? ` · ${ctx.workspaceTimezone.replace(/_/g, ' ')}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 max-sm:w-full">
            {/* Template Picker (Create mode only) */}
            {!isEditMode && templates.length > 0 && (
              <select
                value={selectedTemplateId}
                onChange={(e) => handleSelectTemplate(e.target.value)}
                aria-label="Apply task template"
                className="h-8 px-2.5 rounded-lg border border-border bg-input text-xs text-foreground max-w-[160px]"
              >
                <option value="">Use Template...</option>
                {templates.map((t: any) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            )}

            {!isEditMode && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                loading={draftSaving}
                onClick={handleSaveDraft}
                title="Save draft"
              >
                <Save className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Draft</span>
              </Button>
            )}

            <button
              type="button"
              onClick={handleAttemptClose}
              className="ml-auto p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-surface-hover"
              aria-label="Close task form"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {aiBatch && aiCtx ? (
          <>
            {aiBatchCloseConfirm && (
              <div role="alertdialog" aria-label="Discard AI drafts" className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-warning/10 px-5 py-2.5 sm:px-7">
                <p className="text-[13px] text-foreground">Close and discard these drafts? Nothing has been created yet.</p>
                <div className="flex gap-2">
                  <Button type="button" size="sm" variant="outline" autoFocus onClick={() => setAiBatchCloseConfirm(false)}>Keep editing</Button>
                  <Button type="button" size="sm" variant="destructive" onClick={onClose}>Discard</Button>
                </div>
              </div>
            )}
            <AiDraftReviewPanel
              workspaceId={resolvedWorkspaceId}
              ctx={aiCtx}
              batch={aiBatch}
              onBack={() => {
                setAiBatch(null);
                setAiBatchCloseConfirm(false);
              }}
              onCreated={(r) => {
                setAiBatchDone(true);
                onAiCreated?.(r);
                onCreated?.();
              }}
              onFinish={onClose}
            />
          </>
        ) : (
        <form
          noValidate
          onSubmit={handleSubmit}
          onKeyDown={(e) => {
            if (aiAvailable && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
              e.preventDefault();
              void runAiFill();
            }
          }}
          className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5 pb-0 sm:px-7"
        >
          {/* Unsaved Changes Confirmation */}
          {confirmDiscardOpen && (
            <div className="p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-amber-800 dark:text-amber-300">
                You have unsaved changes. Save as a draft or discard?
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    await handleSaveDraft();
                    setConfirmDiscardOpen(false);
                    onClose();
                  }}
                >
                  Save Draft & Close
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  onClick={() => {
                    setConfirmDiscardOpen(false);
                    onClose();
                  }}
                >
                  Discard
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setConfirmDiscardOpen(false)}
                >
                  Keep Editing
                </Button>
              </div>
            </div>
          )}

          {headerNote && !isEditMode && (
            <p className="rounded-xl border border-primary/30 bg-primary/5 p-3 text-xs text-foreground">{headerNote}</p>
          )}

          {/* Resume Draft Banner */}
          {availableDraft && (
            <div className="p-3 rounded-xl border border-primary/30 bg-primary/5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-foreground">
                Saved draft found: <strong>{availableDraft.title || 'Untitled Draft'}</strong>
              </span>
              <div className="flex items-center gap-1.5">
                <Button type="button" size="sm" variant="primary" onClick={handleResumeDraft}>
                  Resume Draft
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={handleDiscardDraft}>
                  Discard
                </Button>
              </div>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-destructive/10 border border-destructive/25 text-destructive text-xs flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
              {versionConflict && isEditMode && targetEditTaskId && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    const fresh = await tasksApi.getTask(targetEditTaskId).catch(() => null);
                    if (fresh) {
                      populateFromTask(fresh);
                      setError(null);
                      setVersionConflict(false);
                      setNotice('Reloaded latest task state from server.');
                    }
                  }}
                >
                  Reload Latest
                </Button>
              )}
            </div>
          )}

          {notice && (
            <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300 text-xs flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5" /> {notice}
              </span>
              <button type="button" onClick={() => setNotice(null)}>
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {warnings.map((w, idx) => (
            <div key={idx} className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-300 text-xs">
              {w}
            </div>
          ))}

          <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(280px,340px)] lg:gap-7">
            {/* Main column: what the task is */}
            <div className="min-w-0 space-y-5">
              {/* Title */}
              <div>
                <input
                  ref={titleRef}
                  type="text"
                  aria-label="Task title"
                  aria-invalid={Boolean(titleError)}
                  aria-describedby={titleError ? 'task-title-error' : undefined}
                  placeholder={aiAvailable ? 'Task title, or describe the work' : 'Task title'}
                  value={title}
                  maxLength={255}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    if (titleError) setTitleError(null);
                  }}
                  autoFocus
                  className="w-full border-0 bg-transparent p-0 text-2xl font-semibold tracking-tight text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-0"
                />
                {titleError && (
                  <p id="task-title-error" role="alert" className="mt-1.5 text-xs text-destructive">
                    {titleError}
                  </p>
                )}
                {aiAvailable && aiCtx && (
                  <div className="mt-3">
                    <ComposerAiBar
                      workspaceId={resolvedWorkspaceId}
                      busy={aiBusy}
                      error={aiError}
                      canFill={Boolean(instructionFromForm(title, description))}
                      voice={
                        aiCtx.features?.voice?.available === false
                          ? null
                          : { maxSeconds: aiCtx.limits.maxAudioSeconds, maxBytes: aiCtx.limits.maxAudioBytes }
                      }
                      voiceOpen={voiceOpen}
                      onToggleVoice={() => setVoiceOpen((v) => !v)}
                      onFill={() => void runAiFill()}
                      onTranscript={(text) => {
                        setVoiceOpen(false);
                        // Keep what was said in the form, so nothing is lost if the AI call fails
                        const spoken = [description.trim(), text.trim()].filter(Boolean).join('\n');
                        setDescription(spoken);
                        void runAiFill(instructionFromForm(title, spoken));
                      }}
                      note={aiNote}
                      onUndo={() => {
                        if (aiSnapshot) restoreAiSnapshot(aiSnapshot);
                        setAiSnapshot(null);
                        setAiNote(null);
                      }}
                      onDismissNote={() => setAiNote(null)}
                    />
                  </div>
                )}
              </div>

              {/* Description */}
              <div className="space-y-1.5">
                <FieldLabel icon={AlignLeft}>Description</FieldLabel>
                <textarea
                  rows={4}
                  aria-label="Description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Add details, acceptance criteria or context"
                  className="w-full resize-y rounded-xl border border-border bg-input p-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
                />
              </div>

              {/* Subtasks */}
              <section aria-labelledby="task-subtasks" className="space-y-2">
                <div className="flex items-center justify-between">
                  <span id="task-subtasks" className="text-xs font-medium text-muted-foreground">
                    Subtasks{subtasks.length > 0 ? ` · ${subtasks.length}` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSubtasks([...subtasks, { title: '', priority: 'MEDIUM' }])}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover"
                  >
                    <Plus className="h-3.5 w-3.5" strokeWidth={1.75} /> Add subtask
                  </button>
                </div>
                {subtasks.length > 0 && (
                  <ul className="divide-y divide-border-subtle overflow-hidden rounded-xl border border-border">
                    {subtasks.map((st, idx) => (
                      <li key={idx} className="flex flex-col gap-2 p-2 sm:flex-row sm:items-center">
                        <input
                          type="text"
                          aria-label={`Subtask ${idx + 1} title`}
                          placeholder="Subtask title"
                          value={st.title}
                          autoFocus={idx === subtasks.length - 1 && !st.title}
                          onChange={(e) => {
                            const next = [...subtasks];
                            next[idx] = { ...next[idx], title: e.target.value };
                            setSubtasks(next);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              if (st.title.trim()) setSubtasks([...subtasks, { title: '', priority: 'MEDIUM' }]);
                            }
                          }}
                          className="h-9 min-w-0 flex-1 rounded-lg border border-input-border bg-input px-3 text-[13px] focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring"
                        />
                        <div className="flex items-center gap-2">
                          <select
                            aria-label={`Subtask ${idx + 1} assignee`}
                            value={st.assigneeId || ''}
                            onChange={(e) => {
                              const next = [...subtasks];
                              next[idx] = { ...next[idx], assigneeId: e.target.value };
                              setSubtasks(next);
                            }}
                            className="h-9 min-w-0 flex-1 rounded-lg border border-input-border bg-input px-2.5 text-[13px] sm:w-44 sm:flex-none"
                          >
                            <option value="">Same as task</option>
                            {eligibleMembers.map((m: any) => (
                              <option key={m.userId} value={m.userId}>
                                {m.user?.displayName || m.userId}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            aria-label={`Remove subtask ${idx + 1}`}
                            onClick={() => setSubtasks(subtasks.filter((_, i) => i !== idx))}
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-surface-hover hover:text-destructive"
                          >
                            <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* Checklist */}
              <Disclosure
                icon={ListTodo}
                label="Checklist"
                count={checklists.reduce((n, c) => n + c.items.length, 0)}
                open={openBlocks.checklist}
                onToggle={() => toggleBlock('checklist')}
              >
                      <div className="space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold">Checklists ({checklists.length})</span>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setChecklists([
                                ...checklists,
                                {
                                  title: `Checklist ${checklists.length + 1}`,
                                  items: [
                                    {
                                      title: '',
                                      isRequired: true,
                                      approvalRequired: Boolean(eff?.checklistRequireApprovalItem),
                                      proofRequired: Boolean(eff?.checklistRequireProof),
                                      proofType: eff?.checklistRequireProof ? 'COMMENT' : undefined,
                                      proofTypes: eff?.checklistRequireProof ? ['COMMENT'] : [],
                                    },
                                  ],
                                },
                              ])
                            }
                          >
                            <Plus className="w-3.5 h-3.5" /> Add Checklist Group
                          </Button>
                        </div>
                        {checklists.map((cl, ci) => (
                          <div key={cl.id || ci} className="p-3 rounded-xl border border-border bg-card space-y-2.5">
                            <div className="flex items-center gap-2">
                              <GripVertical className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                              <input
                                type="text"
                                value={cl.title}
                                onChange={(e) => {
                                  const next = [...checklists];
                                  next[ci] = { ...next[ci], title: e.target.value };
                                  setChecklists(next);
                                }}
                                className="flex-1 h-7 px-2 rounded-lg border border-border bg-input font-semibold text-xs"
                              />
                              {ci > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const next = [...checklists];
                                    const [moved] = next.splice(ci, 1);
                                    next.splice(ci - 1, 0, moved);
                                    setChecklists(next);
                                  }}
                                  title="Move checklist up"
                                  className="p-1 text-muted-foreground hover:text-foreground"
                                >
                                  <ChevronUp className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {ci < checklists.length - 1 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const next = [...checklists];
                                    const [moved] = next.splice(ci, 1);
                                    next.splice(ci + 1, 0, moved);
                                    setChecklists(next);
                                  }}
                                  title="Move checklist down"
                                  className="p-1 text-muted-foreground hover:text-foreground"
                                >
                                  <ChevronDown className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setChecklists([
                                    ...checklists,
                                    {
                                      title: `${cl.title} (Copy)`,
                                      items: cl.items.map((it) => ({ ...it, id: undefined, isCompleted: false, approvalStatus: undefined })),
                                    },
                                  ]);
                                }}
                                title="Duplicate checklist"
                                className="p-1 text-muted-foreground hover:text-primary"
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setChecklists(checklists.filter((_, idx) => idx !== ci))}
                                title="Delete checklist"
                                className="p-1 text-muted-foreground hover:text-destructive"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            <div className="space-y-2 pl-2 border-l-2 border-border/60">
                              {cl.items.map((item, ii) => (
                                <div key={item.id || ii} className="p-2 rounded-lg border border-border/70 bg-background/60 space-y-1.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <input
                                      type="text"
                                      placeholder={`Item ${ii + 1}...`}
                                      value={item.title}
                                      onChange={(e) => {
                                        const next = [...checklists];
                                        const items = [...next[ci].items];
                                        items[ii] = { ...items[ii], title: e.target.value };
                                        next[ci] = { ...next[ci], items };
                                        setChecklists(next);
                                      }}
                                      className="flex-1 min-w-[160px] h-7 px-2 rounded-lg border border-border bg-input text-xs font-medium"
                                    />
                                    {item.approvalStatus === 'APPROVED' && (
                                      <Badge variant="warning" className="text-[9px]">Approved (material edit re-verifies)</Badge>
                                    )}
                                    <label className="flex items-center gap-1 text-[10px]">
                                      <input
                                        type="checkbox"
                                        checked={item.isRequired !== false}
                                        onChange={(e) => {
                                          const next = [...checklists];
                                          const items = [...next[ci].items];
                                          items[ii] = { ...items[ii], isRequired: e.target.checked };
                                          next[ci] = { ...next[ci], items };
                                          setChecklists(next);
                                        }}
                                      />
                                      Required
                                    </label>
                                    <label className="flex items-center gap-1 text-[10px]">
                                      <input
                                        type="checkbox"
                                        checked={Boolean(item.approvalRequired || settingsBundle?.mandatoryFloors?.checklistApprovalMandatory)}
                                        disabled={Boolean(settingsBundle?.mandatoryFloors?.checklistApprovalMandatory)}
                                        onChange={(e) => {
                                          const next = [...checklists];
                                          const items = [...next[ci].items];
                                          items[ii] = { ...items[ii], approvalRequired: e.target.checked };
                                          next[ci] = { ...next[ci], items };
                                          setChecklists(next);
                                        }}
                                      />
                                      Approval
                                    </label>
                                    <label className="flex items-center gap-1 text-[10px]">
                                      <input
                                        type="checkbox"
                                        checked={Boolean(item.proofRequired || settingsBundle?.mandatoryFloors?.checklistProofMandatory)}
                                        disabled={Boolean(settingsBundle?.mandatoryFloors?.checklistProofMandatory)}
                                        onChange={(e) => {
                                          const next = [...checklists];
                                          const items = [...next[ci].items];
                                          items[ii] = {
                                            ...items[ii],
                                            proofRequired: e.target.checked,
                                            proofType: e.target.checked ? items[ii].proofType || 'COMMENT' : undefined,
                                            proofTypes: e.target.checked
                                              ? items[ii].proofTypes?.length
                                                ? items[ii].proofTypes
                                                : ['COMMENT']
                                              : [],
                                          };
                                          next[ci] = { ...next[ci], items };
                                          setChecklists(next);
                                        }}
                                      />
                                      Proof
                                    </label>
                                    {ii > 0 && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const next = [...checklists];
                                          const items = [...next[ci].items];
                                          const [m] = items.splice(ii, 1);
                                          items.splice(ii - 1, 0, m);
                                          next[ci] = { ...next[ci], items };
                                          setChecklists(next);
                                        }}
                                        className="p-0.5 text-muted-foreground hover:text-foreground"
                                        title="Move up"
                                      >
                                        <ChevronUp className="w-3 h-3" />
                                      </button>
                                    )}
                                    {ii < cl.items.length - 1 && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const next = [...checklists];
                                          const items = [...next[ci].items];
                                          const [m] = items.splice(ii, 1);
                                          items.splice(ii + 1, 0, m);
                                          next[ci] = { ...next[ci], items };
                                          setChecklists(next);
                                        }}
                                        className="p-0.5 text-muted-foreground hover:text-foreground"
                                        title="Move down"
                                      >
                                        <ChevronDown className="w-3 h-3" />
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const next = [...checklists];
                                        const items = [...next[ci].items];
                                        items.splice(ii + 1, 0, {
                                          ...item,
                                          id: undefined,
                                          title: `${item.title} (Copy)`,
                                          isCompleted: false,
                                          approvalStatus: undefined,
                                        });
                                        next[ci] = { ...next[ci], items };
                                        setChecklists(next);
                                      }}
                                      className="p-0.5 text-muted-foreground hover:text-primary"
                                      title="Duplicate item"
                                    >
                                      <Copy className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const next = [...checklists];
                                        next[ci] = { ...next[ci], items: next[ci].items.filter((_, idx) => idx !== ii) };
                                        setChecklists(next);
                                      }}
                                      className="p-0.5 text-muted-foreground hover:text-destructive"
                                      title="Delete item"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  </div>

                                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-1.5">
                                    <input
                                      type="text"
                                      placeholder="Instructions / step note (optional)"
                                      value={item.instructions || ''}
                                      onChange={(e) => {
                                        const next = [...checklists];
                                        const items = [...next[ci].items];
                                        items[ii] = { ...items[ii], instructions: e.target.value };
                                        next[ci] = { ...next[ci], items };
                                        setChecklists(next);
                                      }}
                                      className="sm:col-span-5 h-6 px-2 rounded border border-border bg-input text-[11px]"
                                    />
                                    <select
                                      value={item.assignedUserId || ''}
                                      onChange={(e) => {
                                        const next = [...checklists];
                                        const items = [...next[ci].items];
                                        items[ii] = { ...items[ii], assignedUserId: e.target.value || undefined };
                                        next[ci] = { ...next[ci], items };
                                        setChecklists(next);
                                      }}
                                      className="sm:col-span-4 h-6 px-1.5 rounded border border-border bg-input text-[11px]"
                                    >
                                      <option value="">Any assignee</option>
                                      {eligibleMembers.map((m: any) => (
                                        <option key={m.userId} value={m.userId}>
                                          {m.user?.displayName || m.userId}
                                        </option>
                                      ))}
                                    </select>
                                    <input
                                      type="date"
                                      value={item.dueDate || ''}
                                      onChange={(e) => {
                                        const next = [...checklists];
                                        const items = [...next[ci].items];
                                        items[ii] = { ...items[ii], dueDate: e.target.value || undefined };
                                        next[ci] = { ...next[ci], items };
                                        setChecklists(next);
                                      }}
                                      className="sm:col-span-3 h-6 px-1.5 rounded border border-border bg-input text-[11px]"
                                    />
                                  </div>

                                  {(item.proofRequired || settingsBundle?.mandatoryFloors?.checklistProofMandatory) && (
                                    <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                      <span className="text-[10px] text-muted-foreground mr-1">Proofs:</span>
                                      {(['COMMENT', 'PHOTO', 'VIDEO', 'DOCUMENT', 'VOICE_NOTE', 'FILE'] as const).map((pt) => {
                                        const activeTypes = item.proofTypes?.length
                                          ? item.proofTypes
                                          : item.proofType
                                            ? [item.proofType]
                                            : [];
                                        const selected = activeTypes.includes(pt);
                                        return (
                                          <button
                                            key={pt}
                                            type="button"
                                            onClick={() => {
                                              const nextTypes = selected
                                                ? activeTypes.filter((x) => x !== pt)
                                                : [...activeTypes, pt];
                                              const next = [...checklists];
                                              const items = [...next[ci].items];
                                              items[ii] = {
                                                ...items[ii],
                                                proofTypes: nextTypes.length ? nextTypes : ['COMMENT'],
                                                proofType: nextTypes[0] || 'COMMENT',
                                              };
                                              next[ci] = { ...next[ci], items };
                                              setChecklists(next);
                                            }}
                                            className={`px-1.5 py-0.5 rounded text-[9px] border ${
                                              selected ? 'bg-primary text-primary-foreground border-primary' : 'bg-input border-border text-muted-foreground'
                                            }`}
                                          >
                                            {pt.replace('_', ' ')}
                                          </button>
                                        );
                                      })}
                                      <input
                                        type="text"
                                        placeholder="Proof prompt..."
                                        value={item.proofPrompt || ''}
                                        onChange={(e) => {
                                          const next = [...checklists];
                                          const items = [...next[ci].items];
                                          items[ii] = { ...items[ii], proofPrompt: e.target.value };
                                          next[ci] = { ...next[ci], items };
                                          setChecklists(next);
                                        }}
                                        className="flex-1 min-w-[120px] h-6 px-2 rounded border border-border bg-input text-[10px]"
                                      />
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                const next = [...checklists];
                                next[ci] = {
                                  ...next[ci],
                                  items: [...next[ci].items, { title: '', isRequired: true }],
                                };
                                setChecklists(next);
                              }}
                              className="text-[11px] text-primary hover:underline"
                            >
                              + Add Checklist Item
                            </button>
                          </div>
                        ))}
                      </div>
              </Disclosure>

              {/* Attachments */}
              <div className="space-y-2">
                <FieldLabel icon={Paperclip}>Attachments{attachments.length > 0 ? ` (${attachments.length})` : ''}</FieldLabel>
                <label className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-border px-4 py-3 text-sm text-muted-foreground transition-colors hover:border-primary hover:text-foreground focus-within:border-primary">
                  <Upload className="h-4 w-4" aria-hidden="true" />
                  Upload files, up to 25 MB each
                              <input
                                type="file"
                                multiple
                                className="sr-only"
                                onChange={(e) => {
                                  const picked = Array.from(e.target.files || []);
                                  e.target.value = '';
                                  if (picked.length === 0) return;
                                  const MAX_BYTES = 25 * 1024 * 1024;
                                  const tooBig = picked.filter((f) => f.size > MAX_BYTES);
                                  const files = picked.filter((f) => f.size <= MAX_BYTES);
                                  setAttachmentNotice(
                                    tooBig.length > 0
                                      ? `${tooBig.map((f) => f.name).join(', ')} ${tooBig.length === 1 ? 'is' : 'are'} over 25 MB and ${tooBig.length === 1 ? 'was' : 'were'} not added.`
                                      : null,
                                  );
                                  if (files.length === 0) return;
                                  setAttachments((prev) => [
                                    ...prev,
                                    ...files.map((f) => ({
                                      originalFileName: f.name,
                                      mimeType: f.type || 'application/octet-stream',
                                      sizeBytes: Math.max(1, f.size),
                                      _file: f,
                                    })),
                                  ]);
                                }}
                              />
                </label>
                          {attachments.length > 0 && (
                            <div className="space-y-1">
                              {attachments.map((att, idx) => (
                                <div key={att.id || `${att.originalFileName}-${idx}`} className="flex items-center justify-between px-2.5 py-1.5 rounded-lg border border-border bg-card">
                                  <span className="truncate">
                                    {att.originalFileName} ({Math.ceil(att.sizeBytes / 1024)} KB)
                                    {att._file
                                      ? uploadProgress[att.originalFileName] !== undefined
                                        ? ` • Uploading ${uploadProgress[att.originalFileName]}%`
                                        : ' • Uploads after the task is created'
                                      : ''}
                                  </span>
                                  <button
                                    type="button"
                                    aria-label={`Remove attachment ${att.originalFileName}`}
                                    onClick={() => setAttachments(attachments.filter((_, i) => i !== idx))}
                                    className="text-muted-foreground hover:text-destructive"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                {attachmentNotice && (
                  <p role="alert" className="text-xs text-destructive">
                    {attachmentNotice}
                  </p>
                )}
              </div>

            </div>
            {/* Side column: who, when, where and the rest of the properties */}
            <aside aria-label="Task properties" className="mt-5 min-w-0 space-y-5 lg:mt-0 lg:border-l lg:border-border lg:pl-6">
              {/* Assignee */}
              <div className="space-y-1.5">
                <FieldLabel icon={Users}>Assignee</FieldLabel>
                <button
                  type="button"
                  aria-expanded={openField === 'assignee'}
                  onClick={() => toggleField('assignee')}
                  className={SELECTOR}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Users className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className={assigneeSummary ? 'truncate font-medium' : 'text-muted-foreground'}>
                      {assigneeSummary || 'Select assignees'}
                    </span>
                  </span>
                  <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${openField === 'assignee' ? 'rotate-180' : ''}`} />
                </button>
                {openField === 'assignee' && (
              <div className="mt-1.5 rounded-xl border border-border bg-card p-3 space-y-2.5 shadow-lg">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <label className="text-xs font-medium text-foreground">
                      Assignees <span className="font-mono tabular-nums text-muted-foreground">{assigneeIds.length}</span>
                    </label>
                    {ctx?.assignmentPolicy && (
                      <span className="text-xs text-muted-foreground">
                        · {humanizePolicy(ctx.assignmentPolicy)}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    {user?.id && eligibleMembers.some((m: any) => m.userId === user.id) && (
                      <button
                        type="button"
                        onClick={() =>
                          setAssigneeIds((prev) => (prev.includes(user.id) ? prev : [...prev, user.id]))
                        }
                        className="px-2 py-0.5 rounded-md border border-border hover:bg-muted font-medium"
                      >
                        Assign to Me
                      </button>
                    )}
                    {eligibleMembers.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setAssigneeIds(eligibleMembers.map((m: any) => m.userId))}
                        className="px-2 py-0.5 rounded-md border border-border hover:bg-muted font-medium"
                      >
                        Select All Eligible
                      </button>
                    )}
                    {assigneeIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setAssigneeIds([])}
                        className="px-2 py-0.5 rounded-md border border-border hover:bg-muted text-muted-foreground"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                {eligibleMembers.length > 4 && (
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-2" />
                    <input
                      type="text"
                      value={assigneeSearch}
                      onChange={(e) => setAssigneeSearch(e.target.value)}
                      placeholder="Filter teammates by name, employee code, role..."
                      className="w-full h-7 pl-8 pr-2.5 rounded-lg border border-border bg-input text-[11px]"
                    />
                  </div>
                )}

                {filteredEligibleMembers.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-40 overflow-y-auto pr-1">
                    {filteredEligibleMembers.map((m: any) => {
                      const selected = assigneeIds.includes(m.userId);
                      const badgeInfo = WORKLOAD_BADGE_MAP[m.workloadLevel || 'FREE'] || WORKLOAD_BADGE_MAP.FREE;
                      return (
                        <button
                          key={m.userId}
                          type="button"
                          onClick={() => {
                            const next = selected
                              ? assigneeIds.filter((id) => id !== m.userId)
                              : [...assigneeIds, m.userId];
                            setAssigneeIds(next);
                            if (!next.includes(primaryAssigneeId)) {
                              setPrimaryAssigneeId(next[0] || '');
                            }
                          }}
                          className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-left transition-colors ${
                            selected
                              ? 'border-primary bg-primary/10'
                              : 'border-border bg-input/60 hover:bg-muted/50'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-foreground truncate">
                              {m.user?.displayName || m.user?.phoneNumber || m.userId}
                            </div>
                            <div className="text-[10px] text-muted-foreground truncate">
                              {m.designation || m.projectRole || m.employeeCode || m.user?.email || 'Member'}
                              {typeof m.activeTaskCount === 'number' ? ` • ${m.activeTaskCount} active` : ''}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {m.isOnLeave && (
                              <Badge variant="warning" className="text-[9px]">
                                On Leave
                              </Badge>
                            )}
                            <Badge variant={badgeInfo.variant} className="text-[9px]">
                              {badgeInfo.label}
                            </Badge>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="p-3 rounded-lg border border-dashed border-border bg-muted/20 text-xs space-y-2">
                    <p className="text-muted-foreground">
                      {projectId
                        ? ctx?.emptyAssigneesReason === 'RESTRICTED_BY_PROJECT_POLICY'
                          ? 'This project restricts assignment to project members or selected departments, and none match yet.'
                          : 'No eligible members are currently assigned to this project.'
                        : 'No active internal members matched in this workspace.'}
                    </p>
                    {projectId && capabilities?.canManageProjectMembers && (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setInlineAddMemberOpen(true)}
                        >
                          <UserPlus className="w-3.5 h-3.5" /> Add Members / Department to Project
                        </Button>
                      </div>
                    )}
                    {!isPersonalWorkspace && resolvedWorkspaceId && (
                      <button
                        type="button"
                        onClick={() => setInlineInvitePeopleOpen(true)}
                        className="text-[11px] text-primary hover:underline inline-flex items-center gap-1"
                      >
                        <UserPlus className="w-3 h-3" /> Invite new member or collaborator to workspace
                      </button>
                    )}
                  </div>
                )}

                {/* Quick inline Add Project Members link even when some members exist */}
                {filteredEligibleMembers.length > 0 && (
                  <div className="flex flex-wrap justify-end gap-3">
                    {!isPersonalWorkspace && resolvedWorkspaceId && (
                      <button
                        type="button"
                        onClick={() => setInlineInvitePeopleOpen(true)}
                        className="text-[11px] text-primary hover:underline inline-flex items-center gap-1"
                      >
                        <UserPlus className="w-3 h-3" /> Add Person
                      </button>
                    )}
                    {projectId && capabilities?.canManageProjectMembers && (
                      <button
                        type="button"
                        onClick={() => setInlineAddMemberOpen(true)}
                        className="text-[11px] text-primary hover:underline inline-flex items-center gap-1"
                      >
                        <UserPlus className="w-3 h-3" /> Add workspace teammate or department to project
                      </button>
                    )}
                  </div>
                )}

                {/* Multi-assignee mode toggle */}
                {effectiveAssigneeTotal > 1 && (
                  <div className="pt-2 border-t border-border/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5">
                      <CopyCheck className="w-3.5 h-3.5 text-primary" />
                      <span className="font-semibold">Multi-Assignee Mode:</span>
                      <div className="inline-flex rounded-lg border border-border overflow-hidden">
                        <button
                          type="button"
                          onClick={() => setAssignmentMode('COLLABORATIVE')}
                          className={`px-2 py-0.5 text-[11px] ${
                            assignmentMode === 'COLLABORATIVE' ? 'bg-primary text-primary-foreground font-semibold' : 'bg-card'
                          }`}
                        >
                          1 Shared Task
                        </button>
                        <button
                          type="button"
                          onClick={() => setAssignmentMode('INDIVIDUAL')}
                          className={`px-2 py-0.5 text-[11px] ${
                            assignmentMode === 'INDIVIDUAL' ? 'bg-primary text-primary-foreground font-semibold' : 'bg-card'
                          }`}
                        >
                          Individual Tasks ({effectiveAssigneeTotal})
                        </button>
                      </div>
                    </div>

                    {assignmentMode === 'COLLABORATIVE' && assigneeIds.length > 1 && (
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] text-muted-foreground">Lead Owner:</span>
                        <select
                          value={primaryAssigneeId}
                          onChange={(e) => setPrimaryAssigneeId(e.target.value)}
                          className="h-7 px-2 rounded-lg border border-border bg-input text-[11px]"
                        >
                          <option value="">Auto (First Assignee)</option>
                          {eligibleMembers
                            .filter((m: any) => assigneeIds.includes(m.userId))
                            .map((m: any) => (
                              <option key={m.userId} value={m.userId}>
                                {m.user?.displayName || m.userId}
                              </option>
                            ))}
                        </select>
                      </div>
                    )}
                  </div>
                )}
              </div>
                )}
              </div>

              {/* Workload Overload Alert & Smart Alternatives */}
              {workloadEval?.hasOverloadRisk && (
                <div className="p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 text-xs space-y-2">
                  <div className="flex items-center gap-2 font-bold text-amber-700 dark:text-amber-300">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>
                      Workload Overload ({workloadEval.actionPolicy}):{' '}
                      {workloadEval.overloadedTargets
                        ?.map((t: any) => `${t.displayName} (${t.projectedLoad})`)
                        .join(', ')}
                    </span>
                  </div>
                  {workloadEval.requiresConfirmation && (
                    <label className="flex items-center gap-2 cursor-pointer text-[11px]">
                      <input
                        type="checkbox"
                        checked={confirmOverload}
                        onChange={(e) => setConfirmOverload(e.target.checked)}
                      />
                      <span>Confirm overriding overload policy for selected assignee(s)</span>
                    </label>
                  )}
                  {workloadEval.suggestedAlternatives?.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] text-muted-foreground">Balanced alternatives:</span>
                      {workloadEval.suggestedAlternatives.slice(0, 3).map((alt: any) => (
                        <button
                          key={alt.userId}
                          type="button"
                          onClick={() => setAssigneeIds([alt.userId])}
                          className="px-2 py-0.5 rounded-full bg-card border border-border text-[10px] font-semibold hover:border-primary"
                        >
                          {alt.displayName} ({alt.workloadTier})
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Project */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <FieldLabel icon={FolderKanban}>Project</FieldLabel>
                  {capabilities?.canCreateProject !== false && resolvedWorkspaceId && (
                    <button
                      type="button"
                      onClick={() => setInlineProjectModalOpen(true)}
                      className="text-[11px] font-semibold text-primary hover:underline inline-flex items-center gap-1"
                    >
                      <FolderPlus className="w-3.5 h-3.5" /> New project
                    </button>
                  )}
                </div>
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setOpenField(null);
                      setProjectPickerOpen((v) => !v);
                    }}
                    aria-expanded={projectPickerOpen}
                    className={SELECTOR}
                  >
                    <span className="flex min-w-0 items-center gap-2.5 truncate">
                      <FolderKanban className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      {selectedProject ? (
                        <>
                          {selectedProject.icon && <span>{selectedProject.icon}</span>}
                          <span className="font-mono text-[11px] text-muted-foreground">
                            {selectedProject.identifierPrefix}
                          </span>
                          <span className="font-medium truncate">{selectedProject.name}</span>
                        </>
                      ) : (
                        <span className="text-muted-foreground">Select project (optional)</span>
                      )}
                    </span>
                    {loadingContext && !selectedProject ? (
                      <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading projects" />
                    ) : projectPickerOpen ? (
                      <ChevronUp className="w-4 h-4 text-muted-foreground" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-muted-foreground" />
                    )}
                  </button>

                  {projectPickerOpen && (
                    <div className="mt-1.5 p-2.5 rounded-xl border border-border bg-card shadow-lg space-y-2 z-20">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-2.5" />
                        <input
                          type="text"
                          value={projectSearch}
                          onChange={(e) => setProjectSearch(e.target.value)}
                          placeholder="Search accessible projects by name or key..."
                          className="w-full h-8 pl-8 pr-3 rounded-lg border border-border bg-input text-xs"
                        />
                      </div>

                      <div className="max-h-48 overflow-y-auto space-y-2 text-xs">
                        <button
                          type="button"
                          onClick={() => {
                            setProjectId('');
                            setTaskGroupId('');
                            setMilestoneId('');
                            setProjectPickerOpen(false);
                          }}
                          className={`w-full text-left px-2.5 py-1.5 rounded-lg border ${
                            !projectId ? 'border-primary bg-primary/10 font-semibold' : 'border-transparent hover:bg-muted'
                          }`}
                        >
                          No project (personal inbox)
                        </button>

                        {(
                          [
                            { label: 'Recent & Bookmarked', items: ctx?.groupedProjects?.recent || [] },
                            { label: 'My Projects', items: ctx?.groupedProjects?.myProjects || [] },
                            { label: 'Active Workspace Projects', items: ctx?.groupedProjects?.active || [] },
                            { label: 'Other Accessible Projects', items: ctx?.groupedProjects?.otherAccessible || [] },
                          ] as const
                        ).map((bucket) => {
                          const items = filterProjectBucket(bucket.items);
                          if (items.length === 0) return null;
                          return (
                            <div key={bucket.label} className="space-y-1">
                              <div className="px-2 text-xs font-medium text-muted-foreground">
                                {bucket.label}
                              </div>
                              {items.map((p: any) => (
                                <button
                                  key={p.id}
                                  type="button"
                                  onClick={() => {
                                    setProjectId(p.id);
                                    setTaskGroupId('');
                                    setMilestoneId('');
                                    setProjectPickerOpen(false);
                                  }}
                                  className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg border ${
                                    projectId === p.id
                                      ? 'border-primary bg-primary/10 font-semibold'
                                      : 'border-transparent hover:bg-muted'
                                  }`}
                                >
                                  <span className="flex items-center gap-2 truncate">
                                    {p.icon && <span>{p.icon}</span>}
                                    <span className="font-mono text-[10px] text-muted-foreground">{p.identifierPrefix}</span>
                                    <span className="truncate">{p.name}</span>
                                  </span>
                                  <Badge variant="outline" className="text-[9px] shrink-0">
                                    {p.status}
                                  </Badge>
                                </button>
                              ))}
                            </div>
                          );
                        })}

                        {(ctx?.projects?.length || 0) === 0 && (
                          <div className="p-2.5 text-center text-muted-foreground text-[11px]">
                            No accessible projects found in this workspace yet.
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Compact fields */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1">
                <FieldButton
                  icon={Calendar}
                  label="Due date"
                  value={dueDate ? `${formatDay(dueDate)}${isAllDay ? ', all day' : shownDueTime ? `, ${timeLabel(shownDueTime)}` : ''}` : ''}
                  empty="No due date"
                  open={openField === 'due'}
                  onClick={() => toggleField('due')}
                />
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <FieldLabel icon={Flag}>Priority</FieldLabel>
                    {selectedProject?.priority && selectedProject.priority !== priority && (
                      <button
                        type="button"
                        onClick={() => setPriority(selectedProject.priority)}
                        className="text-[10px] text-primary hover:underline flex items-center gap-1"
                      >
                        <Sparkles className="w-3 h-3" /> Match project priority ({selectedProject.priority})
                      </button>
                    )}
                  </div>
                  <div className="relative">
                  <select
                    aria-label="Priority"
                    value={priority}
                    onChange={(e) => setPriority(e.target.value)}
                    className={`${SELECTOR} appearance-none pr-10 font-medium`}
                  >
                    {PRIORITY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-3.5 top-3.5 h-4 w-4 text-muted-foreground" aria-hidden="true" />
                  </div>
                </div>
                {openField === 'due' && (
                  <Panel>
                  <div className="flex flex-wrap gap-1.5">
                    {(() => {
                      const presets = getSchedulingPresetDates(ctx?.workspaceTimezone || 'UTC');
                      return (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setDueDate('');
                              setDueTime('');
                            }}
                            className={`px-2 py-0.5 rounded-md border text-[11px] ${
                              !dueDate ? 'bg-primary text-primary-foreground border-primary' : 'bg-card border-border hover:bg-muted'
                            }`}
                          >
                            No Due Date
                          </button>
                          <button
                            type="button"
                            onClick={() => setDueDate(presets.today)}
                            className={`px-2 py-0.5 rounded-md border text-[11px] ${
                              dueDate === presets.today ? 'bg-primary text-primary-foreground border-primary' : 'bg-card border-border hover:bg-muted'
                            }`}
                          >
                            Today
                          </button>
                          <button
                            type="button"
                            onClick={() => setDueDate(presets.tomorrow)}
                            className={`px-2 py-0.5 rounded-md border text-[11px] ${
                              dueDate === presets.tomorrow ? 'bg-primary text-primary-foreground border-primary' : 'bg-card border-border hover:bg-muted'
                            }`}
                          >
                            Tomorrow
                          </button>
                          <button
                            type="button"
                            onClick={() => setDueDate(presets.thisWeekEnd)}
                            className={`px-2 py-0.5 rounded-md border text-[11px] ${
                              dueDate === presets.thisWeekEnd ? 'bg-primary text-primary-foreground border-primary' : 'bg-card border-border hover:bg-muted'
                            }`}
                          >
                            This Week
                          </button>
                          <button
                            type="button"
                            onClick={() => setDueDate(presets.nextWeekStart)}
                            className={`px-2 py-0.5 rounded-md border text-[11px] ${
                              dueDate === presets.nextWeekStart ? 'bg-primary text-primary-foreground border-primary' : 'bg-card border-border hover:bg-muted'
                            }`}
                          >
                            Next Week
                          </button>
                        </>
                      );
                    })()}
                  </div>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-foreground mb-1">Due Date</label>
                    <input
                      type="date"
                      value={dueDate}
                      onChange={(e) => {
                        setDueDate(e.target.value);
                        if (!e.target.value) setDueTime('');
                      }}
                      className="w-full h-9 px-2 text-xs bg-input text-foreground border border-border rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-foreground mb-1">
                      Due Time
                    </label>
                    <input
                      type="time"
                      disabled={isAllDay || !dueDate}
                      value={isAllDay || !dueDate ? '' : shownDueTime}
                      onChange={(e) => setDueTime(e.target.value)}
                      className="w-full h-9 px-2 text-xs bg-input text-foreground border border-border rounded-xl disabled:opacity-50"
                    />
                  </div>
                    </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer text-foreground">
                    <input
                      type="checkbox"
                      checked={isAllDay}
                      onChange={(e) => {
                        setIsAllDay(e.target.checked);
                        if (e.target.checked) {
                          setStartTime('');
                          setDueTime('');
                        }
                      }}
                    />
                    <span>All-day task</span>
                  </label>

                  {dueDate && !isAllDay && defaultDueTime && (
                    <div className="flex items-center gap-1.5">
                      <Clock className="w-3 h-3 text-primary" aria-hidden="true" />
                      {dueTime && (isEditMode || dueTime !== defaultDueTime) ? (
                        <button
                          type="button"
                          onClick={() => setDueTime(isEditMode ? defaultDueTime : '')}
                          disabled={dueTime === defaultDueTime}
                          className="font-semibold text-primary hover:underline disabled:text-muted-foreground disabled:no-underline"
                        >
                          {dueTime === defaultDueTime ? `Default time (${timeLabel(defaultDueTime)})` : `Use default time (${timeLabel(defaultDueTime)})`}
                        </button>
                      ) : (
                        <span>
                          Due at <strong>{timeLabel(defaultDueTime)}</strong>, {defaultDueSource} ({ctx?.workspaceTimezone || 'UTC'})
                        </span>
                      )}
                    </div>
                  )}
                </div>
                  </Panel>
                )}
                <FieldButton
                  icon={Tag}
                  label="Tags"
                  value={tagSummary}
                  empty="Add tags"
                  open={openField === 'tags'}
                  onClick={() => toggleField('tags')}
                />
                <FieldButton
                  icon={Bell}
                  label="Reminders"
                  value={
                    remindersDisabled
                      ? 'Off'
                      : reminderIntervals.length + specificReminderTimes.length > 0
                        ? `${reminderIntervals.length + specificReminderTimes.length} set`
                        : ''
                  }
                  empty="No reminders"
                  open={openField === 'reminders'}
                  onClick={() => toggleField('reminders')}
                />
                {openField === 'tags' && (
                  <Panel>
                        {/* Labels & Inline Tags */}
                        <div className="p-2.5 rounded-xl border border-border bg-card space-y-2">
                          <span className="font-semibold flex items-center gap-1.5">
                            <Tag className="w-3.5 h-3.5 text-primary" /> Labels & Tags
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {labels.map((lbl) => {
                              const active = labelIds.includes(lbl.id);
                              return (
                                <button
                                  key={lbl.id}
                                  type="button"
                                  onClick={() =>
                                    setLabelIds(active ? labelIds.filter((x) => x !== lbl.id) : [...labelIds, lbl.id])
                                  }
                                  className={`px-2 py-0.5 rounded-full text-[11px] border ${
                                    active ? 'bg-primary text-primary-foreground border-primary' : 'bg-input border-border'
                                  }`}
                                >
                                  {lbl.name}
                                </button>
                              );
                            })}
                            {inlineTags.map((tag, idx) => (
                              <span key={idx} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-primary/40 bg-primary/10 text-[11px]">
                                #{tag.name}
                                <button type="button" onClick={() => setInlineTags(inlineTags.filter((_, i) => i !== idx))}>
                                  <X className="w-3 h-3" />
                                </button>
                              </span>
                            ))}
                          </div>
                          <div className="flex gap-1.5">
                            <input
                              type="text"
                              value={newTagName}
                              onChange={(e) => setNewTagName(e.target.value)}
                              placeholder="Add new tag..."
                              className="flex-1 h-7 px-2.5 rounded-lg border border-border bg-input text-xs"
                            />
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                const trimmed = newTagName.trim();
                                if (trimmed && !inlineTags.some((t) => t.name.toLowerCase() === trimmed.toLowerCase())) {
                                  setInlineTags([...inlineTags, { name: trimmed, color: '#4f46e5' }]);
                                  setNewTagName('');
                                }
                              }}
                            >
                              Add Tag
                            </Button>
                          </div>
                        </div>
                  </Panel>
                )}
                {openField === 'reminders' && (
                  <Panel>
                        {eff && (
                          <div className="p-3 rounded-xl border border-border bg-card space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold flex items-center gap-1.5">
                                <Bell className="w-3.5 h-3.5 text-primary" /> WhatsApp &amp; In-App Reminders
                              </span>
                              <Badge variant="outline" className="text-[10px]">
                                {remindersDisabled
                                  ? 'Disabled'
                                  : `${reminderIntervals.length + specificReminderTimes.length} / ${eff.maxRemindersPerTask}`}
                              </Badge>
                            </div>

                            {eff.maxRemindersPerTask === 0 ? (
                              <p className="text-[11px] text-muted-foreground">
                                Reminders are disabled by workspace policy (limit: 0).
                              </p>
                            ) : (
                              <>
                                {/* Channels */}
                                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                                  <span className="text-muted-foreground font-medium">Channels:</span>
                                  {(['WHATSAPP', 'IN_APP'] as const).map((ch) => {
                                    const active = reminderChannels.includes(ch);
                                    return (
                                      <button
                                        key={ch}
                                        type="button"
                                        disabled={remindersDisabled || !eff.allowCreatorReminderOverride}
                                        onClick={() => {
                                          setUseSmartReminderDefaults(false);
                                          setReminderChannels((prev) =>
                                            prev.includes(ch)
                                              ? prev.length > 1
                                                ? prev.filter((x) => x !== ch)
                                                : prev
                                              : [...prev, ch],
                                          );
                                        }}
                                        className={`px-2 py-0.5 rounded-md border ${
                                          active
                                            ? 'bg-primary/10 text-primary border-primary/40 font-medium'
                                            : 'bg-input border-border text-muted-foreground'
                                        }`}
                                      >
                                        {ch === 'WHATSAPP' ? 'WhatsApp' : 'In-App'}
                                      </button>
                                    );
                                  })}
                                </div>

                                {/* Preset Offsets & Disable */}
                                <div className="flex flex-wrap gap-1.5">
                                  {(settingsBundle?.reminderIntervalsCatalog || [
                                    { key: 'AT_DUE', label: 'At due time', minutes: 0 },
                                    { key: '15M', label: '15m before', minutes: 15 },
                                    { key: '30M', label: '30m before', minutes: 30 },
                                    { key: '1H', label: '1h before', minutes: 60 },
                                    { key: '3H', label: '3h before', minutes: 180 },
                                    { key: '1D', label: '1d before', minutes: 1440 },
                                    { key: '2D', label: '2d before', minutes: 2880 },
                                    { key: '1W', label: '1w before', minutes: 10080 },
                                  ]).map((item) => {
                                    const active = !remindersDisabled && reminderIntervals.includes(item.minutes);
                                    return (
                                      <button
                                        key={item.key}
                                        type="button"
                                        disabled={!eff.allowCreatorReminderOverride}
                                        onClick={() => toggleReminderInterval(item.minutes)}
                                        className={`px-2 py-1 rounded-lg border text-[11px] ${
                                          active ? 'bg-primary text-primary-foreground border-primary' : 'bg-input border-border'
                                        }`}
                                      >
                                        {item.label}
                                      </button>
                                    );
                                  })}
                                  {eff.allowCreatorReminderOverride && (
                                    <button
                                      type="button"
                                      onClick={() => setRemindersDisabled((v) => !v)}
                                      className={`px-2 py-1 rounded-lg border text-[11px] ${
                                        remindersDisabled ? 'bg-destructive/10 text-destructive border-destructive/30' : 'bg-input border-border'
                                      }`}
                                    >
                                      {remindersDisabled ? 'Reminders Off' : 'Disable'}
                                    </button>
                                  )}
                                </div>

                                {/* Custom Offset & Specific Date/Time Reminder */}
                                {eff.allowCreatorReminderOverride && !remindersDisabled ? (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                                    <div className="flex items-center gap-1.5">
                                      <input
                                        type="number"
                                        min={1}
                                        max={43200}
                                        aria-label="Custom reminder offset amount"
                                        value={customReminderValue}
                                        onChange={(e) => setCustomReminderValue(e.target.value)}
                                        className="h-8 w-16 px-2 rounded-lg border border-border bg-input text-xs"
                                      />
                                      <select
                                        aria-label="Custom reminder offset unit"
                                        value={customReminderUnit}
                                        onChange={(e) => setCustomReminderUnit(e.target.value as any)}
                                        className="h-8 px-2 rounded-lg border border-border bg-input text-xs"
                                      >
                                        <option value="MINUTES">min before</option>
                                        <option value="HOURS">hr before</option>
                                        <option value="DAYS">days before</option>
                                      </select>
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="secondary"
                                        onClick={() => {
                                          const n = Math.max(1, Number(customReminderValue) || 0);
                                          const mult =
                                            customReminderUnit === 'DAYS'
                                              ? 1440
                                              : customReminderUnit === 'HOURS'
                                                ? 60
                                                : 1;
                                          const mins = Math.min(43200, n * mult);
                                          if (!reminderIntervals.includes(mins)) {
                                            toggleReminderInterval(mins);
                                          }
                                        }}
                                      >
                                        + Custom
                                      </Button>
                                    </div>

                                    <div className="flex items-center gap-1.5">
                                      <input
                                        type="datetime-local"
                                        aria-label="Specific reminder timestamp"
                                        value={newSpecificReminderTime}
                                        onChange={(e) => setNewSpecificReminderTime(e.target.value)}
                                        className="h-8 flex-1 px-2 rounded-lg border border-border bg-input text-xs"
                                      />
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="secondary"
                                        disabled={!newSpecificReminderTime}
                                        onClick={() => {
                                          const iso = new Date(newSpecificReminderTime).toISOString();
                                          const maxAllowed = eff?.maxRemindersPerTask ?? 3;
                                          if (
                                            !specificReminderTimes.includes(iso) &&
                                            reminderIntervals.length + specificReminderTimes.length < maxAllowed
                                          ) {
                                            setUseSmartReminderDefaults(false);
                                            setSpecificReminderTimes((prev) => [...prev, iso]);
                                            setNewSpecificReminderTime('');
                                          }
                                        }}
                                      >
                                        + Exact Time
                                      </Button>
                                    </div>
                                  </div>
                                ) : null}

                                {specificReminderTimes.length > 0 && !remindersDisabled ? (
                                  <div className="flex flex-wrap gap-1.5">
                                    {specificReminderTimes.map((ts, idx) => (
                                      <span
                                        key={ts}
                                        className="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 text-[11px]"
                                      >
                                        At {new Date(ts).toLocaleString()}
                                        <button
                                          type="button"
                                          aria-label="Remove specific reminder time"
                                          onClick={() =>
                                            setSpecificReminderTimes((prev) => prev.filter((_, i) => i !== idx))
                                          }
                                        >
                                          <X className="w-3 h-3" />
                                        </button>
                                      </span>
                                    ))}
                                  </div>
                                ) : null}

                                <p className="text-[10px] text-muted-foreground">
                                  Delivered on schedule via {reminderChannels.join(', ')} to responsible task assignee(s) in {ctx?.workspaceTimezone || 'UTC'}.
                                </p>
                              </>
                            )}
                          </div>
                        )}
                    {!eff && <p className="text-xs text-muted-foreground">Reminder settings are loading.</p>}
                  </Panel>
                )}
                <FieldButton
                  icon={Repeat}
                  label="Repeat"
                  value={recurrenceEnabled ? REPEAT_LABELS[recurrenceType] : ''}
                  empty="Does not repeat"
                  open={openField === 'repeat'}
                  onClick={() => toggleField('repeat')}
                />
                <div className="space-y-1.5">
                  <FieldLabel icon={CheckCircle2}>Until done</FieldLabel>
                  <label className={`${SELECTOR} cursor-pointer`}>
                    <span className={untilDone ? 'font-medium' : 'text-muted-foreground'}>Carry forward daily until done</span>
                    <Toggle checked={untilDone} onChange={setUntilDone} label="Until done" />
                  </label>
                </div>
                {openField === 'repeat' && (
                  <Panel>
                        {/* Recurrence Rule Builder */}
                        <div className="p-3 rounded-xl border border-border bg-card space-y-2.5">
                          <label className="flex items-center gap-2 font-semibold cursor-pointer">
                            <input
                              type="checkbox"
                              checked={recurrenceEnabled}
                              onChange={(e) => setRecurrenceEnabled(e.target.checked)}
                            />
                            <Repeat className="w-3.5 h-3.5 text-primary" /> Enable Recurring Schedule
                          </label>
                          {recurrenceEnabled && (
                            <div className="space-y-2.5 pt-1">
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                <select
                                  aria-label="Recurrence frequency pattern"
                                  value={recurrenceType}
                                  onChange={(e) => setRecurrenceType(e.target.value as any)}
                                  className="h-8 px-2 rounded-lg border border-border bg-input text-xs"
                                >
                                  <option value="DAILY">Daily</option>
                                  <option value="WEEKDAYS">Weekdays (Mon–Fri)</option>
                                  <option value="WEEKLY">Weekly</option>
                                  <option value="MONTHLY">Monthly</option>
                                  <option value="YEARLY">Yearly</option>
                                  <option value="CUSTOM">Custom Interval</option>
                                </select>

                                <div className="flex items-center gap-1">
                                  <input
                                    type="number"
                                    aria-label="Repeat every N intervals"
                                    min={1}
                                    max={365}
                                    value={recurrenceFrequency}
                                    onChange={(e) => setRecurrenceFrequency(Number(e.target.value) || 1)}
                                    className="h-8 w-full px-2 rounded-lg border border-border bg-input text-xs"
                                    placeholder="Every N"
                                  />
                                  {recurrenceType === 'CUSTOM' ? (
                                    <select
                                      aria-label="Custom recurrence unit"
                                      value={recurrenceCustomUnit}
                                      onChange={(e) => setRecurrenceCustomUnit(e.target.value as any)}
                                      className="h-8 px-1.5 rounded-lg border border-border bg-input text-xs"
                                    >
                                      <option value="DAY">Days</option>
                                      <option value="WEEK">Weeks</option>
                                      <option value="MONTH">Months</option>
                                    </select>
                                  ) : null}
                                </div>

                                <select
                                  aria-label="Recurrence schedule behavior"
                                  value={recurrenceBehavior}
                                  onChange={(e) => setRecurrenceBehavior(e.target.value as any)}
                                  className="h-8 px-2 rounded-lg border border-border bg-input text-xs"
                                >
                                  <option value="SCHEDULE_BASED">On Schedule</option>
                                  <option value="COMPLETION_BASED">After Completion</option>
                                </select>

                                <select
                                  aria-label="Recurrence end condition"
                                  value={recurrenceEndMode}
                                  onChange={(e) => setRecurrenceEndMode(e.target.value as any)}
                                  className="h-8 px-2 rounded-lg border border-border bg-input text-xs"
                                >
                                  <option value="NEVER">No End</option>
                                  <option value="COUNT">After N Runs</option>
                                  <option value="UNTIL_DATE">Until Date</option>
                                </select>
                              </div>

                              {/* Weekly Weekday Selector */}
                              {recurrenceType === 'WEEKLY' ? (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-[11px] text-muted-foreground mr-1">On days:</span>
                                  {WEEKDAY_NAMES_SHORT.map((dayName, idx) => {
                                    const selected = recurrenceDaysOfWeek.includes(idx);
                                    return (
                                      <button
                                        key={dayName}
                                        type="button"
                                        onClick={() =>
                                          setRecurrenceDaysOfWeek((prev) =>
                                            prev.includes(idx)
                                              ? prev.length > 1
                                                ? prev.filter((d) => d !== idx)
                                                : prev
                                              : [...prev, idx].sort((a, b) => a - b),
                                          )
                                        }
                                        className={`px-2 py-0.5 rounded-md border text-[11px] ${
                                          selected
                                            ? 'bg-primary text-primary-foreground border-primary'
                                            : 'bg-input border-border text-muted-foreground'
                                        }`}
                                      >
                                        {dayName}
                                      </button>
                                    );
                                  })}
                                </div>
                              ) : null}

                              {/* Monthly Day & Month-End Policy */}
                              {recurrenceType === 'MONTHLY' ? (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                  <div>
                                    <label className="block text-[11px] text-muted-foreground mb-1">
                                      Day of Month (1–31)
                                    </label>
                                    <input
                                      type="number"
                                      min={1}
                                      max={31}
                                      value={recurrenceDayOfMonth}
                                      onChange={(e) =>
                                        setRecurrenceDayOfMonth(Math.min(31, Math.max(1, Number(e.target.value) || 1)))
                                      }
                                      className="h-8 w-full px-2 rounded-lg border border-border bg-input text-xs"
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-[11px] text-muted-foreground mb-1">
                                      Short Month Behavior
                                    </label>
                                    <select
                                      value={recurrenceMonthDayPolicy}
                                      onChange={(e) => setRecurrenceMonthDayPolicy(e.target.value as any)}
                                      className="h-8 w-full px-2 rounded-lg border border-border bg-input text-xs"
                                    >
                                      <option value="CLAMP">Clamp to last day of month (e.g. 28/30)</option>
                                      <option value="LAST_DAY">Always run on last day of month</option>
                                      <option value="SKIP">Skip months without that day</option>
                                    </select>
                                  </div>
                                </div>
                              ) : null}

                              {/* Starts At / Ends At / Max Occurrences / Skip Missed */}
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                <div>
                                  <label className="block text-[11px] text-muted-foreground mb-1">
                                    Series Starts On
                                  </label>
                                  <input
                                    type="date"
                                    value={recurrenceStartsAt}
                                    onChange={(e) => setRecurrenceStartsAt(e.target.value)}
                                    className="h-8 w-full px-2 rounded-lg border border-border bg-input text-xs"
                                  />
                                </div>
                                {recurrenceEndMode === 'COUNT' && (
                                  <div>
                                    <label className="block text-[11px] text-muted-foreground mb-1">
                                      Max Runs
                                    </label>
                                    <input
                                      type="number"
                                      min={1}
                                      max={500}
                                      value={recurrenceMaxOccurrences}
                                      onChange={(e) => setRecurrenceMaxOccurrences(Number(e.target.value) || 1)}
                                      className="h-8 w-full px-2 rounded-lg border border-border bg-input text-xs"
                                    />
                                  </div>
                                )}
                                {recurrenceEndMode === 'UNTIL_DATE' && (
                                  <div>
                                    <label className="block text-[11px] text-muted-foreground mb-1">
                                      Ends On
                                    </label>
                                    <input
                                      type="date"
                                      value={recurrenceEndsAt}
                                      onChange={(e) => setRecurrenceEndsAt(e.target.value)}
                                      className="h-8 w-full px-2 rounded-lg border border-border bg-input text-xs"
                                    />
                                  </div>
                                )}
                                <label className="flex items-center gap-2 text-[11px] cursor-pointer pt-4">
                                  <input
                                    type="checkbox"
                                    checked={recurrenceSkipMissed}
                                    onChange={(e) => setRecurrenceSkipMissed(e.target.checked)}
                                  />
                                  <span>Skip missed offline runs</span>
                                </label>
                              </div>

                              {isEditMode && loadedEditTask?.isRecurrenceOccurrence && (
                                <select
                                  aria-label="Recurring edit scope"
                                  value={editScope}
                                  onChange={(e) => setEditScope(e.target.value as any)}
                                  className="w-full h-8 px-2 rounded-lg border border-border bg-input text-xs"
                                >
                                  <option value="THIS_ONLY">Apply edits to this occurrence only</option>
                                  <option value="THIS_AND_FOLLOWING">Apply to this &amp; future occurrences</option>
                                  <option value="ENTIRE_SERIES">Apply to entire recurring series</option>
                                </select>
                              )}

                              <p className="rounded-lg bg-muted/40 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                                Summary:{' '}
                                <strong className="text-foreground">
                                  {formatRecurrenceSummary({
                                    recurrenceType,
                                    frequency: recurrenceFrequency,
                                    customUnit: recurrenceCustomUnit,
                                    daysOfWeek: recurrenceDaysOfWeek,
                                    dayOfMonth: recurrenceDayOfMonth,
                                    monthDayPolicy: recurrenceMonthDayPolicy,
                                    behavior: recurrenceBehavior,
                                    endMode: recurrenceEndMode,
                                    endsAt: recurrenceEndsAt,
                                    maxOccurrences: recurrenceMaxOccurrences,
                                    skipMissedOccurrences: recurrenceSkipMissed,
                                  })}
                                </strong>
                              </p>
                            </div>
                          )}
                        </div>
                  </Panel>
                )}
              </div>

              {dueDateAfterProjectWarning && (
                <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-800 dark:text-amber-300 flex items-center gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Task due date ({dueDate}) is later than the parent project deadline ({selectedProject?.dueDate?.slice(0, 10)}).
                  </span>
                </div>
              )}

              <TaskFormFields
                fields={formFields?.fields || []}
                values={customFieldValues}
                errors={fieldErrors}
                members={formFields?.members || []}
                timezone={formFields?.timezone || ctx?.workspaceTimezone || 'UTC'}
                loading={fieldsLoading}
                failed={fieldsFailed}
                onRetry={() => setFieldsAttempt((n) => n + 1)}
                disabled={submitting}
                onChange={(id, value) => {
                  touchedFields.current.add(id);
                  setCustomFieldValues((prev) => ({ ...prev, [id]: value }));
                  setFieldErrors(({ [id]: _gone, ...rest }) => rest);
                }}
              />

              {/* Rules */}
              <section className="space-y-2" aria-label="Rules">
                <FieldLabel icon={ShieldCheck}>Rules</FieldLabel>
                <div className="divide-y divide-border rounded-xl border border-border text-xs">
                        {/* Approval Rule Preview & Controls */}
                        <div className="space-y-2 p-3.5">
                          <RuleRow
                            icon={ShieldCheck}
                            label="Approval before completion"
                            hint={ctx?.matchedApprovalRule ? `Rule: ${ctx.matchedApprovalRule.name}` : undefined}
                            checked={requiresApproval || Boolean(eff?.approvalMasterEnabled) || Boolean(ctx?.matchedApprovalRule)}
                            disabled={Boolean(eff?.approvalMasterEnabled) || Boolean(ctx?.matchedApprovalRule)}
                            onChange={setRequiresApproval}
                          />
                          {(requiresApproval || eff?.approvalMasterEnabled || ctx?.matchedApprovalRule) && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                              <select
                                value={approvalWorkflowId}
                                onChange={(e) => setApprovalWorkflowId(e.target.value)}
                                className="h-8 px-2 rounded-lg border border-border bg-input text-xs"
                              >
                                <option value="">Default Workflow / Rule Match</option>
                                {workflows.map((wf: any) => (
                                  <option key={wf.id} value={wf.id}>
                                    {wf.name}
                                  </option>
                                ))}
                              </select>
                              <label className="flex items-center gap-2 cursor-pointer text-[11px]">
                                <input
                                  type="checkbox"
                                  checked={submitForApprovalOnCreate}
                                  onChange={(e) => setSubmitForApprovalOnCreate(e.target.checked)}
                                />
                                <span>Submit approval request immediately on create</span>
                              </label>
                            </div>
                          )}
                        </div>

                        {/* Completion Proof Configuration */}
                        <div className="space-y-2.5 p-3.5">
                          <RuleRow
                            icon={FileCheck2}
                            label="Proof of completion"
                            checked={requiresCompletionProof}
                            onChange={setRequiresCompletionProof}
                          />
                          {requiresCompletionProof && (
                            <div className="space-y-2.5 pt-1">
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <div>
                                  <label className="block text-[11px] text-muted-foreground mb-1">
                                    Proof Enforcement Rule
                                  </label>
                                  <select
                                    value={completionProofMode}
                                    onChange={(e) => setCompletionProofMode(e.target.value as any)}
                                    className="h-8 w-full px-2 rounded-lg border border-border bg-input text-xs"
                                  >
                                    <option value="ANY_ONE">Any One Selected Type</option>
                                    <option value="ALL_SELECTED">All Selected Types Required</option>
                                  </select>
                                </div>
                                <div>
                                  <label className="block text-[11px] text-muted-foreground mb-1">
                                    Minimum File Attachments Required
                                  </label>
                                  <input
                                    type="number"
                                    min={0}
                                    max={20}
                                    value={completionProofMinAttachments}
                                    onChange={(e) =>
                                      setCompletionProofMinAttachments(Math.max(0, Number(e.target.value) || 0))
                                    }
                                    className="h-8 w-full px-2 rounded-lg border border-border bg-input text-xs"
                                  />
                                </div>
                              </div>

                              <div>
                                <span className="block text-[11px] text-muted-foreground mb-1">
                                  Accepted Proof Formats
                                </span>
                                <div className="flex flex-wrap gap-1.5">
                                  {PROOF_TYPE_OPTIONS.map((opt) => {
                                    const selected = completionProofTypes.includes(opt.key);
                                    return (
                                      <button
                                        key={opt.key}
                                        type="button"
                                        onClick={() =>
                                          setCompletionProofTypes((prev) => {
                                            const next = prev.includes(opt.key)
                                              ? prev.length > 1
                                                ? prev.filter((x) => x !== opt.key)
                                                : prev
                                              : [...prev, opt.key];
                                            setCompletionProofType(next[0] || 'COMMENT');
                                            return next;
                                          })
                                        }
                                        className={`px-2.5 py-1 rounded-lg border text-[11px] ${
                                          selected
                                            ? 'bg-primary text-primary-foreground border-primary'
                                            : 'bg-input border-border text-muted-foreground'
                                        }`}
                                      >
                                        {opt.label}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>

                              <input
                                type="text"
                                aria-label="Proof instructions for assignee"
                                value={completionProofPrompt}
                                onChange={(e) => setCompletionProofPrompt(e.target.value)}
                                placeholder="Proof instructions for assignee (e.g. Upload front/back photo + voice summary)..."
                                className="w-full h-8 px-2.5 rounded-lg border border-border bg-input text-xs"
                              />
                              <EvidenceRulesEditor value={completionEvidenceRules} onChange={setCompletionEvidenceRules} />
                            </div>
                          )}
                        </div>

                        {/* Location Verification Policy Metadata & Pin Map */}
                        <div className="space-y-2.5 p-3.5">
                          <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                            <MapPin className="h-3.5 w-3.5" aria-hidden /> Task location
                          </div>
                          <TaskLocationEditor
                            workspaceId={resolvedWorkspaceId}
                            value={locationPolicy}
                            onChange={setLocationPolicy}
                          />
                        </div>
                </div>
              </section>

              {/* Everything else stays available here */}
              <Disclosure
                icon={Sparkles}
                label="More options"
                open={isExpanded}
                onToggle={() => setIsExpanded((v) => !v)}
              >
                <div className="space-y-3 text-xs">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-foreground mb-1">Type</label>
                  <select
                    value={taskType}
                    onChange={(e) => setTaskType(e.target.value)}
                    className="w-full h-9 px-2.5 text-xs bg-input text-foreground border border-border rounded-xl"
                  >
                    {TASK_TYPE_OPTIONS.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="task-category" className="block text-xs font-semibold text-foreground mb-1">Category</label>
                  <input
                    id="task-category"
                    value={category}
                    maxLength={60}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full h-9 px-2.5 text-xs bg-input text-foreground border border-border rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-foreground mb-1">Initial Status</label>
                  <select
                    value={statusId}
                    onChange={(e) => setStatusId(e.target.value)}
                    className="w-full h-9 px-2.5 text-xs bg-input text-foreground border border-border rounded-xl"
                  >
                    <option value="">Workspace Default</option>
                    {statuses.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                  </div>
                {projectId && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-muted-foreground mb-1">
                        Task Group / Section
                      </label>
                      <select
                        value={taskGroupId}
                        onChange={(e) => setTaskGroupId(e.target.value)}
                        className="w-full h-8 px-2.5 text-xs bg-input text-foreground border border-border rounded-lg"
                      >
                        <option value="">Ungrouped</option>
                        {taskGroups.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-muted-foreground mb-1">Milestone</label>
                      <select
                        value={milestoneId}
                        onChange={(e) => setMilestoneId(e.target.value)}
                        className="w-full h-8 px-2.5 text-xs bg-input text-foreground border border-border rounded-lg"
                      >
                        <option value="">No Milestone</option>
                        {milestones.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.title}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}
              {/* Departments & Auto-Select Team */}
              <div className="rounded-xl border border-border bg-card p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-primary" /> Departments ({departmentIds.length})
                  </label>
                  {departmentIds.length > 0 && (
                    <label className="flex items-center gap-1.5 text-[11px] cursor-pointer text-primary font-medium">
                      <input
                        type="checkbox"
                        checked={assignToDepartmentMembers}
                        onChange={(e) => setAssignToDepartmentMembers(e.target.checked)}
                        className="rounded border-border"
                      />
                      <span>Include all active department members</span>
                    </label>
                  )}
                </div>
                {departments.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground">
                    No departments linked {projectId ? 'to this project/policy' : 'in this workspace'}.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                    {departments.map((d: any) => {
                      const selected = departmentIds.includes(d.id);
                      return (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() =>
                            setDepartmentIds(
                              selected ? departmentIds.filter((id) => id !== d.id) : [...departmentIds, d.id],
                            )
                          }
                          className={`px-2.5 py-1 rounded-full text-[11px] border transition-colors ${
                            selected
                              ? 'bg-primary text-primary-foreground border-primary font-medium'
                              : 'bg-input border-border text-foreground hover:border-primary/40'
                          }`}
                        >
                          {d.name} {d.code ? `[${d.code}]` : ''}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-semibold text-foreground mb-1">Start Date</label>
                    <input
                      type="date"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      className="w-full h-9 px-2 text-xs bg-input text-foreground border border-border rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-foreground mb-1">Start Time</label>
                    <input
                      type="time"
                      disabled={isAllDay || !startDate}
                      value={isAllDay ? '' : startTime}
                      onChange={(e) => setStartTime(e.target.value)}
                      className="w-full h-9 px-2 text-xs bg-input text-foreground border border-border rounded-xl disabled:opacity-50"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-foreground mb-1">Est. Minutes</label>
                    <input
                      type="number"
                      min={0}
                      placeholder="e.g. 60"
                      value={estimatedMinutes}
                      onChange={(e) => setEstimatedMinutes(e.target.value)}
                      className="w-full h-9 px-2 text-xs bg-input text-foreground border border-border rounded-xl"
                    />
                  </div>
                  </div>
                        <div>
                          <label className="block text-xs font-semibold mb-1">Step-by-Step Instructions</label>
                          <textarea
                            rows={3}
                            value={instructions}
                            onChange={(e) => setInstructions(e.target.value)}
                            placeholder="Execution instructions or SOP notes for assignees..."
                            className="w-full p-2.5 text-xs bg-input text-foreground border border-border rounded-xl"
                          />
                        </div>
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="text-xs font-semibold flex items-center gap-1.5">
                              <Link2 className="w-3.5 h-3.5 text-primary" /> Helpful Links ({links.length})
                            </label>
                            <button
                              type="button"
                              onClick={() => setLinks([...links, { label: '', url: '' }])}
                              className="text-[11px] font-semibold text-primary hover:underline"
                            >
                              + Add Link
                            </button>
                          </div>
                          {links.length > 0 && (
                            <div className="space-y-1.5">
                              {links.map((lnk, idx) => (
                                <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-1.5 items-center">
                                  <input
                                    type="text"
                                    placeholder="Label (e.g. Figma)"
                                    value={lnk.label}
                                    onChange={(e) => {
                                      const next = [...links];
                                      next[idx] = { ...next[idx], label: e.target.value };
                                      setLinks(next);
                                    }}
                                    className="sm:col-span-4 h-7 px-2 rounded-lg border border-border bg-input text-xs"
                                  />
                                  <input
                                    type="url"
                                    placeholder="https://..."
                                    value={lnk.url}
                                    onChange={(e) => {
                                      const next = [...links];
                                      next[idx] = { ...next[idx], url: e.target.value };
                                      setLinks(next);
                                    }}
                                    className="sm:col-span-7 h-7 px-2 rounded-lg border border-border bg-input text-xs"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => setLinks(links.filter((_, i) => i !== idx))}
                                    className="sm:col-span-1 text-muted-foreground hover:text-destructive justify-self-end"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                        {/* Dependencies */}
                        <div className="p-3 rounded-xl border border-border bg-card space-y-2.5">
                          <span className="font-semibold flex items-center gap-1.5">
                            <GitBranch className="w-3.5 h-3.5 text-primary" /> Task Dependencies &amp; Links ({dependencies.length})
                          </span>
                          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                            <select
                              aria-label="Dependency link type"
                              value={newDepDirection}
                              onChange={(e) => setNewDepDirection(e.target.value as any)}
                              className="h-8 px-2 rounded-lg border border-border bg-input text-xs"
                            >
                              <option value="BLOCKED_BY">Blocked By</option>
                              <option value="BLOCKING">Blocks Task</option>
                              <option value="RELATED_TO">Related To (Informational)</option>
                            </select>
                            <input
                              type="number"
                              min={0}
                              max={720}
                              aria-label="Lag hours"
                              value={newDepLagHours}
                              onChange={(e) => setNewDepLagHours(Math.max(0, Number(e.target.value) || 0))}
                              placeholder="Lag (hrs)"
                              className="h-8 px-2 rounded-lg border border-border bg-input text-xs"
                            />
                            <input
                              type="text"
                              value={depSearch}
                              onChange={(e) => setDepSearch(e.target.value)}
                              placeholder="Search workspace tasks..."
                              className="sm:col-span-2 h-8 px-2.5 rounded-lg border border-border bg-input text-xs"
                            />
                          </div>
                          {depResults.length > 0 && (
                            <div className="max-h-28 overflow-y-auto space-y-1">
                              {depResults.map((t) => (
                                <button
                                  key={t.id}
                                  type="button"
                                  onClick={() => {
                                    if (!dependencies.some((d) => d.taskId === t.id && d.direction === newDepDirection)) {
                                      setDependencies([
                                        ...dependencies,
                                        {
                                          taskId: t.id,
                                          taskKey: t.taskKey,
                                          title: t.title,
                                          direction: newDepDirection,
                                          lagHours: newDepDirection === 'RELATED_TO' ? 0 : newDepLagHours,
                                          projectName: t.project?.name,
                                          statusName: t.status?.name,
                                        },
                                      ]);
                                    }
                                    setDepSearch('');
                                    setDepResults([]);
                                  }}
                                  className="w-full text-left px-2 py-1 rounded hover:bg-muted text-[11px] flex items-center justify-between gap-2"
                                >
                                  <span className="truncate">
                                    <span className="font-mono text-muted-foreground mr-1.5">{t.taskKey}</span>
                                    {t.title}
                                    {t.project?.name ? ` • ${t.project.name}` : ''}
                                    {t.status?.name ? ` (${t.status.name})` : ''}
                                  </span>
                                  <span className="text-primary font-semibold shrink-0">+ Add</span>
                                </button>
                              ))}
                            </div>
                          )}
                          {dependencies.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {dependencies.map((d, i) => (
                                <span
                                  key={`${d.taskId}-${d.direction}-${i}`}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-border bg-muted text-[11px]"
                                >
                                  <span className="font-semibold text-primary">
                                    {d.direction === 'BLOCKING'
                                      ? 'Blocks'
                                      : d.direction === 'RELATED_TO'
                                        ? 'Related'
                                        : 'Blocked by'}
                                  </span>
                                  <span>
                                    {d.taskKey ? `${d.taskKey}: ` : ''}
                                    {d.title || d.taskId}
                                  </span>
                                  {d.lagHours ? <span className="text-muted-foreground">(+{d.lagHours}h)</span> : null}
                                  <button
                                    type="button"
                                    aria-label="Remove dependency"
                                    onClick={() =>
                                      setDependencies(
                                        dependencies.filter(
                                          (x) => !(x.taskId === d.taskId && x.direction === d.direction),
                                        ),
                                      )
                                    }
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Watchers */}
                        {allWsMembers.length > 0 && (
                          <div className="p-2.5 rounded-xl border border-border bg-card space-y-1.5">
                            <span className="font-semibold">Followers / Watchers ({watcherIds.length})</span>
                            <div className="flex flex-wrap gap-1.5 max-h-20 overflow-y-auto">
                              {allWsMembers.map((m: any) => {
                                const sel = watcherIds.includes(m.userId);
                                return (
                                  <button
                                    key={m.userId}
                                    type="button"
                                    onClick={() =>
                                      setWatcherIds(sel ? watcherIds.filter((x) => x !== m.userId) : [...watcherIds, m.userId])
                                    }
                                    className={`px-2 py-0.5 rounded-full text-[11px] border ${
                                      sel ? 'bg-primary text-primary-foreground border-primary' : 'bg-input border-border'
                                    }`}
                                  >
                                    {m.user?.displayName || m.userId}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* Client Portal Visibility & Association */}
                        <div className="p-2.5 rounded-xl border border-border bg-card space-y-2">
                          <span className="font-semibold flex items-center gap-1.5">
                            <Lock className="w-3.5 h-3.5 text-primary" /> Client Visibility & Request Link
                          </span>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <select
                              value={requestedByClientId}
                              onChange={(e) => setRequestedByClientId(e.target.value)}
                              className="h-8 px-2 rounded-lg border border-border bg-input text-xs"
                            >
                              <option value="">No Requested-By Client</option>
                              {clients.map((c: any) => (
                                <option key={c.id} value={c.id}>
                                  Client: {c.name}
                                </option>
                              ))}
                            </select>

                            {projectId ? (
                              <select
                                value={visibility}
                                onChange={(e) => setVisibility(e.target.value as any)}
                                className="h-8 px-2 rounded-lg border border-border bg-input text-xs"
                              >
                                <option value="INTERNAL_ONLY">Internal Team Only</option>
                                <option value="CLIENT_VISIBLE">Visible in Client Portal</option>
                                <option value="SELECTED_CLIENTS">Selected Clients Only</option>
                              </select>
                            ) : (
                              <div className="text-[11px] text-muted-foreground flex items-center">
                                Select a project to enable Client Portal visibility.
                              </div>
                            )}
                          </div>

                          {projectId && visibility === 'SELECTED_CLIENTS' && clients.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {clients.map((c: any) => {
                                const sel = visibleClientIds.includes(c.id);
                                return (
                                  <button
                                    key={c.id}
                                    type="button"
                                    onClick={() =>
                                      setVisibleClientIds(
                                        sel ? visibleClientIds.filter((x) => x !== c.id) : [...visibleClientIds, c.id],
                                      )
                                    }
                                    className={`px-2 py-0.5 rounded-full text-[11px] border ${
                                      sel ? 'bg-primary text-primary-foreground border-primary' : 'bg-input border-border'
                                    }`}
                                  >
                                    {c.name}
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          {projectId && visibility !== 'INTERNAL_ONLY' && (
                            <label className="flex items-center gap-2 cursor-pointer text-[11px]">
                              <input
                                type="checkbox"
                                checked={requiresClientApproval}
                                onChange={(e) => setRequiresClientApproval(e.target.checked)}
                              />
                              <span>Require client approval sign-off on deliverable</span>
                            </label>
                          )}
                        </div>
                </div>
              </Disclosure>

            </aside>
          </div>

          {/* Sticky footer */}
          <div className="sticky bottom-0 z-20 -mx-5 flex flex-col gap-3 border-t border-border bg-card px-5 py-3.5 sm:-mx-7 sm:flex-row sm:items-center sm:justify-between sm:px-7">
            {!isEditMode ? (
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex cursor-pointer items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={saveTemplateOpen}
                    onChange={(e) => setSaveTemplateOpen(e.target.checked)}
                    className="h-4 w-4 rounded border-border accent-[var(--primary)]"
                  />
                  Also save as template
                </label>
                {saveTemplateOpen && (
                  <>
                    <input
                      type="text"
                      aria-label="Template name"
                      value={newTemplateName}
                      onChange={(e) => setNewTemplateName(e.target.value)}
                      placeholder={title.trim() || 'Template name'}
                      className="h-9 w-36 rounded-lg border border-border bg-input px-2.5 text-xs"
                    />
                    <select
                      aria-label="Who can use this template"
                      value={newTemplateScope}
                      onChange={(e) => setNewTemplateScope(e.target.value as any)}
                      className="h-9 rounded-lg border border-border bg-input px-2 text-xs"
                    >
                      <option value="WORKSPACE">Workspace</option>
                      {projectId && <option value="PROJECT">This project</option>}
                      {departmentIds[0] && <option value="DEPARTMENT">This department</option>}
                      <option value="PERSONAL">Only me</option>
                    </select>
                  </>
                )}
              </div>
            ) : (
              <span />
            )}
            <div className="flex shrink-0 items-center gap-2 sm:justify-end">
              <Button type="button" variant="outline" className="flex-1 sm:flex-none" onClick={handleAttemptClose}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                className="flex-1 sm:flex-none"
                loading={submitting}
              >
                {isEditMode
                  ? 'Save Changes'
                  : submitLabel
                    ? submitLabel
                    : expectedCreatedCount > 1
                    ? `Assign ${expectedCreatedCount} Tasks`
                    : 'Assign Now'}
              </Button>
            </div>
          </div>
        </form>
        )}
      </Dialog>

      {/* Inline Add Member / Department to Project Modal (preserves task state) */}
      <Dialog
        isOpen={inlineAddMemberOpen}
        onClose={() => setInlineAddMemberOpen(false)}
        title="Add Members to Project"
        description="Assign workspace members or link a department so they become eligible for tasks in this project."
        className="max-w-lg"
      >
        <div className="p-5 space-y-4 text-xs">
          {allWsDepartments.length > 0 && (
            <div>
              <label className="block font-semibold text-foreground mb-1">
                Link Department to Project (Dynamic Sync)
              </label>
              <select
                value={inlineDeptLinkId}
                onChange={(e) => setInlineDeptLinkId(e.target.value)}
                className="w-full h-9 px-2.5 rounded-xl border border-border bg-input text-xs"
              >
                <option value="">Select Department (optional)...</option>
                {allWsDepartments.map((d: any) => (
                  <option key={d.id} value={d.id}>
                    {d.name} {d.code ? `[${d.code}]` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block font-semibold text-foreground mb-1">
              Add Workspace Members to Project
            </label>
            <div className="max-h-48 overflow-y-auto space-y-1 border border-border rounded-xl p-2 bg-input/40">
              {allWsMembers.map((m: any) => {
                const checked = inlineMemberSelection.includes(m.userId);
                return (
                  <label
                    key={m.userId}
                    className="flex items-center justify-between px-2 py-1.5 rounded-lg hover:bg-muted cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setInlineMemberSelection((prev) =>
                            e.target.checked
                              ? [...prev, m.userId]
                              : prev.filter((id) => id !== m.userId),
                          )
                        }
                      />
                      <span>{m.user?.displayName || m.user?.phoneNumber || m.userId}</span>
                    </span>
                    <span className="text-[10px] text-muted-foreground">{m.role?.name || 'Member'}</span>
                  </label>
                );
              })}
              {allWsMembers.length === 0 && (
                <p className="text-muted-foreground p-2 text-center">No active internal members found.</p>
              )}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-border">
            <Button type="button" variant="outline" size="sm" onClick={() => setInlineAddMemberOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              loading={inlineLinkingBusy}
              disabled={inlineMemberSelection.length === 0 && !inlineDeptLinkId}
              onClick={handleLinkMembersToProject}
            >
              <UserCheck className="w-3.5 h-3.5" /> Apply to Project
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Inline Create Project Modal (preserves task state & auto-selects newly created project) */}
      {resolvedWorkspaceId && inlineProjectModalOpen && (
        <ProjectFormModal
          isOpen={inlineProjectModalOpen}
          onClose={() => setInlineProjectModalOpen(false)}
          workspaceId={resolvedWorkspaceId}
          currentUserId={user?.id}
          onSaved={(createdProject) => {
            setInlineProjectModalOpen(false);
            if (createdProject?.id) {
              setProjectId(createdProject.id);
              setTaskGroupId('');
              setMilestoneId('');
              loadCreateContext(createdProject.id, departmentIds[0] || '', selectedTemplateId || undefined);
              setNotice(`Created project "${createdProject.name}" and selected it.`);
            }
          }}
        />
      )}

      {resolvedWorkspaceId && inlineInvitePeopleOpen && (
        <AddPersonModal
          isOpen={inlineInvitePeopleOpen}
          onClose={() => setInlineInvitePeopleOpen(false)}
          workspaceId={resolvedWorkspaceId}
          defaultProjectIds={projectId ? [projectId] : undefined}
          defaultDepartmentId={departmentIds[0] || undefined}
          onInvited={() => {
            loadCreateContext(projectId || '', departmentIds[0] || '', selectedTemplateId || undefined);
          }}
        />
      )}
    </>
  );
}
