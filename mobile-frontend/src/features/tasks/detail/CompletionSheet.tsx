/**
 * Completion flow (repo unit 11).
 *
 * Opening the sheet reads GET /tasks/{id}/completion-readiness and shows
 * exactly what the server still requires, in its order. Each requirement has
 * its own action (proof, location, approval request); after any of them the
 * readiness is read again. Complete is offered only when the server says the
 * task can be completed; the server checks again on POST /complete.
 * When the task needs approval, the request is sent from here
 * (POST /tasks/{id}/approval-requests, one idempotency key per sheet opening)
 * and the person is taken to it in the approvals inbox.
 */

import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Platform, Pressable, ScrollView, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {Modal} from '../../../design/components/Modal';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {radius, spacing, useTheme} from '../../../design/theme';
import {generateUuidV4} from '../../../infrastructure/offline/outboxQueue';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import type {ConfirmedScope} from '../../workspaces/types';
import {completeTask} from '../api/tasks';
import {fetchCompletionReadiness, requestTaskApproval} from '../api/unit11';
import type {CompletionReadiness} from '../api/unit11Schemas';
import {proofRequirementFrom, stepsFromReadiness, type CompletionStep} from '../collab/completionRules';

import {LocationPanel} from './LocationPanel';
import {ProofPanel} from './ProofPanel';

interface Props {
  scope: ConfirmedScope;
  taskId: string;
  /** Show the proof / location panels even when nothing is blocking (reviewers, history). */
  hasProofRule: boolean;
  hasLocationRule: boolean;
  onClose: () => void;
  onCompleted: () => void;
  onOpenApproval: (approvalId: string) => void;
}

