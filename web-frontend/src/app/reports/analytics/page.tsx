'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  BarChart3,
  Plus,
  Download,
  Printer,
  FileSpreadsheet,
  FileText,
  FileCode,
  Filter,
  RefreshCw,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Users,
  Building2,
  FolderKanban,
  ShieldCheck,
  Bookmark,
  Play,
  Copy,
  Share2,
  CalendarClock,
  Trash2,
  Edit3,
  LayoutDashboard,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Star,
  Repeat,
  ListChecks,
  TrendingUp,
  TrendingDown,
  ExternalLink,
  X,
} from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { isRequestAborted } from '@/lib/api/client';
import { useRealtimeChannel } from '@/lib/realtime/useRealtime';
import {
  reportsApi,
  ReportDatePreset,
  ReportDefinition,
  ReportFilterParams,
  ReportGroupBy,
  ReportSchedule,
  ReportType,
  RunReportResponse,
} from '@/lib/api/reports.api';
import { saasApi } from '@/lib/api/saas.api';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Dialog } from '@/components/ui/Dialog';
import { EmptyStatePanel } from '@/components/ui/EmptyIllustration';
import { Input } from '@/components/ui/Input';
import { Skeleton } from '@/components/ui/Skeleton';
import { TaskDetailDrawer } from '@/components/tasks/TaskDetailDrawer';
import {
  VelocityTrendChart,
  DistributionDonut,
  WorkloadDistributionBar,
} from '@/components/reports/ReportCharts';
import { ReportBuilderModal } from '@/components/reports/ReportBuilderModal';
import {
  ShareReportModal,
  ScheduleReportModal,
  PinToDashboardModal,
} from '@/components/reports/ScheduleShareModals';
import { cn } from '@/lib/utils';

type TabKey =
  | 'OVERVIEW'
  | 'TASKS'
  | 'EMPLOYEES'
  | 'DEPARTMENTS'
  | 'PROJECTS'
  | 'TIME_LOGS'
  | 'APPROVALS'
  | 'SAVED';

const TABS: Array<{ id: TabKey; label: string; icon: any }> = [
  { id: 'OVERVIEW', label: 'Overview', icon: BarChart3 },
  { id: 'TASKS', label: 'Task Reports', icon: CheckCircle2 },
  { id: 'EMPLOYEES', label: 'Employee Reports', icon: Users },
  { id: 'DEPARTMENTS', label: 'Department Reports', icon: Building2 },
  { id: 'PROJECTS', label: 'Project Reports', icon: FolderKanban },
  { id: 'TIME_LOGS', label: 'Time Log Reports', icon: Clock },
  { id: 'APPROVALS', label: 'Approval Reports', icon: ShieldCheck },
  { id: 'SAVED', label: 'Saved Reports', icon: Bookmark },
];

const DATE_PRESET_OPTIONS: Array<{ id: ReportDatePreset; label: string }> = [
  { id: 'TODAY', label: 'Today' },
  { id: 'YESTERDAY', label: 'Yesterday' },
  { id: 'LAST_7_DAYS', label: 'Last 7 Days' },
  { id: 'LAST_14_DAYS', label: 'Last 14 Days' },
  { id: 'LAST_30_DAYS', label: 'Last 30 Days' },
  { id: 'THIS_WEEK', label: 'This Week' },
  { id: 'LAST_WEEK', label: 'Last Week' },
  { id: 'THIS_MONTH', label: 'This Month' },
  { id: 'LAST_MONTH', label: 'Last Month' },
  { id: 'THIS_QUARTER', label: 'This Quarter' },
  { id: 'LAST_QUARTER', label: 'Last Quarter' },
  { id: 'THIS_YEAR', label: 'This Year' },
  { id: 'LAST_YEAR', label: 'Last Year' },
  { id: 'CUSTOM', label: 'Custom Range' },
  { id: 'ALL_TIME', label: 'All Time' },
];

const formatPct = (value: number | null | undefined): string =>
  value === null || value === undefined ? 'N/A' : `${value}%`;

const formatHours = (value: number | null | undefined): string =>
  value === null || value === undefined ? 'N/A' : `${value}h`;

