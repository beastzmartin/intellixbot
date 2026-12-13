import React, {useCallback, useEffect, useState} from 'react';
import {KeyboardAvoidingView, Platform, RefreshControl, ScrollView, StyleSheet, Switch, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {Panel} from '../../../components/Panel';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {MoreOptionsToggle} from '../../../design/components/Disclosure';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Sheet} from '../../../design/components/Sheet';
import {SkeletonList} from '../../../design/components/Skeleton';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {Toast} from '../../../design/components/Toast';
import {hairlineWidth, radius, sizes, spacing, useTheme} from '../../../design/theme';
import {useScope} from '../../workspaces';
import {
  createHrmsTicket,
  fetchHrmsOffboarding,
  fetchHrmsTickets,
  submitHrmsGrievance,
  type HrmsHelpdeskTicket,
  type HrmsOffboardingCase,
} from '../api';

const TICKET_CATEGORIES = [
  {id: 'HR_QUERY', label: 'HR query'},
  {id: 'PAYROLL', label: 'Payroll & tax'},
  {id: 'BENEFITS', label: 'Benefits'},
  {id: 'DOCUMENTS', label: 'Letters & docs'},
  {id: 'GENERAL', label: 'General'},
] as const;

const GRIEVANCE_CATEGORIES = [
  {id: 'WORKPLACE_CONDUCT', label: 'Workplace conduct'},
  {id: 'HARASSMENT', label: 'Harassment / safety'},
  {id: 'POLICY_VIOLATION', label: 'Policy / ethics'},
  {id: 'DISCRIMINATION', label: 'Fairness / bias'},
  {id: 'OTHER', label: 'Other concern'},
] as const;

const GRIEVANCE_SEVERITIES = [
  {id: 'LOW', label: 'Low'},
  {id: 'MEDIUM', label: 'Medium'},
  {id: 'HIGH', label: 'High'},
  {id: 'CRITICAL', label: 'Urgent / critical'},
] as const;

