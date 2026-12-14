'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { MissingPunchBanner } from '@/components/attendance/MissingPunchBanner';
import type { UnresolvedPunches } from '@/lib/api/hr.api';
import { TIMEZONE_NOT_LOADED } from '@/lib/attendance/useAttendanceTimezone';
import { wallTimeToUtcIso } from '@/lib/attendance/wallTime';
import {
    Activity,
    BarChart3,
    CalendarOff,
    Camera,
    CheckCircle2,
    ClipboardCheck,
    Clock,
    FileEdit,
    Fingerprint,
    MapPin,
    QrCode,
    ShieldCheck,
    SlidersHorizontal,
    Users,
} from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { useAuth } from '@/lib/auth/AuthContext';
import { useRealtime } from '@/lib/realtime/RealtimeProvider';
import { useRealtimeChannel, useRealtimeUser } from '@/lib/realtime/useRealtime';
import {
    AttendanceActivityFeedResponse,
    AttendanceAnalyticsResponse,
    AttendanceCommandCenterFilterOptionsResponse,
    AttendanceCommandCenterOverviewResponse,
    AttendanceCommandCenterQuery,
    AttendanceExceptionInboxResponse,
    AttendanceLiveWorkforceBoardResponse,
    AttendanceOrgBreakdownResponse,
    AttendancePaginatedRecordsResponse,
    hrApi,
} from '@/lib/api/hr.api';
import { dashboardsApi, ResolvedLayoutResponse } from '@/lib/api/dashboards.api';
import { EmployeePolicySummaryCards } from '@/components/attendance/policies/EmployeePolicySummaryCards';
import { LiveSelfieCapturePanel } from '@/components/attendance/verification/LiveSelfieCapturePanel';
import { QrScannerDialog } from '@/components/attendance/verification/QrScannerDialog';
import { VerificationEvidenceDrawer } from '@/components/attendance/verification/VerificationEvidenceDrawer';
import {
    AttendanceAnalyticsWidget,
    AttendanceExceptionInboxWidget,
    AttendanceLayoutCustomizerModal,
    AttendanceRecordsTableWidget,
    CommandCenterFilterBar,
    CommandCenterKpisWidget,
    DeviceAndPayrollHealthWidget,
    EmployeeAttendanceDrawer,
    EmployeeSelfServiceCommandWidget,
    LiveWorkforceBoardWidget,
    OrgBreakdownWidget,
    RealtimeActivityFeedWidget,
} from '@/components/attendance/command-center';
import { createClientEventId, getOrCreateWebDeviceId } from '@/lib/attendance/deviceIdentity';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';

const DEFAULT_FILTERS: AttendanceCommandCenterQuery = {
    period: 'TODAY',
    page: 1,
    pageSize: 25,
    sortBy: 'date',
    sortOrder: 'desc',
    groupBy: 'DEPARTMENT',
};

const COL_SPAN_CLASS: Record<number, string> = {
    4: 'lg:col-span-4',
    6: 'lg:col-span-6',
    8: 'lg:col-span-8',
    12: 'lg:col-span-12',
};

