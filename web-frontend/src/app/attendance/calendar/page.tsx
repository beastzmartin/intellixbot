'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Bookmark,
  Calendar,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Download,
  FileEdit,
  Filter,
  Printer,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { TIMEZONE_NOT_LOADED, useAttendanceTimezone } from '@/lib/attendance/useAttendanceTimezone';
import { wallTimeToUtcIso } from '@/lib/attendance/wallTime';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { useAuth } from '@/lib/auth/AuthContext';
import { useRealtime } from '@/lib/realtime/RealtimeProvider';
import { useRealtimeChannel, useRealtimeUser } from '@/lib/realtime/useRealtime';
import {
  AttendanceCalendarEmployeeResponse,
  AttendanceCalendarHeatmapResponse,
  AttendanceCalendarMatrixResponse,
  AttendanceCalendarPreferences,
  AttendanceCalendarQuery,
  AttendanceCalendarSavedView,
  AttendanceCommandCenterFilterOptionsResponse,
  CalendarDisplayMode,
  CalendarHeatmapMetric,
  CalendarMatrixGroupBy,
  CalendarViewMode,
  hrApi,
} from '@/lib/api/hr.api';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { EmployeeAttendanceDrawer } from '@/components/attendance/command-center/EmployeeAttendanceDrawer';
import {
  CALENDAR_STATUS_META,
  CalendarSummaryAndLegend,
  DISPLAY_MODE_OPTIONS,
  EmployeeCalendarGrid,
  OrganizationAttendanceMatrix,
  YearlyHeatmapGrid,
} from '@/components/attendance/calendar';

type CalendarTabMode = 'MONTHLY' | 'WEEKLY' | 'DAILY' | 'YEARLY' | 'CUSTOM' | 'MATRIX';

const INDICATOR_OPTIONS: Array<{ key: string; label: string }> = [
  { key: 'shift', label: 'Shift' },
  { key: 'leave', label: 'Leave' },
  { key: 'holiday', label: 'Holiday' },
  { key: 'late', label: 'Late' },
  { key: 'overtime', label: 'Overtime' },
  { key: 'missingPunch', label: 'Missing punch' },
  { key: 'verification', label: 'Verification' },
  { key: 'correction', label: 'Correction' },
  { key: 'lock', label: 'Period lock' },
  { key: 'compOff', label: 'Comp-off' },
  { key: 'offline', label: 'Offline sync' },
];

const STATUS_FILTER_OPTIONS = [
  'PRESENT',
  'LATE',
  'ABSENT',
  'HALF_DAY',
  'ON_LEAVE',
  'HOLIDAY',
  'WEEKLY_OFF',
  'WFH',
  'REMOTE',
  'FIELD',
  'ON_DUTY',
  'MISSING_PUNCH',
  'PENDING_VERIFICATION',
  'PENDING_CORRECTION',
  'UPCOMING_SHIFT',
  'NOT_CHECKED_IN',
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function addDaysKey(dateKey: string, delta: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + delta));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