function formatLabel(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, ch => ch.toUpperCase());
}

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
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [ticketSheetOpen, setTicketSheetOpen] = useState(false);
  const [ticketCategory, setTicketCategory] = useState<string>('HR_QUERY');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [ticketConfidential, setTicketConfidential] = useState(false);
  const [ticketMoreOpen, setTicketMoreOpen] = useState(false);
  const [ticketError, setTicketError] = useState<string | null>(null);

  const [grievanceSheetOpen, setGrievanceSheetOpen] = useState(false);
  const [grievanceCategory, setGrievanceCategory] = useState<string>('WORKPLACE_CONDUCT');
  const [grievanceSeverity, setGrievanceSeverity] = useState<string>('MEDIUM');
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [grievanceText, setGrievanceText] = useState('');
  const [grievanceError, setGrievanceError] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (toastMessage == null) {
      return;
    }
    const timer = setTimeout(() => setToastMessage(null), 3200);
    return () => clearTimeout(timer);
  }, [toastMessage]);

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
      setTicketError('Please enter both a subject and details for your request.');
      return;
    }
    setSubmitting(true);
    setTicketError(null);
    const res = await createHrmsTicket(scope, {
      category: ticketCategory,
      subject: subject.trim(),
      description: description.trim(),
      ...(ticketConfidential ? {isConfidential: true} : {}),
    });
    setSubmitting(false);
    if (res.result.ok) {
      setSubject('');
      setDescription('');
      setTicketConfidential(false);
      setTicketMoreOpen(false);
      setTicketSheetOpen(false);
      setToastMessage('HR support ticket submitted.');
      await load();
    } else {
      setTicketError(res.result.problem.detail ?? res.result.problem.title);
    }
  };

  const handleSubmitGrievance = async (): Promise<void> => {
    if (grievanceText.trim().length < 10 || submitting) {
      setGrievanceError('Please describe the incident clearly (at least 10 characters).');
      return;
    }
    setSubmitting(true);
    setGrievanceError(null);
    const res = await submitHrmsGrievance(scope, {
      category: grievanceCategory,
      severity: grievanceSeverity,
      description: grievanceText.trim(),
      isAnonymous,
    });
    setSubmitting(false);
    if (res.result.ok) {
      setGrievanceText('');
      setIsAnonymous(false);
      setGrievanceSheetOpen(false);
      setToastMessage('Encrypted grievance submitted securely.');
      await load();
    } else {
      setGrievanceError(res.result.problem.detail ?? res.result.problem.title);
    }
  };

  if (!canView) {
    return <ScreenState kind="denied" message="HR Helpdesk isn’t available for your role." />;
  }

  return (
    <KeyboardAvoidingView style={[styles.flex, {backgroundColor: tokens.canvas}]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        style={{backgroundColor: tokens.canvas}}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={loading && tickets.length > 0}
            onRefresh={(): void => {
              void load();
            }}
            tintColor={tokens.textMuted}
          />
        }
      >
        {error != null && (
          <View accessibilityLiveRegion="polite">
            <Panel title="Helpdesk notice">
              <Text variant="bodySm" color="danger">
                {error}
              </Text>
            </Panel>
          </View>
        )}

        <Panel title="HR support & escalation">
          <Text variant="bodySm" color="secondary">
            Track People Operations tickets or submit an encrypted workplace concern.
          </Text>
          <View style={styles.heroActions}>
            {canHelpdesk && (
              <Button
                label="New HR ticket"
                icon="plus"
                fullWidth
                accessibilityLabel="Create a new HR service ticket"
                onPress={(): void => {
                  setTicketError(null);
                  setTicketSheetOpen(true);
                }}
              />
            )}
            {canGrievance && (
              <Button
                label="Confidential grievance"
                variant="secondary"
                icon="shield"
                fullWidth
                accessibilityLabel="Open encrypted confidential grievance form"
                onPress={(): void => {
                  setGrievanceError(null);
                  setGrievanceSheetOpen(true);
                }}
              />
            )}
          </View>
        </Panel>

        {canHelpdesk && (
          <>
            <SectionHeader title={`My HR tickets (${tickets.length})`} />
            {loading && tickets.length === 0 ? (
              <SkeletonList rows={4} leading="none" label="Loading HR helpdesk tickets" />
            ) : tickets.length === 0 ? (
              <ScreenState
                kind="empty"
                title="No HR tickets yet"
                message="Tap New HR ticket above if you have a question about payroll, documents, or benefits."
              />
            ) : (
              tickets.map(t => (
                <ListRow
                  key={t.id}
                  title={`${t.ticketNumber} · ${t.subject}`}
                  subtitle={`${formatLabel(t.category)} · ${formatLabel(t.priority)} priority${t.isConfidential ? ' · Confidential' : ''}`}
                  trailing={<StatusTag label={formatLabel(t.status)} semantic={t.status === 'RESOLVED' || t.status === 'CLOSED' ? 'success' : 'info'} />}
                  accessibilityLabel={`Ticket ${t.ticketNumber}, ${t.subject}, status ${formatLabel(t.status)}`}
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
                title={`${c.caseNumber} · ${formatLabel(c.separationType)}`}
                subtitle={`${c.employee?.fullName ?? 'Employee'} · Last working day ${c.requestedLastWorkingDate.slice(0, 10)}`}
                meta={formatLabel(c.status)}
                accessibilityLabel={`Offboarding case ${c.caseNumber}, status ${formatLabel(c.status)}`}
              />
            ))}
          </>
        )}
      </ScrollView>

      {ticketSheetOpen && (
        <Sheet
          title="New HR support ticket"
          subtitle="Routed to your People Operations team"
          dismissDisabled={submitting}
          onClose={(): void => {
            if (!submitting) {
              setTicketSheetOpen(false);
            }
          }}
          footer={
            <View style={[styles.sheetFooter, {borderTopColor: tokens.hairline}]}>
              <Button
                label={submitting ? 'Submitting…' : 'Submit HR ticket'}
                fullWidth
                loading={submitting}
                disabled={submitting}
                onPress={(): void => {
                  void handleSubmitTicket();
                }}
              />
            </View>
          }
        >
          <View style={styles.form}>
            {ticketError != null && (
              <Text variant="bodySm" color="danger" accessibilityLiveRegion="polite">
                {ticketError}
              </Text>
            )}
            <Text variant="labelSm" color="secondary">
              Topic category
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chips}
              accessibilityLabel="Ticket category options"
            >
              {TICKET_CATEGORIES.map(cat => (
                <Chip
                  key={cat.id}
                  label={cat.label}
                  selected={ticketCategory === cat.id}
                  role="radio"
                  accessibilityLabel={`Category ${cat.label}`}
                  onPress={(): void => setTicketCategory(cat.id)}
                />
              ))}
            </ScrollView>
            <TextField
              label="Subject"
              value={subject}
              onChangeText={setSubject}
              placeholder="Brief summary of your request"
              accessibilityLabel="HR ticket subject"
            />
            <TextField
              label="Details"
              value={description}
              onChangeText={setDescription}
              placeholder="Include relevant dates or specifics"
              multiline
              accessibilityLabel="HR ticket details"
            />
            <MoreOptionsToggle
              label="More options"
              summary={ticketConfidential ? 'Marked confidential' : 'Sensitivity preference'}
              expanded={ticketMoreOpen}
              onToggle={(): void => setTicketMoreOpen(prev => !prev)}
            >
              <View style={[styles.switchRow, {backgroundColor: tokens.surfaceSecondary}]}>
                <View style={styles.flex}>
                  <Text variant="labelMd" color="primary">
                    Mark ticket confidential
                  </Text>
                  <Text variant="caption" color="secondary">
                    Restrict visibility to senior HR handlers only
                  </Text>
                </View>
                <Switch
                  value={ticketConfidential}
                  onValueChange={setTicketConfidential}
                  accessibilityRole="switch"
                  accessibilityLabel="Mark HR ticket confidential"
                  accessibilityState={{checked: ticketConfidential}}
                />
              </View>
            </MoreOptionsToggle>
          </View>
        </Sheet>
      )}

      {grievanceSheetOpen && (
        <Sheet
          title="Confidential grievance"
          subtitle="Encrypted before storage and restricted to authorized investigators"
          dismissDisabled={submitting}
          onClose={(): void => {
            if (!submitting) {
              setGrievanceSheetOpen(false);
            }
          }}
          footer={
            <View style={[styles.sheetFooter, {borderTopColor: tokens.hairline}]}>
              <Button
                label={submitting ? 'Encrypting & submitting…' : 'Submit confidential grievance'}
                variant="destructive"
                fullWidth
                loading={submitting}
                disabled={submitting}
                onPress={(): void => {
                  void handleSubmitGrievance();
                }}
              />
            </View>
          }
        >
          <View style={styles.form}>
            {grievanceError != null && (
              <Text variant="bodySm" color="danger" accessibilityLiveRegion="polite">
                {grievanceError}
              </Text>
            )}
            <Text variant="labelSm" color="secondary">
              Concern category
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chips}
              accessibilityLabel="Grievance category options"
            >
              {GRIEVANCE_CATEGORIES.map(cat => (
                <Chip
                  key={cat.id}
                  label={cat.label}
                  selected={grievanceCategory === cat.id}
                  role="radio"
                  accessibilityLabel={`Grievance category ${cat.label}`}
                  onPress={(): void => setGrievanceCategory(cat.id)}
                />
              ))}
            </ScrollView>

            <Text variant="labelSm" color="secondary">
              Severity
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chips}
              accessibilityLabel="Grievance severity options"
            >
              {GRIEVANCE_SEVERITIES.map(sev => (
                <Chip
                  key={sev.id}
                  label={sev.label}
                  selected={grievanceSeverity === sev.id}
                  role="radio"
                  accessibilityLabel={`Severity ${sev.label}`}
                  onPress={(): void => setGrievanceSeverity(sev.id)}
                />
              ))}
            </ScrollView>

            <View style={[styles.switchRow, {backgroundColor: tokens.surfaceSecondary}]}>
              <View style={styles.flex}>
                <Text variant="labelMd" color="primary">
                  Submit anonymously
                </Text>
                <Text variant="caption" color="secondary">
                  {isAnonymous
                    ? 'Your identity is omitted from this grievance record'
                    : 'HR investigators can follow up with you directly'}
                </Text>
              </View>
              <Switch
                value={isAnonymous}
                onValueChange={setIsAnonymous}
                accessibilityRole="switch"
                accessibilityLabel="Submit grievance anonymously"
                accessibilityState={{checked: isAnonymous}}
              />
            </View>

            <TextField
              label="What happened?"
              value={grievanceText}
              onChangeText={setGrievanceText}
              placeholder="Describe the concern, dates, and context"
              multiline
              accessibilityLabel="Confidential grievance details"
            />
          </View>
        </Sheet>
      )}

      {toastMessage != null && <Toast message={toastMessage} />}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  chips: {gap: spacing.xs},
  content: {
    paddingBottom: spacing['2xl'],
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  flex: {flex: 1},
  form: {gap: spacing.md, paddingBottom: spacing.md},
  heroActions: {gap: spacing.sm},
  sheetFooter: {borderTopWidth: hairlineWidth, paddingTop: spacing.sm},
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
});