export function CompletionSheet({scope, taskId, hasProofRule, hasLocationRule, onClose, onCompleted, onOpenApproval}: Props): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const online = useIsOnline();
  const canRequestApproval = useCapability('tasks.requestApproval', scope) === 'allowed';
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [approvalNote, setApprovalNote] = useState('');
  const approvalKey = useRef(generateUuidV4());

  const readiness = useScopedQuery<CompletionReadiness>({
    scope,
    key: ['task-readiness', taskId],
    enabled: true,
    load: useCallback((signal: AbortSignal) => fetchCompletionReadiness(scope, taskId, signal), [scope, taskId]),
  });

  const reread = useCallback(() => {
    invalidateScoped(['task-readiness', taskId], scope);
    readiness.refresh();
  }, [scope, taskId, readiness]);

  // Never complete from a cached answer: always read fresh when the sheet opens.
  useEffect(() => {
    reread();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const complete = async (): Promise<void> => {
    if (busy != null) {
      return;
    }
    setBusy('complete');
    setMessage(null);
    try {
      const {result, stillCurrent} = await completeTask(scope, taskId);
      if (!stillCurrent) {
        return;
      }
      if (result.ok) {
        onCompleted();
        onClose();
        return;
      }
      setMessage(result.problem.detail ?? 'The task could not be completed.');
      reread();
    } finally {
      setBusy(null);
    }
  };

  const requestApproval = async (): Promise<void> => {
    if (busy != null) {
      return;
    }
    setBusy('approval');
    setMessage(null);
    try {
      const {result, stillCurrent} = await requestTaskApproval(scope, taskId, {
        idempotencyKey: approvalKey.current,
        ...(approvalNote.trim() !== '' ? {notes: approvalNote.trim()} : {}),
      });
      if (!stillCurrent) {
        return;
      }
      if (result.ok) {
        invalidateScoped(['approvals'], scope);
        invalidateScoped(['task-detail', taskId], scope);
        onOpenApproval(result.data.id);
        onClose();
        return;
      }
      setMessage(result.problem.detail ?? 'The approval request was not sent.');
      reread();
    } finally {
      setBusy(null);
    }
  };

  const data = readiness.data;
  const steps: CompletionStep[] = data != null ? stepsFromReadiness(data) : [];
  const proofStep = steps.find((s): s is Extract<CompletionStep, {kind: 'submit_proof'}> => s.kind === 'submit_proof');
  const locStep = steps.find(s => s.kind === 'verify_location' || s.kind === 'await_location_exception');
  const locMeta = locStep != null && 'blocker' in locStep ? locStep.blocker.metadata ?? {} : {};

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={[styles.flex, {backgroundColor: tokens.canvas, paddingTop: Platform.OS === 'android' ? insets.top : 0}]}>
        <View style={[styles.header, {borderBottomColor: tokens.hairline}]}>
          <Pressable onPress={onClose} style={styles.headerBtn} accessibilityRole="button" accessibilityLabel="Close">
            <Text variant="bodyLg" color="secondary">
              Close
            </Text>
          </Pressable>
          <Text variant="headingSm" accessibilityRole="header">
            Complete task
          </Text>
          <Pressable onPress={reread} style={styles.headerBtn} accessibilityRole="button" accessibilityLabel="Check again">
            <Text variant="labelMd" color="brand">
              Refresh
            </Text>
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={[styles.body, {paddingBottom: Math.max(insets.bottom, spacing.xl)}]}>
          {data == null && readiness.status === 'loading' && <ScreenState kind="loading" />}
          {data == null && readiness.status !== 'loading' && (
            <ScreenState kind={readiness.status === 'denied' ? 'denied' : readiness.status === 'offline' ? 'offline' : 'error'} message={readiness.error} onRetry={reread} />
          )}
          {data != null && (
            <View style={styles.steps} accessibilityLiveRegion="polite">
              {steps.map((s, i) => (
                <StepRow key={i} step={s} />
              ))}
            </View>
          )}

          {message != null && (
            <Text variant="bodyMd" color="danger" accessibilityLiveRegion="polite">
              {message}
            </Text>
          )}

          {steps.some(s => s.kind === 'complete') && (
            <Button label="Complete task" loading={busy === 'complete'} disabled={!online || busy != null} onPress={() => void complete()} />
          )}

          {steps.some(s => s.kind === 'request_approval') && (
            <View style={[styles.card, {borderColor: tokens.hairline, backgroundColor: tokens.surface}]}>
              <Text variant="labelSm">Request approval</Text>
              {canRequestApproval ? (
                <>
                  <TextField
                    value={approvalNote}
                    onChangeText={setApprovalNote}
                    placeholder="Note for the approver (optional)"
                    multiline
                    numberOfLines={3}
                    maxLength={2000}
                    accessibilityLabel="Note for the approver"
                  />
                  <Button label="Send for approval" loading={busy === 'approval'} disabled={!online || busy != null} onPress={() => void requestApproval()} />
                </>
              ) : (
                <Text variant="bodySm" color="muted">
                  Ask someone who can submit approvals to send this task for approval.
                </Text>
              )}
            </View>
          )}

          {steps
            .filter((s): s is Extract<CompletionStep, {kind: 'await_approval'}> => s.kind === 'await_approval')
            .map((s, i) =>
              s.approvalRequestId != null ? (
                <Button key={`a${i}`} label="Open the approval" variant="secondary" onPress={() => onOpenApproval(s.approvalRequestId as string)} />
              ) : null,
            )}

          {(proofStep != null || hasProofRule) && (
            <ProofPanel
              scope={scope}
              taskId={taskId}
              requirement={proofStep != null ? proofRequirementFrom(proofStep.blocker) : null}
              evidenceRules={data?.proof?.evidenceRules ?? null}
              onChanged={reread}
            />
          )}
          {(locStep != null || hasLocationRule) && (
            <LocationPanel
              scope={scope}
              taskId={taskId}
              site={{
                name: typeof locMeta.locationName === 'string' ? locMeta.locationName : typeof locMeta.address === 'string' ? locMeta.address : null,
                radiusMeters: typeof locMeta.radiusMeters === 'number' ? locMeta.radiusMeters : null,
              }}
              onChanged={reread}
            />
          )}
          {!online && (
            <Text variant="bodySm" color="muted">
              Completing, proof, location and approval need a connection.
            </Text>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}

function StepRow({step}: {step: CompletionStep}): React.JSX.Element {
  const tokens = useTheme();
  if (step.kind === 'complete') {
    return <Text color="success">Everything required is done. You can complete this task.</Text>;
  }
  if (step.kind === 'already_done') {
    return <Text color="secondary">This task is already done.</Text>;
  }
  const waiting = step.kind === 'await_approval' || step.kind === 'await_location_exception';
  return (
    <View style={[styles.step, {borderColor: waiting ? tokens.semanticInfo : tokens.semanticWarning}]} accessible accessibilityLabel={`${step.blocker.title}. ${step.blocker.message}`}>
      <Text variant="labelSm">{step.blocker.title}</Text>
      <Text variant="bodySm" color="secondary">
        {step.blocker.message}
      </Text>
      {step.kind === 'info' && (
        <Text variant="bodySm" color="muted">
          Finish this in the task first (Details tab), then check again.
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  header: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.base, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth},
  headerBtn: {minWidth: 64, minHeight: 44, justifyContent: 'center'},
  body: {padding: spacing.base, gap: spacing.sm},
  steps: {gap: spacing.xs},
  step: {borderLeftWidth: 3, paddingLeft: spacing.sm, paddingVertical: spacing.xs, gap: 2},
  card: {padding: spacing.base, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, gap: spacing.xs},
});