export default function AttendanceCommandCenterPage() {
    const { activeWorkspaceId, activeWorkspace, workspaceEpoch } = useWorkspace();
    const { user } = useAuth();
    const { status: realtimeStatus } = useRealtime();

    const [filters, setFilters] = useState<AttendanceCommandCenterQuery>(DEFAULT_FILTERS);
    const [liveStatusFilter, setLiveStatusFilter] = useState<string>('ALL');
    const [orgGroupBy, setOrgGroupBy] = useState<'DEPARTMENT' | 'BRANCH' | 'TEAM'>('DEPARTMENT');
    const [exCategory, setExCategory] = useState<string>('ALL');
    const [exSeverity, setExSeverity] = useState<string>('ALL');

    const [layout, setLayout] = useState<ResolvedLayoutResponse | null>(null);
    const [filterOptions, setFilterOptions] = useState<AttendanceCommandCenterFilterOptionsResponse | null>(null);
    const [overview, setOverview] = useState<AttendanceCommandCenterOverviewResponse | null>(null);
    const [liveBoard, setLiveBoard] = useState<AttendanceLiveWorkforceBoardResponse | null>(null);
    const [activityFeed, setActivityFeed] = useState<AttendanceActivityFeedResponse | null>(null);
    const [orgBreakdown, setOrgBreakdown] = useState<AttendanceOrgBreakdownResponse | null>(null);
    const [analytics, setAnalytics] = useState<AttendanceAnalyticsResponse | null>(null);
    const [exceptions, setExceptions] = useState<AttendanceExceptionInboxResponse | null>(null);
    const [recordsData, setRecordsData] = useState<AttendancePaginatedRecordsResponse | null>(null);

    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [actionLoading, setActionLoading] = useState(false);
    const [exporting, setExporting] = useState(false);
    const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
    const [policyRefreshNonce, setPolicyRefreshNonce] = useState(0);
    const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

    // Part 04 verification & capture proof state (preserved seamlessly)
    const [workMode, setWorkMode] = useState<'ON_SITE' | 'REMOTE' | 'HYBRID' | 'FIELD'>('ON_SITE');
    const [qrTokenInput, setQrTokenInput] = useState('');
    const [qrScannerOpen, setQrScannerOpen] = useState(false);
    const [selfieModalOpen, setSelfieModalOpen] = useState(false);
    const [showProofStrip, setShowProofStrip] = useState(false);
    const [selfieAssetId, setSelfieAssetId] = useState<string | null>(null);
    const [captureChallengeId, setCaptureChallengeId] = useState<string | null>(null);
    const [accessibilityFallback, setAccessibilityFallback] = useState(false);
    const [accessibilityReason, setAccessibilityReason] = useState('');
    const [gpsCoords, setGpsCoords] = useState<{ lat: number; lng: number; acc: number; capturedAt: string } | null>(null);

    // Drawers & Modals
    const [drawerEmployee, setDrawerEmployee] = useState<{ employeeId: string; dateKey?: string } | null>(null);
    const [evidenceRecordId, setEvidenceRecordId] = useState<string | null>(null);
    const [customizerOpen, setCustomizerOpen] = useState(false);
    const [showPoliciesSection, setShowPoliciesSection] = useState(false);

    // Quick Regularization Modal
    const [regModalOpen, setRegModalOpen] = useState(false);
    const [regCheckIn, setRegCheckIn] = useState('');
    const [regCheckOut, setRegCheckOut] = useState('');
    const [unresolved, setUnresolved] = useState<UnresolvedPunches | null>(null);
    const [regDate, setRegDate] = useState(() => new Date().toISOString().slice(0, 10));
    const [regReason, setRegReason] = useState('');

    // Discrepancy Quick Dialog
    const [resolvingRecordId, setResolvingRecordId] = useState<string | null>(null);
    const [resolveNote, setResolveNote] = useState('');
    const [resolveStatus, setResolveStatus] = useState<'RESOLVED' | 'WAIVED'>('RESOLVED');

    const debounceTimerRef = useRef<number | null>(null);
    const loadAbortRef = useRef(0);

    const loadMetadata = useCallback(async () => {
        if (!activeWorkspaceId) return;
        const [optsRes, layoutRes] = await Promise.all([
            hrApi.getAttendanceCommandCenterFilterOptions(activeWorkspaceId).catch(() => null),
            dashboardsApi.getLayout(activeWorkspaceId, 'ATTENDANCE_COMMAND_CENTER').catch(() => null),
        ]);
        if (optsRes) setFilterOptions(optsRes);
        if (layoutRes) setLayout(layoutRes);
    }, [activeWorkspaceId]);

    const loadCommandCenterData = useCallback(
        async (opts?: { fresh?: boolean; silent?: boolean }) => {
            if (!activeWorkspaceId) return;
            const reqId = ++loadAbortRef.current;
            if (!opts?.silent) {
                if (!overview) setLoading(true);
                else setRefreshing(true);
            }

            try {
                const baseQuery: AttendanceCommandCenterQuery = {
                    ...filters,
                    fresh: opts?.fresh || undefined,
                };

                const ovRes = await hrApi.getAttendanceCommandCenterOverview(activeWorkspaceId, baseQuery);
                if (loadAbortRef.current !== reqId) return;
                setOverview(ovRes);
                void hrApi
                    .getUnresolvedPunches(activeWorkspaceId)
                    .then((u) => loadAbortRef.current === reqId && setUnresolved(u))
                    .catch(() => undefined);
                const caps = ovRes.capabilities;

                const analyticsQuery: AttendanceCommandCenterQuery = {
                    ...baseQuery,
                    period: baseQuery.period === 'TODAY' ? 'LAST_7_DAYS' : baseQuery.period,
                };

                const [boardRes, feedRes, orgRes, excRes, anaRes, recRes] = await Promise.all([
                    caps.canViewLiveBoard
                        ? hrApi
                            .getAttendanceCommandCenterLiveBoard(activeWorkspaceId, {
                                ...baseQuery,
                                liveStatus: liveStatusFilter === 'ALL' ? undefined : liveStatusFilter,
                                pageSize: 15,
                            })
                            .catch(() => null)
                        : Promise.resolve(null),
                    caps.canViewActivityFeed
                        ? hrApi
                            .getAttendanceCommandCenterActivityFeed(activeWorkspaceId, {
                                ...baseQuery,
                                limit: 25,
                            })
                            .catch(() => null)
                        : Promise.resolve(null),
                    caps.canViewOrgBreakdown
                        ? hrApi
                            .getAttendanceCommandCenterOrgBreakdown(activeWorkspaceId, {
                                ...baseQuery,
                                groupBy: orgGroupBy,
                            })
                            .catch(() => null)
                        : Promise.resolve(null),
                    caps.canViewExceptionInbox
                        ? hrApi
                            .getAttendanceCommandCenterExceptions(activeWorkspaceId, {
                                ...baseQuery,
                                category: exCategory === 'ALL' ? undefined : exCategory,
                                severity: exSeverity === 'ALL' ? undefined : exSeverity,
                                pageSize: 40,
                            })
                            .catch(() => null)
                        : Promise.resolve(null),
                    hrApi.getAttendanceCommandCenterAnalytics(activeWorkspaceId, analyticsQuery).catch(() => null),
                    hrApi.getAttendanceCommandCenterRecords(activeWorkspaceId, baseQuery).catch(() => null),
                ]);

                if (loadAbortRef.current !== reqId) return;
                if (boardRes) setLiveBoard(boardRes);
                if (feedRes) setActivityFeed(feedRes);
                if (orgRes) setOrgBreakdown(orgRes);
                if (excRes) setExceptions(excRes);
                if (anaRes) setAnalytics(anaRes);
                if (recRes) setRecordsData(recRes);
                setLastSyncedAt(ovRes.serverTimestamp || new Date().toISOString());
                setPolicyRefreshNonce((n) => n + 1);
            } catch (err: any) {
                if (loadAbortRef.current !== reqId) return;
                setMsg({ type: 'error', text: err?.message || 'Failed to load Attendance Command Center data.' });
            } finally {
                if (loadAbortRef.current === reqId) {
                    setLoading(false);
                    setRefreshing(false);
                }
            }
        },
        [
            activeWorkspaceId,
            filters,
            liveStatusFilter,
            orgGroupBy,
            exCategory,
            exSeverity,
            overview,
        ],
    );

    useEffect(() => {
        loadMetadata();
    }, [loadMetadata, workspaceEpoch]);

    useEffect(() => {
        loadCommandCenterData();
    }, [
        activeWorkspaceId,
        workspaceEpoch,
        filters,
        liveStatusFilter,
        orgGroupBy,
        exCategory,
        exSeverity,
    ]);

    // Real-time invalidation with 450ms burst debounce
    const scheduleRealtimeRefresh = useCallback(() => {
        if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = window.setTimeout(() => {
            loadCommandCenterData({ fresh: true, silent: true });
        }, 450);
    }, [loadCommandCenterData]);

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
            'attendance.late_arrival': scheduleRealtimeRefresh,
            'attendance.early_departure': scheduleRealtimeRefresh,
            'attendance.verification.flagged': scheduleRealtimeRefresh,
            'attendance.verification.decided': scheduleRealtimeRefresh,
            'attendance.offline_synced': scheduleRealtimeRefresh,
            'attendance.manual_updated': scheduleRealtimeRefresh,
            'attendance.exception.resolved': scheduleRealtimeRefresh,
            'attendance.regularization.requested': scheduleRealtimeRefresh,
            'attendance.regularization.approved': scheduleRealtimeRefresh,
            'attendance.regularization.rejected': scheduleRealtimeRefresh,
            'leave.request.approved': scheduleRealtimeRefresh,
            'leave.request.rejected': scheduleRealtimeRefresh,
        }),
        [scheduleRealtimeRefresh],
    );

    useRealtimeChannel(activeWorkspaceId ? `workspace:${activeWorkspaceId}` : null, realtimeHandlers);
    useRealtimeUser(user?.id || null, realtimeHandlers);

    // Backoff polling fallback (only when page visible)
    useEffect(() => {
        if (!activeWorkspaceId) return;
        const ms = realtimeStatus === 'connected' ? 60_000 : 20_000;
        const timer = window.setInterval(() => {
            if (document.visibilityState === 'visible') {
                loadCommandCenterData({ silent: true });
            }
        }, ms);
        return () => window.clearInterval(timer);
    }, [activeWorkspaceId, realtimeStatus, loadCommandCenterData]);

    // Geo & Check-in/out actions (preserving exact Part 01-04 backend verification payload)
    const handleAttachGps = () => {
        setMsg(null);
        if (typeof navigator === 'undefined' || !navigator.geolocation) {
            setMsg({ type: 'error', text: 'Geolocation is not supported in this browser.' });
            return;
        }
        navigator.geolocation.getCurrentPosition(
            (pos) => {
                setGpsCoords({
                    lat: pos.coords.latitude,
                    lng: pos.coords.longitude,
                    acc: pos.coords.accuracy,
                    capturedAt: new Date().toISOString(),
                });
                setMsg({ type: 'success', text: `GPS attached (±${Math.round(pos.coords.accuracy)}m accuracy).` });
            },
            (err) => {
                setMsg({ type: 'error', text: err.message || 'Unable to acquire GPS fix.' });
            },
            { enableHighAccuracy: true, timeout: 10_000, maximumAge: 0 },
        );
    };

    const handleCheckIn = async () => {
        if (!activeWorkspaceId) return;
        setActionLoading(true);
        setMsg(null);
        try {
            const method = qrTokenInput.trim()
                ? 'QR'
                : selfieAssetId
                    ? 'SELFIE'
                    : gpsCoords
                        ? 'GPS'
                        : 'WEB';
            await hrApi.checkIn(activeWorkspaceId, {
                workMode,
                method,
                qrToken: qrTokenInput.trim() || undefined,
                selfieAssetId: selfieAssetId || undefined,
                captureChallengeId: captureChallengeId || undefined,
                accessibilityFallback: accessibilityFallback || undefined,
                accessibilityReason: accessibilityReason.trim() || undefined,
                latitude: gpsCoords?.lat,
                longitude: gpsCoords?.lng,
                accuracyMeters: gpsCoords?.acc,
                clientRecordedAt: gpsCoords?.capturedAt || new Date().toISOString(),
                deviceId: getOrCreateWebDeviceId(),
                platform: 'WEB',
                idempotencyKey: createClientEventId(),
            });
            setQrTokenInput('');
            setSelfieAssetId(null);
            setCaptureChallengeId(null);
            setMsg({ type: 'success', text: 'Checked in successfully.' });
            await loadCommandCenterData({ fresh: true });
        } catch (err: any) {
            setMsg({ type: 'error', text: err?.message || 'Check-in failed under current verification rules.' });
        } finally {
            setActionLoading(false);
        }
    };

    const handleCheckOut = async () => {
        if (!activeWorkspaceId) return;
        setActionLoading(true);
        setMsg(null);
        try {
            const method = qrTokenInput.trim()
                ? 'QR'
                : selfieAssetId
                    ? 'SELFIE'
                    : gpsCoords
                        ? 'GPS'
                        : 'WEB';
            await hrApi.checkOut(activeWorkspaceId, {
                workMode,
                method,
                qrToken: qrTokenInput.trim() || undefined,
                selfieAssetId: selfieAssetId || undefined,
                captureChallengeId: captureChallengeId || undefined,
                accessibilityFallback: accessibilityFallback || undefined,
                accessibilityReason: accessibilityReason.trim() || undefined,
                latitude: gpsCoords?.lat,
                longitude: gpsCoords?.lng,
                accuracyMeters: gpsCoords?.acc,
                clientRecordedAt: gpsCoords?.capturedAt || new Date().toISOString(),
                deviceId: getOrCreateWebDeviceId(),
                platform: 'WEB',
                idempotencyKey: createClientEventId(),
            });
            setQrTokenInput('');
            setSelfieAssetId(null);
            setCaptureChallengeId(null);
            setMsg({ type: 'success', text: 'Checked out successfully.' });
            await loadCommandCenterData({ fresh: true });
        } catch (err: any) {
            setMsg({ type: 'error', text: err?.message || 'Check-out failed under current verification rules.' });
        } finally {
            setActionLoading(false);
        }
    };

    const handleStartBreak = async (category: string) => {
        if (!activeWorkspaceId) return;
        setActionLoading(true);
        setMsg(null);
        try {
            await hrApi.startBreak(activeWorkspaceId, undefined, category);
            setMsg({ type: 'success', text: `Break started (${category}).` });
            await loadCommandCenterData({ fresh: true });
        } catch (err: any) {
            setMsg({ type: 'error', text: err?.message || 'Failed to start break.' });
        } finally {
            setActionLoading(false);
        }
    };

    const handleEndBreak = async () => {
        if (!activeWorkspaceId) return;
        setActionLoading(true);
        setMsg(null);
        try {
            await hrApi.endBreak(activeWorkspaceId);
            setMsg({ type: 'success', text: 'Welcome back — work session resumed.' });
            await loadCommandCenterData({ fresh: true });
        } catch (err: any) {
            setMsg({ type: 'error', text: err?.message || 'Failed to resume work from break.' });
        } finally {
            setActionLoading(false);
        }
    };

    const handleSweepMissing = async () => {
        if (!activeWorkspaceId) return;
        setActionLoading(true);
        setMsg(null);
        try {
            const res = await hrApi.sweepMissingPunches(activeWorkspaceId);
            setMsg({
                type: 'success',
                text: `Attendance sweep completed: ${res.evaluated ?? 0} evaluated, ${res.flaggedMissingPunch ?? 0} missing punch flag(s).`,
            });
            await loadCommandCenterData({ fresh: true });
        } catch (err: any) {
            setMsg({ type: 'error', text: err?.message || 'Failed to run attendance sweep.' });
        } finally {
            setActionLoading(false);
        }
    };

    const handleExportCsv = async () => {
        if (!activeWorkspaceId) return;
        setExporting(true);
        try {
            const { blob } = await hrApi.exportAttendanceCommandCenterCsv(activeWorkspaceId, filters);
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `attendance-${filters.period || 'export'}.csv`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        } catch (err: any) {
            setMsg({ type: 'error', text: err?.message || 'Export failed.' });
        } finally {
            setExporting(false);
        }
    };

    const handleLoadMoreFeed = async () => {
        if (!activeWorkspaceId || !activityFeed?.nextCursor) return;
        const more = await hrApi
            .getAttendanceCommandCenterActivityFeed(activeWorkspaceId, {
                ...filters,
                cursor: activityFeed.nextCursor,
                limit: 25,
            })
            .catch(() => null);
        if (more) {
            setActivityFeed((prev) =>
                prev
                    ? {
                        ...more,
                        items: [...prev.items, ...more.items],
                    }
                    : more,
            );
        }
    };

    const handleSubmitQuickRegularization = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!activeWorkspaceId || !regReason.trim()) return;
        const timezone = unresolved?.timezone || overview?.selfService?.timezone;
        if (!timezone) {
            setMsg({ type: 'error', text: TIMEZONE_NOT_LOADED });
            return;
        }
        const openDay = unresolved?.items.find((i) => i.dateKey === regDate);
        const checkInAt = wallTimeToUtcIso(regDate, regCheckIn, timezone);
        const checkOutAt = wallTimeToUtcIso(regDate, regCheckOut, timezone, checkInAt || openDay?.checkInAt);
        if (!checkInAt && !checkOutAt) {
            setMsg({ type: 'error', text: 'Enter the check-in or check-out time that has to be corrected.' });
            return;
        }
        setActionLoading(true);
        try {
            await hrApi.submitCorrection(activeWorkspaceId, {
                targetDate: regDate,
                requestedCheckInAt: checkInAt,
                requestedCheckOutAt: checkOutAt,
                correctionCategory: openDay ? 'MISSED_PUNCH' : undefined,
                reason: regReason.trim(),
            });
            setRegModalOpen(false);
            setRegCheckIn('');
            setRegCheckOut('');
            setRegReason('');
            setMsg({ type: 'success', text: 'Regularization request submitted for approval.' });
            await loadCommandCenterData({ fresh: true });
        } catch (err: any) {
            setMsg({ type: 'error', text: err?.message || 'Failed to submit regularization.' });
        } finally {
            setActionLoading(false);
        }
    };

    const caps = overview?.capabilities;

    const activeWidgets = useMemo(() => {
        if (layout?.widgets?.length) {
            return [...layout.widgets].sort((a, b) => a.rowOrder - b.rowOrder);
        }
        const mode = caps?.experienceMode || 'EMPLOYEE';
        if (mode === 'EMPLOYEE') {
            return [
                { instanceId: 's1', widgetId: 'att_self_service_hero', colSpan: 12 as const },
                { instanceId: 's2', widgetId: 'att_command_kpis', colSpan: 12 as const },
                { instanceId: 's3', widgetId: 'att_analytics_suite', colSpan: 12 as const },
                { instanceId: 's4', widgetId: 'att_records_table', colSpan: 12 as const },
            ];
        }
        return [
            { instanceId: 'd1', widgetId: 'att_command_kpis', colSpan: 12 as const },
            { instanceId: 'd2', widgetId: 'att_self_service_hero', colSpan: 12 as const },
            { instanceId: 'd3', widgetId: 'att_live_workforce_board', colSpan: 8 as const },
            { instanceId: 'd4', widgetId: 'att_realtime_activity_feed', colSpan: 4 as const },
            { instanceId: 'd5', widgetId: 'att_exception_inbox', colSpan: 6 as const },
            { instanceId: 'd6', widgetId: 'att_org_breakdown', colSpan: 6 as const },
            { instanceId: 'd7', widgetId: 'att_device_sync_health', colSpan: 12 as const },
            { instanceId: 'd8', widgetId: 'att_analytics_suite', colSpan: 12 as const },
            { instanceId: 'd9', widgetId: 'att_records_table', colSpan: 12 as const },
        ];
    }, [layout, caps?.experienceMode]);

    const renderWidget = (widgetId: string) => {
        switch (widgetId) {
            case 'att_self_service_hero':
            case 'my_attendance_card':
                return (
                    <div className="space-y-2">
                        <MissingPunchBanner
                            data={unresolved}
                            onFix={(item) => {
                                setRegDate(item.dateKey);
                                setRegCheckIn('');
                                setRegCheckOut('');
                                setMsg(null);
                                setRegModalOpen(true);
                            }}
                        />
                        <EmployeeSelfServiceCommandWidget
                            selfService={overview?.selfService}
                            workMode={workMode}
                            submittingAction={actionLoading}
                            onWorkModeChange={(m) => setWorkMode(m as any)}
                            onCheckIn={handleCheckIn}
                            onCheckOut={handleCheckOut}
                            onStartBreak={handleStartBreak}
                            onEndBreak={handleEndBreak}
                            onOpenQrScanner={() => setQrScannerOpen(true)}
                            onOpenSelfieModal={() => setSelfieModalOpen(true)}
                            onOpenRegularization={() => {
                                const open = unresolved?.items.find((i) => !i.pendingRequestId);
                                if (open) setRegDate(open.dateKey);
                                setMsg(null);
                                setRegModalOpen(true);
                            }}
                        />
                        <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs">
                            <div className="flex flex-wrap items-center gap-2">
                                <Button type="button" variant="outline" size="sm" onClick={handleAttachGps}>
                                    <MapPin className="w-3.5 h-3.5" />
                                    {gpsCoords ? `GPS ready (±${Math.round(gpsCoords.acc)}m)` : 'Attach GPS'}
                                </Button>
                                <Button type="button" variant="outline" size="sm" onClick={() => setQrScannerOpen(true)}>
                                    <QrCode className="w-3.5 h-3.5" />
                                    {qrTokenInput ? 'QR token ready' : 'Scan QR'}
                                </Button>
                                <Button type="button" variant="outline" size="sm" onClick={() => setSelfieModalOpen(true)}>
                                    <Camera className="w-3.5 h-3.5" />
                                    {selfieAssetId ? 'Selfie attached' : 'Capture selfie'}
                                </Button>
                                <button
                                    type="button"
                                    onClick={() => setShowProofStrip((v) => !v)}
                                    className="text-muted-foreground hover:text-foreground underline-offset-2 hover:underline ml-1"
                                >
                                    {showProofStrip ? 'Hide proof details' : 'Accessibility / token entry'}
                                </button>
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowPoliciesSection((v) => !v)}
                                className="text-primary hover:underline font-medium"
                            >
                                {showPoliciesSection ? 'Hide policy & allowance cards' : 'View my policy allowances & rules'}
                            </button>
                        </div>

                        {showProofStrip && (
                            <div className="p-3.5 rounded-xl bg-surface border border-border grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                                <div>
                                    <label htmlFor="att-qr-token" className="block text-[11px] text-muted-foreground mb-1">
                                        Manual QR terminal token
                                    </label>
                                    <Input
                                        id="att-qr-token"
                                        value={qrTokenInput}
                                        onChange={(e) => setQrTokenInput(e.target.value)}
                                        placeholder="Paste signed QR token..."
                                        className="h-8 text-xs"
                                    />
                                </div>
                                <div className="space-y-1.5">
                                    <label className="inline-flex items-center gap-2 text-foreground cursor-pointer">
                                        <input
                                            type="checkbox"
                                            checked={accessibilityFallback}
                                            onChange={(e) => setAccessibilityFallback(e.target.checked)}
                                        />
                                        <span>Request camera/accessibility fallback</span>
                                    </label>
                                    {accessibilityFallback && (
                                        <Input
                                            value={accessibilityReason}
                                            onChange={(e) => setAccessibilityReason(e.target.value)}
                                            placeholder="Brief accessibility note..."
                                            className="h-8 text-xs"
                                        />
                                    )}
                                </div>
                            </div>
                        )}
                    </div>
                );

            case 'att_command_kpis':
            case 'hr_attendance_kpis':
                return (
                    <CommandCenterKpisWidget
                        summary={overview?.summary}
                        loading={loading}
                        isSelfServiceOnly={caps?.isSelfServiceOnly}
                        onSelectLiveFilter={(live) => setLiveStatusFilter(live)}
                    />
                );

            case 'att_live_workforce_board':
            case 'employee_attendance_today':
                return caps?.canViewLiveBoard ? (
                    <LiveWorkforceBoardWidget
                        data={liveBoard}
                        activeStatus={liveStatusFilter}
                        loading={refreshing}
                        onStatusChange={setLiveStatusFilter}
                        onPageChange={(page) => setFilters((prev) => ({ ...prev, page }))}
                        onInspectEmployee={(employeeId) => setDrawerEmployee({ employeeId, dateKey: overview?.summary?.dateKey })}
                    />
                ) : null;

            case 'att_realtime_activity_feed':
                return caps?.canViewActivityFeed ? (
                    <RealtimeActivityFeedWidget
                        data={activityFeed}
                        loading={refreshing}
                        onLoadMore={handleLoadMoreFeed}
                        onInspectEmployee={(employeeId) => setDrawerEmployee({ employeeId, dateKey: overview?.summary?.dateKey })}
                    />
                ) : null;

            case 'att_exception_inbox':
                return caps?.canViewExceptionInbox ? (
                    <AttendanceExceptionInboxWidget
                        data={exceptions}
                        capabilities={caps}
                        categoryFilter={exCategory}
                        severityFilter={exSeverity}
                        loading={refreshing}
                        onFilterChange={(patch) => {
                            if (patch.category !== undefined) setExCategory(patch.category);
                            if (patch.severity !== undefined) setExSeverity(patch.severity);
                        }}
                        onInspectEmployee={(employeeId, dk) => setDrawerEmployee({ employeeId, dateKey: dk })}
                        onDecideRegularization={async (requestId, decision, comment) => {
                            await hrApi.decideCorrection(activeWorkspaceId!, requestId, { decision, comment });
                            setMsg({ type: 'success', text: `Regularization request ${decision.toLowerCase()}ed.` });
                            await loadCommandCenterData({ fresh: true });
                        }}
                        onDecideVerification={async (reviewId, decision, reason) => {
                            await hrApi.decideVerificationReview(activeWorkspaceId!, reviewId, { decision, reason });
                            setMsg({ type: 'success', text: `Verification review ${decision.toLowerCase()}ed.` });
                            await loadCommandCenterData({ fresh: true });
                        }}
                        onResolveDiscrepancy={async (recordId, resolutionStatus, note) => {
                            await hrApi.resolveDiscrepancy(activeWorkspaceId!, recordId, { resolutionStatus, note });
                            setMsg({ type: 'success', text: `Discrepancy marked ${resolutionStatus.toLowerCase()}.` });
                            await loadCommandCenterData({ fresh: true });
                        }}
                    />
                ) : null;

            case 'att_org_breakdown':
                return caps?.canViewOrgBreakdown ? (
                    <OrgBreakdownWidget
                        data={orgBreakdown}
                        groupBy={orgGroupBy}
                        loading={refreshing}
                        onGroupByChange={setOrgGroupBy}
                        onSelectUnit={(unitId, g) => {
                            setFilters((prev) => ({
                                ...prev,
                                page: 1,
                                ...(g === 'DEPARTMENT'
                                    ? { departmentId: prev.departmentId === unitId ? undefined : unitId }
                                    : g === 'BRANCH'
                                        ? { branchId: prev.branchId === unitId ? undefined : unitId }
                                        : { teamId: prev.teamId === unitId ? undefined : unitId }),
                            }));
                        }}
                    />
                ) : null;

            case 'att_device_sync_health':
                return <DeviceAndPayrollHealthWidget health={overview?.deviceAndPayrollHealth} />;

            case 'att_analytics_suite':
            case 'attendance_daily_trend':
                return (
                    <AttendanceAnalyticsWidget
                        data={analytics}
                        loading={loading}
                        isSelfServiceOnly={caps?.isSelfServiceOnly}
                    />
                );

            case 'att_records_table':
                return (
                    <AttendanceRecordsTableWidget
                        data={recordsData}
                        capabilities={caps}
                        sortBy={filters.sortBy || 'date'}
                        sortOrder={filters.sortOrder || 'desc'}
                        pageSize={filters.pageSize || 25}
                        loading={refreshing}
                        onSortChange={(col) =>
                            setFilters((prev) => ({
                                ...prev,
                                sortBy: col,
                                sortOrder: prev.sortBy === col && prev.sortOrder === 'desc' ? 'asc' : 'desc',
                                page: 1,
                            }))
                        }
                        onPageChange={(page) => setFilters((prev) => ({ ...prev, page }))}
                        onPageSizeChange={(pageSize) => setFilters((prev) => ({ ...prev, pageSize, page: 1 }))}
                        onInspectEmployee={(employeeId, dk) => setDrawerEmployee({ employeeId, dateKey: dk })}
                        onApproveRecord={async (recordId) => {
                            await hrApi.approveAttendance(activeWorkspaceId!, recordId);
                            setMsg({ type: 'success', text: 'Attendance record approved.' });
                            await loadCommandCenterData({ fresh: true });
                        }}
                    />
                );

            default:
                return null;
        }
    };

    if (!activeWorkspaceId) {
        return (
            <div className="p-8 text-center text-sm text-muted-foreground">
                Select a workspace to open the Attendance Command Center.
            </div>
        );
    }

    return (
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 py-5 space-y-5">
            {/* Command Center Top Header */}
            <header className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                <div>
                    <div className="flex flex-wrap items-center gap-2">
                        <h1 className="text-xl font-semibold text-foreground tracking-tight">
                            Attendance Command Center
                        </h1>
                        {caps && (
                            <Badge variant="outline">
                                {caps.experienceMode.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())} view
                            </Badge>
                        )}
                        {activeWorkspace?.name && (
                            <span className="text-xs text-muted-foreground">· {activeWorkspace.name}</span>
                        )}
                    </div>
                    <p className="text-xs text-muted-foreground mt-0.5">
                        {caps?.isSelfServiceOnly
                            ? 'Personal attendance sessions, shift schedule, verification checks, and history.'
                            : 'Live workforce presence, shift compliance, exception triage, and verified attendance analytics.'}
                    </p>
                </div>

                {/* Role-Filtered Operational Links */}
                <nav aria-label="Attendance operational shortcuts" className="flex flex-wrap items-center gap-1.5 text-xs">
                    <Link
                        href="/attendance/calendar"
                        className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-border bg-surface hover:bg-surface-hover text-foreground font-medium"
                    >
                        <Clock className="w-3.5 h-3.5 text-muted-foreground" />
                        Calendar &amp; Matrix
                    </Link>
                    <Link
                        href="/attendance/leave"
                        className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-border bg-surface hover:bg-surface-hover text-foreground font-medium"
                    >
                        <CalendarOff className="w-3.5 h-3.5 text-muted-foreground" />
                        Leave
                    </Link>
                    <Link
                        href="/attendance/corrections"
                        className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-border bg-surface hover:bg-surface-hover text-foreground font-medium"
                    >
                        <FileEdit className="w-3.5 h-3.5 text-muted-foreground" />
                        Corrections &amp; Reviews
                    </Link>
                    <Link
                        href="/attendance/operations"
                        className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-border bg-surface hover:bg-surface-hover text-foreground font-medium"
                    >
                        <ClipboardCheck className="w-3.5 h-3.5 text-muted-foreground" />
                        Operations &amp; Approvals
                    </Link>
                    <Link
                        href="/attendance/field"
                        className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-border bg-surface hover:bg-surface-hover text-foreground font-medium"
                    >
                        <MapPin className="w-3.5 h-3.5 text-muted-foreground" />
                        Field Workforce
                    </Link>
                    {caps?.canViewTeamOrOrgMetrics && (
                        <>
                            <Link
                                href="/attendance/employees"
                                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-border bg-surface hover:bg-surface-hover text-foreground font-medium"
                            >
                                <Users className="w-3.5 h-3.5 text-muted-foreground" />
                                Employees
                            </Link>
                            <Link
                                href="/hrms/shifts"
                                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-border bg-surface hover:bg-surface-hover text-foreground font-medium"
                            >
                                <Clock className="w-3.5 h-3.5 text-muted-foreground" />
                                Shifts &amp; Roster
                            </Link>
                            <Link
                                href="/attendance/reports"
                                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-border bg-surface hover:bg-surface-hover text-foreground font-medium"
                            >
                                <BarChart3 className="w-3.5 h-3.5 text-muted-foreground" />
                                Reports
                            </Link>
                        </>
                    )}
                    {caps?.canManageDevices && (
                        <Link
                            href="/attendance/devices"
                            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-border bg-surface hover:bg-surface-hover text-foreground font-medium"
                        >
                            <Fingerprint className="w-3.5 h-3.5 text-muted-foreground" />
                            Devices
                        </Link>
                    )}
                    {caps?.canManageSettings && (
                        <>
                            <Link
                                href="/attendance/settings"
                                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-border bg-surface hover:bg-surface-hover text-foreground font-medium"
                            >
                                <SlidersHorizontal className="w-3.5 h-3.5 text-muted-foreground" />
                                Policies &amp; Settings
                            </Link>
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={handleSweepMissing}
                                loading={actionLoading}
                            >
                                <Activity className="w-3.5 h-3.5" />
                                Run sweep
                            </Button>
                        </>
                    )}
                </nav>
            </header>

            {overview?.governance && (!overview.governance.available || overview.governance.readOnly || !overview.governance.channels?.webEnabled) && (
                <div
                    role="status"
                    className="p-3.5 rounded-xl border border-amber-500/35 bg-amber-500/10 text-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                >
                    <div className="space-y-0.5">
                        <div className="font-semibold text-foreground">
                            {!overview.governance.available
                                ? 'Attendance Access Restricted by Governance'
                                : overview.governance.readOnly
                                    ? 'Read-Only Attendance Mode (Historical Records Preserved)'
                                    : 'Web Check-In Channel Disabled'}
                        </div>
                        <p className="text-muted-foreground">
                            {overview.governance.unavailableReason ||
                                (!overview.governance.channels?.webEnabled
                                    ? 'Check-in via Web browser is disabled by platform/workspace governance; use an authorized Mobile app or terminal.'
                                    : 'New punches and modifications are disabled until subscription billing is renewed.')}
                        </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                        <Link href="/attendance/settings" className="font-medium text-primary hover:underline">
                            View Entitlements &amp; Limits
                        </Link>
                        {overview.governance.readOnly && (
                            <Link href="/billing" className="font-medium text-primary hover:underline">
                                Billing →
                            </Link>
                        )}
                    </div>
                </div>
            )}

            {msg && (
                <div
                    role={msg.type === 'error' ? 'alert' : 'status'}
                    className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-2 ${msg.type === 'error'
                        ? 'bg-destructive/10 border-destructive/25 text-destructive'
                        : 'bg-success/10 border-success/25 text-success'
                        }`}
                >
                    <span>{msg.text}</span>
                    <button type="button" onClick={() => setMsg(null)} className="font-medium underline">
                        Dismiss
                    </button>
                </div>
            )}

            {/* Global Filter Toolbar */}
            <CommandCenterFilterBar
                filters={filters}
                options={filterOptions}
                capabilities={caps}
                refreshing={refreshing}
                realtimeConnected={realtimeStatus === 'connected'}
                lastSyncedAt={lastSyncedAt}
                exporting={exporting}
                onChange={setFilters}
                onReset={() => {
                    setFilters(DEFAULT_FILTERS);
                    setLiveStatusFilter('ALL');
                    setExCategory('ALL');
                    setExSeverity('ALL');
                }}
                onRefresh={() => loadCommandCenterData({ fresh: true })}
                onExportCsv={caps?.canExportAttendance ? handleExportCsv : undefined}
                onOpenCustomizer={caps?.canCustomizeDashboard ? () => setCustomizerOpen(true) : undefined}
            />

            {/* Policy & Allowances Drawer Section (Part 02 integration, toggleable) */}
    {
        showPoliciesSection && (
            <section aria-label="Effective attendance policies and allowances">
                <EmployeePolicySummaryCards
                    workspaceId={activeWorkspaceId}
                    showTeamOverview={Boolean(caps?.canViewTeamOrOrgMetrics)}
                    refreshNonce={policyRefreshNonce}
                />
            </section>
        )
    }

    {/* Role-Adaptive Customizable 12-Column Widget Canvas */ }
    <main className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {activeWidgets.map((slot) => {
            const content = renderWidget(slot.widgetId);
            if (!content) return null;
            return (
                <div key={slot.instanceId} className={`col-span-1 ${COL_SPAN_CLASS[slot.colSpan] || 'lg:col-span-12'}`}>
                    {content}
                </div>
            );
        })}
    </main>

    {/* Reusable Employee Attendance Detail Slide-Over Drawer */ }
    <EmployeeAttendanceDrawer
        workspaceId={activeWorkspaceId}
        employeeId={drawerEmployee?.employeeId || null}
        dateKey={drawerEmployee?.dateKey}
        open={Boolean(drawerEmployee)}
        onClose={() => setDrawerEmployee(null)}
        onMutated={() => loadCommandCenterData({ fresh: true })}
    />

    {/* Verification Evidence Timeline Drawer */ }
    <VerificationEvidenceDrawer
        workspaceId={activeWorkspaceId}
        recordId={evidenceRecordId}
        canApprove={Boolean(caps?.canDecideVerification)}
        onClose={() => setEvidenceRecordId(null)}
        onUpdated={() => loadCommandCenterData({ fresh: true })}
    />

    {/* QR Scanner Dialog */ }
    <QrScannerDialog
        open={qrScannerOpen}
        onClose={() => setQrScannerOpen(false)}
        currentValue={qrTokenInput}
        onScanned={(token) => {
            setQrTokenInput(token);
            setQrScannerOpen(false);
            setMsg({ type: 'success', text: 'QR verification token captured and ready for punch.' });
        }}
    />

    {/* Live Selfie Capture Dialog */ }
    <Dialog
        open={selfieModalOpen}
        onClose={() => setSelfieModalOpen(false)}
        title="Live Selfie Verification"
        description="Capture live camera evidence to satisfy attendance verification policy."
        className="max-w-md"
    >
        <LiveSelfieCapturePanel
            workspaceId={activeWorkspaceId}
            purpose={['WORKING', 'ON_BREAK', 'PENDING_VERIFICATION'].includes(overview?.selfService?.liveState || '') ? 'CHECK_OUT' : 'CHECK_IN'}
            requireLiveCapture={Boolean(overview?.selfService?.effectivePolicy?.verification?.requireLiveSelfie)}
            challengeRequired={Boolean(overview?.selfService?.effectivePolicy?.verification?.requireChallenge)}
            onCaptured={(res) => {
                setSelfieAssetId(res.assetId);
                setCaptureChallengeId(res.challengeId);
                if (res.accessibilityFallback) {
                    setAccessibilityFallback(true);
                    if (res.accessibilityReason) setAccessibilityReason(res.accessibilityReason);
                }
                setSelfieModalOpen(false);
                setMsg({ type: 'success', text: 'Verification photo attached for your next attendance action.' });
            }}
            onError={(errText) => setMsg({ type: 'error', text: errText })}
        />
    </Dialog>

    {/* Quick Regularization Request Dialog */ }
    <Dialog
        open={regModalOpen}
        onClose={() => setRegModalOpen(false)}
        title="Request Attendance Regularization"
        description="Submit a missed punch or timing correction through workspace approvals."
        className="max-w-md"
    >
        <form onSubmit={handleSubmitQuickRegularization} className="space-y-3 p-5 text-xs">
            {msg?.type === 'error' && <p role="alert" className="text-destructive">{msg.text}</p>}
            <div>
                <label htmlFor="reg-date" className="block font-medium text-foreground mb-1">Attendance date</label>
                <Input id="reg-date" type="date" value={regDate} onChange={(e) => setRegDate(e.target.value)} required />
            </div>
            <div className="grid grid-cols-2 gap-3">
                <div>
                    <label htmlFor="reg-in" className="block font-medium text-foreground mb-1">Check-in</label>
                    <Input id="reg-in" type="time" value={regCheckIn} onChange={(e) => setRegCheckIn(e.target.value)} />
                </div>
                <div>
                    <label htmlFor="reg-out" className="block font-medium text-foreground mb-1">Check-out</label>
                    <Input id="reg-out" type="time" value={regCheckOut} onChange={(e) => setRegCheckOut(e.target.value)} />
                </div>
                <p className="col-span-2 text-[11px] text-muted-foreground">
                    Fill in only what was wrong or missing. Times are in {unresolved?.timezone || overview?.selfService?.timezone || 'the workspace timezone'}.
                </p>
            </div>
            <div>
                <label htmlFor="reg-reason" className="block font-medium text-foreground mb-1">Reason</label>
                <textarea
                    id="reg-reason"
                    rows={3}
                    required
                    value={regReason}
                    onChange={(e) => setRegReason(e.target.value)}
                    placeholder="Explain missed punch or timing correction..."
                    className="w-full p-2.5 bg-background border border-border rounded-lg text-foreground"
                />
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
                <Button type="button" variant="ghost" size="sm" onClick={() => setRegModalOpen(false)}>
                    Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" loading={actionLoading}>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Submit request
                </Button>
            </div>
        </form>
    </Dialog>

    {/* Discrepancy Resolution Dialog */ }
    <Dialog
        open={Boolean(resolvingRecordId)}
        onClose={() => setResolvingRecordId(null)}
        title="Resolve Attendance Discrepancy"
        description="Update status or waive open discrepancy with an audit note."
        className="max-w-md"
    >
        <form
            onSubmit={async (e) => {
                e.preventDefault();
                if (!resolvingRecordId) return;
                setActionLoading(true);
                try {
                    await hrApi.resolveDiscrepancy(activeWorkspaceId, resolvingRecordId, {
                        resolutionStatus: resolveStatus,
                        note: resolveNote.trim() || 'Resolved in Command Center',
                    });
                    setResolvingRecordId(null);
                    setResolveNote('');
                    await loadCommandCenterData({ fresh: true });
                } catch (err: any) {
                    setMsg({ type: 'error', text: err?.message || 'The discrepancy was not resolved.' });
                } finally {
                    setActionLoading(false);
                }
            }}
            className="space-y-3 text-xs"
        >
            <div>
                <label htmlFor="res-status" className="block font-medium mb-1">Resolution</label>
                <select
                    id="res-status"
                    value={resolveStatus}
                    onChange={(e) => setResolveStatus(e.target.value as 'RESOLVED' | 'WAIVED')}
                    className="w-full h-9 px-2.5 bg-background border border-border rounded-lg"
                >
                    <option value="RESOLVED">Mark resolved</option>
                    <option value="WAIVED">Waive discrepancy</option>
                </select>
            </div>
            <div>
                <label htmlFor="res-note" className="block font-medium mb-1">Audit note</label>
                <Input
                    id="res-note"
                    value={resolveNote}
                    onChange={(e) => setResolveNote(e.target.value)}
                    placeholder="Explain resolution..."
                    required
                />
            </div>
            <div className="flex items-center justify-end gap-2">
                <Button type="button" variant="ghost" size="sm" onClick={() => setResolvingRecordId(null)}>
                    Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" loading={actionLoading}>
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Save decision
                </Button>
            </div>
        </form>
    </Dialog>

    {/* Widget Layout Customizer */ }
    <AttendanceLayoutCustomizerModal
        workspaceId={activeWorkspaceId}
        open={customizerOpen}
        layout={layout}
        onClose={() => setCustomizerOpen(false)}
        onLayoutUpdated={(next) => setLayout(next)}
    />
        </div >
    );
}
