import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useEffect, useRef, useState} from 'react';
import {KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped} from '../../../api/scoped';
import {DateField} from '../../../components/DateField';
import {isValidDayKey} from '../../../components/dates';
import {formatSyncedAt} from '../../../components/SyncNotice';
import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {LEAVE_TYPES, applyForLeave, leaveTypeLabel, validateApplication, type LeaveType} from '../api';
import {clearLeaveDraft, loadLeaveDraft, saveLeaveDraft} from '../leaveDraftStore';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'LeaveApply'>;

/**
 * Apply for leave. Offline, the form is kept as a local draft and nothing is
 * sent. Online, the server validates dates, overlaps and policy, and computes
 * the number of days (shown on the request once created).
 */
export function LeaveApplyScreen({navigation}: Props): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const online = useIsOnline();
  const canCreate = useCapability('leave.create') === 'allowed';
  const [leaveType, setLeaveType] = useState<LeaveType | null>(null);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [draftSavedAt, setDraftSavedAt] = useState<number | null>(null);
  const loaded = useRef(false);
  const submittingRef = useRef(false);

  useEffect(() => {
    void loadLeaveDraft(scope).then(d => {
      if (d != null) {
        setLeaveType(d.leaveType);
        setStartDate(d.startDate);
        setEndDate(d.endDate);
        setReason(d.reason);
        setDraftSavedAt(d.savedAt);
      }
      loaded.current = true;
    });
  }, [scope]);

  // Keep the draft as the person types (after the saved one has loaded).
  useEffect(() => {
    if (!loaded.current) {
      return;
    }
    const t = setTimeout(() => {
      void saveLeaveDraft(scope, {leaveType, startDate, endDate, reason}).then(() => setDraftSavedAt(Date.now()));
    }, 500);
    return (): void => clearTimeout(t);
  }, [scope, leaveType, startDate, endDate, reason]);

  if (!canCreate) {
    return <ScreenState kind="denied" message="You can’t apply for leave in this workspace." />;
  }

  const submit = async (): Promise<void> => {
    if (submittingRef.current) {
      return;
    }
    const v = validateApplication({leaveType, startDate, endDate}, isValidDayKey);
    setErrors(v);
    setServerError(null);
    if (Object.keys(v).length > 0 || leaveType == null) {
      return;
    }
    if (!online) {
      setServerError('You’re offline. Your request is saved on this device; submit it when you’re back online.');
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    const {result, stillCurrent} = await applyForLeave(scope, {leaveType, startDate, endDate, reason});
    submittingRef.current = false;
    setSubmitting(false);
    if (!stillCurrent) {
      return;
    }
    if (result.ok) {
      await clearLeaveDraft(scope);
      invalidateScoped(['leave'], scope);
      navigation.goBack();
      return;
    }
    if (result.isNetworkError) {
      // Unkeyed POST: not retried automatically. The list is re-read on return, so a request
      // that did reach the server shows there and is not sent twice by accident.
      setServerError('No connection. The server did not confirm this request. Check your requests before trying again.');
      invalidateScoped(['leave'], scope);
      return;
    }
    const fieldErrors: Record<string, string> = {};
    for (const issue of result.problem.fieldIssues ?? []) {
      if (issue.field != null) {
        fieldErrors[issue.field] = issue.message;
      }
    }
    setErrors(fieldErrors);
    // Insufficient balance / overlap / policy errors arrive as the server's own message.
    setServerError(result.problem.detail ?? 'The request was not accepted.');
  };

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView style={{backgroundColor: tokens.canvas}} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text variant="labelSm" color="secondary">
          Leave type
        </Text>
        <View style={styles.types} accessibilityRole="radiogroup">
          {LEAVE_TYPES.map(t => {
            const on = t === leaveType;
            return (
              <Pressable
                key={t}
                accessibilityRole="radio"
                accessibilityState={{selected: on}}
                onPress={() => setLeaveType(t)}
                style={[styles.chip, {borderColor: on ? tokens.brandPrimary : tokens.borderDefault, backgroundColor: tokens.surface}]}
              >
                <Text variant="labelSm" color={on ? 'brand' : 'secondary'}>
                  {leaveTypeLabel(t)}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {errors.leaveType != null && (
          <Text variant="caption" color="danger">
            {errors.leaveType}
          </Text>
        )}

        <View style={styles.row}>
          <View style={styles.flex}>
            <DateField label="Start date" value={startDate} onChange={setStartDate} error={errors.startDate} />
          </View>
          <View style={styles.flex}>
            <DateField label="End date" value={endDate} onChange={setEndDate} error={errors.endDate} />
          </View>
        </View>
        <Text variant="caption" color="muted">
          Full days only. The number of days is calculated by the server.
        </Text>

        <Text variant="labelSm" color="secondary">
          Reason (optional)
        </Text>
        <TextInput
          value={reason}
          onChangeText={t => setReason(t.slice(0, 2000))}
          multiline
          accessibilityLabel="Reason"
          placeholder="Add a short note for your manager"
          placeholderTextColor={tokens.textMuted}
          style={[styles.reason, {color: tokens.textPrimary, borderColor: tokens.borderDefault, backgroundColor: tokens.surface}]}
        />

        {serverError != null && (
          <Text variant="bodySm" color="danger" accessibilityLiveRegion="assertive">
            {serverError}
          </Text>
        )}
        <Button label={online ? 'Submit request' : 'Save draft (offline)'} loading={submitting} disabled={submitting} onPress={() => void submit()} />
        {draftSavedAt != null && draftSavedAt > 0 && (
          <Text variant="caption" color="muted">
            Draft saved on this device at {formatSyncedAt(draftSavedAt)}
          </Text>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  content: {padding: spacing.base, gap: spacing.md, paddingBottom: spacing['2xl']},
  types: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm},
  chip: {minHeight: 36, paddingHorizontal: spacing.md, justifyContent: 'center', borderRadius: radius.full, borderWidth: hairlineWidth},
  row: {flexDirection: 'row', gap: spacing.md},
  reason: {minHeight: 96, borderWidth: hairlineWidth, borderRadius: radius.md, padding: spacing.md, textAlignVertical: 'top'},
});
