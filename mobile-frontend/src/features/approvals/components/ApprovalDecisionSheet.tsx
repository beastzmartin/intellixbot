/**
 * Native Approval Decision Bottom Sheet.
 *
 * Supports APPROVE, REJECT, and REQUEST_CHANGES (availability determined by
 * backend actions & policy). Prevents accidental double submissions via a
 * per-open UUID v4 idempotency key, handles HTTP 409 conflict reconciliation
 * and 403 REAUTH_REQUIRED step-up, and supports safe offline outbox queuing
 * when permitted by policy.
 */

import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';

import {Button} from '../../../design/components/Button';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import {generateUuidV4, outboxQueue} from '../../../infrastructure/offline';
import {stepUpBroker} from '../../auth/stepUp';
import type {ConfirmedScope} from '../../workspaces/types';
import {submitApprovalDecision} from '../api/approvalsApi';
import {
  canQueueDecisionOffline,
  isApprovalConflict,
  reconcileApprovalAfterConflict,
} from '../services/approvalOfflineService';
import type {ApprovalDecisionType, ApprovalDetails, ApprovalLevelDetail} from '../types';

interface Props {
  scope: ConfirmedScope;
  visible: boolean;
  details: ApprovalDetails;
  initialDecision?: ApprovalDecisionType;
  onClose: () => void;
  onDecided: (updated: ApprovalDetails | null, message: string) => void;
}

const DECISION_LABELS: ReadonlyArray<{value: ApprovalDecisionType; label: string; hint: string}> = [
  {value: 'APPROVE', label: 'Approve', hint: 'Accept this stage and advance the workflow'},
  {value: 'REQUEST_CHANGES', label: 'Request changes', hint: 'Send back for revisions before approval'},
  {value: 'REJECT', label: 'Reject', hint: 'Decline this approval request'},
];

