import React, {useCallback, useEffect, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet, TextInput, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {Panel} from '../../../components/Panel';
import {Button} from '../../../design/components/Button';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import {useScope} from '../../workspaces';
import {
  createHrmsTicket,
  fetchHrmsOffboarding,
  fetchHrmsTickets,
  submitHrmsGrievance,
  type HrmsHelpdeskTicket,
  type HrmsOffboardingCase,
} from '../api';

export function HrmsHelpdeskScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canHelpdesk = useCapability('hrms.helpdesk') === 'allowed';
  const canGrievance = useCapability('hrms.grievancesSubmit') === 'allowed';
  const canOffboarding = useCapability('hrms.offboarding') === 'allowed';
  const canView = canHelpdesk || canGrievance || canOffboarding;

  const [tickets, setTickets] = useState<HrmsHelpdeskTicket[]>([]);
  const [offboarding, setOffboarding] = useState<HrmsOffboardingCase[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [grievanceText, setGrievanceText] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    const [tRes, oRes] = await Promise.all([
      canHelpdesk ? fetchHrmsTickets(scope) : Promise.resolve(null),
      canOffboarding ? fetchHrmsOffboarding(scope) : Promise.resolve(null),
    ]);
    if (tRes?.ok) {
      setTickets(tRes.data);
    } else if (tRes && !tRes.ok) {
      setError(tRes.problem.detail ?? tRes.problem.title);
    }
    if (oRes?.ok) {
      setOffboarding(oRes.data.items);
    }
    setLoading(false);
  }, [canHelpdesk, canOffboarding, scope]);

  useEffect(() => {
    if (canView) {
      void load();
    } else {
      setLoading(false);
    }
  }, [canView, load]);

  const handleSubmitTicket = async (): Promise<void> => {
    if (subject.trim() === '' || description.trim() === '' || submitting) {
      return;
    }
    setSubmitting(true);
    setError(null);
    const res = await createHrmsTicket(scope, {
      category: 'HR_QUERY',
      subject: subject.trim(),
      description: description.trim(),
    });
    setSubmitting(false);
    if (res.result.ok) {
      setSubject('');
      setDescription('');
      setNotice('HR ticket submitted.');
      await load();
    } else {
      setError(res.result.problem.detail ?? res.result.problem.title);
    }
  };

  const handleSubmitGrievance = async (): Promise<void> => {
    if (grievanceText.trim() === '' || submitting) {
      return;
    }
    setSubmitting(true);
    setError(null);
    const res = await submitHrmsGrievance(scope, {
      category: 'WORKPLACE_CONDUCT',
      severity: 'MEDIUM',
      description: grievanceText.trim(),
      isAnonymous: false,
    });
    setSubmitting(false);
    if (res.result.ok) {
      setGrievanceText('');
      setNotice('Encrypted grievance submitted securely.');
    } else {
      setError(res.result.problem.detail ?? res.result.problem.title);
    }
  };

  if (!canView) {
    return <ScreenState kind="denied" message="HR Helpdesk isn’t available for your role." />;
  }

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={(): void => { void load(); }} tintColor={tokens.textMuted} />}
    >
      {error != null && (
        <Panel title="Helpdesk notice">
          <Text variant="bodySm" color="secondary">{error}</Text>
        </Panel>
      )}
      {notice != null && (
        <Panel title="Confirmed">
          <Text variant="bodySm" color="secondary">{notice}</Text>
        </Panel>
      )}

      {canHelpdesk && (
        <Panel title="New HR service request">
          <View style={styles.form}>
            <TextInput
              value={subject}
              onChangeText={setSubject}
              placeholder="Subject"
              placeholderTextColor={tokens.textMuted}
              style={[styles.input, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault, color: tokens.textPrimary}]}
            />
            <TextInput
              value={description}
              onChangeText={setDescription}
              placeholder="Describe your HR request"
              placeholderTextColor={tokens.textMuted}
              style={[styles.input, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault, color: tokens.textPrimary}]}
            />
            <Button label={submitting ? 'Submitting...' : 'Submit HR ticket'} onPress={(): void => { void handleSubmitTicket(); }} />
          </View>
        </Panel>
      )}

      {canGrievance && (
        <Panel title="Confidential grievance (encrypted)">
          <View style={styles.form}>
            <TextInput
              value={grievanceText}
              onChangeText={setGrievanceText}
              placeholder="Report a confidential concern securely"
              placeholderTextColor={tokens.textMuted}
              style={[styles.input, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault, color: tokens.textPrimary}]}
            />
            <Button label="Submit confidential grievance" onPress={(): void => { void handleSubmitGrievance(); }} />
          </View>
        </Panel>
      )}

      {canHelpdesk && (
        <>
          <SectionHeader title={`My HR tickets (${tickets.length})`} />
          {tickets.length === 0 && !loading ? (
            <ScreenState kind="empty" message="No HR tickets submitted yet." />
          ) : (
            tickets.map(t => (
              <ListRow
                key={t.id}
                title={`${t.ticketNumber} · ${t.subject}`}
                subtitle={`${t.category} · Priority ${t.priority}${t.isConfidential ? ' · Confidential' : ''}`}
                meta={t.status}
              />
            ))
          )}
        </>
      )}

      {canOffboarding && offboarding.length > 0 && (
        <>
          <SectionHeader title={`Offboarding & exit (${offboarding.length})`} />
          {offboarding.map(c => (
            <ListRow
              key={c.id}
              title={`${c.caseNumber} · ${c.separationType}`}
              subtitle={`${c.employee?.fullName ?? 'Employee'} · LWD ${c.requestedLastWorkingDate.slice(0, 10)}`}
              meta={c.status}
            />
          ))}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {paddingBottom: spacing['2xl']},
  form: {gap: spacing.sm},
  input: {
    borderRadius: radius.sm,
    borderWidth: 1,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
});
