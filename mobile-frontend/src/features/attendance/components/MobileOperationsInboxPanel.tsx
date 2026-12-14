import React, {useState} from 'react';
import {Pressable, ScrollView, StyleSheet, View} from 'react-native';

import {formatDayKey, formatTime, wallTimeToUtcIso} from '../../../components/dates';
import {Panel} from '../../../components/Panel';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {TimePickerSheet} from '../../../design/components/DateTimePickerSheet';
import {MoreOptionsToggle} from '../../../design/components/Disclosure';
import {Icon} from '../../../design/components/Icon';
import {ListRow} from '../../../design/components/ListRow';
import {Segmented} from '../../../design/components/Segmented';
import {Sheet} from '../../../design/components/Sheet';
import {SkeletonList} from '../../../design/components/Skeleton';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {hairlineWidth, radius, sizes, spacing, useTheme} from '../../../design/theme';
import {useDisplayPrefs} from '../../../i18n';
import type {ConfirmedScope} from '../../workspaces/types';
import {
  addUnifiedApprovalComment,
  decideUnifiedAttendanceApproval,
  fetchUnifiedAttendanceApprovalDetail,
  resubmitUnifiedAttendanceApproval,
  resolveMissingPunchMobile,
  type MobileMissingPunchQueue,
  type MobileUnifiedApprovalDetail,
  type MobileUnifiedApprovalItem,
} from '../api';
import {buildHumanSnapshotDiff, formatReadablePayloadLines} from '../snapshotDiff';

export interface MobileOperationsInboxPanelProps {
  scope: ConfirmedScope;
  online: boolean;
  canApprove: boolean;
  canEdit?: boolean;
  items: ReadonlyArray<MobileUnifiedApprovalItem>;
  missingPunches: MobileMissingPunchQueue['items'];
  tab: 'PENDING' | 'MISSING' | 'HISTORY';
  onChangeTab: (t: 'PENDING' | 'MISSING' | 'HISTORY') => void;
  onRefreshed: () => void;
}

