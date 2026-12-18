/**
 * Workspace administration viewers reached from More (DEC-336). Read-only on
 * mobile: each screen says that changes are made on the web. Existing endpoints only:
 *  - Roles:               GET /workspaces/{workspaceId}/roles (workspace.roles.read)
 *  - Settings & modules:  no request; reads enabledModules / memberModuleAccess from /me/context
 *  - Attendance settings: GET /workspaces/{workspaceId}/attendance/settings (attendance.view; offered with attendance.manage)
 */

import React, {useCallback, useSyncExternalStore} from 'react';
import {StyleSheet, View} from 'react-native';

import {evaluateCapability, type CapabilityId} from '../../../access/capabilities';
import {organizationAnswers} from '../../../access/organizationAnswers';
import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {ListGroup, ListRow} from '../../../design/components/ListRow';
import {ScreenContainer} from '../../../design/components/Screen';
import {ScreenState} from '../../../design/components/ScreenState';
import {SkeletonList} from '../../../design/components/Skeleton';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {sizes, spacing} from '../../../design/theme';
import {fetchAttendanceSettings, type AttendanceSettingsSummary} from '../../attendance/api';
import {loadAssignableRoles} from '../../invitations/api';
import {useScope} from '../index';

const WEB_NOTE = 'View only on mobile. Changes are made in the web app.';

function Column({children, refreshing, onRefresh}: {children: React.ReactNode; refreshing?: boolean; onRefresh?: () => void}): React.JSX.Element {
  return (
    <ScreenContainer scroll refreshing={refreshing} onRefresh={onRefresh} contentContainerStyle={styles.content}>
      <View style={styles.column}>{children}</View>
    </ScreenContainer>
  );
}

// ---------------------------------------------------------------- Roles

export function WorkspaceRolesScreen(): React.JSX.Element {
  const scope = useScope();
  const allowed = useCapability('roles.read', scope) === 'allowed';
  const roles = useScopedQuery({
    scope,
    key: ['more', 'roles'],
    enabled: allowed,
    load: useCallback((signal: AbortSignal) => loadAssignableRoles(scope, signal), [scope]),
  });

  if (!allowed) {
    return <ScreenState kind="denied" message="Your role in this workspace doesn’t include viewing roles." />;
  }
  if (roles.data == null) {
    if (roles.status === 'loading') {
      return <SkeletonList rows={5} label="Loading roles" />;
    }
    return (
      <ScreenState
        kind={roles.status === 'offline' ? 'offline' : roles.status === 'denied' ? 'denied' : 'error'}
        message={roles.error}
        onRetry={roles.refresh}
      />
    );
  }
  return (
    <Column refreshing={roles.refreshing} onRefresh={roles.refresh}>
      <Text variant="bodySm" color="secondary">
        {WEB_NOTE} Permissions per role are edited under Members & Roles on the web.
      </Text>
      {roles.data.length === 0 ? (
        <ScreenState kind="empty" message="No roles are defined for this workspace yet." />
      ) : (
        <ListGroup title={`${roles.data.length} role${roles.data.length === 1 ? '' : 's'}`}>
          {roles.data.map(r => (
            <ListRow key={r.id} icon="shield" title={r.name} subtitle={r.key ?? null} />
          ))}
        </ListGroup>
      )}
    </Column>
  );
}

// ---------------------------------------------------------------- Settings & modules

const MODULE_LABELS: Record<string, string> = {
  tasks: 'Tasks',
  projects: 'Projects',
  ideas: 'Ideas',
  employees: 'Members & people',
  departments: 'Departments',
  clients: 'Clients',
  templates: 'Templates',
  checklists: 'Checklists',
  attendance: 'Attendance',
  leave: 'Leave',
  hrms: 'HRMS',
  approvals: 'Approvals',
  automation: 'Automation',
  reports: 'Reports',
  activity: 'Activity',
  time_tracking: 'Time tracking',
  calendar: 'Calendar',
  integrations: 'Integrations',
  billing: 'Billing',
  records: 'Records',
  inventory: 'Inventory',
};

/** Admin areas that exist only in the web app, each shown when its capability allows it. */
const WEB_ONLY: ReadonlyArray<{cap: CapabilityId; title: string; subtitle: string}> = [
  {cap: 'settings.workspace', title: 'Workspace settings', subtitle: 'Name, branding, modules and defaults'},
  {cap: 'settings.tasks', title: 'Task settings', subtitle: 'Statuses, fields, reminders and checklists'},
  {cap: 'hrms.settings', title: 'HRMS settings', subtitle: 'HR policies, payroll and audit'},
  {cap: 'clients.read', title: 'Clients', subtitle: 'Client records and portals'},
  {cap: 'audit.read', title: 'Audit log', subtitle: 'Who changed what, and when'},
  {cap: 'calendar.read', title: 'Calendar', subtitle: 'Tasks on a month or week grid'},
];

