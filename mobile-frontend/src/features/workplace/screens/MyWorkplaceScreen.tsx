import {useRoute, type RouteProp} from '@react-navigation/native';
import React, {useCallback, useEffect, useMemo, useState, useSyncExternalStore} from 'react';
import {ScrollView, StyleSheet, View} from 'react-native';

import {evaluateCapability} from '../../../access/capabilities';
import {organizationAnswers} from '../../../access/organizationAnswers';
import {useCapability} from '../../../access/usePermission';
import {Notice} from '../../../components/Notice';
import {Panel} from '../../../components/Panel';
import {Chip} from '../../../design/components/Chip';
import {Icon} from '../../../design/components/Icon';
import {ListGroup, ListRow} from '../../../design/components/ListRow';
import {ScreenContainer} from '../../../design/components/Screen';
import {ScreenState} from '../../../design/components/ScreenState';
import {SkeletonList} from '../../../design/components/Skeleton';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, sizes, spacing, useTheme} from '../../../design/theme';
import type {ModuleStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {
  accessibleWorkplaceSections,
  fetchMyTaxDeclarations,
  fetchMyWorkplaceOverview,
  fetchMyWorkplaceSectionData,
  WORKPLACE_SECTIONS,
  type MyWorkplaceFeatureKey,
  type MyWorkplaceOverview,
  type WorkplaceSectionKey,
} from '../api';

import {MyWorkplaceSectionViews} from './MyWorkplaceSectionViews';

function normalizeInitialSection(raw: string | undefined): WorkplaceSectionKey {
  if (raw == null || raw.trim() === '') {
    return 'overview';
  }
  const match = WORKPLACE_SECTIONS.find(s => s.key === raw.trim());
  return match ? match.key : 'overview';
}

export function MyWorkplaceScreen(): React.JSX.Element {
  const tokens = useTheme();
  const scope = useScope();
  const route = useRoute<RouteProp<ModuleStackParamList, 'MyWorkplace'>>();
  const orgAnswers = useSyncExternalStore(organizationAnswers.subscribe, organizationAnswers.get);

  const homeState = useCapability('workplace.home', scope);
  const initialSection = normalizeInitialSection(route.params?.section);

  const [activeSection, setActiveSection] = useState<WorkplaceSectionKey>(initialSection);
  const [overview, setOverview] = useState<MyWorkplaceOverview | null>(null);
  const [sectionData, setSectionData] = useState<Record<string, unknown> | Array<Record<string, unknown>> | null>(null);
  const [extraTax, setExtraTax] = useState<Record<string, unknown> | Array<Record<string, unknown>> | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<{kind: 'ok' | 'err'; msg: string} | null>(null);

  useEffect(() => {
    setActiveSection(normalizeInitialSection(route.params?.section));
  }, [route.params?.section, scope.workspaceId]);

  const sections = useMemo(
    () => accessibleWorkplaceSections(scope, orgAnswers, overview?.features ?? scope.navigationWorkplaceFeatures),
    [scope, orgAnswers, overview?.features],
  );

  // If the currently open section becomes disabled/unauthorized, recover to overview cleanly.
  const effectiveSection: WorkplaceSectionKey = useMemo(() => {
    if (activeSection === 'overview') {
      return 'overview';
    }
    return sections.some(s => s.key === activeSection) ? activeSection : 'overview';
  }, [activeSection, sections]);

  const loadOverviewAndSection = useCallback(
    async (isRefresh = false): Promise<void> => {
      if (homeState !== 'allowed') {
        setLoading(false);
        setRefreshing(false);
        return;
      }
      if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);
      const ovRes = await fetchMyWorkplaceOverview(scope);
      if (ovRes == null) {
        setLoading(false);
        setRefreshing(false);
        return;
      }
      if (!ovRes.ok) {
        setError(ovRes.problem.detail ?? ovRes.problem.title);
        setLoading(false);
        setRefreshing(false);
        return;
      }
      setOverview(ovRes.data);

      const allowedNow = accessibleWorkplaceSections(scope, orgAnswers, ovRes.data.features);
      const targetKey: WorkplaceSectionKey =
        effectiveSection !== 'overview' && allowedNow.some(s => s.key === effectiveSection)
          ? effectiveSection
          : 'overview';

      if (targetKey !== 'overview') {
        const secRes = await fetchMyWorkplaceSectionData(scope, targetKey);
        if (secRes != null) {
          if (secRes.ok) {
            setSectionData(secRes.data);
          } else {
            setError(secRes.problem.detail ?? secRes.problem.title);
          }
        }
        if (targetKey === 'payslips') {
          const taxRes = await fetchMyTaxDeclarations(scope);
          if (taxRes?.ok) {
            setExtraTax(taxRes.data);
          }
        } else {
          setExtraTax(null);
        }
      } else {
        setSectionData(null);
        setExtraTax(null);
      }

      setLoading(false);
      setRefreshing(false);
    },
    [effectiveSection, homeState, orgAnswers, scope],
  );

  useEffect(() => {
    void loadOverviewAndSection(false);
  }, [loadOverviewAndSection]);

  const selectSection = useCallback((next: WorkplaceSectionKey): void => {
    setBanner(null);
    setSectionData(null);
    setExtraTax(null);
    setActiveSection(next);
  }, []);

  if (homeState === 'unresolved') {
    return (
      <ScreenContainer scroll>
        <View style={styles.column}>
          <SkeletonList rows={5} />
        </View>
      </ScreenContainer>
    );
  }

  if (homeState === 'denied' || overview?.workplaceAvailable === false) {
    return (
      <ScreenContainer scroll>
        <View style={styles.column}>
          <ScreenState
            kind="denied"
            title="My Workplace unavailable"
            message="Self-service is not enabled or no personal self-service features are permitted for your role in this workspace."
          />
        </View>
      </ScreenContainer>
    );
  }

  if (route.params?.workspaceId != null && route.params.workspaceId !== scope.workspaceId) {
    return (
      <ScreenContainer scroll>
        <View style={styles.column}>
          <ScreenState
            kind="denied"
            title="Wrong workspace"
            message="This My Workplace link belongs to a different workspace."
          />
        </View>
      </ScreenContainer>
    );
  }

  const employee = overview?.employee;
  const openSectionCheck = (key: MyWorkplaceFeatureKey): boolean =>
    evaluateCapability(
      WORKPLACE_SECTIONS.find(s => s.key === key)?.capability ?? 'workplace.home',
      scope,
      orgAnswers,
    ) === 'allowed' && (overview?.features?.[key] ?? true);

  return (
    <ScreenContainer
      scroll
      keyboardAvoiding
      refreshing={refreshing}
      onRefresh={() => void loadOverviewAndSection(true)}
      contentContainerStyle={styles.content}
    >
      <View style={styles.column}>
        {/* Employee Self-Service Identity Header */}
        <Panel quiet>
          <View style={styles.identityRow}>
            <View style={[styles.avatarBadge, {backgroundColor: tokens.surfaceTertiary}]}>
              <Icon name="briefcase" size={20} color={tokens.semanticInfo} />
            </View>
            <View style={styles.identityText}>
              <Text variant="headingMd">{employee?.fullName ?? scope.workspaceName}</Text>
              <Text variant="bodySm" color="secondary">
                {employee
                  ? `${employee.employeeCode}${employee.designation ? ` · ${employee.designation}` : ''}`
                  : 'Personal self-service hub'}
              </Text>
              {employee?.department?.name != null && (
                <Text variant="caption" color="secondary">
                  {employee.department.name}
                  {employee.workMode ? ` · ${employee.workMode}` : ''}
                  {employee.primaryManagerEmployee?.fullName ? ` · Reports to ${employee.primaryManagerEmployee.fullName}` : ''}
                </Text>
              )}
            </View>
            <StatusTag label="SELF-SERVICE" semantic="info" />
          </View>
        </Panel>

        {/* Horizontal feature pills — strictly authorized & entitled */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pillStrip}>
          <Chip label="Overview" selected={effectiveSection === 'overview'} onPress={() => selectSection('overview')} />
          {sections.map(sec => (
            <Chip
              key={sec.key}
              label={sec.shortLabel}
              selected={effectiveSection === sec.key}
              onPress={() => selectSection(sec.key)}
            />
          ))}
        </ScrollView>

        {banner != null && (
          <View style={styles.padded}>
            <Notice tone={banner.kind === 'ok' ? 'info' : 'danger'} text={banner.msg} />
          </View>
        )}

        {error != null && (
          <View style={styles.padded}>
            <ScreenState kind="error" message={error} onRetry={() => void loadOverviewAndSection(false)} />
          </View>
        )}

        {loading && overview == null ? (
          <View style={styles.padded}>
            <SkeletonList rows={5} />
          </View>
        ) : effectiveSection === 'overview' ? (
          <View style={styles.stack}>
            {overview != null && !overview.employeeLinked && (
              <View style={styles.padded}>
                <Notice
                  tone="info"
                  text="No employee profile linked yet. Permitted request tools, attendance, and workspace self-service remain available while HR links your employee record."
                />
              </View>
            )}

            {sections.length === 0 ? (
              <View style={styles.padded}>
                <ScreenState
                  kind="empty"
                  title="No features enabled"
                  message="No self-service features are currently enabled for your account in this workspace."
                />
              </View>
            ) : (
              <ListGroup title="My Workplace services">
                {sections.map(sec => (
                  <ListRow
                    key={sec.key}
                    icon={sec.icon}
                    title={sec.label}
                    subtitle={sec.subtitle}
                    showChevron
                    onPress={() => selectSection(sec.key)}
                    testID={`workplace-feature-${sec.key}`}
                  />
                ))}
              </ListGroup>
            )}

            {overview?.summaries != null && openSectionCheck('requests') && overview.summaries.requestsCount != null && (
              <Panel title="Quick status" quiet>
                <View style={[styles.summaryCard, {borderColor: tokens.borderDefault}]}>
                  <Text variant="bodySm" color="secondary">
                    Open personal items tracked across your workflows
                  </Text>
                  <StatusTag label={`${String(overview.summaries.requestsCount)} items`} semantic="info" />
                </View>
              </Panel>
            )}
          </View>
        ) : loading ? (
          <View style={styles.padded}>
            <SkeletonList rows={4} />
          </View>
        ) : (
          <View style={styles.padded}>
            <MyWorkplaceSectionViews
              section={effectiveSection}
              scope={scope}
              overview={overview}
              data={sectionData}
              extraTax={extraTax}
              onRefresh={() => loadOverviewAndSection(true)}
              onBanner={(kind, msg) => setBanner({kind, msg})}
            />
          </View>
        )}
      </View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: {paddingBottom: spacing['2xl']},
  column: {width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center', gap: spacing.md},
  identityRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.md},
  avatarBadge: {width: 44, height: 44, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center'},
  identityText: {flex: 1, gap: 2},
  pillStrip: {paddingHorizontal: spacing.base, gap: spacing.xs},
  padded: {paddingHorizontal: spacing.base},
  stack: {gap: spacing.md},
  summaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: hairlineWidth,
    paddingTop: spacing.sm,
  },
});