export default function ReportsPage() {
  const { activeWorkspace, activeWorkspaceId, workspaceEpoch, hasPermission } = useWorkspace();

  const canManageReports =
    hasPermission('reports.manage') || hasPermission('reports.create');
  const canExportReports =
    hasPermission('reports.export') || canManageReports || hasPermission('task.export');

  const [activeTab, setActiveTab] = useState<TabKey>('OVERVIEW');
  const [showFilterDrawer, setShowFilterDrawer] = useState(false);

  // Active Filter State
  const [datePreset, setDatePreset] = useState<ReportDatePreset>('THIS_MONTH');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [groupBy, setGroupBy] = useState<ReportGroupBy>('none');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [selectedDeptId, setSelectedDeptId] = useState('');
  const [selectedEmployeeId, setSelectedEmployeeId] = useState('');
  const [metricFilter, setMetricFilter] = useState<string>('ALL');
  const [exceedsEstimateOnly, setExceedsEstimateOnly] = useState(false);
  const [timeEntryTypeFilter, setTimeEntryTypeFilter] = useState('');
  const [sortBy, setSortBy] = useState<string>('');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);

  // Data States
  const [metadata, setMetadata] = useState<any>(null);
  const [tabData, setTabData] = useState<any>(null);
  const [savedReports, setSavedReports] = useState<ReportDefinition[]>([]);
  const [standardReports, setStandardReports] = useState<ReportDefinition[]>([]);
  const [schedules, setSchedules] = useState<ReportSchedule[]>([]);
  const [adhocRunResult, setAdhocRunResult] = useState<RunReportResponse | null>(null);
  const [activeSavedReport, setActiveSavedReport] = useState<ReportDefinition | null>(null);

  // UI & Modal States
  const [loading, setLoading] = useState(true);
  const [exportingFormat, setExportingFormat] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [siteName, setSiteName] = useState('IntellixBot');

  useEffect(() => {
    let live = true;
    saasApi.site().then((s) => {
      if (live && s?.appName) setSiteName(s.appName);
    }, () => undefined);
    return () => { live = false; };
  }, [activeWorkspaceId]);

  const [builderOpen, setBuilderOpen] = useState(false);
  const [editingReport, setEditingReport] = useState<ReportDefinition | null>(null);
  const [shareTarget, setShareTarget] = useState<ReportDefinition | null>(null);
  const [scheduleTarget, setScheduleTarget] = useState<ReportDefinition | null>(null);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<ReportDefinition | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [deliveriesPreview, setDeliveriesPreview] = useState<{
    scheduleName: string;
    rows: any[];
  } | null>(null);
  const [drawerTaskId, setDrawerTaskId] = useState<string | null>(null);

  const currentFilters = useCallback((): ReportFilterParams => {
    return {
      datePreset,
      ...(datePreset === 'CUSTOM' && startDate ? { startDate } : {}),
      ...(datePreset === 'CUSTOM' && endDate ? { endDate } : {}),
      ...(groupBy && groupBy !== 'none' ? { groupBy } : {}),
      ...(searchQuery.trim() ? { search: searchQuery.trim() } : {}),
      ...(selectedProjectId ? { projectIds: [selectedProjectId] } : {}),
      ...(selectedDeptId ? { departmentIds: [selectedDeptId] } : {}),
      ...(selectedEmployeeId ? { employeeIds: [selectedEmployeeId] } : {}),
      ...(activeTab === 'TASKS' && metricFilter !== 'ALL' ? { metricFilter } : {}),
      ...(activeTab === 'TIME_LOGS' && exceedsEstimateOnly ? { exceedsEstimateOnly: true } : {}),
      ...(activeTab === 'TIME_LOGS' && timeEntryTypeFilter ? { entryType: timeEntryTypeFilter } : {}),
      ...(sortBy ? { sortBy, sortOrder } : {}),
      page,
      pageSize: 25,
    };
  }, [
    datePreset,
    startDate,
    endDate,
    groupBy,
    searchQuery,
    selectedProjectId,
    selectedDeptId,
    selectedEmployeeId,
    activeTab,
    metricFilter,
    exceedsEstimateOnly,
    timeEntryTypeFilter,
    sortBy,
    sortOrder,
    page,
  ]);

  const loadMetadata = useCallback(async () => {
    if (!activeWorkspaceId) return;
    try {
      const m = await reportsApi.getMetadata(activeWorkspaceId);
      setMetadata(m);
    } catch {
      // ignore non-critical metadata load error
    }
  }, [activeWorkspaceId]);

  const activeTabAbortRef = React.useRef<AbortController | null>(null);

  const loadActiveTabData = useCallback(async () => {
    if (!activeWorkspaceId) return;
    activeTabAbortRef.current?.abort();
    const ctrl = new AbortController();
    activeTabAbortRef.current = ctrl;
    try {
      setLoading(true);
      setErrorMsg(null);
      const filters = currentFilters();

      if (activeTab === 'OVERVIEW') {
        const res = await reportsApi.getOverview(activeWorkspaceId, filters, ctrl.signal);
        if (!ctrl.signal.aborted) setTabData(res);
      } else if (activeTab === 'TASKS') {
        const res = await reportsApi.getTaskReports(activeWorkspaceId, filters, ctrl.signal);
        if (!ctrl.signal.aborted) setTabData(res);
      } else if (activeTab === 'EMPLOYEES') {
        const res = await reportsApi.getEmployeeReports(activeWorkspaceId, filters, ctrl.signal);
        if (!ctrl.signal.aborted) setTabData(res);
      } else if (activeTab === 'DEPARTMENTS') {
        const res = await reportsApi.getDepartmentReports(activeWorkspaceId, filters, ctrl.signal);
        if (!ctrl.signal.aborted) setTabData(res);
      } else if (activeTab === 'PROJECTS') {
        const res = await reportsApi.getProjectReports(activeWorkspaceId, filters, ctrl.signal);
        if (!ctrl.signal.aborted) setTabData(res);
      } else if (activeTab === 'TIME_LOGS') {
        const res = await reportsApi.getTimeLogReports(activeWorkspaceId, filters, ctrl.signal);
        if (!ctrl.signal.aborted) setTabData(res);
      } else if (activeTab === 'APPROVALS') {
        const res = await reportsApi.getApprovalReports(activeWorkspaceId, filters, ctrl.signal);
        if (!ctrl.signal.aborted) setTabData(res);
      } else if (activeTab === 'SAVED') {
        const [saved, standards, scheds] = await Promise.all([
          reportsApi.listReports(activeWorkspaceId, undefined, ctrl.signal).catch((e) => (isRequestAborted(e) ? [] : [])),
          reportsApi.getStandardReports(activeWorkspaceId, ctrl.signal).catch(() => []),
          reportsApi.listSchedules(activeWorkspaceId).catch(() => []),
        ]);
        if (!ctrl.signal.aborted) {
          setSavedReports(Array.isArray(saved) ? saved : []);
          setStandardReports(Array.isArray(standards) ? standards : []);
          setSchedules(Array.isArray(scheds) ? scheds : []);
        }
      }
    } catch (err: any) {
      if (!isRequestAborted(err)) {
        setErrorMsg(err?.detail || err?.message || 'Unable to load workspace reports.');
      }
    } finally {
      if (!ctrl.signal.aborted) {
        setLoading(false);
      }
    }
  }, [activeWorkspaceId, activeTab, currentFilters]);

  useEffect(() => {
    return () => {
      activeTabAbortRef.current?.abort();
    };
  }, []);

  // Handle ?shared=<token> links automatically
  useEffect(() => {
    if (!activeWorkspaceId || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const shareToken = params.get('shared');
    if (shareToken) {
      reportsApi
        .getSharedReport(activeWorkspaceId, shareToken)
        .then((res) => {
          setActiveTab('SAVED');
          setActiveSavedReport(res.report);
          setAdhocRunResult(res.execution);
        })
        .catch((err: any) => {
          setErrorMsg(err?.detail || err?.message || 'Shared report link is invalid or unauthorized.');
        });
    }
  }, [activeWorkspaceId]);

  useEffect(() => {
    loadMetadata();
  }, [loadMetadata, workspaceEpoch]);

  useEffect(() => {
    setPage(1);
    setSortBy('');
    setAdhocRunResult(null);
  }, [activeTab, activeWorkspaceId, workspaceEpoch]);

  useEffect(() => {
    loadActiveTabData();
  }, [loadActiveTabData, workspaceEpoch]);

  // Cross-module real-time updates: Tasks, Projects, Approvals, Time Tracking -> Auto-refresh
  useRealtimeChannel(activeWorkspaceId ? `workspace:${activeWorkspaceId}` : null, {
    'task.created': () => loadActiveTabData(),
    'task.updated': () => loadActiveTabData(),
    'task.status.changed': () => loadActiveTabData(),
    'approval.approved': () => loadActiveTabData(),
    'approval.rejected': () => loadActiveTabData(),
    'approval.changes_requested': () => loadActiveTabData(),
    'report.scheduled.delivered': () => {
      if (activeTab === 'SAVED') loadActiveTabData();
    },
  });

  const handleSort = (column: string) => {
    if (sortBy === column) {
      setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(column);
      setSortOrder('desc');
    }
  };

  const tabToReportType = (): ReportType => {
    switch (activeTab) {
      case 'TASKS':
        return 'TASK';
      case 'EMPLOYEES':
        return 'EMPLOYEE';
      case 'DEPARTMENTS':
        return 'DEPARTMENT';
      case 'PROJECTS':
        return 'PROJECT';
      case 'TIME_LOGS':
        return 'TIME_LOG';
      case 'APPROVALS':
        return 'APPROVAL';
      default:
        return 'TASK';
    }
  };

  const handleExport = async (format: 'CSV' | 'XLSX' | 'PDF') => {
    if (!activeWorkspaceId) return;
    try {
      setExportingFormat(format);
      setErrorMsg(null);
      const reportId = activeSavedReport?.id || 'adhoc';
      const reportType =
        activeSavedReport?.reportType ||
        adhocRunResult?.reportType ||
        tabToReportType();
      const reportName =
        activeSavedReport?.name ||
        adhocRunResult?.reportName ||
        `${activeWorkspace?.name || 'Workspace'} ${TABS.find((t) => t.id === activeTab)?.label || 'Report'}`;

      const res = await reportsApi.exportReport(
        activeWorkspaceId,
        reportId,
        format,
        currentFilters(),
        { reportName, reportType },
      );
      await reportsApi.downloadExportFile(res.downloadUrl, res.fileName);
      setNotice(`Exported ${res.fileName} (${Math.round(res.fileSizeBytes / 1024)} KB)`);
      setTimeout(() => setNotice(null), 4000);
    } catch (err: any) {
      setErrorMsg(err?.detail || err?.message || `Failed to export ${format}`);
    } finally {
      setExportingFormat(null);
    }
  };

  const handleResetFilters = () => {
    setDatePreset('THIS_MONTH');
    setStartDate('');
    setEndDate('');
    setGroupBy('none');
    setSearchQuery('');
    setSelectedProjectId('');
    setSelectedDeptId('');
    setSelectedEmployeeId('');
    setMetricFilter('ALL');
    setExceedsEstimateOnly(false);
    setTimeEntryTypeFilter('');
    setPage(1);
  };

  const handleGenerateFromBuilder = async (config: {
    name: string;
    reportType: ReportType;
    filters: ReportFilterParams;
  }) => {
    if (!activeWorkspaceId) return;
    setActiveSavedReport(null);
    const res = await reportsApi.runAdhocReport(activeWorkspaceId, {
      ...config.filters,
      title: config.name,
      reportType: config.reportType,
    });
    setAdhocRunResult(res);
    setActiveTab('SAVED');
    setNotice(`Generated report "${res.reportName}" (${res.result.totalCount} records in ${res.durationMs}ms)`);
  };

  const handleSaveFromBuilder = async (payload: {
    id?: string;
    name: string;
    description?: string;
    reportType: ReportType;
    category: string;
    visibility: 'PRIVATE' | 'WORKSPACE' | 'SHARED';
    queryConfig: ReportFilterParams;
  }) => {
    if (!activeWorkspaceId) return;
    if (payload.id) {
      await reportsApi.updateReport(activeWorkspaceId, payload.id, payload);
      setNotice(`Updated saved report "${payload.name}"`);
    } else {
      await reportsApi.createReport(activeWorkspaceId, payload);
      setNotice(`Saved report "${payload.name}"`);
    }
    setActiveTab('SAVED');
    await loadActiveTabData();
  };

  const handleRunSavedOrStandard = async (rep: ReportDefinition) => {
    if (!activeWorkspaceId) return;
    try {
      setLoading(true);
      setActiveSavedReport(rep);
      const res = await reportsApi.runReport(activeWorkspaceId, rep.id, currentFilters());
      setAdhocRunResult(res);
    } catch (err: any) {
      setErrorMsg(err?.detail || err?.message || 'Failed to execute report');
    } finally {
      setLoading(false);
    }
  };

  const handleRenameReport = (rep: ReportDefinition) => {
    setRenameTarget(rep);
    setRenameValue(rep.name);
  };

  const handleConfirmRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !renameTarget) return;
    const trimmed = renameValue.trim();
    if (!trimmed || trimmed === renameTarget.name) {
      setRenameTarget(null);
      return;
    }
    try {
      setRenaming(true);
      await reportsApi.updateReport(activeWorkspaceId, renameTarget.id, { name: trimmed });
      setRenameTarget(null);
      loadActiveTabData();
    } catch (err: any) {
      setErrorMsg(err?.detail || err?.message || 'Failed to rename report');
    } finally {
      setRenaming(false);
    }
  };

  const handleDuplicateReport = async (rep: ReportDefinition) => {
    if (!activeWorkspaceId) return;
    const copy = await reportsApi.duplicateReport(activeWorkspaceId, rep.id);
    setNotice(`Duplicated report as "${copy.name}"`);
    loadActiveTabData();
  };

  const workloadTierBadge = (tier: string) => {
    switch (tier) {
      case 'FREE':
        return 'bg-sky-500/10 text-sky-600 border-sky-500/30';
      case 'BALANCED':
        return 'bg-emerald-500/10 text-emerald-600 border-emerald-500/30';
      case 'BUSY':
        return 'bg-amber-500/10 text-amber-600 border-amber-500/30';
      case 'OVERLOADED':
        return 'bg-rose-500/10 text-rose-600 border-rose-500/30';
      default:
        return 'bg-muted text-muted-foreground border-border';
    }
  };

  return (
    <div className="space-y-6">
      {/* Print-Only Metadata Header */}
      <div className="hidden print:block border-b-2 border-slate-800 pb-4 mb-4">
        <div className="flex justify-between items-start">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">{siteName}</p>
            <h1 className="text-xl font-bold">{activeSavedReport?.name || adhocRunResult?.reportName || `${siteName} ${TABS.find((t) => t.id === activeTab)?.label}`}</h1>
            <p className="text-xs text-slate-600 mt-1">
              Workspace: <strong>{activeWorkspace?.name || 'Workspace'}</strong> &bull; Date Range:{' '}
              <strong>{tabData?.dateRange?.label || datePreset}</strong>
            </p>
          </div>
          <div className="text-right text-xs text-slate-600">
            <div>Generated: {new Date().toLocaleString()}</div>
            <div>Filters: {searchQuery ? `Search "${searchQuery}"` : 'Standard Scope'}</div>
          </div>
        </div>
      </div>

      {/* Main Page Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-border pb-4 print:hidden">
        <div>
          <div className="flex items-center gap-2.5">
            <BarChart3 className="w-5 h-5 text-primary-ink" aria-hidden="true" />
            <h1 className="text-xl font-medium tracking-tight text-foreground">
              Reports &amp; analytics
            </h1>
          </div>
          <p className="text-sm text-muted-foreground mt-1">
            Live operational metrics across tasks, employees, departments, projects, time logs, and approvals for{' '}
            <span className="font-medium text-foreground">{activeWorkspace?.name || 'your workspace'}</span>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowFilterDrawer(!showFilterDrawer)}
            className={cn('gap-1.5 text-xs', showFilterDrawer && 'border-primary text-primary')}
          >
            <Filter className="w-3.5 h-3.5" />
            <span>Filters</span>
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => loadActiveTabData()}
            className="gap-1.5 text-xs"
            title="Refresh report metrics"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </Button>

          {canManageReports && (
            <Button
              size="sm"
              onClick={() => {
                setEditingReport(null);
                setBuilderOpen(true);
              }}
              className="gap-1.5 text-xs shadow-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Create Report</span>
            </Button>
          )}

          {canExportReports && (
            <div className="flex items-center gap-1 border-l border-border pl-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPinModalOpen(true)}
                className="gap-1 text-xs"
                title="Pin metric card to Dashboard"
              >
                <LayoutDashboard className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Pin</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => window.print()}
                className="gap-1 text-xs"
                title="Print report"
              >
                <Printer className="w-3.5 h-3.5" />
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={exportingFormat !== null}
                onClick={() => handleExport('CSV')}
                className="gap-1 text-xs"
              >
                <FileCode className="w-3.5 h-3.5" />
                <span>CSV</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={exportingFormat !== null}
                onClick={() => handleExport('XLSX')}
                className="gap-1 text-xs"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                <span>Excel</span>
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={exportingFormat !== null}
                onClick={() => handleExport('PDF')}
                className="gap-1 text-xs"
              >
                <FileText className="w-3.5 h-3.5 text-rose-600" />
                <span>PDF</span>
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* Notifications & Errors */}
      {notice && (
        <div className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between print:hidden">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
          <button type="button" aria-label="Dismiss notice" onClick={() => setNotice(null)}><X className="w-3.5 h-3.5" /></button>
        </div>
      )}
      {errorMsg && (
        <div role="alert" className="p-3 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xs text-rose-600 flex items-center justify-between print:hidden">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button type="button" aria-label="Dismiss error" onClick={() => setErrorMsg(null)}><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex items-center gap-1 border-b border-border overflow-x-auto scrollbar-none pb-0.5 print:hidden">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                'flex items-center gap-1.5 px-3 py-2.5 text-xs font-semibold border-b-2 whitespace-nowrap transition-colors cursor-pointer',
                isActive
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Expandable Filter & Date Range Bar */}
      <div className={cn('space-y-3 print:hidden', !showFilterDrawer && 'hidden sm:block')}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1">
            {DATE_PRESET_OPTIONS.map((dp) => (
              <button
                key={dp.id}
                type="button"
                onClick={() => {
                  setDatePreset(dp.id);
                  setPage(1);
                }}
                className={cn(
                  'px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer',
                  datePreset === dp.id
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'bg-card border-border text-muted-foreground hover:text-foreground',
                )}
              >
                {dp.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
            {tabData?.dateRange?.label && (
              <span>
                Active Window: <strong className="text-foreground">{tabData.dateRange.label}</strong> ({tabData.dateRange.timezone || 'UTC'})
              </span>
            )}
          </div>
        </div>

        {(showFilterDrawer || datePreset === 'CUSTOM') && (
          <div className="p-4 rounded-xl border border-border bg-surface grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 text-xs">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Search title, key, employee..."
              className="h-9 rounded-lg border border-border bg-input px-3 text-xs"
            />
            <select
              value={selectedProjectId}
              onChange={(e) => {
                setSelectedProjectId(e.target.value);
                setPage(1);
              }}
              className="h-9 rounded-lg border border-border bg-input px-2.5 text-xs"
            >
              <option value="">All Projects</option>
              {(metadata?.projects || []).map((p: any) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select
              value={selectedDeptId}
              onChange={(e) => {
                setSelectedDeptId(e.target.value);
                setPage(1);
              }}
              className="h-9 rounded-lg border border-border bg-input px-2.5 text-xs"
            >
              <option value="">All Departments</option>
              {(metadata?.departments || []).map((d: any) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            <select
              value={selectedEmployeeId}
              onChange={(e) => {
                setSelectedEmployeeId(e.target.value);
                setPage(1);
              }}
              className="h-9 rounded-lg border border-border bg-input px-2.5 text-xs"
            >
              <option value="">All Employees</option>
              {(metadata?.employees || []).map((u: any) => (
                <option key={u.id} value={u.id}>
                  {u.displayName}
                </option>
              ))}
            </select>
            <select
              value={groupBy}
              onChange={(e) => setGroupBy(e.target.value as ReportGroupBy)}
              className="h-9 rounded-lg border border-border bg-input px-2.5 text-xs"
            >
              <option value="none">Group By: None</option>
              <option value="employee">Group By: Employee</option>
              <option value="department">Group By: Department</option>
              <option value="project">Group By: Project</option>
              <option value="status">Group By: Status</option>
              <option value="priority">Group By: Priority</option>
            </select>
            <Button variant="ghost" size="sm" onClick={handleResetFilters} className="h-9 text-xs">
              Reset Filters
            </Button>

            {datePreset === 'CUSTOM' && (
              <>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="h-9 rounded-lg border border-border bg-input px-2.5 text-xs"
                />
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="h-9 rounded-lg border border-border bg-input px-2.5 text-xs"
                />
              </>
            )}
          </div>
        )}
      </div>

      {/* Loading Skeleton */}
      {loading ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-24 rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-64 rounded-xl" />
        </div>
      ) : (
        <>
          {/* ==================== TAB 1: OVERVIEW ==================== */}
          {activeTab === 'OVERVIEW' && tabData && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="p-4 rounded-xl border border-border bg-surface space-y-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    Total tasks
                  </span>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-2xl font-semibold tabular-nums">{tabData.summary?.totalTasks ?? 0}</span>
                    {tabData.comparisons && (
                      <span
                        className={cn(
                          'text-[11px] font-medium inline-flex items-center gap-0.5 tabular-nums',
                          tabData.comparisons.totalTasksDelta >= 0 ? 'text-success' : 'text-warning',
                        )}
                      >
                        {tabData.comparisons.totalTasksDelta >= 0 ? (
                          <TrendingUp className="w-3 h-3" aria-hidden="true" />
                        ) : (
                          <TrendingDown className="w-3 h-3" aria-hidden="true" />
                        )}
                        {tabData.comparisons.totalTasksDelta >= 0 ? '+' : ''}
                        {tabData.comparisons.totalTasksDelta} vs prev
                      </span>
                    )}
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-border bg-surface space-y-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    Completion rate
                  </span>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-2xl font-semibold text-success tabular-nums">
                      {formatPct(tabData.summary?.completionRatePct)}
                    </span>
                    <span className="text-[11px] text-muted-foreground tabular-nums">
                      {tabData.summary?.completedTasks ?? 0} done &bull; On-time {formatPct(tabData.summary?.onTimeCompletionPct)}
                    </span>
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-border bg-surface space-y-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    Overdue tasks
                  </span>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-2xl font-semibold text-destructive tabular-nums">
                      {tabData.summary?.overdueTasks ?? 0}
                    </span>
                    <span className="text-[11px] text-muted-foreground tabular-nums">
                      {tabData.summary?.pendingApprovals ?? 0} pending approvals
                    </span>
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-border bg-surface space-y-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    Task hours logged
                  </span>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-2xl font-semibold text-primary-ink tabular-nums">
                      {tabData.summary?.loggedHours ?? 0}h
                    </span>
                    <span className="text-[11px] text-muted-foreground tabular-nums">
                      {tabData.summary?.overloadedMembers ?? 0} overloaded staff
                    </span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 p-5 rounded-xl border border-border bg-surface space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-medium text-foreground">Task created vs completed trend</h2>
                    <Badge variant="outline">
                      {tabData.dateRange?.label}
                    </Badge>
                  </div>
                  <VelocityTrendChart data={tabData.charts?.velocityTrend || []} />
                </div>

                <div className="p-5 rounded-xl border border-border bg-surface space-y-3">
                  <h2 className="text-sm font-medium text-foreground">Task status distribution</h2>
                  <DistributionDonut
                    items={(tabData.charts?.statusBreakdown || []).map((s: any) => ({
                      label: s.name,
                      value: s.count,
                      color: s.color || '#6366f1',
                    }))}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="p-5 rounded-2xl border border-border bg-card space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-bold text-foreground">Team Workload Distribution</h2>
                    <button
                      type="button"
                      onClick={() => setActiveTab('EMPLOYEES')}
                      className="text-xs text-primary hover:underline font-medium"
                    >
                      Employee Details &rarr;
                    </button>
                  </div>
                  <WorkloadDistributionBar tiers={tabData.charts?.workloadDistribution || []} />
                </div>

                <div className="p-5 rounded-2xl border border-border bg-card space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-bold text-foreground">Project Progress Snapshot</h2>
                    <button
                      type="button"
                      onClick={() => setActiveTab('PROJECTS')}
                      className="text-xs text-primary hover:underline font-medium"
                    >
                      All Projects &rarr;
                    </button>
                  </div>
                  {(tabData.charts?.projectProgress || []).length === 0 ? (
                    <p className="text-xs text-muted-foreground py-6 text-center">No projects found.</p>
                  ) : (
                    <div className="space-y-2.5">
                      {tabData.charts.projectProgress.map((p: any) => (
                        <div key={p.projectId} className="space-y-1 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="font-medium truncate">{p.name}</span>
                            <span className="font-mono text-muted-foreground">
                              {p.progress}% ({p.totalTasks} tasks)
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                            <div className="h-full bg-primary rounded-full" style={{ width: `${p.progress}%` }} />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Clean HR / Attendance Boundary Link */}
              <div className="p-4 rounded-xl border border-border bg-muted/20 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <span className="text-muted-foreground">
                  Attendance, leave balances, check-ins, and biometric shift reports remain separated in{' '}
                  <strong className="text-foreground">Attendance &rarr; HR Reports</strong>.
                </span>
                <Link
                  href="/attendance/reports"
                  className="text-primary font-semibold inline-flex items-center gap-1 hover:underline shrink-0"
                >
                  Open HR Reports <ExternalLink className="w-3 h-3" />
                </Link>
              </div>
            </div>
          )}

          {/* ==================== TAB 2: TASK REPORTS ==================== */}
          {activeTab === 'TASKS' && tabData && (
            <div className="space-y-5">
              {/* All 11 Clickable Task Metrics */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                {[
                  { id: 'ALL', label: 'Total Tasks', value: tabData.summary?.totalTasks ?? 0, clickable: true },
                  { id: 'COMPLETED', label: 'Completed', value: tabData.summary?.completedTasks ?? 0, clickable: true, tone: 'text-emerald-600' },
                  { id: 'PENDING', label: 'Pending', value: tabData.summary?.pendingTasks ?? 0, clickable: true },
                  { id: 'IN_PROGRESS', label: 'In Progress', value: tabData.summary?.inProgressTasks ?? 0, clickable: true, tone: 'text-indigo-600' },
                  { id: 'OVERDUE', label: 'Overdue', value: tabData.summary?.overdueTasks ?? 0, clickable: true, tone: 'text-rose-600' },
                  { id: 'RECURRING', label: 'Recurring', value: tabData.summary?.recurringTasks ?? 0, clickable: true },
                  { id: 'AWAITING_APPROVAL', label: 'Awaiting Approval', value: tabData.summary?.awaitingApprovalTasks ?? 0, clickable: true, tone: 'text-amber-600' },
                  { id: 'ON_TIME', label: 'On-Time Rate', value: formatPct(tabData.summary?.onTimeCompletionPct), clickable: true, tone: 'text-emerald-600' },
                  { id: 'DELAYED', label: 'Delayed Rate', value: formatPct(tabData.summary?.delayedCompletionPct), clickable: true, tone: 'text-rose-600' },
                  { id: 'AVG_DURATION', label: 'Avg Completion', value: formatHours(tabData.summary?.avgCompletionDurationHours), clickable: false },
                  { id: 'CHECKLIST', label: 'Checklist Done', value: formatPct(tabData.summary?.checklistCompletionPct), clickable: false },
                ].map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    disabled={!m.clickable}
                    onClick={() => {
                      if (!m.clickable) return;
                      setMetricFilter((prev) => (prev === m.id && m.id !== 'ALL' ? 'ALL' : m.id));
                      setPage(1);
                    }}
                    className={cn(
                      'p-3.5 rounded-xl border text-left transition-colors',
                      m.clickable ? 'cursor-pointer hover:border-border-strong' : 'cursor-default opacity-90',
                      metricFilter === m.id && m.clickable
                        ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                        : 'border-border bg-surface',
                    )}
                  >
                    <div className="text-xs font-medium text-muted-foreground">
                      {m.label}
                    </div>
                    <div className={cn('text-xl font-semibold mt-1 tabular-nums', m.tone || 'text-foreground')}>
                      {m.value}
                    </div>
                    {m.clickable && (
                      <div className="text-[11px] text-primary-ink mt-0.5">
                        {metricFilter === m.id ? 'Active filter' : 'Click to drilldown'}
                      </div>
                    )}
                  </button>
                ))}
              </div>

              {/* Group Summary Breakdown when Grouping Active */}
              {Array.isArray(tabData.groups) && tabData.groups.length > 0 && (
                <div className="p-4 rounded-xl border border-border bg-surface space-y-3">
                  <h3 className="text-xs font-medium text-muted-foreground">
                    Grouped summary ({groupBy})
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    {tabData.groups.map((g: any) => (
                      <div key={g.key} className="p-3 rounded-lg border border-border bg-muted/30 text-xs space-y-1">
                        <div className="font-medium text-foreground truncate">{g.label}</div>
                        <div className="flex justify-between text-[11px] text-muted-foreground tabular-nums">
                          <span>{g.totalTasks} tasks ({g.completedTasks} done)</span>
                          <span className="font-mono font-medium text-success">{g.completionPct}%</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Filtered Task Table */}
              <div className="rounded-xl border border-border bg-surface overflow-hidden">
                <div className="p-4 border-b border-border flex items-center justify-between text-xs">
                  <div className="font-medium text-foreground tabular-nums">
                    Task drilldown ({tabData.pagination?.totalCount ?? 0} matching tasks)
                    {metricFilter !== 'ALL' && (
                      <Badge variant="secondary" className="ml-2">
                        Filtered: {metricFilter}
                      </Badge>
                    )}
                  </div>
                </div>
                <div role="region" tabIndex={0} aria-label="Task report drilldown table" className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-muted/40 border-b border-border text-xs text-muted-foreground">
                      <tr>
                        {[
                          { key: 'taskKey', label: 'Key' },
                          { key: 'title', label: 'Title' },
                          { key: 'status', label: 'Status' },
                          { key: 'priority', label: 'Priority' },
                          { key: 'project', label: 'Project' },
                          { key: 'assignees', label: 'Assignees' },
                          { key: 'checklistProgress', label: 'Checklist' },
                          { key: 'approvalStatus', label: 'Approval' },
                          { key: 'loggedMinutes', label: 'Time' },
                          { key: 'dueDate', label: 'Due Date' },
                        ].map((col) => (
                          <th
                            key={col.key}
                            onClick={() => handleSort(col.key)}
                            className="px-4 py-3 font-semibold cursor-pointer hover:text-foreground whitespace-nowrap"
                          >
                            <span className="inline-flex items-center gap-1">
                              {col.label}
                              <ArrowUpDown className="w-3 h-3 opacity-50" />
                            </span>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {(tabData.rows || []).length === 0 ? (
                        <tr>
                          <td colSpan={10} className="px-4 py-10 text-center text-muted-foreground">
                            No tasks matched the selected filters.
                          </td>
                        </tr>
                      ) : (
                        tabData.rows.map((row: any) => (
                          <tr
                            key={row.id}
                            onClick={() => setDrawerTaskId(row.id)}
                            className="hover:bg-muted/30 cursor-pointer transition-colors"
                          >
                            <td className="px-4 py-2.5 font-mono font-semibold text-primary whitespace-nowrap">
                              {row.taskKey}
                            </td>
                            <td className="px-4 py-2.5 font-medium text-foreground max-w-xs truncate">
                              {row.title}
                              {row.isRecurring && <Repeat className="w-3 h-3 inline ml-1.5 text-muted-foreground" />}
                            </td>
                            <td className="px-4 py-2.5 whitespace-nowrap">
                              <Badge variant="outline" className="text-[10px]">
                                {row.status}
                              </Badge>
                            </td>
                            <td className="px-4 py-2.5 whitespace-nowrap">{row.priority}</td>
                            <td className="px-4 py-2.5 whitespace-nowrap text-muted-foreground">{row.project}</td>
                            <td className="px-4 py-2.5 max-w-[160px] truncate">{row.assignees}</td>
                            <td className="px-4 py-2.5 font-mono whitespace-nowrap">{row.checklistProgress}</td>
                            <td className="px-4 py-2.5 whitespace-nowrap">
                              {row.approvalStatus !== 'NONE' ? (
                                <Badge variant="secondary" className="text-[10px]">
                                  {row.approvalStatus}
                                </Badge>
                              ) : (
                                '-'
                              )}
                            </td>
                            <td className="px-4 py-2.5 font-mono whitespace-nowrap">{row.loggedMinutes}m</td>
                            <td className={cn('px-4 py-2.5 whitespace-nowrap font-mono', row.isOverdue && 'text-rose-600 font-bold')}>
                              {row.dueDate || '-'}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
                {tabData.pagination && tabData.pagination.totalPages > 1 && (
                  <div className="p-3 border-t border-border flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">
                      Page {tabData.pagination.page} of {tabData.pagination.totalPages}
                    </span>
                    <div className="flex gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={page <= 1}
                        onClick={() => setPage((p) => p - 1)}
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={page >= tabData.pagination.totalPages}
                        onClick={() => setPage((p) => p + 1)}
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ==================== TAB 3: EMPLOYEE REPORTS ==================== */}
          {activeTab === 'EMPLOYEES' && tabData && (
            <div className="space-y-5">
              {tabData.workloadCriteria && (
                <div className="p-4 rounded-xl border border-border bg-card flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="font-bold text-foreground">Transparent Workload Criteria: </span>
                    <span className="text-muted-foreground">
                      Mode <strong>{tabData.workloadCriteria.calculationMode}</strong> &bull; Free &le;{tabData.workloadCriteria.freeMax} &bull; Balanced {tabData.workloadCriteria.balancedMin}-{tabData.workloadCriteria.balancedMax} &bull; Busy {tabData.workloadCriteria.busyMin}-{tabData.workloadCriteria.busyMax} &bull; Overloaded {tabData.workloadCriteria.overloadedMin}+
                    </span>
                  </div>
                  <Link href="/settings/tasks?tab=workload" className="text-primary font-semibold hover:underline">
                    Configure Thresholds
                  </Link>
                </div>
              )}

              <div className="rounded-2xl border border-border bg-card overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-muted/40 border-b border-border text-[11px] uppercase text-muted-foreground">
                      <tr>
                        {[
                          { key: 'displayName', label: 'Employee' },
                          { key: 'departments', label: 'Departments' },
                          { key: 'assignedTasks', label: 'Assigned' },
                          { key: 'completedTasks', label: 'Completed' },
                          { key: 'pendingTasks', label: 'Pending' },
                          { key: 'overdueTasks', label: 'Overdue' },
                          { key: 'onTimeRatePct', label: 'On-Time %' },
                          { key: 'workloadTier', label: 'Workload' },
                          { key: 'recordedHours', label: 'Task Hours' },
                          { key: 'approvalsDecided', label: 'Approvals' },
                          { key: 'checklistCompletionPct', label: 'Checklist %' },
                        ].map((col) => (
                          <th
                            key={col.key}
                            onClick={() => handleSort(col.key)}
                            className="px-4 py-3 font-semibold cursor-pointer hover:text-foreground whitespace-nowrap"
                          >
                            {col.label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {(tabData.rows || []).length === 0 ? (
                        <tr>
                          <td colSpan={11} className="px-4 py-10 text-center text-muted-foreground">
                            No employee performance rows found.
                          </td>
                        </tr>
                      ) : (
                        tabData.rows.map((emp: any) => (
                          <tr key={emp.userId} className="hover:bg-muted/30">
                            <td className="px-4 py-3 font-semibold text-foreground whitespace-nowrap">
                              {emp.displayName}
                              <div className="text-[10px] font-normal text-muted-foreground">{emp.roleName}</div>
                            </td>
                            <td className="px-4 py-3 text-muted-foreground">{emp.departments}</td>
                            <td className="px-4 py-3 font-mono">{emp.assignedTasks}</td>
                            <td className="px-4 py-3 font-mono text-emerald-600 font-semibold">{emp.completedTasks}</td>
                            <td className="px-4 py-3 font-mono">{emp.pendingTasks}</td>
                            <td className="px-4 py-3 font-mono text-rose-600 font-semibold">{emp.overdueTasks}</td>
                            <td className="px-4 py-3 font-mono">{formatPct(emp.onTimeRatePct)}</td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              <span className={cn('px-2 py-0.5 rounded-full border text-[10px] font-semibold', workloadTierBadge(emp.workloadTier))}>
                                {emp.workloadTier} ({emp.loadScore})
                              </span>
                            </td>
                            <td className="px-4 py-3 font-mono">{emp.recordedHours}h</td>
                            <td className="px-4 py-3 font-mono">
                              {emp.approvalsDecided} ({formatHours(emp.avgApprovalTurnaroundHours)})
                            </td>
                            <td className="px-4 py-3 font-mono">{formatPct(emp.checklistCompletionPct)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* ==================== TAB 4: DEPARTMENT REPORTS ==================== */}
          {activeTab === 'DEPARTMENTS' && tabData && (
            <div className="rounded-2xl border border-border bg-card overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-muted/40 border-b border-border text-[11px] uppercase text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3">Department</th>
                      <th className="px-4 py-3">Lead</th>
                      <th className="px-4 py-3">Members</th>
                      <th className="px-4 py-3">Total Tasks</th>
                      <th className="px-4 py-3">Completed</th>
                      <th className="px-4 py-3">Pending</th>
                      <th className="px-4 py-3">Overdue</th>
                      <th className="px-4 py-3">On-Time %</th>
                      <th className="px-4 py-3">Checklist %</th>
                      <th className="px-4 py-3">Task Hours</th>
                      <th className="px-4 py-3">Pending Approvals</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {(tabData.rows || []).length === 0 ? (
                      <tr>
                        <td colSpan={11} className="px-4 py-10 text-center text-muted-foreground">
                          No workspace departments found.
                        </td>
                      </tr>
                    ) : (
                      tabData.rows.map((dept: any) => (
                        <tr key={dept.departmentId} className="hover:bg-muted/30">
                          <td className="px-4 py-3 font-semibold text-foreground">
                            <div className="flex items-center gap-2">
                              <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: dept.color }} />
                              <span>{dept.name}</span>
                            </div>
                            <div className="text-[10px] text-muted-foreground font-mono">{dept.code}</div>
                          </td>
                          <td className="px-4 py-3 text-muted-foreground">{dept.lead}</td>
                          <td className="px-4 py-3 font-mono">
                            {dept.memberCount}
                            {dept.overloadedMembers > 0 && (
                              <span className="ml-1 text-[10px] text-rose-600">({dept.overloadedMembers} overloaded)</span>
                            )}
                          </td>
                          <td className="px-4 py-3 font-mono">{dept.totalTasks}</td>
                          <td className="px-4 py-3 font-mono text-emerald-600">{dept.completedTasks}</td>
                          <td className="px-4 py-3 font-mono">{dept.pendingTasks}</td>
                          <td className="px-4 py-3 font-mono text-rose-600">{dept.overdueTasks}</td>
                          <td className="px-4 py-3 font-mono">{formatPct(dept.onTimeRatePct)}</td>
                          <td className="px-4 py-3 font-mono">{formatPct(dept.checklistCompletionPct)}</td>
                          <td className="px-4 py-3 font-mono">{dept.recordedHours}h</td>
                          <td className="px-4 py-3 font-mono">{dept.pendingApprovals}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ==================== TAB 5: PROJECT REPORTS ==================== */}
          {activeTab === 'PROJECTS' && tabData && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="p-4 rounded-xl border border-border bg-card">
                  <span className="text-[11px] font-bold uppercase text-muted-foreground">Projects</span>
                  <div className="text-2xl font-extrabold mt-1">{tabData.summary?.totalProjects ?? 0}</div>
                </div>
                <div className="p-4 rounded-xl border border-border bg-card">
                  <span className="text-[11px] font-bold uppercase text-muted-foreground">Avg Progress</span>
                  <div className="text-2xl font-extrabold text-primary mt-1">{tabData.summary?.avgProgressPct ?? 0}%</div>
                </div>
                <div className="p-4 rounded-xl border border-border bg-card">
                  <span className="text-[11px] font-bold uppercase text-muted-foreground">Overdue Tasks</span>
                  <div className="text-2xl font-extrabold text-rose-600 mt-1">{tabData.summary?.totalOverdueTasks ?? 0}</div>
                </div>
                <div className="p-4 rounded-xl border border-border bg-card">
                  <span className="text-[11px] font-bold uppercase text-muted-foreground">Actual Task Hours</span>
                  <div className="text-2xl font-extrabold text-indigo-600 mt-1">{tabData.summary?.totalActualHours ?? 0}h</div>
                </div>
              </div>

              <div className="rounded-2xl border border-border bg-card overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-muted/40 border-b border-border text-[11px] uppercase text-muted-foreground">
                      <tr>
                        <th className="px-4 py-3">Project</th>
                        <th className="px-4 py-3">Lifecycle &amp; Health</th>
                        <th className="px-4 py-3">Overall Progress</th>
                        <th className="px-4 py-3">Tasks (Done / Pend / Late)</th>
                        <th className="px-4 py-3">Milestones</th>
                        <th className="px-4 py-3">Est vs Actual Hours</th>
                        <th className="px-4 py-3">Deadlines (14d)</th>
                        <th className="px-4 py-3">Client Sign-Off</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {(tabData.rows || []).length === 0 ? (
                        <tr>
                          <td colSpan={8} className="px-4 py-10 text-center text-muted-foreground">
                            No projects available in current view.
                          </td>
                        </tr>
                      ) : (
                        tabData.rows.map((proj: any) => (
                          <tr key={proj.projectId} className="hover:bg-muted/30">
                            <td className="px-4 py-3">
                              <Link href={`/projects/${proj.projectId}`} className="font-bold text-primary hover:underline">
                                {proj.name}
                              </Link>
                              <div className="text-[10px] text-muted-foreground font-mono">
                                {proj.key} &bull; {proj.teamMemberCount} members &bull; {proj.departmentCount} depts
                              </div>
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              <Badge variant="outline" className="text-[10px] mr-1">
                                {proj.status}
                              </Badge>
                              <Badge variant="secondary" className="text-[10px]">
                                {proj.progressStatus}
                              </Badge>
                            </td>
                            <td className="px-4 py-3 min-w-[140px]">
                              <div className="flex justify-between text-[11px] mb-1">
                                <span className="font-bold">{proj.progress}%</span>
                                <span className="text-muted-foreground">{proj.progressCalculationMode}</span>
                              </div>
                              <div className="h-1.5 w-full bg-muted rounded-full overflow-hidden">
                                <div className="h-full bg-primary rounded-full" style={{ width: `${proj.progress}%` }} />
                              </div>
                            </td>
                            <td className="px-4 py-3 font-mono whitespace-nowrap">
                              {proj.completedTasks} / {proj.pendingTasks} / <span className="text-rose-600 font-bold">{proj.overdueTasks}</span>
                            </td>
                            <td className="px-4 py-3 font-mono whitespace-nowrap">
                              {proj.milestoneCompleted}/{proj.milestoneTotal} ({formatPct(proj.milestoneProgressPct)})
                            </td>
                            <td className="px-4 py-3 font-mono whitespace-nowrap">
                              {proj.estimatedHours}h / <strong>{proj.actualHours}h</strong>
                            </td>
                            <td className="px-4 py-3 font-mono">{proj.upcomingDeadlinesCount}</td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              <Badge variant="outline" className="text-[10px]">
                                {proj.clientApprovalStatus}
                              </Badge>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* ==================== TAB 6: TIME LOG REPORTS ==================== */}
          {activeTab === 'TIME_LOGS' && tabData && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl border border-indigo-500/25 bg-indigo-500/5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 text-indigo-700 dark:text-indigo-300 font-medium">
                  <Clock className="w-4 h-4 shrink-0" />
                  <span>{tabData.note}</span>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={timeEntryTypeFilter}
                    onChange={(e) => setTimeEntryTypeFilter(e.target.value)}
                    className="h-8 rounded-lg border border-border bg-card px-2 text-xs"
                  >
                    <option value="">All Entry Types</option>
                    <option value="AUTO">Automatic Rules (AUTO)</option>
                    <option value="TIMER">Live Timer (TIMER)</option>
                    <option value="MANUAL">Manual Logs (MANUAL)</option>
                  </select>
                  <label className="flex items-center gap-1.5 cursor-pointer text-xs font-medium">
                    <input
                      type="checkbox"
                      checked={exceedsEstimateOnly}
                      onChange={(e) => setExceedsEstimateOnly(e.target.checked)}
                    />
                    <span>Exceeds Estimate Only</span>
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                <div className="p-4 rounded-xl border border-border bg-card">
                  <span className="text-[10px] font-bold uppercase text-muted-foreground">Recorded Hours</span>
                  <div className="text-xl font-extrabold mt-1">{tabData.summary?.totalRecordedHours ?? 0}h</div>
                </div>
                <div className="p-4 rounded-xl border border-border bg-card">
                  <span className="text-[10px] font-bold uppercase text-muted-foreground">Approved Hours</span>
                  <div className="text-xl font-extrabold text-emerald-600 mt-1">{tabData.summary?.totalApprovedHours ?? 0}h</div>
                </div>
                <div className="p-4 rounded-xl border border-border bg-card">
                  <span className="text-[10px] font-bold uppercase text-muted-foreground">Pending Approval</span>
                  <div className="text-xl font-extrabold text-amber-600 mt-1">{tabData.summary?.pendingApprovalHours ?? 0}h</div>
                </div>
                <div className="p-4 rounded-xl border border-border bg-card">
                  <span className="text-[10px] font-bold uppercase text-muted-foreground">Auto vs Manual</span>
                  <div className="text-sm font-bold mt-2 font-mono">
                    {tabData.summary?.autoHours ?? 0}h / {tabData.summary?.manualHours ?? 0}h
                  </div>
                </div>
                <div className="p-4 rounded-xl border border-border bg-card">
                  <span className="text-[10px] font-bold uppercase text-muted-foreground">Over Estimate</span>
                  <div className="text-xl font-extrabold text-rose-600 mt-1">{tabData.summary?.entriesExceedingEstimate ?? 0}</div>
                </div>
              </div>

              <div className="rounded-2xl border border-border bg-card overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-muted/40 border-b border-border text-[11px] uppercase text-muted-foreground">
                      <tr>
                        <th className="px-4 py-3">Employee</th>
                        <th className="px-4 py-3">Task</th>
                        <th className="px-4 py-3">Project / Dept</th>
                        <th className="px-4 py-3">Est. Mins</th>
                        <th className="px-4 py-3">Recorded</th>
                        <th className="px-4 py-3">Approved</th>
                        <th className="px-4 py-3">Session Window</th>
                        <th className="px-4 py-3">Mode</th>
                        <th className="px-4 py-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {(tabData.rows || []).length === 0 ? (
                        <tr>
                          <td colSpan={9} className="px-4 py-10 text-center text-muted-foreground">
                            No task time tracking entries recorded for this filter.
                          </td>
                        </tr>
                      ) : (
                        tabData.rows.map((te: any) => (
                          <tr key={te.entryId} className="hover:bg-muted/30">
                            <td className="px-4 py-2.5 font-semibold text-foreground">{te.employeeName}</td>
                            <td className="px-4 py-2.5">
                              <button
                                type="button"
                                onClick={() => setDrawerTaskId(te.taskId)}
                                className="font-medium text-primary hover:underline text-left"
                              >
                                {te.taskKey}: {te.taskTitle}
                              </button>
                            </td>
                            <td className="px-4 py-2.5 text-muted-foreground">
                              {te.project} / {te.department}
                            </td>
                            <td className="px-4 py-2.5 font-mono">{te.estimatedMinutes}m</td>
                            <td className="px-4 py-2.5 font-mono font-bold">
                              {te.recordedMinutes}m
                              {te.exceedsEstimate && (
                                <Badge variant="destructive" className="ml-1.5 text-[9px]">
                                  +{te.overageMinutes}m
                                </Badge>
                              )}
                            </td>
                            <td className="px-4 py-2.5 font-mono text-emerald-600">{te.approvedMinutes}m</td>
                            <td className="px-4 py-2.5 font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                              {te.startedAt ? new Date(te.startedAt).toLocaleString() : '-'}
                            </td>
                            <td className="px-4 py-2.5">
                              <Badge variant="outline" className="text-[10px]">{te.entryType}</Badge>
                            </td>
                            <td className="px-4 py-2.5">
                              <Badge variant={te.approvalStatus === 'APPROVED' ? 'default' : 'secondary'} className="text-[10px]">
                                {te.approvalStatus}
                              </Badge>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* ==================== TAB 7: APPROVAL REPORTS ==================== */}
          {activeTab === 'APPROVALS' && tabData && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                <div className="p-4 rounded-xl border border-border bg-surface">
                  <span className="text-xs font-medium text-muted-foreground">Total requests</span>
                  <div className="text-xl font-semibold mt-1 tabular-nums">{tabData.summary?.totalRequests ?? 0}</div>
                </div>
                <div className="p-4 rounded-xl border border-border bg-surface">
                  <span className="text-xs font-medium text-muted-foreground">Pending</span>
                  <div className="text-xl font-semibold text-warning mt-1 tabular-nums">{tabData.summary?.pendingCount ?? 0}</div>
                </div>
                <div className="p-4 rounded-xl border border-border bg-surface">
                  <span className="text-xs font-medium text-muted-foreground">Approved</span>
                  <div className="text-xl font-semibold text-success mt-1 tabular-nums">{tabData.summary?.approvedCount ?? 0}</div>
                </div>
                <div className="p-4 rounded-xl border border-border bg-surface">
                  <span className="text-xs font-medium text-muted-foreground">Approval rate</span>
                  <div className="text-xl font-semibold text-primary-ink mt-1 tabular-nums">{formatPct(tabData.summary?.approvalRatePct)}</div>
                </div>
                <div className="p-4 rounded-xl border border-border bg-surface">
                  <span className="text-xs font-medium text-muted-foreground">Avg turnaround</span>
                  <div className="text-xl font-semibold mt-1 tabular-nums">{formatHours(tabData.summary?.avgTurnaroundHours)}</div>
                </div>
              </div>

              <div className="rounded-xl border border-border bg-surface overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-muted/40 border-b border-border text-xs text-muted-foreground">
                      <tr>
                        <th className="px-4 py-3">ID</th>
                        <th className="px-4 py-3">Title / Task</th>
                        <th className="px-4 py-3">Module</th>
                        <th className="px-4 py-3">Workflow</th>
                        <th className="px-4 py-3">Requester</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3">Stage</th>
                        <th className="px-4 py-3">Last Reviewer</th>
                        <th className="px-4 py-3">Turnaround</th>
                        <th className="px-4 py-3">Requested</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {(tabData.rows || []).length === 0 ? (
                        <tr>
                          <td colSpan={10} className="px-4 py-10 text-center text-muted-foreground">
                            No approval records matched your filters.
                          </td>
                        </tr>
                      ) : (
                        tabData.rows.map((req: any) => (
                          <tr key={req.requestId} className="hover:bg-muted/30">
                            <td className="px-4 py-2.5 font-mono text-muted-foreground">{req.shortId}</td>
                            <td className="px-4 py-2.5 font-medium text-foreground">{req.title}</td>
                            <td className="px-4 py-2.5"><Badge variant="outline" className="text-[10px]">{req.module}</Badge></td>
                            <td className="px-4 py-2.5 text-muted-foreground">{req.workflowName}</td>
                            <td className="px-4 py-2.5">{req.requester}</td>
                            <td className="px-4 py-2.5">
                              <Badge variant={req.status === 'APPROVED' ? 'default' : req.status === 'REJECTED' ? 'destructive' : 'secondary'} className="text-[10px]">
                                {req.status}
                              </Badge>
                            </td>
                            <td className="px-4 py-2.5 font-mono">{req.stage}</td>
                            <td className="px-4 py-2.5">{req.lastApprover}</td>
                            <td className="px-4 py-2.5 font-mono">{formatHours(req.turnaroundHours)}</td>
                            <td className="px-4 py-2.5 font-mono">{req.requestedAt}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* ==================== TAB 8: SAVED & SCHEDULED REPORTS ==================== */}
          {activeTab === 'SAVED' && (
            <div className="space-y-6">
              {/* Saved Custom Reports */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-medium text-foreground tabular-nums">
                    Saved &amp; shared reports ({savedReports.length})
                  </h2>
                </div>

                {savedReports.length === 0 ? (
                  <EmptyStatePanel
                    variant="reports"
                    title="No saved reports yet"
                    description="Create a report with custom filters, grouping, or scheduled delivery to access it here."
                    action={
                      canManageReports ? (
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => {
                            setEditingReport(null);
                            setBuilderOpen(true);
                          }}
                        >
                          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                          Create report
                        </Button>
                      ) : undefined
                    }
                  />
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                    {savedReports.map((rep) => (
                      <div key={rep.id} className="p-4 rounded-xl border border-border bg-surface space-y-3 flex flex-col justify-between">
                        <div className="space-y-1.5">
                          <div className="flex items-start justify-between gap-2">
                            <span className="font-bold text-sm text-foreground">{rep.name}</span>
                            <Badge variant="outline" className="text-[10px] shrink-0">
                              {rep.reportType || rep.category}
                            </Badge>
                          </div>
                          {rep.description && (
                            <p className="text-[11px] text-muted-foreground line-clamp-2">{rep.description}</p>
                          )}
                          <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
                            <span>Visibility: <strong>{rep.visibility}</strong></span>
                            <span>&bull;</span>
                            <span>Runs: {rep._count?.runs ?? 0}</span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-border">
                          <Button size="sm" variant="primary" className="h-7 px-2 text-[11px] gap-1" onClick={() => handleRunSavedOrStandard(rep)}>
                            <Play className="w-3 h-3" /> Run
                          </Button>
                          {canManageReports && (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 px-2 text-[11px] gap-1"
                                onClick={() => {
                                  setEditingReport(rep);
                                  setBuilderOpen(true);
                                }}
                              >
                                <Edit3 className="w-3 h-3" /> Edit
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 px-2 text-[11px]"
                                onClick={() => handleRenameReport(rep)}
                                title="Rename"
                              >
                                Rename
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 px-2 text-[11px]"
                                onClick={() => handleDuplicateReport(rep)}
                                title="Duplicate"
                              >
                                <Copy className="w-3 h-3" />
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 px-2 text-[11px]"
                                onClick={() => setShareTarget(rep)}
                                title="Share"
                              >
                                <Share2 className="w-3 h-3" />
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 px-2 text-[11px]"
                                onClick={() => setScheduleTarget(rep)}
                                title="Schedule"
                              >
                                <CalendarClock className="w-3 h-3" />
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-destructive"
                                onClick={async () => {
                                  if (activeWorkspaceId && confirm(`Delete report "${rep.name}"?`)) {
                                    await reportsApi.deleteReport(activeWorkspaceId, rep.id);
                                    loadActiveTabData();
                                  }
                                }}
                                title="Delete"
                              >
                                <Trash2 className="w-3 h-3" />
                              </Button>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Built-in Standard Reports */}
              <div className="space-y-3">
                <h2 className="text-sm font-bold text-foreground">Standard Platform Templates</h2>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {standardReports.map((rep) => (
                    <div
                      key={rep.id}
                      onClick={() => handleRunSavedOrStandard(rep)}
                      className="p-4 rounded-xl border border-border bg-card hover:border-primary cursor-pointer transition-all space-y-1.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-xs text-foreground">{rep.name}</span>
                        <Play className="w-3.5 h-3.5 text-primary" />
                      </div>
                      <p className="text-[11px] text-muted-foreground">{rep.description}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Scheduled Deliveries */}
              <div className="space-y-3">
                <h2 className="text-sm font-bold text-foreground">
                  Scheduled Report Deliveries ({schedules.length})
                </h2>
                {schedules.length === 0 ? (
                  <div className="p-6 rounded-xl border border-dashed border-border text-xs text-muted-foreground text-center">
                    No active report schedules. Open any saved report and click the calendar icon to schedule Daily, Weekly, or Monthly delivery.
                  </div>
                ) : (
                  <div className="rounded-2xl border border-border bg-card overflow-hidden">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-muted/40 border-b border-border text-[11px] uppercase text-muted-foreground">
                        <tr>
                          <th className="px-4 py-3">Schedule</th>
                          <th className="px-4 py-3">Report</th>
                          <th className="px-4 py-3">Cadence</th>
                          <th className="px-4 py-3">Channels</th>
                          <th className="px-4 py-3">Format</th>
                          <th className="px-4 py-3">Last Status</th>
                          <th className="px-4 py-3">Next Run</th>
                          <th className="px-4 py-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {schedules.map((sch) => (
                          <tr key={sch.id} className="hover:bg-muted/20">
                            <td className="px-4 py-2.5 font-semibold">{sch.name}</td>
                            <td className="px-4 py-2.5 text-muted-foreground">{sch.report?.name || sch.reportId}</td>
                            <td className="px-4 py-2.5 font-mono">{sch.frequency} ({String(sch.hour).padStart(2, '0')}:{String(sch.minute).padStart(2, '0')})</td>
                            <td className="px-4 py-2.5">{(sch.channels || []).join(', ')}</td>
                            <td className="px-4 py-2.5"><Badge variant="outline" className="text-[10px]">{sch.format}</Badge></td>
                            <td className="px-4 py-2.5">
                              {sch.lastStatus ? (
                                <Badge variant={sch.lastStatus === 'SENT' ? 'default' : 'secondary'} className="text-[10px]">
                                  {sch.lastStatus}
                                </Badge>
                              ) : (
                                'Pending'
                              )}
                            </td>
                            <td className="px-4 py-2.5 font-mono text-[11px]">
                              {sch.nextRunAt ? new Date(sch.nextRunAt).toLocaleString() : '-'}
                            </td>
                            <td className="px-4 py-2.5 text-right space-x-1">
                              {canManageReports && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-7 px-2 text-[11px]"
                                  onClick={async () => {
                                    if (!activeWorkspaceId) return;
                                    const res = await reportsApi.runScheduleNow(activeWorkspaceId, sch.id);
                                    setNotice(`Schedule executed: status ${res.status}`);
                                    loadActiveTabData();
                                  }}
                                >
                                  Run Now
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-[11px]"
                                onClick={async () => {
                                  if (!activeWorkspaceId) return;
                                  const rows = await reportsApi.listScheduleDeliveries(activeWorkspaceId, sch.id);
                                  setDeliveriesPreview({ scheduleName: sch.name, rows });
                                }}
                              >
                                Logs
                              </Button>
                              {canManageReports && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 px-2 text-destructive"
                                  onClick={async () => {
                                    if (!activeWorkspaceId) return;
                                    await reportsApi.deleteSchedule(activeWorkspaceId, sch.id);
                                    loadActiveTabData();
                                  }}
                                >
                                  <Trash2 className="w-3 h-3" />
                                </Button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Executed Custom / Standard Report Preview Table */}
              {adhocRunResult && (
                <div className="p-4 rounded-2xl border border-primary/30 bg-card space-y-3">
                  <div className="flex items-center justify-between border-b border-border pb-3">
                    <div>
                      <h3 className="font-bold text-sm text-foreground">{adhocRunResult.reportName}</h3>
                      <p className="text-[11px] text-muted-foreground">
                        {adhocRunResult.result.totalCount} records in {adhocRunResult.durationMs}ms &bull;{' '}
                        {adhocRunResult.result.metadata?.appliedFiltersSummary}
                      </p>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-muted/40 border-b border-border text-[11px] uppercase text-muted-foreground">
                        <tr>
                          {adhocRunResult.result.headers.map((h) => (
                            <th key={h.key} className="px-3 py-2 font-semibold whitespace-nowrap">
                              {h.label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border font-mono text-[11px]">
                        {adhocRunResult.result.rows.slice(0, 100).map((row, i) => (
                          <tr key={i} className="hover:bg-muted/20">
                            {adhocRunResult.result.headers.map((h) => (
                              <td key={h.key} className="px-3 py-2 whitespace-nowrap">
                                {String(row[h.key] ?? '-')}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {deliveriesPreview && (
                <div className="p-4 rounded-2xl border border-border bg-card space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <h4 className="font-bold">Delivery Audit Log: {deliveriesPreview.scheduleName}</h4>
                    <button onClick={() => setDeliveriesPreview(null)}><X className="w-4 h-4" /></button>
                  </div>
                  {deliveriesPreview.rows.length === 0 ? (
                    <p className="text-muted-foreground">No delivery attempts recorded yet.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {deliveriesPreview.rows.map((d: any) => (
                        <div key={d.id} className="flex items-center justify-between p-2 rounded-lg bg-muted/25">
                          <span>{d.recipientLabel} via <strong>{d.channel}</strong> ({d.format})</span>
                          <div className="flex items-center gap-2">
                            {d.errorMessage && <span className="text-rose-600 text-[10px]">{d.errorMessage}</span>}
                            <Badge variant={d.status === 'SENT' ? 'default' : 'secondary'} className="text-[10px]">
                              {d.status}
                            </Badge>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Modals & Drawers */}
      <ReportBuilderModal
        isOpen={builderOpen}
        onClose={() => setBuilderOpen(false)}
        initialReport={editingReport}
        initialFilters={currentFilters()}
        metadata={metadata}
        canSaveWorkspace={canManageReports}
        onGenerateReport={handleGenerateFromBuilder}
        onSaveReport={handleSaveFromBuilder}
      />

      {activeWorkspaceId && (
        <>
          <ShareReportModal
            isOpen={Boolean(shareTarget)}
            onClose={() => setShareTarget(null)}
            workspaceId={activeWorkspaceId}
            report={shareTarget}
            employees={metadata?.employees || []}
            onShared={() => loadActiveTabData()}
          />

          <ScheduleReportModal
            isOpen={Boolean(scheduleTarget)}
            onClose={() => setScheduleTarget(null)}
            workspaceId={activeWorkspaceId}
            report={scheduleTarget}
            employees={metadata?.employees || []}
            onScheduleSaved={() => {
              setNotice('Report schedule created successfully.');
              loadActiveTabData();
            }}
          />

          <PinToDashboardModal
            isOpen={pinModalOpen}
            onClose={() => setPinModalOpen(false)}
            workspaceId={activeWorkspaceId}
            reportTitle={activeSavedReport?.name || `${TABS.find((t) => t.id === activeTab)?.label || 'Overview'} Summary`}
            reportType={tabToReportType()}
          />
        </>
      )}

      <TaskDetailDrawer
        workspaceId={activeWorkspaceId || ''}
        taskId={drawerTaskId}
        isOpen={Boolean(drawerTaskId)}
        onClose={() => setDrawerTaskId(null)}
        onTaskUpdated={() => loadActiveTabData()}
      />

      <Dialog
        open={Boolean(renameTarget)}
        onClose={() => {
          if (!renaming) setRenameTarget(null);
        }}
        title="Rename report"
        description="Update the display title shown across workspace views and schedules."
        className="max-w-sm"
      >
        <form onSubmit={handleConfirmRename} className="space-y-4">
          <Input
            id="analytics-report-rename"
            label="Report name"
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            required
            autoFocus
          />
          <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={renaming}
              onClick={() => setRenameTarget(null)}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={renaming}>
              Save name
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