export function WorkspaceModulesScreen(): React.JSX.Element {
  const scope = useScope();
  const answers = useSyncExternalStore(organizationAnswers.subscribe, organizationAnswers.get);
  const allowed = useCapability('settings.workspace', scope) === 'allowed';
  if (!allowed) {
    return <ScreenState kind="denied" message="Your role in this workspace doesn’t include workspace settings." />;
  }
  const enabled = scope.enabledModules ?? null;
  const access = scope.memberModuleAccess ?? null;
  const webOnly = WEB_ONLY.filter(w => evaluateCapability(w.cap, scope, answers) === 'allowed');
  return (
    <Column>
      <Text variant="bodySm" color="secondary">
        {WEB_NOTE}
      </Text>
      <ListGroup title="Workspace" footer={scope.isPersonal ? 'Personal workspace' : scope.organizationName ?? null}>
        <ListRow icon="layers" title={scope.workspaceName} subtitle={scope.roleName != null ? `Your role: ${scope.roleName}` : null} />
      </ListGroup>
      <ListGroup title="Enabled modules" footer="Turning modules on or off and plan limits are managed on the web.">
        {enabled == null ? (
          <ListRow icon="info" title="Module list not available" subtitle="This workspace did not report its modules." />
        ) : enabled.length === 0 ? (
          <ListRow icon="info" title="No modules enabled" />
        ) : (
          enabled.map(m => (
            <ListRow
              key={m}
              title={MODULE_LABELS[m] ?? m}
              trailing={
                access != null && access[m] === false ? (
                  <StatusTag label="Blocked for you" semantic="warning" />
                ) : (
                  <StatusTag label="On" semantic="success" />
                )
              }
            />
          ))
        )}
      </ListGroup>
      {webOnly.length > 0 && (
        <ListGroup title="Managed on the web">
          {webOnly.map(w => (
            <ListRow key={w.cap} icon="external-link" title={w.title} subtitle={w.subtitle} />
          ))}
        </ListGroup>
      )}
    </Column>
  );
}

// ---------------------------------------------------------------- Attendance settings

function label(code: string | undefined | null): string {
  if (code == null || code.length === 0) {
    return 'Not set';
  }
  const text = code.charAt(0) + code.slice(1).toLowerCase().replace(/_/g, ' ');
  // Keep acronyms readable: GPS, QR, NFC, WFH, IP.
  return text.replace(/\b(gps|qr|nfc|wfh|ip)\b/gi, m => m.toUpperCase());
}

function methodsLine(s: AttendanceSettingsSummary): string {
  const m = s.effectiveAllowedMethods ?? [];
  return m.length > 0 ? m.map(label).join(', ') : 'Not set';
}

export function AttendanceSettingsSummaryScreen(): React.JSX.Element {
  const scope = useScope();
  const allowed = useCapability('attendance.settings', scope) === 'allowed';
  const settings = useScopedQuery({
    scope,
    key: ['more', 'attendance-settings'],
    enabled: allowed,
    load: useCallback((signal: AbortSignal) => fetchAttendanceSettings(scope, signal), [scope]),
  });

  if (!allowed) {
    return <ScreenState kind="denied" message="Your role in this workspace doesn’t include attendance settings." />;
  }
  const s = settings.data;
  if (s == null) {
    if (settings.status === 'loading') {
      return <SkeletonList rows={6} label="Loading attendance settings" />;
    }
    return (
      <ScreenState
        kind={settings.status === 'offline' ? 'offline' : settings.status === 'denied' ? 'denied' : 'error'}
        message={settings.error}
        onRetry={settings.refresh}
      />
    );
  }
  return (
    <Column refreshing={settings.refreshing} onRefresh={settings.refresh}>
      <Text variant="bodySm" color="secondary">
        {WEB_NOTE}
      </Text>
      <ListGroup title="Check-in">
        <ListRow title="Allowed methods" subtitle={methodsLine(s)} />
        <ListRow title="Work modes" subtitle={(s.allowedWorkModes ?? []).map(label).join(', ') || 'Not set'} />
        <ListRow
          title="Offline check-in"
          subtitle={s.allowOfflineCheckIn === true ? `Allowed, synced within ${s.offlineMaxAgeHours ?? 24} h` : 'Not allowed'}
        />
      </ListGroup>
      <ListGroup title="Verification">
        <ListRow title="Location (GPS)" subtitle={label(s.gpsMode)} />
        <ListRow title="QR code" subtitle={label(s.qrVerificationMode)} />
        <ListRow title="Selfie" subtitle={label(s.selfieVerificationMode)} />
        <ListRow title="Liveness" subtitle={label(s.livenessMode)} />
        <ListRow title="Device trust" subtitle={label(s.deviceTrustMode)} />
        <ListRow title="Network" subtitle={label(s.networkVerificationMode)} />
        <ListRow title="Check-out" subtitle={label(s.checkOutVerificationPolicy)} />
      </ListGroup>
    </Column>
  );
}

const styles = StyleSheet.create({
  content: {paddingHorizontal: spacing.base, paddingTop: spacing.base, paddingBottom: spacing['2xl']},
  column: {width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center', gap: spacing.lg},
});