function monthLabel(year: number, month: number): string {
  return new Date(Date.UTC(year, Math.max(0, month - 1), 1)).toLocaleDateString([], {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export default function AttendanceCalendarPage() {
  const { activeWorkspaceId, workspaceEpoch, hasPermission } = useWorkspace();
  const timezone = useAttendanceTimezone(activeWorkspaceId);
  const { user } = useAuth();
  const { status: realtimeStatus } = useRealtime();

  const canViewTeam = hasPermission('attendance.approve') || hasPermission('attendance.manage') || hasPermission('attendance.edit');
  const canBulkCorrect = hasPermission('attendance.edit') || hasPermission('attendance.manage') || hasPermission('attendance.approve');

  const now = new Date();
  const todayIso = `${now.getUTCFullYear()}-${pad2(now.getUTCMonth() + 1)}-${pad2(now.getUTCDate())}`;

  const [tabMode, setTabMode] = useState<CalendarTabMode>('MONTHLY');
  const [displayMode, setDisplayMode] = useState<CalendarDisplayMode>('ATTENDANCE');
  const [year, setYear] = useState<number>(now.getUTCFullYear());
  const [month, setMonth] = useState<number>(now.getUTCMonth() + 1);
  const [anchorDate, setAnchorDate] = useState<string>(todayIso);
  const [customStart, setCustomStart] = useState<string>(`${now.getUTCFullYear()}-${pad2(now.getUTCMonth() + 1)}-01`);
  const [customEnd, setCustomEnd] = useState<string>(todayIso);
  const [heatmapMetric, setHeatmapMetric] = useState<CalendarHeatmapMetric>('STATUS');
  const [matrixGroupBy, setMatrixGroupBy] = useState<CalendarMatrixGroupBy>('NONE');
  const [density, setDensity] = useState<'COMPACT' | 'STANDARD' | 'COMFORTABLE'>('STANDARD');
  const [matrixPage, setMatrixPage] = useState<number>(1);
  const [matrixPageSize, setMatrixPageSize] = useState<number>(25);

  const [visibleIndicators, setVisibleIndicators] = useState<string[]>(
    INDICATOR_OPTIONS.map((i) => i.key),
  );
  const [showFilters, setShowFilters] = useState<boolean>(false);
  const [showIndicatorsPanel, setShowIndicatorsPanel] = useState<boolean>(false);

  const [filters, setFilters] = useState<{
    employeeId: string;
    search: string;
    branchId: string;
    locationId: string;
    departmentId: string;
    teamId: string;
    managerId: string;
    employmentType: string;
    shiftId: string;
    policyId: string;
    status: string;
    workMode: string;
    verificationMethod: string;
    leaveStatus: string;
    payrollPeriodStatus: string;
    hasExceptions: boolean;
  }>({
    employeeId: '',
    search: '',
    branchId: '',
    locationId: '',
    departmentId: '',
    teamId: '',
    managerId: '',
    employmentType: '',
    shiftId: '',
    policyId: '',
    status: '',
    workMode: '',
    verificationMethod: '',
    leaveStatus: '',
    payrollPeriodStatus: '',
    hasExceptions: false,
  });

  const [filterOptions, setFilterOptions] = useState<AttendanceCommandCenterFilterOptionsResponse | null>(null);
  const [savedViews, setSavedViews] = useState<AttendanceCalendarSavedView[]>([]);
  const [activeViewId, setActiveViewId] = useState<string>('');
  const [empCalData, setEmpCalData] = useState<AttendanceCalendarEmployeeResponse | null>(null);
  const [heatmapData, setHeatmapData] = useState<AttendanceCalendarHeatmapResponse | null>(null);
  const [matrixData, setMatrixData] = useState<AttendanceCalendarMatrixResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [exporting, setExporting] = useState<boolean>(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Selection for calendar multi-date selection & matrix bulk ops
  const [selectionMode, setSelectionMode] = useState<boolean>(false);
  const [selectedDateKeys, setSelectedDateKeys] = useState<Set<string>>(new Set());
  const [selectedEmployeeIds, setSelectedEmployeeIds] = useState<Set<string>>(new Set());
  const [selectedCellKeys, setSelectedCellKeys] = useState<Set<string>>(new Set());

  // Drawer & Modals
  const [drawerTarget, setDrawerTarget] = useState<{ employeeId: string; dateKey: string } | null>(null);
  const [saveViewOpen, setSaveViewOpen] = useState<boolean>(false);
  const [saveViewName, setSaveViewName] = useState<string>('');
  const [saveViewScope, setSaveViewScope] = useState<'PERSONAL' | 'WORKSPACE'>('PERSONAL');
  const [savingView, setSavingView] = useState<boolean>(false);

  const [bulkModalOpen, setBulkModalOpen] = useState<boolean>(false);
  const [bulkStatus, setBulkStatus] = useState<string>('PRESENT');
  const [bulkWorkMode, setBulkWorkMode] = useState<string>('ON_SITE');
  const [bulkCheckIn, setBulkCheckIn] = useState<string>('09:00');
  const [bulkCheckOut, setBulkCheckOut] = useState<string>('18:00');
  const [bulkApplyTimes, setBulkApplyTimes] = useState<boolean>(false);
  const [bulkReason, setBulkReason] = useState<string>('');
  const [bulkBusy, setBulkBusy] = useState<boolean>(false);

  const reqSeqRef = useRef<number>(0);
  const debounceTimerRef = useRef<number | null>(null);

  const showToast = useCallback((type: 'success' | 'error', text: string) => {
    setBanner({ type, text });
    window.setTimeout(() => setBanner(null), 4500);
  }, []);

  const buildQuery = useCallback(
    (overrides?: Partial<AttendanceCalendarQuery>): AttendanceCalendarQuery => {
      const q: AttendanceCalendarQuery = {
        view: (tabMode === 'MATRIX' ? 'MONTHLY' : tabMode) as CalendarViewMode,
        displayMode,
        year,
        month,
        date: tabMode === 'DAILY' || tabMode === 'WEEKLY' ? anchorDate : undefined,
        startDate: tabMode === 'CUSTOM' ? customStart : undefined,
        endDate: tabMode === 'CUSTOM' ? customEnd : undefined,
        heatmapMetric: tabMode === 'YEARLY' ? heatmapMetric : undefined,
        matrixGroupBy: tabMode === 'MATRIX' ? matrixGroupBy : undefined,
        density: tabMode === 'MATRIX' ? density : undefined,
        page: tabMode === 'MATRIX' ? matrixPage : undefined,
        pageSize: tabMode === 'MATRIX' ? matrixPageSize : undefined,
        employeeId: tabMode !== 'MATRIX' && filters.employeeId ? filters.employeeId : undefined,
        search: filters.search.trim() || undefined,
        branchId: filters.branchId || undefined,
        locationId: filters.locationId || undefined,
        departmentId: filters.departmentId || undefined,
        teamId: filters.teamId || undefined,
        managerId: filters.managerId || undefined,
        employmentType: filters.employmentType || undefined,
        shiftId: filters.shiftId || undefined,
        policyId: filters.policyId || undefined,
        status: filters.status || undefined,
        workMode: filters.workMode || undefined,
        verificationMethod: filters.verificationMethod || undefined,
        leaveStatus: filters.leaveStatus || undefined,
        payrollPeriodStatus: filters.payrollPeriodStatus || undefined,
        hasExceptions: filters.hasExceptions || undefined,
        ...overrides,
      };
      return q;
    },
    [
      tabMode,
      displayMode,
      year,
      month,
      anchorDate,
      customStart,
      customEnd,
      heatmapMetric,
      matrixGroupBy,
      density,
      matrixPage,
      matrixPageSize,
      filters,
    ],
  );

  // Load filter options, saved views, and user workspace display preferences
  useEffect(() => {
    if (!activeWorkspaceId) return;
    Promise.allSettled([
      hrApi.getAttendanceCommandCenterFilterOptions(activeWorkspaceId),
      hrApi.listAttendanceCalendarViews(activeWorkspaceId),
      hrApi.getAttendanceCalendarPreferences(activeWorkspaceId),
    ]).then(([optsRes, viewsRes, prefsRes]) => {
      if (optsRes.status === 'fulfilled' && optsRes.value) {
        setFilterOptions(optsRes.value);
      }
      if (viewsRes.status === 'fulfilled' && Array.isArray(viewsRes.value)) {
        setSavedViews(viewsRes.value);
      }
      if (prefsRes.status === 'fulfilled' && prefsRes.value) {
        const p: AttendanceCalendarPreferences = prefsRes.value;
        if (p.defaultDisplayMode) setDisplayMode(p.defaultDisplayMode);
        if (p.density) setDensity(p.density);
        if (Array.isArray(p.visibleIndicators) && p.visibleIndicators.length > 0) {
          setVisibleIndicators(p.visibleIndicators);
        }
        if (p.defaultView && ['MONTHLY', 'WEEKLY', 'DAILY', 'YEARLY', 'CUSTOM'].includes(p.defaultView)) {
          setTabMode(p.defaultView);
        }
      }
    });
  }, [activeWorkspaceId, workspaceEpoch]);

  const loadCalendarData = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!activeWorkspaceId) {
        setLoading(false);
        return;
      }
      const seq = ++reqSeqRef.current;
      try {
        if (!opts?.silent) setLoading(true);
        else setRefreshing(true);

        const q = buildQuery();
        if (tabMode === 'MATRIX') {
          const mat = await hrApi.getAttendanceCalendarMatrix(activeWorkspaceId, q);
          if (reqSeqRef.current !== seq) return;
          setMatrixData(mat);
          if (!mat.capabilities?.canViewTeamOrOrgMetrics) {
            setTabMode('MONTHLY');
          }
        } else if (tabMode === 'YEARLY') {
          const hm = await hrApi.getAttendanceCalendarHeatmap(activeWorkspaceId, q);
          if (reqSeqRef.current !== seq) return;
          setHeatmapData(hm);
        } else {
          const empCal = await hrApi.getAttendanceCalendarEmployee(activeWorkspaceId, q);
          if (reqSeqRef.current !== seq) return;
          setEmpCalData(empCal);
          if (!filters.employeeId && empCal.employee?.id) {
            setFilters((prev) => (prev.employeeId ? prev : { ...prev, employeeId: empCal.employee.id }));
          }
        }
      } catch (err: any) {
        if (reqSeqRef.current !== seq) return;
        showToast('error', err?.message || 'Failed to load attendance calendar data.');
      } finally {
        if (reqSeqRef.current === seq) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [activeWorkspaceId, tabMode, buildQuery, filters.employeeId, showToast],
  );

  useEffect(() => {
    loadCalendarData();
  }, [loadCalendarData, workspaceEpoch]);

  // Debounced real-time refresh when Attendance / Leave / Payroll updates happen
  const scheduleRealtimeRefresh = useCallback(() => {
    if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = window.setTimeout(() => {
      loadCalendarData({ silent: true });
    }, 450);
  }, [loadCalendarData]);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
    };
  }, []);

  const realtimeHandlers = useMemo(
    () => ({
      'attendance.checked_in': scheduleRealtimeRefresh,
      'attendance.checked_out': scheduleRealtimeRefresh,
      'attendance.break_started': scheduleRealtimeRefresh,
      'attendance.break_ended': scheduleRealtimeRefresh,
      'attendance.manual_updated': scheduleRealtimeRefresh,
      'attendance.bulk_corrected': scheduleRealtimeRefresh,
      'attendance.exception.resolved': scheduleRealtimeRefresh,
      'attendance.regularization.requested': scheduleRealtimeRefresh,
      'attendance.regularization.approved': scheduleRealtimeRefresh,
      'attendance.regularization.rejected': scheduleRealtimeRefresh,
      'attendance.verification.flagged': scheduleRealtimeRefresh,
      'attendance.verification.decided': scheduleRealtimeRefresh,
      'leave.request.approved': scheduleRealtimeRefresh,
      'leave.request.rejected': scheduleRealtimeRefresh,
      'hrms.attendance_period.locked': scheduleRealtimeRefresh,
      'hrms.attendance_period.unlocked': scheduleRealtimeRefresh,
      'hrms.payroll.finalized': scheduleRealtimeRefresh,
    }),
    [scheduleRealtimeRefresh],
  );

  useRealtimeChannel(activeWorkspaceId ? `workspace:${activeWorkspaceId}` : null, realtimeHandlers);
  useRealtimeUser(user?.id || null, realtimeHandlers);

  // Navigation Handlers
  const handlePrevPeriod = () => {
    if (tabMode === 'YEARLY') {
      setYear((y) => y - 1);
      return;
    }
    if (tabMode === 'DAILY') {
      const next = addDaysKey(anchorDate, -1);
      setAnchorDate(next);
      setYear(Number(next.slice(0, 4)));
      setMonth(Number(next.slice(5, 7)));
      return;
    }
    if (tabMode === 'WEEKLY') {
      const next = addDaysKey(anchorDate, -7);
      setAnchorDate(next);
      setYear(Number(next.slice(0, 4)));
      setMonth(Number(next.slice(5, 7)));
      return;
    }
    if (month === 1) {
      setYear((y) => y - 1);
      setMonth(12);
    } else {
      setMonth((m) => m - 1);
    }
    setMatrixPage(1);
  };

  const handleNextPeriod = () => {
    if (tabMode === 'YEARLY') {
      setYear((y) => y + 1);
      return;
    }
    if (tabMode === 'DAILY') {
      const next = addDaysKey(anchorDate, 1);
      setAnchorDate(next);
      setYear(Number(next.slice(0, 4)));
      setMonth(Number(next.slice(5, 7)));
      return;
    }
    if (tabMode === 'WEEKLY') {
      const next = addDaysKey(anchorDate, 7);
      setAnchorDate(next);
      setYear(Number(next.slice(0, 4)));
      setMonth(Number(next.slice(5, 7)));
      return;
    }
    if (month === 12) {
      setYear((y) => y + 1);
      setMonth(1);
    } else {
      setMonth((m) => m + 1);
    }
    setMatrixPage(1);
  };

  const handleToday = () => {
    const t = new Date();
    const k = `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`;
    setYear(t.getUTCFullYear());
    setMonth(t.getUTCMonth() + 1);
    setAnchorDate(k);
    setMatrixPage(1);
  };

  const handlePersistPreferences = async () => {
    if (!activeWorkspaceId) return;
    try {
      await hrApi.updateAttendanceCalendarPreferences(activeWorkspaceId, {
        defaultDisplayMode: displayMode,
        defaultView: (tabMode === 'MATRIX' ? 'MONTHLY' : tabMode) as CalendarViewMode,
        density,
        visibleIndicators,
      });
      showToast('success', 'Default calendar display preferences saved.');
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to save preferences.');
    }
  };

  const handleSaveView = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !saveViewName.trim()) return;
    try {
      setSavingView(true);
      const created = await hrApi.createAttendanceCalendarView(activeWorkspaceId, {
        name: saveViewName.trim(),
        shareScope: saveViewScope,
        filters,
        grouping: { matrixGroupBy },
        configuration: { tabMode, displayMode, density, heatmapMetric, visibleIndicators },
      });
      setSavedViews((prev) => [created, ...prev]);
      setActiveViewId(created.id);
      setSaveViewName('');
      setSaveViewOpen(false);
      showToast('success', `Saved view "${created.name}".`);
    } catch (err: any) {
      showToast('error', err?.message || 'Could not save calendar view.');
    } finally {
      setSavingView(false);
    }
  };

  const handleApplySavedView = (view: AttendanceCalendarSavedView) => {
    setActiveViewId(view.id);
    const f = view.filters || {};
    setFilters((prev) => ({
      ...prev,
      employeeId: f.employeeId ?? prev.employeeId,
      search: f.search ?? '',
      branchId: f.branchId ?? '',
      locationId: f.locationId ?? '',
      departmentId: f.departmentId ?? '',
      teamId: f.teamId ?? '',
      managerId: f.managerId ?? '',
      employmentType: f.employmentType ?? '',
      shiftId: f.shiftId ?? '',
      policyId: f.policyId ?? '',
      status: f.status ?? '',
      workMode: f.workMode ?? '',
      verificationMethod: f.verificationMethod ?? '',
      leaveStatus: f.leaveStatus ?? '',
      payrollPeriodStatus: f.payrollPeriodStatus ?? '',
      hasExceptions: Boolean(f.hasExceptions),
    }));
    const cfg = view.configuration || {};
    if (cfg.tabMode) setTabMode(cfg.tabMode);
    if (cfg.displayMode) setDisplayMode(cfg.displayMode);
    if (cfg.density) setDensity(cfg.density);
    if (cfg.heatmapMetric) setHeatmapMetric(cfg.heatmapMetric);
    if (Array.isArray(cfg.visibleIndicators)) setVisibleIndicators(cfg.visibleIndicators);
    if (view.grouping?.matrixGroupBy) setMatrixGroupBy(view.grouping.matrixGroupBy);
    setMatrixPage(1);
  };

  const handleDeleteSavedView = async (viewId: string) => {
    if (!activeWorkspaceId) return;
    try {
      await hrApi.deleteAttendanceCalendarView(activeWorkspaceId, viewId);
      setSavedViews((prev) => prev.filter((v) => v.id !== viewId));
      if (activeViewId === viewId) setActiveViewId('');
      showToast('success', 'Saved view removed.');
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to delete saved view.');
    }
  };

  // Multi-select handlers
  const handleToggleDateSelection = (dateKey: string) => {
    setSelectedDateKeys((prev) => {
      const next = new Set(prev);
      if (next.has(dateKey)) next.delete(dateKey);
      else next.add(dateKey);
      return next;
    });
  };

  const handleToggleCellSelection = (employeeId: string, dateKey: string) => {
    const key = `${employeeId}:${dateKey}`;
    setSelectedCellKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleToggleEmployeeRow = (employeeId: string) => {
    setSelectedEmployeeIds((prev) => {
      const next = new Set(prev);
      if (next.has(employeeId)) next.delete(employeeId);
      else next.add(employeeId);
      return next;
    });
  };

  const handleSelectVisibleAll = () => {
    if (!matrixData) return;
    setSelectedEmployeeIds(new Set(matrixData.rows.map((r) => r.employee.id)));
  };

  const handleClearSelection = () => {
    setSelectedEmployeeIds(new Set());
    setSelectedCellKeys(new Set());
    setSelectedDateKeys(new Set());
  };

  // Export CSV across full scoped dataset
  const handleExportCsv = async () => {
    if (!activeWorkspaceId) return;
    try {
      setExporting(true);
      const q = buildQuery({
        selectedDates: selectedDateKeys.size > 0 ? Array.from(selectedDateKeys).join(',') : undefined,
        selectedEmployeeIds: selectedEmployeeIds.size > 0 ? Array.from(selectedEmployeeIds).join(',') : undefined,
      });
      const { blob } = await hrApi.exportAttendanceCalendarCsv(activeWorkspaceId, q);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `attendance-${tabMode.toLowerCase()}-${year}-${pad2(month)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast('success', 'CSV export downloaded.');
    } catch (err: any) {
      showToast('error', err?.message || 'CSV export failed.');
    } finally {
      setExporting(false);
    }
  };

  // Compute bulk items from selected cells or selected dates + active employee
  const bulkItems = useMemo(() => {
    const out: Array<{ employeeId: string; date: string }> = [];
    if (tabMode === 'MATRIX') {
      if (selectedCellKeys.size > 0) {
        selectedCellKeys.forEach((ck) => {
          const [empId, dk] = ck.split(':');
          if (empId && dk) out.push({ employeeId: empId, date: dk });
        });
      } else if (selectedEmployeeIds.size > 0) {
        const dk = anchorDate;
        selectedEmployeeIds.forEach((empId) => out.push({ employeeId: empId, date: dk }));
      }
    } else if (selectedDateKeys.size > 0 && empCalData?.employee?.id) {
      selectedDateKeys.forEach((dk) => out.push({ employeeId: empCalData.employee.id, date: dk }));
    }
    return out;
  }, [tabMode, selectedCellKeys, selectedEmployeeIds, selectedDateKeys, anchorDate, empCalData]);

  const handleApplyBulkCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || bulkItems.length === 0 || !bulkReason.trim()) return;
    if (bulkApplyTimes && !timezone) {
      showToast('error', TIMEZONE_NOT_LOADED);
      return;
    }
    try {
      setBulkBusy(true);
      const items = bulkItems.slice(0, 100).map((it) => {
        const checkInAt = wallTimeToUtcIso(it.date, bulkCheckIn, timezone);
        return {
          employeeId: it.employeeId,
          date: it.date,
          status: bulkStatus,
          workMode: bulkWorkMode,
          ...(bulkApplyTimes
            ? {
                checkInAt,
                checkOutAt: wallTimeToUtcIso(it.date, bulkCheckOut, timezone, checkInAt),
              }
            : {}),
        };
      });

      const res = await hrApi.bulkCorrect(activeWorkspaceId, {
        reason: bulkReason.trim(),
        items,
      });
      const lockedCount = (res.results || []).filter((r: any) => r.lockedByPayroll || r.lockedByPeriod).length;
      setBulkModalOpen(false);
      setBulkReason('');
      handleClearSelection();
      await loadCalendarData({ silent: true });
      showToast(
        'success',
        res.status === 'PENDING_APPROVAL'
          ? 'Sent for approval. Attendance changes once another approver confirms it.'
          : lockedCount > 0
          ? `Processed ${res.processed} item(s). ${lockedCount} locked-period item(s) protected (retro adjustments generated where applicable).`
          : `Bulk corrected ${res.processed} attendance record(s).`,
      );
    } catch (err: any) {
      showToast('error', err?.message || 'Bulk regularization failed.');
    } finally {
      setBulkBusy(false);
    }
  };

  const activeFilterCount = useMemo(() => {
    let count = 0;
    Object.entries(filters).forEach(([k, v]) => {
      if (k === 'employeeId') return;
      if (typeof v === 'boolean') {
        if (v) count += 1;
      } else if (v) {
        count += 1;
      }
    });
    return count;
  }, [filters]);

  const caps = (tabMode === 'MATRIX' ? matrixData?.capabilities : tabMode === 'YEARLY' ? heatmapData?.capabilities : empCalData?.capabilities);
  const canOpenMatrix = canViewTeam || Boolean(caps?.canViewTeamOrOrgMetrics);

  return (
    <div className="space-y-5">
      {/* Header & Workspace Nav */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 print:hidden">
        <div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground mb-1">
            <Link href="/attendance" className="hover:text-foreground inline-flex items-center gap-1">
              <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>Attendance Command Center</span>
            </Link>
            <span>/</span>
            <Link href="/attendance/corrections" className="hover:text-foreground">
              Corrections &amp; Reviews
            </Link>
            <span>/</span>
            <span className="text-foreground">Calendar &amp; Matrix</span>
          </div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl font-semibold text-foreground tracking-tight flex items-center gap-2">
              <Calendar className="w-5 h-5 text-muted-foreground" strokeWidth={1.5} />
              <span>Attendance Calendar &amp; Timeline</span>
            </h1>
            <Badge variant="outline" className="text-[11px] font-normal">
              {realtimeStatus === 'connected' ? 'Live sync active' : 'Auto-refresh'}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Unified operational calendar backed by shift rules, leave schedules, raw punches, verification logs, and payroll lock controls.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => loadCalendarData({ silent: true })}
            disabled={refreshing}
            className="gap-1.5 text-xs"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => window.print()}
            className="gap-1.5 text-xs"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={handleExportCsv}
            disabled={exporting}
            className="gap-1.5 text-xs"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{exporting ? 'Exporting...' : 'Export CSV'}</span>
          </Button>
          <Link href="/attendance/corrections?open=1">
            <Button type="button" size="sm" className="gap-1.5 text-xs">
              <FileEdit className="w-3.5 h-3.5" />
              <span>Request Correction</span>
            </Button>
          </Link>
        </div>
      </div>

      {/* Print Header */}
      <div className="hidden print:block border-b border-border pb-3 mb-4">
        <h1 className="text-xl font-bold text-foreground">
          Attendance {tabMode === 'MATRIX' ? 'Organization Matrix' : 'Calendar Summary'} — {monthLabel(year, month)}
        </h1>
        <p className="text-xs text-muted-foreground">
          Generated {new Date().toLocaleString()}
        </p>
      </div>

      {banner && (
        <div
          role="status"
          aria-live="polite"
          className={`p-3 rounded-lg border text-xs print:hidden ${
            banner.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
              : 'bg-destructive/10 border-destructive/25 text-destructive'
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* Primary Control Toolbar */}
      <div className="p-3 rounded-xl border border-border bg-surface space-y-3 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* View Mode Switcher */}
          <div role="tablist" aria-label="Calendar views" className="inline-flex flex-wrap rounded-lg border border-border bg-background p-0.5 gap-0.5">
            {(['MONTHLY', 'WEEKLY', 'DAILY', 'YEARLY', 'CUSTOM'] as CalendarTabMode[]).map((v) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={tabMode === v}
                onClick={() => setTabMode(v)}
                className={`h-7 px-2.5 rounded-md text-xs font-medium transition-colors ${
                  tabMode === v
                    ? 'bg-foreground text-background'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {v === 'MONTHLY'
                  ? 'Month'
                  : v === 'WEEKLY'
                    ? 'Week'
                    : v === 'DAILY'
                      ? 'Day'
                      : v === 'YEARLY'
                        ? 'Year Heatmap'
                        : 'Custom Range'}
              </button>
            ))}
            {canOpenMatrix && (
              <button
                type="button"
                role="tab"
                aria-selected={tabMode === 'MATRIX'}
                onClick={() => setTabMode('MATRIX')}
                className={`h-7 px-2.5 rounded-md text-xs font-medium transition-colors ${
                  tabMode === 'MATRIX'
                    ? 'bg-foreground text-background'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                Organization Matrix
              </button>
            )}
          </div>

          {/* Date Navigation */}
          <div className="flex flex-wrap items-center gap-1.5">
            <Button type="button" size="sm" variant="outline" onClick={handlePrevPeriod} aria-label="Previous period">
              <ChevronLeft className="w-4 h-4" />
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={handleToday} className="text-xs">
              Today
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={handleNextPeriod} aria-label="Next period">
              <ChevronRight className="w-4 h-4" />
            </Button>

            {tabMode === 'DAILY' || tabMode === 'WEEKLY' ? (
              <Input
                aria-label="Anchor date"
                type="date"
                value={anchorDate}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val) {
                    setAnchorDate(val);
                    setYear(Number(val.slice(0, 4)));
                    setMonth(Number(val.slice(5, 7)));
                  }
                }}
                className="h-8 w-auto text-xs"
              />
            ) : tabMode === 'CUSTOM' ? (
              <div className="flex items-center gap-1.5">
                <Input
                  aria-label="Start date"
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="h-8 w-auto text-xs"
                />
                <span className="text-xs text-muted-foreground">to</span>
                <Input
                  aria-label="End date"
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="h-8 w-auto text-xs"
                />
              </div>
            ) : (
              <div className="flex items-center gap-1.5">
                {tabMode !== 'YEARLY' && (
                  <select
                    aria-label="Select month"
                    value={month}
                    onChange={(e) => {
                      setMonth(Number(e.target.value));
                      setMatrixPage(1);
                    }}
                    className="h-8 rounded-lg border border-border bg-background px-2 text-xs text-foreground"
                  >
                    {Array.from({ length: 12 }, (_, idx) => idx + 1).map((m) => (
                      <option key={m} value={m}>
                        {new Date(Date.UTC(2026, m - 1, 1)).toLocaleDateString([], { month: 'long', timeZone: 'UTC' })}
                      </option>
                    ))}
                  </select>
                )}
                <Input
                  aria-label="Year"
                  type="number"
                  min={2020}
                  max={2035}
                  value={year}
                  onChange={(e) => {
                    const y = Number(e.target.value);
                    if (y >= 2000 && y <= 2100) {
                      setYear(y);
                      setMatrixPage(1);
                    }
                  }}
                  className="h-8 w-20 text-xs tabular-nums"
                />
              </div>
            )}
          </div>

          {/* Display Mode & Tools */}
          <div className="flex flex-wrap items-center gap-2">
            {tabMode !== 'YEARLY' && (
              <select
                aria-label="Calendar display mode"
                value={displayMode}
                onChange={(e) => setDisplayMode(e.target.value as CalendarDisplayMode)}
                className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs text-foreground"
              >
                {DISPLAY_MODE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    Mode: {opt.label}
                  </option>
                ))}
              </select>
            )}

            <Button
              type="button"
              size="sm"
              variant={showFilters || activeFilterCount > 0 ? 'secondary' : 'outline'}
              onClick={() => setShowFilters((s) => !s)}
              className="gap-1.5 text-xs"
            >
              <Filter className="w-3.5 h-3.5" />
              <span>Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}</span>
            </Button>

            {tabMode !== 'YEARLY' && tabMode !== 'MATRIX' && (
              <Button
                type="button"
                size="sm"
                variant={showIndicatorsPanel ? 'secondary' : 'outline'}
                onClick={() => setShowIndicatorsPanel((s) => !s)}
                className="gap-1.5 text-xs"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Indicators</span>
              </Button>
            )}

            {tabMode !== 'MATRIX' && tabMode !== 'YEARLY' && (
              <Button
                type="button"
                size="sm"
                variant={selectionMode ? 'secondary' : 'outline'}
                onClick={() => {
                  setSelectionMode((m) => !m);
                  setSelectedDateKeys(new Set());
                }}
                className="gap-1.5 text-xs"
              >
                <CheckSquare className="w-3.5 h-3.5" />
                <span>{selectionMode ? 'Done selecting' : 'Select days'}</span>
              </Button>
            )}
          </div>
        </div>

        {/* Employee Selector + Saved Views Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/70 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            {tabMode !== 'MATRIX' && (filterOptions?.employees?.length || 0) > 0 && (
              <div className="flex items-center gap-1.5">
                <label htmlFor="cal-emp-select" className="text-muted-foreground">
                  Employee:
                </label>
                <select
                  id="cal-emp-select"
                  value={filters.employeeId}
                  onChange={(e) => setFilters((prev) => ({ ...prev, employeeId: e.target.value }))}
                  className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs text-foreground max-w-[230px]"
                >
                  {filterOptions?.employees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.fullName} {emp.employeeCode ? `(${emp.employeeCode})` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {tabMode === 'MATRIX' && (
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Matrix grouping"
                  value={matrixGroupBy}
                  onChange={(e) => setMatrixGroupBy(e.target.value as CalendarMatrixGroupBy)}
                  className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs text-foreground"
                >
                  <option value="NONE">Group: None</option>
                  <option value="DEPARTMENT">Group: Department</option>
                  <option value="BRANCH">Group: Branch</option>
                  <option value="TEAM">Group: Team</option>
                  <option value="SHIFT">Group: Shift</option>
                </select>
                <select
                  aria-label="Matrix density"
                  value={density}
                  onChange={(e) => setDensity(e.target.value as 'COMPACT' | 'STANDARD' | 'COMFORTABLE')}
                  className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs text-foreground"
                >
                  <option value="COMPACT">Density: Compact</option>
                  <option value="STANDARD">Density: Standard</option>
                  <option value="COMFORTABLE">Density: Comfortable</option>
                </select>
                <select
                  aria-label="Page size"
                  value={matrixPageSize}
                  onChange={(e) => {
                    setMatrixPageSize(Number(e.target.value));
                    setMatrixPage(1);
                  }}
                  className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs text-foreground"
                >
                  <option value={25}>25 / page</option>
                  <option value={50}>50 / page</option>
                  <option value={100}>100 / page</option>
                </select>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {savedViews.map((sv) => (
              <div
                key={sv.id}
                className={`inline-flex items-center rounded-md border text-[11px] ${
                  activeViewId === sv.id
                    ? 'border-foreground bg-foreground/10 text-foreground'
                    : 'border-border bg-background text-muted-foreground'
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleApplySavedView(sv)}
                  className="px-2 py-1 hover:text-foreground font-medium"
                >
                  {sv.name}
                </button>
                {sv.canDelete && (
                  <button
                    type="button"
                    aria-label={`Delete view ${sv.name}`}
                    onClick={() => handleDeleteSavedView(sv.id)}
                    className="pr-1.5 py-1 text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            ))}

            <Button type="button" size="sm" variant="ghost" onClick={() => setSaveViewOpen(true)} className="h-7 text-xs gap-1">
              <Bookmark className="w-3 h-3" />
              <span>Save view</span>
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={handlePersistPreferences} className="h-7 text-xs">
              Set as default
            </Button>
          </div>
        </div>

        {/* Customizable Indicator Toggles */}
        {showIndicatorsPanel && (
          <div className="pt-2 border-t border-border/70 flex flex-wrap items-center gap-2 text-xs">
            <span className="text-muted-foreground font-medium">Visible cell markers:</span>
            {INDICATOR_OPTIONS.map((ind) => {
              const enabled = visibleIndicators.includes(ind.key);
              return (
                <label
                  key={ind.key}
                  className="inline-flex items-center gap-1.5 px-2 py-1 rounded border border-border bg-background cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={() =>
                      setVisibleIndicators((prev) =>
                        enabled ? prev.filter((k) => k !== ind.key) : [...prev, ind.key],
                      )
                    }
                  />
                  <span>{ind.label}</span>
                </label>
              );
            })}
          </div>
        )}

        {/* Expandable Multi-Dimensional Filters */}
        {showFilters && (
          <div className="pt-3 border-t border-border/70 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-2.5 text-xs">
            <Input
              aria-label="Search employee name or code"
              placeholder="Search name / code..."
              value={filters.search}
              onChange={(e) => {
                setFilters((p) => ({ ...p, search: e.target.value }));
                setMatrixPage(1);
              }}
              className="h-8 text-xs"
            />
            <select
              aria-label="Filter department"
              value={filters.departmentId}
              onChange={(e) => {
                setFilters((p) => ({ ...p, departmentId: e.target.value }));
                setMatrixPage(1);
              }}
              className="h-8 rounded-lg border border-border bg-background px-2 text-xs text-foreground"
            >
              <option value="">All Departments</option>
              {(filterOptions?.departments || []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter branch"
              value={filters.branchId}
              onChange={(e) => {
                setFilters((p) => ({ ...p, branchId: e.target.value }));
                setMatrixPage(1);
              }}
              className="h-8 rounded-lg border border-border bg-background px-2 text-xs text-foreground"
            >
              <option value="">All Branches</option>
              {(filterOptions?.branches || []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter team"
              value={filters.teamId}
              onChange={(e) => {
                setFilters((p) => ({ ...p, teamId: e.target.value }));
                setMatrixPage(1);
              }}
              className="h-8 rounded-lg border border-border bg-background px-2 text-xs text-foreground"
            >
              <option value="">All Teams</option>
              {(filterOptions?.teams || []).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter shift"
              value={filters.shiftId}
              onChange={(e) => {
                setFilters((p) => ({ ...p, shiftId: e.target.value }));
                setMatrixPage(1);
              }}
              className="h-8 rounded-lg border border-border bg-background px-2 text-xs text-foreground"
            >
              <option value="">All Shifts</option>
              {(filterOptions?.shifts || []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter status"
              value={filters.status}
              onChange={(e) => setFilters((p) => ({ ...p, status: e.target.value }))}
              className="h-8 rounded-lg border border-border bg-background px-2 text-xs text-foreground"
            >
              <option value="">All Statuses</option>
              {STATUS_FILTER_OPTIONS.map((st) => (
                <option key={st} value={st}>
                  {CALENDAR_STATUS_META[st]?.label || st}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter work mode"
              value={filters.workMode}
              onChange={(e) => setFilters((p) => ({ ...p, workMode: e.target.value }))}
              className="h-8 rounded-lg border border-border bg-background px-2 text-xs text-foreground"
            >
              <option value="">All Work Modes</option>
              <option value="ON_SITE">On-site</option>
              <option value="REMOTE">Remote / WFH</option>
              <option value="FIELD">Field</option>
            </select>
            <select
              aria-label="Filter leave status"
              value={filters.leaveStatus}
              onChange={(e) => setFilters((p) => ({ ...p, leaveStatus: e.target.value }))}
              className="h-8 rounded-lg border border-border bg-background px-2 text-xs text-foreground"
            >
              <option value="">All Leave States</option>
              <option value="APPROVED">Approved Leave</option>
              <option value="PENDING">Pending Leave</option>
            </select>
            <select
              aria-label="Filter payroll period lock"
              value={filters.payrollPeriodStatus}
              onChange={(e) => setFilters((p) => ({ ...p, payrollPeriodStatus: e.target.value }))}
              className="h-8 rounded-lg border border-border bg-background px-2 text-xs text-foreground"
            >
              <option value="">Any Period Lock State</option>
              <option value="OPEN">Open Period</option>
              <option value="LOCKED">Locked Period</option>
            </select>
            <select
              aria-label="Filter verification method"
              value={filters.verificationMethod}
              onChange={(e) => setFilters((p) => ({ ...p, verificationMethod: e.target.value }))}
              className="h-8 rounded-lg border border-border bg-background px-2 text-xs text-foreground"
            >
              <option value="">All Capture Methods</option>
              <option value="GPS">GPS</option>
              <option value="QR">QR</option>
              <option value="SELFIE">Selfie</option>
              <option value="NETWORK">Office Network</option>
              <option value="BIOMETRIC">Biometric</option>
              <option value="MANUAL">Manual</option>
            </select>
            <label className="inline-flex items-center gap-2 px-2.5 h-8 rounded-lg border border-border bg-background cursor-pointer">
              <input
                type="checkbox"
                checked={filters.hasExceptions}
                onChange={(e) => setFilters((p) => ({ ...p, hasExceptions: e.target.checked }))}
              />
              <span>Exceptions only</span>
            </label>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() =>
                setFilters((p) => ({
                  employeeId: p.employeeId,
                  search: '',
                  branchId: '',
                  locationId: '',
                  departmentId: '',
                  teamId: '',
                  managerId: '',
                  employmentType: '',
                  shiftId: '',
                  policyId: '',
                  status: '',
                  workMode: '',
                  verificationMethod: '',
                  leaveStatus: '',
                  payrollPeriodStatus: '',
                  hasExceptions: false,
                }))
              }
              className="h-8 text-xs justify-start"
            >
              Reset filters
            </Button>
          </div>
        )}
      </div>

      {/* Bulk Selection Action Bar */}
      {(selectedDateKeys.size > 0 || selectedCellKeys.size > 0 || selectedEmployeeIds.size > 0) && (
        <div className="p-3 rounded-xl border border-primary/40 bg-primary/5 flex flex-wrap items-center justify-between gap-2 text-xs print:hidden">
          <div className="font-medium text-foreground tabular-nums">
            Selected: {selectedCellKeys.size > 0 ? `${selectedCellKeys.size} cell(s)` : `${selectedDateKeys.size} date(s) / ${selectedEmployeeIds.size} employee(s)`}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="outline" onClick={handleExportCsv} className="text-xs">
              Export Selected CSV
            </Button>
            {canBulkCorrect && bulkItems.length > 0 && (
              <Button type="button" size="sm" onClick={() => setBulkModalOpen(true)} className="text-xs">
                Bulk Regularize ({bulkItems.length})
              </Button>
            )}
            <Button type="button" size="sm" variant="ghost" onClick={handleClearSelection} className="text-xs">
              Clear
            </Button>
          </div>
        </div>
      )}

      {/* Main Views */}
      {tabMode === 'MATRIX' ? (
        <div className="space-y-4">
          <CalendarSummaryAndLegend
            summary={
              matrixData
                ? {
                    fromKey: matrixData.range.fromKey,
                    toKey: matrixData.range.toKey,
                    calendarDays: matrixData.range.dateKeys.length,
                    scheduledWorkingDays: matrixData.rows[0]?.summary?.scheduledWorkingDays || 0,
                    presentDays: matrixData.workforceSummary.totalPresentDays,
                    halfDays: 0,
                    absentDays: matrixData.workforceSummary.totalAbsentDays,
                    paidLeaveDays: matrixData.workforceSummary.totalLeaveDays,
                    unpaidLeaveDays: 0,
                    holidayDays: 0,
                    weeklyOffDays: 0,
                    notScheduledDays: 0,
                    upcomingDays: 0,
                    remoteAndFieldDays: 0,
                    onDutyDays: 0,
                    lateOccurrences: matrixData.workforceSummary.totalLateOccurrences,
                    earlyDepartureOccurrences: 0,
                    missingPunchCount: 0,
                    openExceptionsCount: matrixData.workforceSummary.totalOpenExceptions,
                    pendingCorrectionCount: 0,
                    pendingVerificationCount: 0,
                    totalExpectedMinutes: 0,
                    totalActualMinutes: 0,
                    totalGrossMinutes: 0,
                    totalPaidBreakMinutes: 0,
                    totalUnpaidBreakMinutes: 0,
                    totalRawOvertimeMinutes: 0,
                    totalApprovedOvertimeMinutes: 0,
                    totalUndertimeMinutes: 0,
                    payableUnits: matrixData.workforceSummary.totalPayableUnits,
                    attendanceRate: null,
                    onTimeRate: null,
                  }
                : null
            }
          />
          <OrganizationAttendanceMatrix
            data={matrixData}
            loading={loading}
            displayMode={displayMode}
            density={density}
            selectedCellKeys={selectedCellKeys}
            selectedEmployeeIds={selectedEmployeeIds}
            onToggleCell={(empId, dk) => handleToggleCellSelection(empId, dk)}
            onToggleEmployeeRow={handleToggleEmployeeRow}
            onSelectVisibleAll={handleSelectVisibleAll}
            onClearSelection={handleClearSelection}
            onInspectCell={(empId, dk) => setDrawerTarget({ employeeId: empId, dateKey: dk })}
            onPageChange={(nextPage) => setMatrixPage(nextPage)}
          />
        </div>
      ) : tabMode === 'YEARLY' ? (
        <div className="space-y-4">
          <CalendarSummaryAndLegend summary={heatmapData?.summary} />
          <YearlyHeatmapGrid
            data={heatmapData}
            loading={loading}
            metric={heatmapMetric}
            onMetricChange={setHeatmapMetric}
            onSelectDay={(dk) => {
              if (heatmapData?.employee?.id) {
                setDrawerTarget({ employeeId: heatmapData.employee.id, dateKey: dk });
              }
            }}
          />
        </div>
      ) : (
        <div className="space-y-4">
          {empCalData?.employee && (
            <div className="px-3.5 py-2.5 rounded-xl border border-border bg-surface flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <span className="font-semibold text-foreground">{empCalData.employee.fullName}</span>{' '}
                <span className="text-muted-foreground">
                  {empCalData.employee.employeeCode ? `(${empCalData.employee.employeeCode})` : ''}
                  {empCalData.employee.departmentName ? ` · ${empCalData.employee.departmentName}` : ''}
                  {empCalData.employee.branchName ? ` · ${empCalData.employee.branchName}` : ''}
                </span>
              </div>
              <div className="text-muted-foreground tabular-nums">
                {empCalData.range.fromKey} – {empCalData.range.toKey} · Timezone: {empCalData.timezone}
                {empCalData.summary.attendanceRate != null ? ` · Rate ${empCalData.summary.attendanceRate}%` : ''}
              </div>
            </div>
          )}

          <CalendarSummaryAndLegend summary={empCalData?.summary} />

          {loading && !empCalData ? (
            <div className="h-80 rounded-xl border border-border bg-surface animate-pulse" />
          ) : (
            <EmployeeCalendarGrid
              view={(tabMode === 'CUSTOM' ? 'CUSTOM' : tabMode) as CalendarViewMode}
              displayMode={displayMode}
              cells={empCalData?.cells || []}
              matchingDateKeys={empCalData?.matchingDateKeys}
              visibleIndicators={visibleIndicators}
              selectedDateKeys={selectedDateKeys}
              selectionMode={selectionMode}
              onToggleDateSelection={(dk) => handleToggleDateSelection(dk)}
              onSelectDay={(dk) => {
                if (empCalData?.employee?.id) {
                  setDrawerTarget({ employeeId: empCalData.employee.id, dateKey: dk });
                }
              }}
            />
          )}
        </div>
      )}

      {/* Rich Daily Timeline & Audit Drawer */}
      <EmployeeAttendanceDrawer
        workspaceId={activeWorkspaceId || ''}
        employeeId={drawerTarget?.employeeId || null}
        dateKey={drawerTarget?.dateKey}
        open={Boolean(drawerTarget)}
        onClose={() => setDrawerTarget(null)}
        onMutated={() => loadCalendarData({ silent: true })}
      />

      {/* Save View Modal */}
      <Dialog open={saveViewOpen} onClose={() => setSaveViewOpen(false)} title="Save Attendance Calendar View">
        <form onSubmit={handleSaveView} className="space-y-4">
          <div>
            <label htmlFor="save-cal-view-name" className="block text-xs font-medium text-foreground mb-1">
              View Name <span aria-hidden="true">*</span>
            </label>
            <Input
              id="save-cal-view-name"
              required
              value={saveViewName}
              onChange={(e) => setSaveViewName(e.target.value)}
              placeholder="Engineering Late & Exceptions..."
            />
          </div>
          <div>
            <label htmlFor="save-cal-view-scope" className="block text-xs font-medium text-foreground mb-1">
              Visibility Scope
            </label>
            <select
              id="save-cal-view-scope"
              value={saveViewScope}
              onChange={(e) => setSaveViewScope(e.target.value as 'PERSONAL' | 'WORKSPACE')}
              className="w-full h-9 rounded-lg border border-border bg-input px-3 text-xs text-foreground"
            >
              <option value="PERSONAL">Personal (Only me)</option>
              <option value="WORKSPACE">Workspace (Shared)</option>
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setSaveViewOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={savingView}>
              Save View
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Bulk Regularization Modal */}
      <Dialog open={bulkModalOpen} onClose={() => setBulkModalOpen(false)} title="Bulk Regularize Selected Attendance">
        <form onSubmit={handleApplyBulkCorrection} className="space-y-4 text-xs">
          <div className="p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200">
            Applying bulk correction to <strong>{bulkItems.length}</strong> selected item(s). Locked payroll/attendance periods will not be silently overwritten — retro adjustments will be queued instead.
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="cal-bulk-status" className="block text-xs font-medium text-foreground mb-1">
                Target Status
              </label>
              <select
                id="cal-bulk-status"
                value={bulkStatus}
                onChange={(e) => setBulkStatus(e.target.value)}
                className="w-full h-9 rounded-lg border border-border bg-input px-3 text-xs text-foreground"
              >
                <option value="PRESENT">Present</option>
                <option value="REMOTE">Remote / WFH</option>
                <option value="HALF_DAY">Half Day</option>
                <option value="ABSENT">Absent</option>
              </select>
            </div>
            <div>
              <label htmlFor="cal-bulk-mode" className="block text-xs font-medium text-foreground mb-1">
                Work Mode
              </label>
              <select
                id="cal-bulk-mode"
                value={bulkWorkMode}
                onChange={(e) => setBulkWorkMode(e.target.value)}
                className="w-full h-9 rounded-lg border border-border bg-input px-3 text-xs text-foreground"
              >
                <option value="ON_SITE">On-site</option>
                <option value="REMOTE">Remote / WFH</option>
                <option value="FIELD">Field</option>
              </select>
            </div>
          </div>

          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={bulkApplyTimes}
              onChange={(e) => setBulkApplyTimes(e.target.checked)}
            />
            <span>Override check-in / check-out timestamps (UTC)</span>
          </label>

          {bulkApplyTimes && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="cal-bulk-in" className="block text-xs font-medium text-foreground mb-1">
                  Check-In
                </label>
                <Input id="cal-bulk-in" type="time" value={bulkCheckIn} onChange={(e) => setBulkCheckIn(e.target.value)} />
              </div>
              <div>
                <label htmlFor="cal-bulk-out" className="block text-xs font-medium text-foreground mb-1">
                  Check-Out
                </label>
                <Input id="cal-bulk-out" type="time" value={bulkCheckOut} onChange={(e) => setBulkCheckOut(e.target.value)} />
              </div>
            </div>
          )}

          <div>
            <label htmlFor="cal-bulk-reason" className="block text-xs font-medium text-foreground mb-1">
              Mandatory Audit Reason <span aria-hidden="true">*</span>
            </label>
            <Input
              id="cal-bulk-reason"
              required
              value={bulkReason}
              onChange={(e) => setBulkReason(e.target.value)}
              placeholder="Scheduled site maintenance / bulk calendar reconciliation..."
            />
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setBulkModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={bulkBusy} disabled={!bulkReason.trim()}>
              Confirm Bulk Regularize
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
