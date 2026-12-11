/**
 * The confirmation step of every approval action. Nothing is sent until the
 * person taps the confirm button; a refused write is shown and the request is
 * reloaded, and no result is assumed while the connection is down.
 */

import React, {useRef, useState} from 'react';
import {Pressable, StyleSheet, View} from 'react-native';

import type {ApiError} from '../../../api/client';
import type {ScopedWriteResult} from '../../../api/scoped';
import {Notice} from '../../../components/Notice';
import {Button} from '../../../design/components/Button';
import {Icon} from '../../../design/components/Icon';
import {Sheet} from '../../../design/components/Sheet';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {hairlineWidth, radius, sizes, spacing, useTheme} from '../../../design/theme';
import {triggerHaptic} from '../../../infrastructure/haptics/hapticsAdapter';
import {generateUuidV4} from '../../../infrastructure/offline';
import {stepUpBroker} from '../../auth/stepUp';
import type {ConfirmedScope} from '../../workspaces/types';
import {
  cancelApprovalRequest,
  delegateApprovalRequest,
  escalateApprovalRequest,
  overrideApprovalRequest,
  reassignApprovalRequest,
  resubmitApprovalRequest,
  retryApprovalActions,
  retryBlockedApprovers,
  submitApprovalDecision,
  withdrawApprovalRequest,
} from '../api/approvalsApi';
import {approvalsChanged} from '../bus';
import {classifyFailure, myLevel, requestTitle, validateAction, type ActionDef} from '../logic';
import type {ApprovalDetails} from '../types';

import {PersonPicker, type PickedPerson} from './PersonPicker';

interface Props {
  scope: ConfirmedScope;
  details: ApprovalDetails;
  action: ActionDef;
  onClose: () => void;
  /** Called when the sheet closes with something the screen should say. */
  onResult: (message: string, tone: 'success' | 'warning' | 'danger') => void;
}

const DECISIONS = {approve: 'APPROVE', reject: 'REJECT', requestChanges: 'REQUEST_CHANGES', requestProof: 'REQUEST_PROOF'} as const;

