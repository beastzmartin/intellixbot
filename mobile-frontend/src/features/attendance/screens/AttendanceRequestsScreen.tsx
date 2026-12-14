import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useMemo, useRef, useState} from 'react';
import {Pressable, RefreshControl, ScrollView, StyleSheet, View} from 'react-native';
import {z} from 'zod';

import {useCapability} from '../../../access/usePermission';
import {DateField} from '../../../components/DateField';
import {formatDayKey, toDayKey, wallTimeToUtcIso} from '../../../components/dates';
import {Panel} from '../../../components/Panel';
import {SyncNotice} from '../../../components/SyncNotice';
import {ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {TimePickerSheet} from '../../../design/components/DateTimePickerSheet';
import {MoreOptionsToggle} from '../../../design/components/Disclosure';
import {Icon} from '../../../design/components/Icon';
import {ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {SearchField} from '../../../design/components/SearchField';
import {Segmented} from '../../../design/components/Segmented';
import {Sheet} from '../../../design/components/Sheet';
import {SkeletonList} from '../../../design/components/Skeleton';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {radius, sizes, spacing, useTheme} from '../../../design/theme';
import {useDisplayPrefs} from '../../../i18n';
import {getFilePicker} from '../../../infrastructure/files/filePicker';
import {useCachedScopedQuery} from '../../../infrastructure/offline/useCachedScopedQuery';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {
  HrmsDirectorySchema,
  HrmsWorkforceRequestSchema,
  fetchHrmsDirectory,
  fetchHrmsWorkforceRequests,
  submitHrmsWorkforceRequest,
  withdrawHrmsWorkforceRequest,
  type HrmsEmployeeItem,
  type HrmsWorkforceRequest,
} from '../../hrms/api';
import {uploadWorkspaceFile} from '../../tasks/api/collaboration';
import {useScope} from '../../workspaces';
import {
  MobileUnifiedApprovalsResponseSchema,
  UnresolvedPunchesSchema,
  addUnifiedApprovalComment,
  fetchUnifiedAttendanceApprovalDetail,
  fetchUnifiedAttendanceApprovals,
  fetchUnresolvedPunches,
  resubmitUnifiedAttendanceApproval,
  submitAttendanceCorrection,
  submitAttendanceDispute,
  submitWorkModeCorrectionMobile,
  withdrawUnifiedAttendanceApproval,
  type MobileUnifiedApprovalDetail,
  type MobileUnifiedApprovalItem,
  type MobileUnifiedApprovalsResponse,
  type UnresolvedPunches,
} from '../api';
import {buildHumanSnapshotDiff, formatReadablePayloadLines} from '../snapshotDiff';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'AttendanceRequests'>;

type RequestKindOption =
  | 'REGULARIZATION'
  | 'CORRECTION'
  | 'DISPUTE'
  | 'OVERTIME'
  | 'COMP_OFF'
  | 'WORK_MODE'
  | 'SHIFT_EXCHANGE';

const REQUEST_TYPES: ReadonlyArray<{key: RequestKindOption; label: string}> = [
  {key: 'REGULARIZATION', label: 'Regularize'},
  {key: 'CORRECTION', label: 'Time fix'},
  {key: 'DISPUTE', label: 'Dispute'},
  {key: 'OVERTIME', label: 'Overtime'},
  {key: 'COMP_OFF', label: 'Comp-Off'},
  {key: 'WORK_MODE', label: 'Work mode'},
  {key: 'SHIFT_EXCHANGE', label: 'Shift swap'},
];

const DISPUTE_CATEGORIES = [
  'MISSING_PUNCH',
  'WRONG_TIMESTAMP',
  'SHIFT_MISMATCH',
  'LEAVE_OVERLAP',
  'POLICY_CALCULATION',
  'VERIFICATION_APPEAL',
  'PAYROLL_PAYABLE',
  'OTHER',
] as const;

const WORK_MODES = ['ON_SITE', 'REMOTE', 'HYBRID', 'FIELD'] as const;

const HrmsWorkforceRequestListSchema = z.array(HrmsWorkforceRequestSchema);

function normalizeInitialType(raw?: string): RequestKindOption {
  const upper = raw?.toUpperCase() ?? '';
  if (
    upper === 'REGULARIZATION' ||
    upper === 'CORRECTION' ||
    upper === 'DISPUTE' ||
    upper === 'OVERTIME' ||
    upper === 'COMP_OFF' ||
    upper === 'WORK_MODE' ||
    upper === 'SHIFT_EXCHANGE'
  ) {
    return upper;
  }
  return 'REGULARIZATION';
}

function statusSemanticFor(status: string): 'success' | 'warning' | 'danger' | 'info' | 'neutral' {
  const s = status.toUpperCase();
  if (s === 'APPROVED' || s === 'COMPLETED') {
    return 'success';
  }
  if (s === 'REJECTED' || s === 'CANCELLED' || s === 'WITHDRAWN') {
    return 'danger';
  }
  if (s === 'CHANGES_REQUESTED' || s === 'PENDING_PROOF') {
    return 'warning';
  }
  return 'info';
}

export function AttendanceRequestsScreen({route}: Props): React.JSX.Element {
  const scope = useScope();
  const online = useIsOnline();
  const tokens = useTheme();
  const prefs = useDisplayPrefs();
  const canView = useCapability('attendance.view') === 'allowed';
  const canHrmsDir = useCapability('hrms.directory') === 'allowed';

  const initialTab = route.params?.targetDate || route.params?.initialType ? 'NEW' : 'MY';
  const [tab, setTab] = useState<'NEW' | 'MY'>(initialTab);
  const [kind, setKind] = useState<RequestKindOption>(() => normalizeInitialType(route.params?.initialType));
  const [targetDate, setTargetDate] = useState<string>(route.params?.targetDate ?? toDayKey(new Date()));
  const [checkInHhmm, setCheckInHhmm] = useState('');
  const [checkOutHhmm, setCheckOutHhmm] = useState('');
  const [disputeCategory, setDisputeCategory] = useState<(typeof DISPUTE_CATEGORIES)[number]>('MISSING_PUNCH');
  const [requestedWorkMode, setRequestedWorkMode] = useState<(typeof WORK_MODES)[number]>('REMOTE');
  const [otMinutes, setOtMinutes] = useState('120');
  const [peerEmployee, setPeerEmployee] = useState<HrmsEmployeeItem | null>(null);
  const [peerSheetOpen, setPeerSheetOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [proofUrl, setProofUrl] = useState('');
  const [uploadedAssetId, setUploadedAssetId] = useState<string | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [uploadBusy, setUploadBusy] = useState(false);

  const [submitBusy, setSubmitBusy] = useState(false);
  const [submitFeedback, setSubmitFeedback] = useState<{kind: 'success' | 'error'; text: string} | null>(null);
  const submitLock = useRef(false);

  // Tracking filters & detail sheet state
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [selectedUnified, setSelectedUnified] = useState<MobileUnifiedApprovalItem | null>(null);
  const [selectedWorkforce, setSelectedWorkforce] = useState<HrmsWorkforceRequest | null>(null);
  const [detailData, setDetailData] = useState<MobileUnifiedApprovalDetail | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [commentText, setCommentText] = useState('');
  const [resubmitRemarks, setResubmitRemarks] = useState('');
  const [confirmWithdraw, setConfirmWithdraw] = useState<'unified' | 'workforce' | null>(null);
  const [timePickerTarget, setTimePickerTarget] = useState<'in' | 'out' | null>(null);
  const [peerSearch, setPeerSearch] = useState('');
  const [showRawPayload, setShowRawPayload] = useState(false);

  const unresolvedQ = useCachedScopedQuery<UnresolvedPunches>({
    scope,
    key: ['attendance', 'unresolved-punches'],
    enabled: canView,
    namespace: 'attendance.unresolved',
    schema: UnresolvedPunchesSchema,
    load: useCallback((signal: AbortSignal) => fetchUnresolvedPunches(scope, signal), [scope]),
  });
  const missingPunch = unresolvedQ.data?.items.find(i => i.dateKey === targetDate.trim()) ?? null;

  const unifiedQ = useCachedScopedQuery<MobileUnifiedApprovalsResponse>({
    scope,
    key: ['attendance', 'requests', 'submitted-by-me'],
    enabled: canView,
    namespace: 'attendance.requests.submitted',
    schema: MobileUnifiedApprovalsResponseSchema,
    load: useCallback(
      (signal: AbortSignal) => fetchUnifiedAttendanceApprovals(scope, {tab: 'SUBMITTED_BY_ME'}, signal),
      [scope],
    ),
  });

  const workforceQ = useCachedScopedQuery<HrmsWorkforceRequest[]>({
    scope,
    key: ['hrms', 'workforce-requests', 'mine'],
    enabled: canView,
    namespace: 'hrms.workforce.requests',
    schema: HrmsWorkforceRequestListSchema,
    load: useCallback((signal: AbortSignal) => fetchHrmsWorkforceRequests(scope, signal), [scope]),
  });

  const directoryQ = useCachedScopedQuery({
    scope,
    key: ['hrms', 'directory', 'peers'],
    enabled: canView && canHrmsDir && kind === 'SHIFT_EXCHANGE',
    namespace: 'hrms.directory.peers',
    schema: HrmsDirectorySchema,
    load: useCallback((signal: AbortSignal) => fetchHrmsDirectory(scope, {pageSize: 50}, signal), [scope]),
  });

  const refreshAll = useCallback(() => {
    unifiedQ.refresh();
    workforceQ.refresh();
  }, [unifiedQ, workforceQ]);

  const handleAttachEvidence = async (): Promise<void> => {
    const picker = getFilePicker();
    if (!picker.isAvailable()) {
      setSubmitFeedback({
        kind: 'error',
        text: 'File attachments are unavailable on this device. Paste an evidence link or submit with your reason.',
      });
      return;
    }
    setUploadBusy(true);
    setSubmitFeedback(null);
    const controller = new AbortController();
    try {
      const picked = await picker.pickFile();
      if (picked == null) {
        return;
      }
      const res = await uploadWorkspaceFile(
        scope,
        {uri: picked.uri, name: picked.name, mimeType: picked.mimeType},
        controller.signal,
      );
      if (res.result.ok) {
        setUploadedAssetId(res.result.data.assetId);
        setUploadedFileName(res.result.data.originalFileName);
      } else {
        setSubmitFeedback({kind: 'error', text: res.result.problem.detail ?? 'Could not upload attachment.'});
      }
    } catch (err) {
      setSubmitFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'File upload failed.',
      });
    } finally {
      setUploadBusy(false);
    }
  };

  const handleSubmit = async (): Promise<void> => {
    if (submitLock.current || !online) {
      return;
    }
    if (reason.trim().length < 5) {
      setSubmitFeedback({kind: 'error', text: 'Please provide a clear reason (at least 5 characters).'});
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate.trim())) {
      setSubmitFeedback({kind: 'error', text: 'Enter date as YYYY-MM-DD.'});
      return;
    }

    submitLock.current = true;
    setSubmitBusy(true);
    setSubmitFeedback(null);
    try {
      const dateStr = targetDate.trim();
      const trimmedReason = reason.trim();
      const workspaceTz = unresolvedQ.data?.timezone ?? prefs.workspaceTimezone;
      const reqCheckIn = wallTimeToUtcIso(dateStr, checkInHhmm, workspaceTz);
      const reqCheckOut = wallTimeToUtcIso(dateStr, checkOutHhmm, workspaceTz, reqCheckIn ?? missingPunch?.checkInAt);
      if (kind === 'REGULARIZATION' || kind === 'CORRECTION' || kind === 'DISPUTE') {
        if ((checkInHhmm || checkOutHhmm) && workspaceTz == null) {
          setSubmitFeedback({kind: 'error', text: 'The workspace timezone is not loaded yet. Try again in a moment.'});
          return;
        }
        if (kind !== 'DISPUTE' && reqCheckIn == null && reqCheckOut == null) {
          setSubmitFeedback({kind: 'error', text: 'Enter the check-in or check-out time that has to be corrected.'});
          return;
        }
      }

      if (kind === 'REGULARIZATION' || kind === 'CORRECTION') {
        const res = await submitAttendanceCorrection(scope, {
          targetDate: dateStr,
          correctionCategory: kind === 'REGULARIZATION' ? 'REGULARIZATION' : 'TIME_CORRECTION',
          requestedCheckInAt: reqCheckIn,
          requestedCheckOutAt: reqCheckOut,
          workMode: requestedWorkMode,
          reason: trimmedReason,
          proofUrl: proofUrl.trim() || undefined,
        });
        if (res.result.ok) {
          setSubmitFeedback({kind: 'success', text: 'Correction / regularization request submitted.'});
          setReason('');
          setProofUrl('');
          setUploadedAssetId(null);
          setUploadedFileName(null);
          refreshAll();
          setTab('MY');
        } else {
          setSubmitFeedback({kind: 'error', text: res.result.problem.detail ?? 'Submission rejected by policy.'});
        }
        return;
      }

      if (kind === 'DISPUTE') {
        const res = await submitAttendanceDispute(scope, {
          date: dateStr,
          disputeCategory,
          requestedCheckInAt: reqCheckIn,
          requestedCheckOutAt: reqCheckOut,
          reason: trimmedReason,
        });
        if (res.result.ok) {
          setSubmitFeedback({kind: 'success', text: 'Attendance dispute submitted for review.'});
          setReason('');
          refreshAll();
          setTab('MY');
        } else {
          setSubmitFeedback({kind: 'error', text: res.result.problem.detail ?? 'Could not submit dispute.'});
        }
        return;
      }

      if (kind === 'WORK_MODE') {
        const res = await submitWorkModeCorrectionMobile(scope, {
          date: dateStr,
          requestedWorkMode,
          reason: trimmedReason,
        });
        if (res.result.ok) {
          setSubmitFeedback({kind: 'success', text: 'Work mode change request submitted.'});
          setReason('');
          refreshAll();
          setTab('MY');
        } else {
          setSubmitFeedback({kind: 'error', text: res.result.problem.detail ?? 'Work mode request failed.'});
        }
        return;
      }

      if (kind === 'OVERTIME' || kind === 'COMP_OFF') {
        const mins = Math.max(15, Math.min(960, Number.parseInt(otMinutes, 10) || 60));
        const res = await submitHrmsWorkforceRequest(scope, {
          requestType: 'OVERTIME',
          targetDate: dateStr,
          requestedMinutes: mins,
          grantCompOff: kind === 'COMP_OFF',
          reason: trimmedReason,
        });
        if (res.result.ok) {
          setSubmitFeedback({
            kind: 'success',
            text: kind === 'COMP_OFF' ? 'Comp-Off credit request submitted.' : 'Overtime credit request submitted.',
          });
          setReason('');
          refreshAll();
          setTab('MY');
        } else {
          setSubmitFeedback({kind: 'error', text: res.result.problem.detail ?? 'Workforce request rejected.'});
        }
        return;
      }

      if (kind === 'SHIFT_EXCHANGE') {
        const res = await submitHrmsWorkforceRequest(scope, {
          requestType: 'SHIFT_EXCHANGE',
          targetDate: dateStr,
          ...(peerEmployee != null ? {targetEmployeeId: peerEmployee.id} : {}),
          reason: trimmedReason,
        });
        if (res.result.ok) {
          setSubmitFeedback({kind: 'success', text: 'Shift swap request sent to coworker & manager.'});
          setReason('');
          setPeerEmployee(null);
          refreshAll();
          setTab('MY');
        } else {
          setSubmitFeedback({kind: 'error', text: res.result.problem.detail ?? 'Could not submit shift swap.'});
        }
      }
    } finally {
      submitLock.current = false;
      setSubmitBusy(false);
    }
  };

  const openUnifiedDetail = async (item: MobileUnifiedApprovalItem): Promise<void> => {
    setSelectedUnified(item);
    setSelectedWorkforce(null);
    setDetailData(null);
    setActionNotice(null);
    setConfirmWithdraw(null);
    setShowRawPayload(false);
    setResubmitRemarks('');
    setCommentText('');
    setDetailBusy(true);
    try {
      const res = await fetchUnifiedAttendanceApprovalDetail(scope, item.id);
      if (res != null && res.ok) {
        setDetailData(res.data);
      }
    } finally {
      setDetailBusy(false);
    }
  };

  const openWorkforceDetail = (item: HrmsWorkforceRequest): void => {
    setSelectedWorkforce(item);
    setSelectedUnified(null);
    setDetailData(null);
    setActionNotice(null);
    setConfirmWithdraw(null);
    setShowRawPayload(false);
  };

  const filteredUnified = useMemo(() => {
    const items = unifiedQ.data?.items ?? [];
    if (statusFilter === 'ALL') {
      return items;
    }
    return items.filter(i => i.status.toUpperCase() === statusFilter);
  }, [unifiedQ.data, statusFilter]);

  const filteredWorkforce = useMemo(() => {
    const items = workforceQ.data ?? [];
    if (statusFilter === 'ALL') {
      return items;
    }
    return items.filter(i => i.status.toUpperCase() === statusFilter);
  }, [workforceQ.data, statusFilter]);

  if (!canView) {
    return <ScreenState kind="denied" title="Requests unavailable" message="Attendance permission required." />;
  }

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={unifiedQ.refreshing || workforceQ.refreshing}
          onRefresh={refreshAll}
        />
      }
    >
      <SyncNotice
        stale={unifiedQ.stale || workforceQ.stale}
        syncedAt={unifiedQ.syncedAt ?? workforceQ.syncedAt}
        offline={!online}
      />

      <View style={styles.topPad}>
        <Segmented
          options={[
            {value: 'MY', label: `My requests (${(unifiedQ.data?.count ?? 0) + (workforceQ.data?.length ?? 0)})`},
            {value: 'NEW', label: 'New request'},
          ]}
          value={tab}
          onChange={v => setTab(v as 'NEW' | 'MY')}
        />
      </View>

      {tab === 'NEW' ? (
        <Panel title="Submit Attendance Request">
          {!online && (
            <StatusTag label="Reconnect to submit or upload evidence" semantic="warning" />
          )}

          <Text variant="labelSm" color="secondary" style={styles.sectionTop}>
            Request category
          </Text>
          <View style={styles.chipWrap}>
            {REQUEST_TYPES.map(opt => (
              <Chip
                key={opt.key}
                label={opt.label}
                selected={kind === opt.key}
                onPress={() => setKind(opt.key)}
              />
            ))}
          </View>

          <DateField
            label="Target date"
            value={targetDate}
            onChange={setTargetDate}
            clearable={false}
          />

          {(kind === 'REGULARIZATION' || kind === 'CORRECTION' || kind === 'DISPUTE') && (
            <View style={styles.timeRow}>
              <Pressable
                onPress={() => setTimePickerTarget('in')}
                accessibilityRole="button"
                accessibilityLabel="Pick check-in time"
                style={({pressed}) => [
                  styles.timePickerTile,
                  {backgroundColor: pressed ? tokens.surfacePressed : tokens.surfaceSecondary},
                ]}
              >
                <View>
                  <Text variant="caption" color="secondary">Check-in time</Text>
                  <Text variant="numericTabular">{checkInHhmm || 'Not changed'}</Text>
                </View>
                <Icon name="clock" size={16} color={tokens.textMuted} />
              </Pressable>
              <Pressable
                onPress={() => setTimePickerTarget('out')}
                accessibilityRole="button"
                accessibilityLabel="Pick check-out time"
                style={({pressed}) => [
                  styles.timePickerTile,
                  {backgroundColor: pressed ? tokens.surfacePressed : tokens.surfaceSecondary},
                ]}
              >
                <View>
                  <Text variant="caption" color="secondary">Check-out time</Text>
                  <Text variant="numericTabular">{checkOutHhmm || (missingPunch?.missing === 'CHECK_OUT' ? 'Enter time' : 'Not changed')}</Text>
                </View>
                <Icon name="clock" size={16} color={tokens.textMuted} />
              </Pressable>
            </View>
          )}

          {kind === 'DISPUTE' && (
            <View style={styles.fieldGap}>
              <Text variant="labelSm" color="secondary">
                Dispute category
              </Text>
              <View style={styles.chipWrap}>
                {DISPUTE_CATEGORIES.map(c => (
                  <Chip
                    key={c}
                    label={c.replace(/_/g, ' ')}
                    selected={disputeCategory === c}
                    onPress={() => setDisputeCategory(c)}
                  />
                ))}
              </View>
            </View>
          )}

          {(kind === 'REGULARIZATION' || kind === 'CORRECTION' || kind === 'WORK_MODE') && (
            <View style={styles.fieldGap}>
              <Text variant="labelSm" color="secondary">
                Work mode
              </Text>
              <View style={styles.chipWrap}>
                {WORK_MODES.map(m => (
                  <Chip
                    key={m}
                    label={m.replace(/_/g, ' ')}
                    selected={requestedWorkMode === m}
                    onPress={() => setRequestedWorkMode(m)}
                  />
                ))}
              </View>
            </View>
          )}

          {(kind === 'OVERTIME' || kind === 'COMP_OFF') && (
            <TextField
              label={kind === 'COMP_OFF' ? 'Minutes worked eligible for Comp-Off' : 'Overtime minutes requested'}
              value={otMinutes}
              onChangeText={setOtMinutes}
              keyboardType="number-pad"
              placeholder="120"
            />
          )}

          {kind === 'SHIFT_EXCHANGE' && (
            <View style={styles.fieldGap}>
              <Text variant="labelSm" color="secondary">
                Swap partner (coworker)
              </Text>
              <Button
                label={peerEmployee != null ? `${peerEmployee.fullName} (${peerEmployee.employeeCode})` : 'Choose coworker from directory'}
                variant="secondary"
                size="sm"
                onPress={() => setPeerSheetOpen(true)}
              />
            </View>
          )}

          <TextField
            label="Reason / explanation"
            value={reason}
            onChangeText={setReason}
            multiline
            placeholder="Describe why this adjustment or request is needed"
          />

          {(kind === 'REGULARIZATION' || kind === 'CORRECTION' || kind === 'DISPUTE') && (
            <View style={styles.fieldGap}>
              <View style={styles.chipWrap}>
                <Button
                  label={uploadedFileName != null ? `Attached: ${uploadedFileName}` : 'Attach proof file'}
                  size="sm"
                  variant="secondary"
                  loading={uploadBusy}
                  disabled={!online || uploadBusy}
                  onPress={() => void handleAttachEvidence()}
                />
              </View>
              <TextField
                label="Or paste evidence link (optional)"
                value={proofUrl}
                onChangeText={setProofUrl}
                placeholder="https://..."
                autoCapitalize="none"
              />
              {uploadedAssetId != null && (
                <Text variant="caption" color="success">
                  Workspace file uploaded (Asset {uploadedAssetId.slice(0, 8)}…).
                </Text>
              )}
            </View>
          )}

          {submitFeedback != null && (
            <Text variant="bodySm" color={submitFeedback.kind === 'error' ? 'danger' : 'success'}>
              {submitFeedback.text}
            </Text>
          )}

          <Button
            label="Submit request"
            loading={submitBusy}
            disabled={!online || submitBusy || reason.trim().length < 5}
            onPress={() => void handleSubmit()}
          />
        </Panel>
      ) : (
        <>
          <View style={styles.filterPad}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipWrap}>
              {(['ALL', 'PENDING', 'CHANGES_REQUESTED', 'APPROVED', 'REJECTED'] as const).map(st => (
                <Chip
                  key={st}
                  label={st.replace(/_/g, ' ')}
                  selected={statusFilter === st}
                  onPress={() => setStatusFilter(st)}
                />
              ))}
            </ScrollView>
          </View>

          <Panel title="Attendance Corrections, Disputes & Verification">
            {filteredUnified.length === 0 ? (
              <Text variant="bodySm" color="muted">
                No matching submitted attendance requests.
              </Text>
            ) : (
              filteredUnified.map(item => (
                <ListRow
                  key={item.id}
                  title={item.title}
                  subtitle={`${item.requestType.replace(/_/g, ' ')}${item.targetDate ? ` · ${formatDayKey(item.targetDate.slice(0, 10))}` : ''}`}
                  trailing={<StatusTag label={item.status.replace(/_/g, ' ')} semantic={statusSemanticFor(item.status)} />}
                  showChevron
                  onPress={() => void openUnifiedDetail(item)}
                />
              ))
            )}
          </Panel>

          <Panel title="Overtime, Comp-Off & Shift Requests">
            {filteredWorkforce.length === 0 ? (
              <Text variant="bodySm" color="muted">
                No overtime, comp-off, or shift requests found.
              </Text>
            ) : (
              filteredWorkforce.map(item => (
                <ListRow
                  key={item.id}
                  title={item.title}
                  subtitle={`${item.requestType.replace(/_/g, ' ')}${item.targetDate ? ` · ${formatDayKey(item.targetDate.slice(0, 10))}` : ''}`}
                  trailing={<StatusTag label={item.status.replace(/_/g, ' ')} semantic={statusSemanticFor(item.status)} />}
                  showChevron
                  onPress={() => openWorkforceDetail(item)}
                />
              ))
            )}
          </Panel>
        </>
      )}

      {peerSheetOpen && (
        <Sheet title="Select coworker for shift swap" onClose={() => { setPeerSheetOpen(false); setPeerSearch(''); }}>
          <View style={styles.sheetBody}>
            <SearchField
              value={peerSearch}
              onChangeText={setPeerSearch}
              placeholder="Search coworker by name or code..."
              accessibilityLabel="Search coworker"
            />
            {directoryQ.data == null ? (
              directoryQ.status === 'loading' ? (
                <SkeletonList rows={3} />
              ) : (
                <Text variant="bodySm" color="muted">
                  Employee directory unavailable.
                </Text>
              )
            ) : (
              directoryQ.data.items
                .filter(emp => {
                  const q = peerSearch.trim().toLowerCase();
                  if (!q) {
                    return true;
                  }
                  return (
                    emp.fullName.toLowerCase().includes(q) ||
                    emp.employeeCode.toLowerCase().includes(q)
                  );
                })
                .map(emp => (
                  <ListRow
                    key={emp.id}
                    title={emp.fullName}
                    subtitle={`${emp.employeeCode}${emp.department ? ` · ${emp.department.name}` : ''}`}
                    showChevron
                    onPress={() => {
                      setPeerEmployee(emp);
                      setPeerSheetOpen(false);
                      setPeerSearch('');
                    }}
                  />
                ))
            )}
          </View>
        </Sheet>
      )}

      <TimePickerSheet
        visible={timePickerTarget != null}
        title={timePickerTarget === 'in' ? 'Check-in time' : 'Check-out time'}
        value={(timePickerTarget === 'in' ? checkInHhmm : checkOutHhmm) || (timePickerTarget === 'in' ? '09:00' : '18:00')}
        onSelect={next => {
          if (timePickerTarget === 'in') {
            setCheckInHhmm(next);
          } else if (timePickerTarget === 'out') {
            setCheckOutHhmm(next);
          }
          setTimePickerTarget(null);
        }}
        onClose={() => setTimePickerTarget(null)}
      />

      {(selectedUnified != null || selectedWorkforce != null) && (
        <Sheet
          title={selectedUnified?.title ?? selectedWorkforce?.title ?? 'Request Detail'}
          onClose={() => {
            setSelectedUnified(null);
            setSelectedWorkforce(null);
            setDetailData(null);
            setConfirmWithdraw(null);
          }}
        >
          <View style={styles.sheetBody}>
            {detailBusy ? (
              <SkeletonList rows={3} />
            ) : selectedUnified != null ? (
              <>
                <View style={styles.spaceBetween}>
                  <StatusTag
                    label={selectedUnified.status.replace(/_/g, ' ')}
                    semantic={statusSemanticFor(selectedUnified.status)}
                  />
                  {selectedUnified.targetDate != null && (
                    <Text variant="caption" color="muted">
                      {formatDayKey(selectedUnified.targetDate.slice(0, 10))}
                    </Text>
                  )}
                </View>

                {selectedUnified.reason != null && (
                  <Text variant="bodySm" color="primary">
                    {selectedUnified.reason}
                  </Text>
                )}

                {detailData?.comparison != null && (() => {
                  const diffs = buildHumanSnapshotDiff(
                    detailData.comparison.savedBefore,
                    detailData.comparison.savedAfter,
                    {timeZone: prefs.workspaceTimezone, hour12: prefs.timeFormat !== '24H'},
                  );
                  const beforeLines = formatReadablePayloadLines(detailData.comparison.savedBefore, {
                    timeZone: prefs.workspaceTimezone,
                    hour12: prefs.timeFormat !== '24H',
                  });
                  const afterLines = formatReadablePayloadLines(detailData.comparison.savedAfter, {
                    timeZone: prefs.workspaceTimezone,
                    hour12: prefs.timeFormat !== '24H',
                  });
                  return (
                    <View style={[styles.diffBox, {backgroundColor: tokens.surfaceSecondary}]}>
                      <Text variant="labelSm" color="secondary">
                        Before vs Requested
                      </Text>
                      {diffs.length === 0 ? (
                        <Text variant="caption" color="muted">
                          No recorded field changes.
                        </Text>
                      ) : (
                        diffs.map(d => (
                          <View key={d.key} style={styles.diffRow}>
                            <Text variant="caption" color="secondary">{d.label}</Text>
                            <Text variant="bodySm" color="primary">
                              {d.before} → {d.after}
                            </Text>
                          </View>
                        ))
                      )}
                      {(beforeLines.length > 0 || afterLines.length > 0) && (
                        <MoreOptionsToggle
                          label="Technical payload"
                          expanded={showRawPayload}
                          onToggle={() => setShowRawPayload(v => !v)}
                        >
                          <View style={styles.diffPayload}>
                            {beforeLines.length > 0 && (
                              <Text variant="caption" color="muted">
                                Recorded: {beforeLines.join(' · ')}
                              </Text>
                            )}
                            {afterLines.length > 0 && (
                              <Text variant="caption" color="secondary">
                                Requested: {afterLines.join(' · ')}
                              </Text>
                            )}
                          </View>
                        </MoreOptionsToggle>
                      )}
                    </View>
                  );
                })()}

                {(detailData?.comments ?? []).length > 0 && (
                  <View style={styles.fieldGap}>
                    <Text variant="labelSm" color="secondary">
                      Comments & Review History
                    </Text>
                    {(detailData?.comments ?? []).map((c, idx) => (
                      <View key={String(c.id ?? idx)} style={[styles.commentBox, {backgroundColor: tokens.surfaceSecondary}]}>
                        <Text variant="caption" color="primary">
                          {String(c.comment ?? c.body ?? '')}
                        </Text>
                      </View>
                    ))}
                  </View>
                )}

                <View style={styles.fieldGap}>
                  <TextField
                    label="Add comment"
                    value={commentText}
                    onChangeText={setCommentText}
                    placeholder="Provide note or clarification"
                  />
                  <Button
                    label="Post comment"
                    size="sm"
                    variant="secondary"
                    disabled={!online || actionBusy || commentText.trim().length < 2}
                    onPress={async () => {
                      setActionBusy(true);
                      setActionNotice(null);
                      try {
                        const r = await addUnifiedApprovalComment(scope, selectedUnified.id, {
                          comment: commentText.trim(),
                        });
                        if (r.result.ok) {
                          setCommentText('');
                          setActionNotice('Comment posted.');
                          void openUnifiedDetail(selectedUnified);
                        } else {
                          setActionNotice(r.result.problem.detail ?? 'Could not post comment.');
                        }
                      } finally {
                        setActionBusy(false);
                      }
                    }}
                  />
                </View>

                {(selectedUnified.status === 'CHANGES_REQUESTED' || detailData?.actionsAllowed?.canResubmit) && (
                  <View style={[styles.diffBox, {borderColor: tokens.semanticWarning, backgroundColor: tokens.semanticWarningSurface}]}>
                    <Text variant="labelSm">Resubmit with updated remarks</Text>
                    <TextField
                      label="Updated remarks"
                      value={resubmitRemarks}
                      onChangeText={setResubmitRemarks}
                      placeholder="Explain requested changes or attached proof"
                    />
                    <Button
                      label="Resubmit request"
                      loading={actionBusy}
                      disabled={!online || actionBusy || resubmitRemarks.trim().length < 5}
                      onPress={async () => {
                        setActionBusy(true);
                        setActionNotice(null);
                        try {
                          const r = await resubmitUnifiedAttendanceApproval(scope, selectedUnified.id, {
                            remarks: resubmitRemarks.trim(),
                          });
                          if (r.result.ok) {
                            setActionNotice('Resubmitted to approver.');
                            refreshAll();
                            setSelectedUnified(null);
                          } else {
                            setActionNotice(r.result.problem.detail ?? 'Resubmit failed.');
                          }
                        } finally {
                          setActionBusy(false);
                        }
                      }}
                    />
                  </View>
                )}

                {selectedUnified.status.toUpperCase() === 'PENDING' && (
                  <Button
                    label="Withdraw request"
                    variant="destructive"
                    size="sm"
                    disabled={!online || actionBusy}
                    onPress={() => setConfirmWithdraw('unified')}
                  />
                )}
              </>
            ) : selectedWorkforce != null ? (
              <>
                <View style={styles.spaceBetween}>
                  <StatusTag
                    label={selectedWorkforce.status}
                    semantic={statusSemanticFor(selectedWorkforce.status)}
                  />
                  {selectedWorkforce.targetDate != null && (
                    <Text variant="caption" color="muted">
                      {formatDayKey(selectedWorkforce.targetDate.slice(0, 10))}
                    </Text>
                  )}
                </View>
                {selectedWorkforce.reason != null && (
                  <Text variant="bodySm">{selectedWorkforce.reason}</Text>
                )}
                {selectedWorkforce.status.toUpperCase() === 'PENDING' && (
                  <Button
                    label="Withdraw workforce request"
                    variant="destructive"
                    size="sm"
                    disabled={!online || actionBusy}
                    onPress={() => setConfirmWithdraw('workforce')}
                  />
                )}
              </>
            ) : null}

            {actionNotice != null && (
              <Text variant="bodySm" color="secondary">
                {actionNotice}
              </Text>
            )}
          </View>
        </Sheet>
      )}

      <ConfirmActionSheet
        visible={confirmWithdraw != null}
        title="Withdraw request?"
        summary="This cancels your pending request and stops approver review."
        confirmLabel="Withdraw request"
        destructive
        busy={actionBusy}
        onClose={() => setConfirmWithdraw(null)}
        onConfirm={async () => {
          setActionBusy(true);
          try {
            if (confirmWithdraw === 'unified' && selectedUnified != null) {
              const r = await withdrawUnifiedAttendanceApproval(scope, selectedUnified.id, 'Withdrawn on mobile');
              if (r.result.ok) {
                refreshAll();
                setSelectedUnified(null);
              } else {
                setActionNotice(r.result.problem.detail ?? 'Could not withdraw request.');
              }
            } else if (confirmWithdraw === 'workforce' && selectedWorkforce != null) {
              const r = await withdrawHrmsWorkforceRequest(scope, selectedWorkforce.id, 'Withdrawn on mobile');
              if (r.result.ok) {
                refreshAll();
                setSelectedWorkforce(null);
              } else {
                setActionNotice(r.result.problem.detail ?? 'Could not withdraw request.');
              }
            }
          } finally {
            setActionBusy(false);
            setConfirmWithdraw(null);
          }
        }}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingBottom: spacing['2xl'],
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  topPad: {padding: spacing.base, paddingBottom: 0},
  filterPad: {paddingHorizontal: spacing.base, paddingTop: spacing.sm},
  sectionTop: {marginTop: spacing.sm},
  chipWrap: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, alignItems: 'center'},
  timeRow: {flexDirection: 'row', gap: spacing.sm},
  timePickerTile: {
    flex: 1,
    minHeight: sizes.control.md,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
  },
  fieldGap: {gap: spacing.xs},
  sheetBody: {padding: spacing.base, gap: spacing.sm},
  spaceBetween: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm},
  diffBox: {borderRadius: radius.md, padding: spacing.md, gap: spacing.xs},
  diffRow: {gap: 2},
  diffPayload: {gap: 4, paddingTop: spacing.xs},
  commentBox: {borderRadius: radius.md, padding: spacing.sm},
});