export function MobileOperationsInboxPanel({
  scope,
  online,
  canApprove,
  canEdit = false,
  items,
  missingPunches,
  tab,
  onChangeTab,
  onRefreshed,
}: MobileOperationsInboxPanelProps): React.JSX.Element {
  const tokens = useTheme();
  const prefs = useDisplayPrefs();

  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [selectedItem, setSelectedItem] = useState<MobileUnifiedApprovalItem | null>(null);
  const [detail, setDetail] = useState<MobileUnifiedApprovalDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [newThreadNote, setNewThreadNote] = useState('');
  const [resubmitRemarks, setResubmitRemarks] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionMessage, setActionMessage] = useState<{kind: 'error' | 'success'; text: string} | null>(null);
  const [useSuggested, setUseSuggested] = useState<Record<string, boolean>>({});
  const [missingTimes, setMissingTimes] = useState<Record<string, string>>({});
  const [editingMissingId, setEditingMissingId] = useState<string | null>(null);
  const [showRawPayload, setShowRawPayload] = useState(false);

  const openDetail = async (item: MobileUnifiedApprovalItem): Promise<void> => {
    setSelectedItem(item);
    setDetail(null);
    setCommentText('');
    setNewThreadNote('');
    setResubmitRemarks('');
    setActionMessage(null);
    setShowRawPayload(false);
    setDetailLoading(true);
    try {
      const res = await fetchUnifiedAttendanceApprovalDetail(scope, item.id);
      if (res != null && res.ok) {
        setDetail(res.data);
      }
    } finally {
      setDetailLoading(false);
    }
  };

  const handleDecision = async (
    decision: 'APPROVE' | 'REJECT' | 'REQUEST_CHANGES' | 'REQUEST_PROOF',
  ): Promise<void> => {
    if (!online || selectedItem == null || busy) {
      return;
    }
    setBusy(true);
    setActionMessage(null);
    try {
      const res = await decideUnifiedAttendanceApproval(scope, selectedItem.id, {
        decision,
        comment: commentText.trim() || undefined,
        entityKind: selectedItem.entityKind,
      });
      if (res.result.ok) {
        setSelectedItem(null);
        setCommentText('');
        onRefreshed();
      } else {
        setActionMessage({
          kind: 'error',
          text: res.result.problem.detail ?? 'Could not apply decision.',
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleResubmit = async (): Promise<void> => {
    if (!online || selectedItem == null || busy || resubmitRemarks.trim().length < 3) {
      return;
    }
    setBusy(true);
    setActionMessage(null);
    try {
      const res = await resubmitUnifiedAttendanceApproval(scope, selectedItem.id, {
        remarks: resubmitRemarks.trim(),
      });
      if (res.result.ok) {
        setActionMessage({kind: 'success', text: 'Resubmitted.'});
        setSelectedItem(null);
        onRefreshed();
      } else {
        setActionMessage({
          kind: 'error',
          text: res.result.problem.detail ?? 'Resubmit failed.',
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePostComment = async (): Promise<void> => {
    if (!online || selectedItem == null || busy || newThreadNote.trim().length < 2) {
      return;
    }
    setBusy(true);
    setActionMessage(null);
    try {
      const res = await addUnifiedApprovalComment(scope, selectedItem.id, {
        comment: newThreadNote.trim(),
      });
      if (res.result.ok) {
        setNewThreadNote('');
        setActionMessage({kind: 'success', text: 'Comment added.'});
        void openDetail(selectedItem);
      } else {
        setActionMessage({
          kind: 'error',
          text: res.result.problem.detail ?? 'Could not add comment.',
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const canResolveMissing = canApprove || canEdit;

  const handleMissingResolve = async (
    mp: MobileMissingPunchQueue['items'][number],
    action: 'APPLY_FIX' | 'REQUEST_CLARIFICATION' | 'SUBMIT_REGULARIZATION',
  ): Promise<void> => {
    if (!online || busy || !canResolveMissing) {
      return;
    }
    setBusy(true);
    setActionMessage(null);
    try {
      const customHhmm = (missingTimes[mp.recordId] ?? '').trim();
      const tz = mp.timezone ?? prefs.workspaceTimezone;
      // For a missing check-in the typed time is the arrival, otherwise it is the departure
      const missesCheckIn = mp.checkInAt == null;
      const typedIso = wallTimeToUtcIso(mp.dateKey, customHhmm, tz, missesCheckIn ? null : mp.checkInAt);
      const suggested = missesCheckIn ? mp.suggestion.suggestedCheckInAt : mp.suggestion.suggestedCheckOutAt;
      const punchIso = action === 'REQUEST_CLARIFICATION' ? undefined : typedIso ?? (useSuggested[mp.recordId] ? suggested ?? undefined : undefined);
      if (action !== 'REQUEST_CLARIFICATION' && punchIso == null) {
        setActionMessage({
          kind: 'error',
          text: `Enter the ${missesCheckIn ? 'check-in' : 'check-out'} time, or confirm the suggested time first.`,
        });
        return;
      }
      const res = await resolveMissingPunchMobile(scope, mp.recordId, {
        action,
        ...(missesCheckIn ? {checkInAt: punchIso} : {checkOutAt: punchIso}),
        note: `Resolved via mobile (${action})`,
      });
      if (res.result.ok) {
        setActionMessage({
          kind: 'success',
          text:
            res.result.data.status === 'PENDING_APPROVAL'
              ? `Sent for approval: ${mp.fullName}.`
              : `Updated ${mp.fullName}.`,
        });
        onRefreshed();
      } else {
        setActionMessage({
          kind: 'error',
          text: res.result.problem.detail ?? 'Missing punch action failed.',
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const availableTypes = Array.from(new Set(items.map(i => i.requestType))).slice(0, 6);
  const visibleItems = typeFilter === 'ALL' ? items : items.filter(i => i.requestType === typeFilter);

  return (
    <View style={styles.root}>
      <Segmented
        style={styles.segZero}
        options={[
          {value: 'PENDING', label: `Inbox (${items.length})`},
          {value: 'MISSING', label: `Missing (${missingPunches.length})`},
          {value: 'HISTORY', label: 'History'},
        ]}
        value={tab}
        onChange={v => onChangeTab(v as 'PENDING' | 'MISSING' | 'HISTORY')}
      />

      {actionMessage != null && (
        <View
          style={[
            styles.banner,
            {
              backgroundColor:
                actionMessage.kind === 'error' ? tokens.semanticDangerSurface : tokens.semanticSuccessSurface,
              borderColor:
                actionMessage.kind === 'error' ? tokens.semanticDanger : tokens.semanticSuccess,
            },
          ]}
        >
          <Text variant="caption" color={actionMessage.kind === 'error' ? 'danger' : 'success'}>
            {actionMessage.text}
          </Text>
        </View>
      )}

      {tab === 'MISSING' ? (
        <Panel title={`Missing Punch Suggestions (${missingPunches.length})`}>
          {missingPunches.length === 0 ? (
            <Text variant="bodySm" color="muted">
              No unresolved missing punches in queue.
            </Text>
          ) : (
            missingPunches.map(mp => (
              <View key={mp.recordId} style={[styles.mpCard, {borderColor: tokens.hairline}]}>
                <ListRow
                  title={`${mp.fullName} (${mp.employeeCode})${mp.isAccountless ? ' · Accountless' : ''}`}
                  subtitle={`${formatDayKey(mp.dateKey)} · ${mp.suggestion.basis}`}
                  trailing={<StatusTag label={mp.suggestion.category} semantic="warning" />}
                />
                {mp.checkInAt != null && (
                  <Text variant="caption" color="secondary">
                    Recorded Check-in:{' '}
                    {formatTime(mp.checkInAt, {
                      timeZone: prefs.workspaceTimezone,
                      hour12: prefs.timeFormat !== '24H',
                    })}
                    {mp.suggestion.suggestedCheckOutAt != null
                      ? ` · Suggested Out: ${formatTime(mp.suggestion.suggestedCheckOutAt, {
                          timeZone: prefs.workspaceTimezone,
                          hour12: prefs.timeFormat !== '24H',
                        })}`
                      : ''}
                  </Text>
                )}
                {canResolveMissing && (
                  <>
                    <View style={styles.timeOverrideRow}>
                      <Pressable
                        onPress={() => setEditingMissingId(mp.recordId)}
                        accessibilityRole="button"
                        accessibilityLabel={`Enter ${mp.checkInAt == null ? 'check-in' : 'check-out'} time for ${mp.fullName}`}
                        style={({pressed}) => [
                          styles.timeOverridePicker,
                          {backgroundColor: pressed ? tokens.surfacePressed : tokens.surfaceSecondary},
                        ]}
                      >
                        <View>
                          <Text variant="caption" color="secondary">
                            {mp.checkInAt == null ? 'Check-in time' : 'Check-out time'}
                          </Text>
                          <Text variant="numericTabular">
                            {missingTimes[mp.recordId] ? missingTimes[mp.recordId] : 'Enter time'}
                          </Text>
                        </View>
                        <Icon name="clock" size={16} color={tokens.textMuted} />
                      </Pressable>
                      {missingTimes[mp.recordId] != null && missingTimes[mp.recordId] !== '' && (
                        <Button
                          label="Clear"
                          size="sm"
                          variant="ghost"
                          onPress={() =>
                            setMissingTimes(prev => {
                              const next = {...prev};
                              delete next[mp.recordId];
                              return next;
                            })
                          }
                        />
                      )}
                    </View>
                    {!missingTimes[mp.recordId] &&
                      (mp.checkInAt == null ? mp.suggestion.suggestedCheckInAt : mp.suggestion.suggestedCheckOutAt) != null && (
                        <Chip
                          label="The shift time is correct"
                          selected={useSuggested[mp.recordId] === true}
                          onPress={() => setUseSuggested(prev => ({...prev, [mp.recordId]: prev[mp.recordId] !== true}))}
                        />
                      )}
                    <View style={styles.row}>
                      {canApprove && (
                        <Button
                          label="Apply fix"
                          size="sm"
                          disabled={!online || busy}
                          onPress={() => void handleMissingResolve(mp, 'APPLY_FIX')}
                        />
                      )}
                      <Button
                        label="Ask clarification"
                        size="sm"
                        variant="secondary"
                        disabled={!online || busy}
                        onPress={() => void handleMissingResolve(mp, 'REQUEST_CLARIFICATION')}
                      />
                      <Button
                        label="Regularize"
                        size="sm"
                        variant="ghost"
                        disabled={!online || busy}
                        onPress={() => void handleMissingResolve(mp, 'SUBMIT_REGULARIZATION')}
                      />
                    </View>
                  </>
                )}
              </View>
            ))
          )}
        </Panel>
      ) : (
        <Panel title={tab === 'HISTORY' ? 'Completed Approvals' : `Pending Approvals (${visibleItems.length})`}>
          {availableTypes.length > 1 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipScroll}>
              <Chip label="All" selected={typeFilter === 'ALL'} onPress={() => setTypeFilter('ALL')} />
              {availableTypes.map(rt => (
                <Chip
                  key={rt}
                  label={rt.replace(/_/g, ' ')}
                  selected={typeFilter === rt}
                  onPress={() => setTypeFilter(rt)}
                />
              ))}
            </ScrollView>
          )}
          {visibleItems.length === 0 ? (
            <Text variant="bodySm" color="muted">
              Queue is clear.
            </Text>
          ) : (
            visibleItems.map(item => (
              <ListRow
                key={item.id}
                title={item.title}
                subtitle={`${item.employee?.fullName ?? 'Employee'} · ${item.requestType.replace(/_/g, ' ')} · ${item.targetDate ? formatDayKey(item.targetDate.slice(0, 10)) : ''}`}
                onPress={() => void openDetail(item)}
                showChevron
                trailing={
                  <StatusTag
                    label={item.isOverdue ? 'OVERDUE' : item.status.replace(/_/g, ' ')}
                    semantic={
                      item.isOverdue
                        ? 'danger'
                        : item.status === 'APPROVED'
                          ? 'success'
                          : item.status === 'REJECTED'
                            ? 'danger'
                            : 'warning'
                    }
                  />
                }
              />
            ))
          )}
        </Panel>
      )}

      {selectedItem != null && (
        <Sheet title={selectedItem.title} onClose={() => setSelectedItem(null)}>
          <View style={styles.sheetBody}>
            <View style={styles.spaceBetween}>
              <Text variant="labelSm">
                {selectedItem.employee?.fullName ?? 'Employee'} ({selectedItem.employee?.employeeCode ?? ''})
              </Text>
              <StatusTag label={selectedItem.status.replace(/_/g, ' ')} semantic="info" />
            </View>

            <Text variant="caption" color="secondary">
              {selectedItem.entityKind} · {selectedItem.requestType.replace(/_/g, ' ')}
              {selectedItem.targetDate ? ` · ${formatDayKey(selectedItem.targetDate.slice(0, 10))}` : ''}
            </Text>

            {selectedItem.reason != null && (
              <Text variant="bodySm" color="primary">
                Reason: {selectedItem.reason}
              </Text>
            )}

            {detail?.staleState?.isStale && (
              <StatusTag label="Underlying attendance changed since submission" semantic="warning" />
            )}

            {detailLoading ? (
              <SkeletonList rows={3} />
            ) : detail != null ? (
              <>
                {(() => {
                  const beforeSnap = detail.comparison?.savedBefore ?? selectedItem.beforeSnapshot;
                  const afterSnap = detail.comparison?.savedAfter ?? selectedItem.afterSnapshot;
                  const diffs = buildHumanSnapshotDiff(beforeSnap, afterSnap, {
                    timeZone: prefs.workspaceTimezone,
                    hour12: prefs.timeFormat !== '24H',
                  });
                  const beforeLines = formatReadablePayloadLines(beforeSnap, {
                    timeZone: prefs.workspaceTimezone,
                    hour12: prefs.timeFormat !== '24H',
                  });
                  const afterLines = formatReadablePayloadLines(afterSnap, {
                    timeZone: prefs.workspaceTimezone,
                    hour12: prefs.timeFormat !== '24H',
                  });
                  return (
                    <View style={[styles.diffCard, {backgroundColor: tokens.surfaceSecondary}]}>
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

                {(detail.comments ?? []).length > 0 && (
                  <View style={styles.commentsBox}>
                    <Text variant="labelSm" color="secondary">
                      Review Comments
                    </Text>
                    {(detail.comments ?? []).map((c, idx) => (
                      <Text key={String(c.id ?? idx)} variant="caption" color="primary">
                        • {String(c.comment ?? c.body ?? '')}
                      </Text>
                    ))}
                  </View>
                )}
              </>
            ) : null}

            <View style={styles.commentsBox}>
              <TextField
                label="Add discussion note"
                value={newThreadNote}
                onChangeText={setNewThreadNote}
                placeholder="Write a review comment"
              />
              <Button
                label="Post comment"
                size="sm"
                variant="secondary"
                disabled={!online || busy || newThreadNote.trim().length < 2}
                onPress={() => void handlePostComment()}
              />
            </View>

            {detail?.actionsAllowed?.selfApprovalBlocked && (
              <StatusTag label="Self-approval blocked by policy" semantic="warning" />
            )}

            {detail?.actionsAllowed?.canResubmit && (
              <View style={styles.commentsBox}>
                <TextField
                  label="Resubmit remarks"
                  value={resubmitRemarks}
                  onChangeText={setResubmitRemarks}
                  placeholder="Provide updated evidence note"
                />
                <Button
                  label="Resubmit"
                  size="sm"
                  loading={busy}
                  disabled={!online || busy || resubmitRemarks.trim().length < 3}
                  onPress={() => void handleResubmit()}
                />
              </View>
            )}

            {canApprove &&
              tab !== 'HISTORY' &&
              detail?.actionsAllowed?.selfApprovalBlocked !== true &&
              (detail?.actionsAllowed == null ||
                detail.actionsAllowed.canApprove !== false ||
                detail.actionsAllowed.canReject !== false ||
                detail.actionsAllowed.canRequestChanges !== false) && (
              <>
                <TextField
                  label="Decision comment"
                  value={commentText}
                  onChangeText={setCommentText}
                  placeholder="Approval or rejection remarks..."
                />
                <View style={styles.modalBtns}>
                  {detail?.actionsAllowed?.canApprove !== false && (
                    <Button
                      label="Approve"
                      size="sm"
                      variant="primary"
                      loading={busy}
                      disabled={!online || busy}
                      onPress={() => void handleDecision('APPROVE')}
                    />
                  )}
                  {detail?.actionsAllowed?.canRequestChanges !== false && (
                    <>
                      <Button
                        label="Request proof"
                        size="sm"
                        variant="secondary"
                        disabled={!online || busy}
                        onPress={() => void handleDecision('REQUEST_PROOF')}
                      />
                      <Button
                        label="Ask changes"
                        size="sm"
                        variant="secondary"
                        disabled={!online || busy}
                        onPress={() => void handleDecision('REQUEST_CHANGES')}
                      />
                    </>
                  )}
                  {detail?.actionsAllowed?.canReject !== false && (
                    <Button
                      label="Reject"
                      size="sm"
                      variant="destructive"
                      disabled={!online || busy}
                      onPress={() => void handleDecision('REJECT')}
                    />
                  )}
                </View>
              </>
            )}

            {actionMessage != null && (
              <Text variant="caption" color={actionMessage.kind === 'error' ? 'danger' : 'success'}>
                {actionMessage.text}
              </Text>
            )}
          </View>
        </Sheet>
      )}
      <TimePickerSheet
        visible={editingMissingId != null}
        title="Custom check-out time"
        value={(editingMissingId != null ? missingTimes[editingMissingId] : undefined) || '18:00'}
        onSelect={next => {
          if (editingMissingId != null) {
            setMissingTimes(prev => ({...prev, [editingMissingId]: next}));
          }
          setEditingMissingId(null);
        }}
        onClose={() => setEditingMissingId(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {gap: spacing.sm, paddingHorizontal: spacing.base},
  segZero: {marginHorizontal: 0},
  banner: {borderRadius: radius.md, padding: spacing.sm},
  mpCard: {paddingVertical: spacing.xs, borderBottomWidth: hairlineWidth, gap: spacing.xs},
  row: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  timeOverrideRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  timeOverridePicker: {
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
  chipScroll: {gap: spacing.xs, paddingBottom: spacing.xs},
  sheetBody: {padding: spacing.base, gap: spacing.sm},
  spaceBetween: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm},
  diffCard: {borderRadius: radius.md, padding: spacing.md, gap: 4},
  diffRow: {gap: 2},
  diffPayload: {gap: 4, paddingTop: spacing.xs},
  commentsBox: {gap: spacing.xs},
  modalBtns: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
});
