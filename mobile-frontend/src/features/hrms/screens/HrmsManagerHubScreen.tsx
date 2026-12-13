import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {KeyboardAvoidingView, Platform, RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {MetricCard, MetricGrid} from '../../../components/charts';
import {DateField} from '../../../components/DateField';
import {Panel} from '../../../components/Panel';
import {Button} from '../../../design/components/Button';
import {MoreOptionsToggle} from '../../../design/components/Disclosure';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {SearchField} from '../../../design/components/SearchField';
import {Sheet} from '../../../design/components/Sheet';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {Toast} from '../../../design/components/Toast';
import {hairlineWidth, radius, sizes, spacing, useTheme} from '../../../design/theme';
import {useScope} from '../../workspaces';
import {fetchHrmsManagerHub, submitHrmsTeamTransfer, type HrmsManagerHub} from '../api';

function formatLabel(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, ch => ch.toUpperCase());
}

export function HrmsManagerHubScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canView = useCapability('hrms.managerHub') === 'allowed';

  const [hub, setHub] = useState<HrmsManagerHub | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [showAllMembers, setShowAllMembers] = useState(false);

  const [transferSheetOpen, setTransferSheetOpen] = useState(false);
  const [selectedEmpId, setSelectedEmpId] = useState('');
  const [effectiveDate, setEffectiveDate] = useState((): string => new Date().toISOString().slice(0, 10));
  const [transferReason, setTransferReason] = useState('');
  const [transferError, setTransferError] = useState<string | null>(null);
  const [historyExpanded, setHistoryExpanded] = useState(false);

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
    const res = await fetchHrmsManagerHub(scope);
    if (res?.ok) {
      setHub(res.data);
      if (res.data.availability.length > 0 && selectedEmpId === '') {
        setSelectedEmpId(res.data.availability[0]?.id ?? '');
      }
    } else if (res && !res.ok) {
      setError(res.problem.detail ?? res.problem.title);
    }
    setLoading(false);
  }, [scope, selectedEmpId]);

  useEffect(() => {
    if (canView) {
      void load();
    } else {
      setLoading(false);
    }
  }, [canView, load]);

  const filteredAvailability = useMemo(() => {
    const all = hub?.availability ?? [];
    const q = search.trim().toLowerCase();
    if (q === '') {
      return showAllMembers ? all : all.slice(0, 12);
    }
    return all.filter(
      m =>
        m.fullName.toLowerCase().includes(q) ||
        m.employeeCode.toLowerCase().includes(q) ||
        (m.designation ?? '').toLowerCase().includes(q) ||
        (m.department?.name ?? '').toLowerCase().includes(q),
    );
  }, [hub?.availability, search, showAllMembers]);

  const openTransferForMember = (employeeId?: string): void => {
    if (employeeId != null && employeeId !== '') {
      setSelectedEmpId(employeeId);
    }
    setTransferError(null);
    setTransferSheetOpen(true);
  };

  const handleTransfer = async (): Promise<void> => {
    if (selectedEmpId === '' || transferReason.trim() === '' || effectiveDate.trim() === '' || submitting) {
      setTransferError('Select a team member, choose an effective date, and provide a justification.');
      return;
    }
    setSubmitting(true);
    setTransferError(null);
    const res = await submitHrmsTeamTransfer(scope, {
      employeeId: selectedEmpId,
      effectiveDate: effectiveDate.trim(),
      reason: transferReason.trim(),
    });
    setSubmitting(false);
    if (res.result.ok) {
      setTransferReason('');
      setTransferSheetOpen(false);
      setToastMessage('Team transfer request submitted for HR approval.');
      await load();
    } else {
      setTransferError(res.result.problem.detail ?? res.result.problem.title);
    }
  };

  if (!canView) {
    return <ScreenState kind="denied" message="Manager Hub isn’t available for your role in this workspace." />;
  }

  const summary = hub?.summary;
  const totalReports = hub?.availability.length ?? 0;
  const selectedMember = hub?.availability.find(m => m.id === selectedEmpId);
  const monthlyClosingStatus = (hub as {monthlyPeriodStatus?: {periodKey?: string; status?: string}} | null)?.monthlyPeriodStatus;

  return (
    <KeyboardAvoidingView style={[styles.flex, {backgroundColor: tokens.canvas}]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        style={{backgroundColor: tokens.canvas}}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={loading && hub !== null}
            onRefresh={(): void => {
              void load();
            }}
            tintColor={tokens.textMuted}
          />
        }
      >
        {error != null && (
          <View accessibilityLiveRegion="polite">
            <Panel title="Manager hub notice">
              <Text variant="bodySm" color="danger">
                {error}
              </Text>
            </Panel>
          </View>
        )}

        {loading && hub === null ? (
          <SkeletonList rows={5} leading="circle" label="Loading team overview" />
        ) : (
          <>
            {summary != null && (
              <Panel
                title={`Team availability today${monthlyClosingStatus ? ` · Closing ${formatLabel(monthlyClosingStatus.status ?? '')}` : ''}`}
              >
                <MetricGrid>
                  <MetricCard label="Team size" value={String(summary.teamSize)} />
                  <MetricCard label="Present" value={String(summary.presentToday)} />
                  <MetricCard label="On leave" value={String(summary.onLeaveToday)} />
                  <MetricCard
                    label="Remote / On-duty"
                    value={`${String(summary.wfhToday)} / ${String((summary as {onDutyToday?: number}).onDutyToday ?? 0)}`}
                  />
                </MetricGrid>
                {totalReports > 0 && (
                  <View style={styles.heroAction}>
                    <Button
                      label="Request team transfer"
                      variant="secondary"
                      icon="users"
                      fullWidth
                      accessibilityLabel="Open form to request a team transfer"
                      onPress={(): void => openTransferForMember()}
                    />
                  </View>
                )}
              </Panel>
            )}

            <SectionHeader title={`Direct & scoped reports (${totalReports})`} />
            {totalReports > 0 && (
              <View style={styles.searchWrap}>
                <SearchField
                  value={search}
                  onChangeText={setSearch}
                  placeholder="Search team member, code, or role"
                  accessibilityLabel="Search team reports"
                />
              </View>
            )}

            {totalReports === 0 ? (
              <ScreenState
                kind="empty"
                title="No reports yet"
                message="No direct or scoped team members were found in this workspace."
              />
            ) : filteredAvailability.length === 0 ? (
              <ScreenState
                kind="empty"
                title="No matching team members"
                message="Try another name, employee code, or department."
              />
            ) : (
              <>
                {filteredAvailability.map(m => (
                  <ListRow
                    key={m.id}
                    title={`${m.fullName} (${m.employeeCode})`}
                    subtitle={[m.designation ?? 'Member', m.department?.name].filter(Boolean).join(' · ')}
                    meta={formatLabel(m.todayStatus)}
                    showChevron
                    accessibilityLabel={`${m.fullName}, ${formatLabel(m.todayStatus)}. Tap to request transfer`}
                    onPress={(): void => openTransferForMember(m.id)}
                  />
                ))}
                {search.trim() === '' && totalReports > 12 && (
                  <View style={styles.moreBtnWrap}>
                    <Button
                      label={showAllMembers ? 'Show fewer members' : `Show all ${totalReports} members`}
                      variant="ghost"
                      size="sm"
                      onPress={(): void => setShowAllMembers(prev => !prev)}
                    />
                  </View>
                )}
              </>
            )}

            {hub != null && hub.probationPlans.length > 0 && (
              <>
                <SectionHeader title={`Probations due (30d) · ${hub.probationPlans.length}`} />
                {hub.probationPlans.map(p => (
                  <ListRow
                    key={p.id}
                    title={p.employee?.fullName ?? 'Employee'}
                    subtitle={p.probationEndDate != null ? `Ends ${p.probationEndDate.slice(0, 10)}` : 'Upcoming review'}
                    meta={formatLabel(p.probationStatus)}
                    accessibilityLabel={`Probation review for ${p.employee?.fullName ?? 'Employee'}, status ${formatLabel(p.probationStatus)}`}
                  />
                ))}
              </>
            )}

            {hub != null && hub.transferRequests.length > 0 && (
              <View style={styles.sectionWrap}>
                <MoreOptionsToggle
                  label="Transfer request history"
                  summary={`${hub.transferRequests.length} request${hub.transferRequests.length === 1 ? '' : 's'}`}
                  badgeCount={hub.transferRequests.length}
                  expanded={historyExpanded}
                  onToggle={(): void => setHistoryExpanded(prev => !prev)}
                >
                  <View style={styles.historyList}>
                    {hub.transferRequests.slice(0, 10).map(t => (
                      <ListRow
                        key={t.id}
                        title={`${t.requestNumber} · ${t.employee?.fullName ?? 'Employee'}`}
                        subtitle={t.reason}
                        meta={formatLabel(t.status)}
                        accessibilityLabel={`Transfer request ${t.requestNumber}, status ${formatLabel(t.status)}`}
                      />
                    ))}
                  </View>
                </MoreOptionsToggle>
              </View>
            )}
          </>
        )}
      </ScrollView>

      {transferSheetOpen && (
        <Sheet
          title="Request team transfer"
          subtitle="Routed to HR for formal approval"
          dismissDisabled={submitting}
          onClose={(): void => {
            if (!submitting) {
              setTransferSheetOpen(false);
            }
          }}
          footer={
            <View style={[styles.sheetFooter, {borderTopColor: tokens.hairline}]}>
              <Button
                label={submitting ? 'Submitting…' : 'Submit transfer request'}
                fullWidth
                loading={submitting}
                disabled={submitting || selectedEmpId === ''}
                onPress={(): void => {
                  void handleTransfer();
                }}
              />
            </View>
          }
        >
          <View style={styles.form}>
            {transferError != null && (
              <Text variant="bodySm" color="danger" accessibilityLiveRegion="polite">
                {transferError}
              </Text>
            )}
            <View style={[styles.selectedCard, {backgroundColor: tokens.surfaceSecondary}]}>
              <Text variant="labelSm" color="secondary">
                Selected employee
              </Text>
              <Text variant="labelMd" color="primary">
                {selectedMember ? `${selectedMember.fullName} (${selectedMember.employeeCode})` : 'Tap a team member from the list'}
              </Text>
            </View>
            <DateField
              label="Effective date"
              value={effectiveDate}
              minDate={new Date().toISOString().slice(0, 10)}
              onChange={setEffectiveDate}
            />
            <TextField
              label="Transfer justification"
              value={transferReason}
              onChangeText={setTransferReason}
              placeholder="Explain target team, role fit, and operational impact"
              multiline
              accessibilityLabel="Transfer justification reason"
            />
          </View>
        </Sheet>
      )}

      {toastMessage != null && <Toast message={toastMessage} />}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingBottom: spacing['2xl'],
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  flex: {flex: 1},
  form: {gap: spacing.md, paddingBottom: spacing.md},
  heroAction: {marginTop: spacing.md},
  historyList: {gap: spacing.xs},
  moreBtnWrap: {paddingHorizontal: spacing.md, paddingTop: spacing.xs},
  searchWrap: {paddingBottom: spacing.sm, paddingHorizontal: spacing.md},
  sectionWrap: {marginTop: spacing.md, paddingHorizontal: spacing.md},
  selectedCard: {
    borderRadius: radius.md,
    gap: 2,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  sheetFooter: {borderTopWidth: hairlineWidth, paddingTop: spacing.sm},
});