export function ApprovalDecisionSheet({
  scope,
  visible,
  details,
  initialDecision = 'APPROVE',
  onClose,
  onDecided,
}: Props): React.JSX.Element {
  const tokens = useTheme();
  const idempotencyKey = useRef(generateUuidV4());
  const activeStage: ApprovalLevelDetail | null = details.currentStageDefinition ?? null;

  const availableOptions = useMemo(
    () =>
      DECISION_LABELS.filter(opt => {
        if (opt.value === 'APPROVE') {
          return details.actions.approve;
        }
        if (opt.value === 'REJECT') {
          return details.actions.reject;
        }
        return details.actions.requestChanges;
      }),
    [details.actions],
  );

  const [decision, setDecision] = useState<ApprovalDecisionType>(initialDecision);
  const [comment, setComment] = useState('');
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [offerOfflineQueue, setOfferOfflineQueue] = useState(false);

  useEffect(() => {
    if (visible) {
      idempotencyKey.current = generateUuidV4();
      const validInitial = availableOptions.some(o => o.value === initialDecision)
        ? initialDecision
        : (availableOptions[0]?.value ?? 'APPROVE');
      setDecision(validInitial);
      setComment('');
      setCheckedIds([]);
      setSubmitting(false);
      setErrorText(null);
      setOfferOfflineQueue(false);
    }
  }, [visible, initialDecision, availableOptions]);

  const commentRequired =
    decision === 'REJECT' ||
    decision === 'REQUEST_CHANGES' ||
    (decision === 'APPROVE' && activeStage?.requireComment === true);

  const toggleChecklistItem = useCallback((id: string) => {
    setCheckedIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  }, []);

  const validateLocal = useCallback((): string | null => {
    const trimmed = comment.trim();
    if (decision === 'REJECT' && trimmed === '') {
      return 'A rejection reason is required.';
    }
    if (decision === 'REQUEST_CHANGES' && trimmed === '') {
      return 'Describe the requested modifications.';
    }
    if (decision === 'APPROVE' && activeStage?.requireComment === true && trimmed === '') {
      return 'Policy requires a comment to approve this stage.';
    }
    if (decision === 'APPROVE' && activeStage != null) {
      const missing = activeStage.reviewChecklist.filter(
        item => item.required !== false && !checkedIds.includes(item.id),
      );
      if (missing.length > 0) {
        return `Confirm required checklist items: ${missing.map(m => m.label).join(', ')}.`;
      }
    }
    return null;
  }, [decision, comment, activeStage, checkedIds]);

  const handleConfirm = useCallback(async () => {
    if (submitting) {
      return;
    }
    const validationError = validateLocal();
    if (validationError != null) {
      setErrorText(validationError);
      return;
    }

    setSubmitting(true);
    setErrorText(null);
    setOfferOfflineQueue(false);

    try {
      const trimmed = comment.trim();
      const {result, stillCurrent} = await submitApprovalDecision(scope, details.id, {
        decision,
        comment: trimmed || undefined,
        rejectionReason: decision === 'REJECT' ? trimmed : undefined,
        revisionInstructions: decision === 'REQUEST_CHANGES' ? trimmed : undefined,
        stageId: details.actions.stageId ?? activeStage?.stageId ?? undefined,
        submissionVersion: details.submissionVersion,
        checklist: checkedIds.length > 0 ? checkedIds : undefined,
        idempotencyKey: idempotencyKey.current,
      });

      if (!stillCurrent) {
        onClose();
        return;
      }

      if (result.ok) {
        const refreshed = await reconcileApprovalAfterConflict(scope, details.id);
        onDecided(refreshed, 'Decision recorded.');
        onClose();
        return;
      }

      if (result.isNetworkError) {
        const queuePolicy = canQueueDecisionOffline(details, activeStage, decision, comment, checkedIds);
        if (queuePolicy.allowed) {
          setOfferOfflineQueue(true);
          setErrorText('You appear offline. You can queue this decision for synchronization.');
        } else {
          setErrorText(queuePolicy.reason ?? 'You are offline and this decision requires an active connection.');
        }
        return;
      }

      if (result.status === 403 && result.problem.code === 'REAUTH_REQUIRED') {
        const stepUpOutcome = await stepUpBroker.request({
          action: 'Submit approval decision',
          target: details.title ?? details.task?.title ?? 'Approval request',
        });
        if (stepUpOutcome === 'verified') {
          setErrorText('Verification complete. Tap Confirm decision again to submit.');
        } else {
          setErrorText('Verification cancelled.');
        }
        return;
      }

      if (isApprovalConflict(result.status, result.problem.code)) {
        const refreshed = await reconcileApprovalAfterConflict(scope, details.id);
        onDecided(
          refreshed,
          result.problem.detail ?? 'This stage was already decided. Showing latest server status.',
        );
        onClose();
        return;
      }

      setErrorText(result.problem.detail ?? 'Could not submit decision.');
    } finally {
      setSubmitting(false);
    }
  }, [
    submitting,
    validateLocal,
    comment,
    scope,
    details,
    decision,
    activeStage,
    checkedIds,
    onClose,
    onDecided,
  ]);

  const handleQueueOffline = useCallback(async () => {
    const queuePolicy = canQueueDecisionOffline(details, activeStage, decision, comment, checkedIds);
    if (!queuePolicy.allowed) {
      setErrorText(queuePolicy.reason ?? 'Cannot queue offline.');
      return;
    }
    await outboxQueue.enqueueApprovalDecision(scope, {
      approvalId: details.id,
      stageId: details.actions.stageId ?? activeStage?.stageId ?? undefined,
      submissionVersion: details.submissionVersion,
      decision,
      comment: comment.trim() || undefined,
      checklist: checkedIds.length > 0 ? checkedIds : undefined,
    });
    onDecided(null, 'Decision queued · Awaiting synchronization');
    onClose();
  }, [details, activeStage, decision, comment, checkedIds, scope, onDecided, onClose]);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[styles.backdrop, {backgroundColor: tokens.overlay}]}
      >
        <View style={[styles.sheet, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault}]}>
          <View style={[styles.handle, {backgroundColor: tokens.borderDefault}]} />
          <View style={styles.sheetHeader}>
            <Text variant="headingMd">Review request</Text>
            <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close review sheet">
              <Text variant="labelMd" color="secondary">
                Close
              </Text>
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
            <Text variant="labelMd" numberOfLines={2}>
              {details.title ?? details.task?.title ?? 'Approval request'}
            </Text>

            <View style={styles.section}>
              <Text variant="labelSm" color="secondary">
                Decision
              </Text>
              {availableOptions.map(opt => {
                const selected = opt.value === decision;
                return (
                  <Pressable
                    key={opt.value}
                    accessibilityRole="radio"
                    accessibilityState={{checked: selected}}
                    onPress={() => setDecision(opt.value)}
                    style={[
                      styles.optionRow,
                      {
                        borderColor: selected ? tokens.brandPrimary : tokens.borderDefault,
                        backgroundColor: selected ? tokens.surfaceElevated : tokens.surface,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.radio,
                        {borderColor: selected ? tokens.brandPrimary : tokens.textMuted},
                      ]}
                    >
                      {selected && <View style={[styles.radioInner, {backgroundColor: tokens.brandPrimary}]} />}
                    </View>
                    <View style={styles.optionText}>
                      <Text variant="labelMd">{opt.label}</Text>
                      <Text variant="bodySm" color="secondary">
                        {opt.hint}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>

            {decision === 'APPROVE' && activeStage != null && activeStage.reviewChecklist.length > 0 && (
              <View style={styles.section}>
                <Text variant="labelSm" color="secondary">
                  Review checklist
                </Text>
                {activeStage.reviewChecklist.map(item => {
                  const checked = checkedIds.includes(item.id);
                  return (
                    <Pressable
                      key={item.id}
                      accessibilityRole="checkbox"
                      accessibilityState={{checked}}
                      onPress={() => toggleChecklistItem(item.id)}
                      style={[styles.checkRow, {borderColor: tokens.borderSubtle}]}
                    >
                      <View
                        style={[
                          styles.checkbox,
                          {
                            borderColor: checked ? tokens.brandPrimary : tokens.borderDefault,
                            backgroundColor: checked ? tokens.brandPrimary : 'transparent',
                          },
                        ]}
                      />
                      <Text variant="bodyMd" style={styles.checkLabel}>
                        {item.label}
                        {item.required !== false ? ' *' : ''}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            )}

            <View style={styles.section}>
              <Text variant="labelSm" color="secondary">
                {decision === 'REJECT'
                  ? 'Rejection reason *'
                  : decision === 'REQUEST_CHANGES'
                    ? 'Requested modifications *'
                    : commentRequired
                      ? 'Review comment *'
                      : 'Comment (optional)'}
              </Text>
              <TextInput
                value={comment}
                onChangeText={setComment}
                placeholder="Add your review notes..."
                placeholderTextColor={tokens.textMuted}
                multiline
                numberOfLines={4}
                style={[
                  styles.input,
                  {
                    color: tokens.textPrimary,
                    borderColor: tokens.borderDefault,
                    backgroundColor: tokens.canvas,
                  },
                ]}
              />
            </View>

            {errorText != null && (
              <View style={[styles.errorBox, {backgroundColor: tokens.semanticDangerSurface}]}>
                <Text variant="bodySm" color="danger">
                  {errorText}
                </Text>
              </View>
            )}

            <View style={styles.actions}>
              <Button
                label="Confirm decision"
                variant={decision === 'REJECT' ? 'destructive' : 'primary'}
                size="lg"
                loading={submitting}
                onPress={() => void handleConfirm()}
              />
              {offerOfflineQueue && (
                <Button
                  label="Queue offline · Sync later"
                  variant="secondary"
                  size="md"
                  onPress={() => void handleQueueOffline()}
                />
              )}
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: hairlineWidth,
    maxHeight: '88%',
    paddingBottom: spacing.xl,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginTop: spacing.sm,
  },
  sheetHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.md,
  },
  body: {
    paddingHorizontal: spacing.base,
    gap: spacing.base,
    paddingBottom: spacing.lg,
  },
  section: {
    gap: spacing.sm,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: hairlineWidth,
  },
  radio: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioInner: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  optionText: {
    flex: 1,
    gap: 2,
  },
  checkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  checkbox: {
    width: 18,
    height: 18,
    borderRadius: radius.sm,
    borderWidth: 1.5,
  },
  checkLabel: {
    flex: 1,
  },
  input: {
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    padding: spacing.md,
    minHeight: 92,
    textAlignVertical: 'top',
    fontFamily: fontFamilies.sansRegular,
    fontSize: 14,
  },
  errorBox: {
    padding: spacing.md,
    borderRadius: radius.md,
  },
  actions: {
    gap: spacing.sm,
  },
});