export function ApprovalActionSheet({scope, details, action, onClose, onResult}: Props): React.JSX.Element {
  const tokens = useTheme();
  const level = myLevel(details);
  // One key per opened sheet: a retry of the same intent cannot record twice.
  const key = useRef(generateUuidV4());
  const sending = useRef(false);
  // The version the person is looking at when they open the sheet; the server refuses if it moved.
  const seen = useRef({version: details.submissionVersion, stageId: details.actions.stageId ?? undefined});
  const [note, setNote] = useState('');
  const [checked, setChecked] = useState<string[]>([]);
  const [target, setTarget] = useState<PickedPerson | null>(null);
  const [from, setFrom] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const needsPerson = action.key === 'delegate' || action.key === 'reassign';
  const seats = details.levels.flatMap(l => l.approvers.filter(a => a.status === 'PENDING').map(a => ({id: a.userId, name: a.user.displayName ?? 'Member', level: l.name})));
  const checklist = action.key === 'approve' ? (level?.reviewChecklist ?? []) : [];

  const send = (): Promise<ScopedWriteResult<unknown>> => {
    const text = note.trim();
    const stageId = seen.current.stageId;
    switch (action.key) {
      case 'approve':
      case 'reject':
      case 'requestChanges':
      case 'requestProof':
        return submitApprovalDecision(scope, details.id, {
          decision: DECISIONS[action.key],
          comment: text || undefined,
          rejectionReason: action.key === 'reject' ? text : undefined,
          revisionInstructions: action.key === 'requestChanges' || action.key === 'requestProof' ? text : undefined,
          stageId,
          submissionVersion: seen.current.version,
          checklist: checked.length > 0 ? checked : undefined,
          idempotencyKey: key.current,
        });
      case 'delegate':
        return delegateApprovalRequest(scope, details.id, {stageId, toUserId: target?.id ?? '', reason: text});
      case 'reassign':
        return reassignApprovalRequest(scope, details.id, {fromUserId: from, toUserId: target?.id ?? '', reason: text});
      case 'escalate':
        return escalateApprovalRequest(scope, details.id, {stageId, reason: text});
      case 'override':
        return overrideApprovalRequest(scope, details.id, {decision: 'APPROVE', stageId, reason: text});
      case 'resubmit':
        return resubmitApprovalRequest(scope, details.id, text || undefined);
      case 'withdraw':
        return withdrawApprovalRequest(scope, details.id, text || undefined);
      case 'cancel':
        return cancelApprovalRequest(scope, details.id, text);
      case 'retryBlocked':
        return retryBlockedApprovers(scope, details.id);
      case 'retryActions':
        return retryApprovalActions(scope, details.id);
    }
  };

  const fail = async (failure: ApiError): Promise<void> => {
    const f = classifyFailure(failure);
    if (f.refetch) {
      approvalsChanged(scope);
    }
    if (f.kind === 'reauth') {
      const outcome = await stepUpBroker.request({action: action.label, target: requestTitle(details)});
      setError(outcome === 'verified' ? 'Verified. Confirm again to send.' : 'Verification cancelled. Nothing was sent.');
    } else if (f.kind === 'conflict' || f.kind === 'gone' || f.kind === 'denied') {
      // The request on screen is out of date: close so the fresh state is what gets read.
      onResult(f.message, 'warning');
      onClose();
    } else {
      setError(f.message);
    }
  };

  const confirm = async (): Promise<void> => {
    if (sending.current) {
      return;
    }
    const invalid = validateAction(action, {note, checked, target: target?.id ?? null}, level);
    if (invalid != null) {
      setError(invalid);
      return;
    }
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      const {result, stillCurrent} = await send();
      if (!stillCurrent) {
        onClose();
      } else if (result.ok) {
        triggerHaptic(action.danger ? 'warning' : 'success');
        approvalsChanged(scope);
        onResult(action.done, 'success');
        onClose();
      } else {
        await fail(result);
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  return (
    <Sheet
      title={action.title}
      onClose={onClose}
      dismissDisabled={busy}
      footer={
        <View style={[styles.footer, {borderTopColor: tokens.hairline}]}>
          {error != null && <Notice tone="danger" text={error} />}
          <Button label={action.label} size="lg" variant={action.danger ? 'destructive' : 'primary'} loading={busy} onPress={() => void confirm()} />
        </View>
      }
    >
      <View style={styles.body}>
      <Text variant="bodyMd" numberOfLines={3}>
        {requestTitle(details)}
      </Text>
      <Text variant="bodySm" color="secondary">
        {action.explain}
        {action.key === 'approve' && details.totalStages > 1 && level != null ? ` This records your approval for “${level.name}”; the request is only final when every required level is done.` : ''}
      </Text>

      {checklist.length > 0 && (
        <View>
          {checklist.map(c => {
            const on = checked.includes(c.id);
            return (
              <Pressable
                key={c.id}
                onPress={() => setChecked(on ? checked.filter(x => x !== c.id) : [...checked, c.id])}
                accessibilityRole="checkbox"
                accessibilityState={{checked: on}}
                accessibilityLabel={c.label}
                style={styles.check}
              >
                <View style={[styles.box, {borderColor: on ? tokens.brandFill : tokens.textMuted, backgroundColor: on ? tokens.brandFill : 'transparent'}]}>
                  {on && <Icon name="check" color={tokens.textOnBrand} size={14} />}
                </View>
                <Text variant="bodyMd" style={styles.flex}>
                  {c.label}
                  {c.required === false ? ' (optional)' : ''}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}

      {action.key === 'reassign' && seats.length > 0 && (
        <View>
          <Text variant="labelSm" color="secondary">
            From (leave empty for a blocked level)
          </Text>
          {seats.map(s => (
            <Pressable key={`${s.id}-${s.level}`} onPress={() => setFrom(from === s.id ? undefined : s.id)} accessibilityRole="radio" accessibilityState={{checked: from === s.id}} style={styles.check}>
              <Text variant="bodyMd" color={from === s.id ? 'brand' : 'primary'} style={styles.flex}>
                {s.name} · {s.level}
              </Text>
              {from === s.id && <Icon name="check" color={tokens.brandPrimary} />}
            </Pressable>
          ))}
        </View>
      )}

      {needsPerson && <PersonPicker scope={scope} label="To" selected={target} onSelect={setTarget} excludeSelf />}

      {action.note !== 'none' && (
        <TextField
          label={action.note === 'optional' ? `${action.noteLabel} (optional)` : `${action.noteLabel} (required)`}
          hint={action.note === 'required' ? 'Required before confirming.' : undefined}
          tone="canvas"
          value={note}
          onChangeText={setNote}
          multiline
          maxLength={4000}
        />
      )}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  body: {paddingHorizontal: spacing.base, paddingBottom: spacing.md, gap: spacing.md},
  footer: {borderTopWidth: hairlineWidth, paddingHorizontal: spacing.base, paddingTop: spacing.sm, gap: spacing.sm},
  check: {flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: sizes.control.md},
  box: {width: 20, height: 20, borderRadius: radius.sm, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center'},
});
