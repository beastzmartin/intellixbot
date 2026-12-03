/**
 * Native sheet for delegating or escalating an approval stage.
 */

import React, {useCallback, useEffect, useState} from 'react';
import {Modal, Pressable, ScrollView, StyleSheet, TextInput, View} from 'react-native';

import type {PersonRow} from '../../../api/responses';
import {Button} from '../../../design/components/Button';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import {loadPeoplePage} from '../../directory/api';
import type {ConfirmedScope} from '../../workspaces/types';
import {delegateApprovalRequest, escalateApprovalRequest} from '../api/approvalsApi';

interface Props {
  scope: ConfirmedScope;
  visible: boolean;
  mode: 'delegate' | 'escalate';
  approvalId: string;
  stageId?: string | null | undefined;
  onClose: () => void;
  onCompleted: (message: string) => void;
}

export function ApprovalHandoverSheet({
  scope,
  visible,
  mode,
  approvalId,
  stageId,
  onClose,
  onCompleted,
}: Props): React.JSX.Element {
  const tokens = useTheme();
  const [members, setMembers] = useState<ReadonlyArray<PersonRow>>([]);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) {
      return;
    }
    setSelectedUserId(null);
    setReason('');
    setErrorText(null);
    if (mode === 'delegate') {
      const controller = new AbortController();
      void loadPeoplePage(scope, '', 0, controller.signal).then(res => {
        if (res != null && res.ok) {
          setMembers(
            res.data.items.filter(m => m.userId != null && m.userId !== scope.accountId),
          );
        }
      });
      return () => controller.abort();
    }
    return undefined;
  }, [visible, mode, scope]);

  const handleSubmit = useCallback(async () => {
    if (submitting) {
      return;
    }
    if (mode === 'delegate' && selectedUserId == null) {
      setErrorText('Select a team member to delegate this review to.');
      return;
    }
    if (reason.trim() === '') {
      setErrorText('A reason is required.');
      return;
    }
    setSubmitting(true);
    setErrorText(null);
    try {
      const stageField = stageId != null ? {stageId} : {};
      let write;
      if (mode === 'delegate') {
        if (selectedUserId == null) {
          return;
        }
        write = await delegateApprovalRequest(scope, approvalId, {
          ...stageField,
          toUserId: selectedUserId,
          reason: reason.trim(),
        });
      } else {
        write = await escalateApprovalRequest(scope, approvalId, {
          ...stageField,
          reason: reason.trim(),
        });
      }

      if (!write.stillCurrent) {
        onClose();
        return;
      }
      if (write.result.ok) {
        onCompleted(mode === 'delegate' ? 'Approval delegated.' : 'Approval escalated.');
        onClose();
      } else {
        setErrorText(write.result.problem.detail ?? 'Action could not be completed.');
      }
    } finally {
      setSubmitting(false);
    }
  }, [submitting, mode, selectedUserId, reason, scope, approvalId, stageId, onClose, onCompleted]);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={[styles.backdrop, {backgroundColor: tokens.overlay}]}>
        <View style={[styles.sheet, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault}]}>
          <View style={styles.header}>
            <Text variant="headingMd">
              {mode === 'delegate' ? 'Delegate review' : 'Escalate approval'}
            </Text>
            <Pressable onPress={onClose}>
              <Text variant="labelMd" color="secondary">
                Close
              </Text>
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
            {mode === 'delegate' && (
              <View style={styles.section}>
                <Text variant="labelSm" color="secondary">
                  Select backup reviewer
                </Text>
                <View style={styles.memberList}>
                  {members.slice(0, 20).map(member => {
                    const targetUserId = member.userId ?? member.id;
                    const active = targetUserId === selectedUserId;
                    return (
                      <Pressable
                        key={targetUserId}
                        onPress={() => setSelectedUserId(targetUserId)}
                        style={[
                          styles.memberChip,
                          {
                            borderColor: active ? tokens.brandPrimary : tokens.borderDefault,
                            backgroundColor: active ? tokens.surfaceElevated : tokens.canvas,
                          },
                        ]}
                      >
                        <Text variant="labelSm" color={active ? 'brand' : 'primary'}>
                          {member.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            )}

            <View style={styles.section}>
              <Text variant="labelSm" color="secondary">
                Reason *
              </Text>
              <TextInput
                value={reason}
                onChangeText={setReason}
                placeholder={
                  mode === 'delegate'
                    ? 'Explain why you are delegating...'
                    : 'Explain why this needs escalation...'
                }
                placeholderTextColor={tokens.textMuted}
                multiline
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
              <Text variant="bodySm" color="danger">
                {errorText}
              </Text>
            )}

            <Button
              label={mode === 'delegate' ? 'Confirm delegation' : 'Escalate now'}
              loading={submitting}
              onPress={() => void handleSubmit()}
            />
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {flex: 1, justifyContent: 'flex-end'},
  sheet: {
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: hairlineWidth,
    maxHeight: '80%',
    paddingBottom: spacing.xl,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.md,
  },
  body: {paddingHorizontal: spacing.base, gap: spacing.base},
  section: {gap: spacing.sm},
  memberList: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  memberChip: {
    borderWidth: hairlineWidth,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  input: {
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    padding: spacing.md,
    minHeight: 84,
    textAlignVertical: 'top',
    fontFamily: fontFamilies.sansRegular,
    fontSize: 14,
  },
});
