/**
 * Project overview (repo unit 12): progress and metrics from GET …/overview
 * (chart kit), manual progress + history, edit, bookmark, notification
 * preferences, and the lifecycle actions: archive, restore, duplicate, save
 * as template, export (online, shared as text) and delete.
 *
 * Delete: the impact preview (GET …/impact) is loaded first and shown in the
 * confirmation; just before deleting it is read again, and if it changed (or
 * access was refused) the person decides again with the fresh numbers.
 */

import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {ScrollView, Share, StyleSheet, Switch, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {DonutChart, MetricCard, MetricGrid, ProgressBar} from '../../../components/charts';
import {ActionMenuSheet, ConfirmActionSheet, type ActionMenuItem} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {MoreOptionsToggle} from '../../../design/components/Disclosure';
import {IconButton} from '../../../design/components/IconButton';
import {Segmented} from '../../../design/components/Segmented';
import {Sheet} from '../../../design/components/Sheet';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {Toast} from '../../../design/components/Toast';
import {radius, sizes, spacing, useTheme} from '../../../design/theme';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import type {ConfirmedScope} from '../../workspaces/types';
import {
  archiveProject,
  bookmarkProject,
  deleteProject,
  duplicateProject,
  fetchNotificationPrefs,
  fetchOverview,
  fetchProgressHistory,
  fetchProjectExport,
  fetchProjectImpact,
  restoreProject,
  saveNotificationPrefs,
  saveProjectAsTemplate,
  setManualProgress,
  requestProjectMembership,
} from '../api';
import {canProject, describeImpact, impactChanged, knownProgress, label, PROGRESS_STATUSES} from '../logic';
import type {NotificationPrefs, ProjectDetail, ProjectImpact, ProjectOverview} from '../schemas';
import {ProjectFormSheet} from '../screens/ProjectFormSheet';

type Write = Promise<{result: {ok: boolean; problem?: {detail?: string | undefined}}; stillCurrent: boolean}>;

function formatProjectSummaryShare(data: {
  exportedAt: string;
  project: {name: string; status: string; progress?: number | null | undefined; dueDate?: string | null | undefined};
  tasks?: ReadonlyArray<{title: string; taskKey?: string | null | undefined; dueDate?: string | null | undefined; completedAt?: string | null | undefined}> | undefined;
  milestones?: ReadonlyArray<{title: string; status: string; targetDate: string}> | undefined;
  files?: ReadonlyArray<{originalFileName: string; versionNumber?: number | undefined}> | undefined;
}): string {
  const pct = knownProgress(data.project.progress);
  const lines: string[] = [
    data.project.name,
    `Status: ${label(data.project.status)} (${pct != null ? `${pct}% complete` : 'progress not set'})`,
  ];
  if (data.project.dueDate != null) {
    lines.push(`Due date: ${data.project.dueDate.slice(0, 10)}`);
  }
  const tasks = data.tasks ?? [];
  const openTasks = tasks.filter(t => t.completedAt == null);
  const doneTasks = tasks.length - openTasks.length;
  lines.push(`Tasks: ${doneTasks} done, ${openTasks.length} open (${tasks.length} total)`);
  const milestones = data.milestones ?? [];
  if (milestones.length > 0) {
    lines.push('', 'Milestones:');
    for (const m of milestones.slice(0, 10)) {
      lines.push(`- ${m.title} (${label(m.status)}, target ${m.targetDate.slice(0, 10)})`);
    }
  }
  if (openTasks.length > 0) {
    lines.push('', 'Open tasks:');
    for (const t of openTasks.slice(0, 15)) {
      const key = t.taskKey != null ? `${t.taskKey} · ` : '';
      const due = t.dueDate != null ? ` (due ${t.dueDate.slice(0, 10)})` : '';
      lines.push(`- ${key}${t.title}${due}`);
    }
    if (openTasks.length > 15) {
      lines.push(`  +${openTasks.length - 15} more open task(s)`);
    }
  }
  if ((data.files ?? []).length > 0) {
    lines.push('', `Files: ${data.files?.length} attached`);
  }
  lines.push('', `Generated ${new Date(data.exportedAt).toLocaleString()} · Full JSON export available on the web app.`);
  return lines.join('\n');
}

export function OverviewTab({
  scope,
  project,
  onChanged,
  onGone,
  onOpenProject,
}: {
  scope: ConfirmedScope;
  project: ProjectDetail;
  onChanged: () => void;
  onGone: () => void;
  onOpenProject: (id: string) => void;
}): React.JSX.Element {
  const tokens = useTheme();
  const online = useIsOnline();
  const perms = project.currentUserPermissions;
  const canUpdate = canProject(useCapability('projects.update', scope), perms, 'edit_project');
  const canArchive = canProject(useCapability('projects.archive', scope), perms, 'archive_project');
  const canRestore = canProject(useCapability('projects.restore', scope), perms, 'archive_project');
  const canDelete = canProject(useCapability('projects.delete', scope), perms, 'delete_project');
  const canExport = useCapability('projects.export', scope) === 'allowed' && perms?.view_reports === true;
  const canCreate = useCapability('projects.create', scope) === 'allowed';
  const [editing, setEditing] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmArchiveOpen, setConfirmArchiveOpen] = useState(false);
  const [deleteImpact, setDeleteImpact] = useState<{impact: ProjectImpact; changedNotice: string | null} | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState(String(knownProgress(project.progress) ?? '0'));
  const [progressError, setProgressError] = useState<string | null>(null);
  const [progressStatus, setProgressStatus] = useState<string>(project.progressStatus ?? 'IN_PROGRESS');
  const [note, setNote] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [requestedMembership, setRequestedMembership] = useState(false);
  const archived = project.archivedAt != null || project.status === 'ARCHIVED';
  const memberTypeUpper = (scope.memberType ?? '').toUpperCase();
  const isGuestOrClient =
    memberTypeUpper === 'GUEST' || ['CLIENT', 'EXTERNAL_CLIENT', 'CLIENT_EXTERNAL'].includes(memberTypeUpper);
  const showPublicViewOnlyCard =
    (project.visibility === 'PUBLIC' || project.visibility === 'WORKSPACE') &&
    perms?.edit_project !== true &&
    perms?.create_edit_tasks !== true;

  useEffect(() => {
    if (notice == null) {
      return;
    }
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const ov = useScopedQuery<ProjectOverview>({
    scope,
    key: ['project-overview', project.id],
    enabled: true,
    load: useCallback((signal: AbortSignal) => fetchOverview(scope, project.id, signal), [scope, project.id]),
  });
  const history = useScopedQuery({
    scope,
    key: ['project-progress-history', project.id],
    enabled: historyOpen,
    load: useCallback((signal: AbortSignal) => fetchProgressHistory(scope, project.id, signal), [scope, project.id]),
  });
  const prefs = useScopedQuery<NotificationPrefs>({
    scope,
    key: ['project-prefs', project.id],
    enabled: settingsOpen,
    load: useCallback((signal: AbortSignal) => fetchNotificationPrefs(scope, project.id, signal), [scope, project.id]),
  });

  const run = useCallback(
    async (name: string, op: () => Write, done?: () => void): Promise<void> => {
      if (busy != null) {
        return;
      }
      setBusy(name);
      try {
        const {result, stillCurrent} = await op();
        if (!stillCurrent) {
          return;
        }
        if (result.ok) {
          done?.();
        } else {
          setNotice(result.problem?.detail ?? 'The server refused this.');
        }
        invalidateScoped(['projects'], scope);
        invalidateScoped(['project-overview', project.id], scope);
        invalidateScoped(['project-progress-history', project.id], scope);
        onChanged();
      } finally {
        setBusy(null);
      }
    },
    [busy, onChanged, project.id, scope],
  );

  const saveProgress = (): void => {
    const n = Number(progress);
    if (!/^\d{1,3}$/.test(progress) || n > 100) {
      setProgressError('Progress must be between 0 and 100.');
      return;
    }
    setProgressError(null);
    void run(
      'progress',
      () => setManualProgress(scope, project.id, {progress: n, progressStatus, ...(note.trim() !== '' ? {note: note.trim()} : {})}),
      () => {
        setNote('');
        setNotice('Progress updated.');
      },
    );
  };

  const initiateDelete = useCallback(async (): Promise<void> => {
    setBusy('impact');
    try {
      const first = await fetchProjectImpact(scope, project.id, undefined);
      if (first == null) {
        return;
      }
      if (!first.ok) {
        setNotice(first.problem.detail ?? 'You cannot delete this project.');
        return;
      }
      setDeleteImpact({impact: first.data, changedNotice: null});
    } finally {
      setBusy(null);
    }
  }, [project.id, scope]);

  const confirmDeleteImpact = async (): Promise<void> => {
    if (deleteImpact == null) {
      return;
    }
    setBusy('delete');
    try {
      const again = await fetchProjectImpact(scope, project.id, undefined);
      if (again == null) {
        return;
      }
      if (!again.ok) {
        setDeleteImpact(null);
        setNotice(again.problem.detail ?? 'Your access changed.');
        onChanged();
        return;
      }
      if (impactChanged(deleteImpact.impact, again.data)) {
        setDeleteImpact({
          impact: again.data,
          changedNotice: 'The project numbers changed just now. Review and confirm again.',
        });
        return;
      }
      const res = await deleteProject(scope, project.id);
      if (res.stillCurrent && res.result.ok) {
        setDeleteImpact(null);
        invalidateScoped(['projects'], scope);
        onGone();
      } else if (res.stillCurrent && !res.result.ok) {
        setNotice(res.result.problem.detail ?? 'Could not delete project.');
      }
    } finally {
      setBusy(null);
    }
  };

  const doExport = useCallback(async (): Promise<void> => {
    setBusy('export');
    try {
      const r = await fetchProjectExport(scope, project.id, undefined);
      if (r == null) {
        return;
      }
      if (!r.ok) {
        setNotice(r.problem.detail ?? 'Summary export failed. Try again online.');
        return;
      }
      const message = formatProjectSummaryShare(r.data);
      await Share.share({title: `${project.name} summary`, message});
    } finally {
      setBusy(null);
    }
  }, [project.id, project.name, scope]);

  const menuItems = useMemo<ActionMenuItem[]>(() => {
    const items: ActionMenuItem[] = [];
    if (canUpdate && !archived) {
      items.push({key: 'edit', icon: 'edit', label: 'Edit project', onPress: () => setEditing(true)});
    }
    items.push({
      key: 'settings',
      icon: 'sliders',
      label: 'Project settings & notifications',
      detail: 'Progress override & notification alerts',
      onPress: () => setSettingsOpen(true),
    });
    if (canCreate) {
      items.push({
        key: 'duplicate',
        icon: 'copy',
        label: 'Duplicate project',
        onPress: () =>
          void (async () => {
            setBusy('dup');
            try {
              const w = await duplicateProject(scope, project.id, {name: `${project.name} (copy)`, includeTaskGroups: true, includeMilestones: true, includeTasks: false});
              if (w.stillCurrent && w.result.ok) {
                invalidateScoped(['projects'], scope);
                onOpenProject(w.result.data.id);
              } else if (w.stillCurrent && !w.result.ok) {
                setNotice(w.result.problem.detail ?? 'Could not duplicate project.');
              }
            } finally {
              setBusy(null);
            }
          })(),
      });
    }
    if (canUpdate) {
      items.push({
        key: 'template',
        icon: 'layers',
        label: 'Save as template',
        onPress: () =>
          void run(
            'tpl',
            () => saveProjectAsTemplate(scope, project.id, {name: `${project.name} template`, includeMilestones: true}),
            () => setNotice('Template saved.'),
          ),
      });
    }
    if (canExport) {
      items.push({
        key: 'share',
        icon: 'share',
        label: 'Share summary',
        onPress: () => void doExport(),
      });
    }
    if (canArchive && !archived) {
      items.push({
        key: 'archive',
        icon: 'folder',
        label: 'Archive project',
        onPress: () => setConfirmArchiveOpen(true),
      });
    }
    if (canRestore && archived) {
      items.push({
        key: 'restore',
        icon: 'refresh',
        label: 'Restore project',
        onPress: () => void run('restore', () => restoreProject(scope, project.id), () => setNotice('Project restored.')),
      });
    }
    if (canDelete) {
      items.push({
        key: 'delete',
        icon: 'trash',
        label: 'Delete project',
        destructive: true,
        onPress: () => void initiateDelete(),
      });
    }
    return items;
  }, [archived, canArchive, canCreate, canDelete, canExport, canRestore, canUpdate, doExport, initiateDelete, onOpenProject, project.id, project.name, run, scope]);

  const s = ov.data?.summary;
  const status = (ov.data?.charts?.statusDistribution ?? []).map(d => ({label: d.label ?? d.name ?? d.status ?? '—', value: d.count}));
  const starred = project.isBookmarked === true;

  return (
    <View style={styles.flex}>
      <ScrollView contentContainerStyle={styles.body}>
        <View style={styles.row}>
          <Text variant="bodySm" color="secondary" style={styles.flex}>
            {[project.identifierPrefix, label(project.status), project.owner?.displayName != null ? `owner ${project.owner.displayName}` : null, project.currentUserRole != null ? `you: ${label(project.currentUserRole)}` : null].filter(Boolean).join(' · ')}
          </Text>
          <IconButton
            icon="star"
            label={starred ? `Unstar ${project.name}` : `Star ${project.name}`}
            color={starred ? tokens.semanticWarning : tokens.textMuted}
            disabled={!online || busy != null}
            onPress={() => void run('star', () => bookmarkProject(scope, project.id, !starred))}
          />
          {canUpdate && !archived && (
            <Button label="Edit" variant="secondary" size="sm" disabled={!online} onPress={() => setEditing(true)} />
          )}
          <IconButton
            icon="more"
            label="Project settings and more options"
            disabled={!online || busy != null}
            onPress={() => setMenuOpen(true)}
          />
        </View>

        {project.description != null && project.description !== '' && <Text variant="bodyMd">{project.description}</Text>}
        {showPublicViewOnlyCard && (
          <View style={[styles.card, {backgroundColor: tokens.surfaceSecondary}]}>
            <Text variant="labelSm">View-only public project</Text>
            <Text variant="bodySm" color="secondary">
              Public visibility lets you inspect progress without edit rights until a project manager adds you as a member.
            </Text>
            {!isGuestOrClient &&
              project.isExplicitMember !== true &&
              (project.membershipPendingRequest === true || requestedMembership ? (
                <Text variant="bodySm" color="muted">
                  Contributor access requested
                </Text>
              ) : (
                <Button
                  label="Request contributor access"
                  variant="secondary"
                  size="sm"
                  loading={busy === 'membership'}
                  disabled={!online || busy != null}
                  onPress={() =>
                    void run(
                      'membership',
                      () => requestProjectMembership(scope, project.id),
                      () => {
                        setRequestedMembership(true);
                        setNotice('Membership request sent to project managers.');
                      },
                    )
                  }
                />
              ))}
          </View>
        )}
        {knownProgress(project.progress) != null ? (
          <ProgressBar
            compact
            label="Progress"
            value={knownProgress(project.progress)}
            max={100}
            valueLabel={`${knownProgress(project.progress)}% · ${label(project.progressStatus)}`}
          />
        ) : (
          <Text variant="bodySm" color="muted">
            Progress not tracked yet
          </Text>
        )}

        {s != null && (
          <MetricGrid>
            <MetricCard label="Open tasks" value={s.pendingTasks} />
            <MetricCard label="Overdue" value={s.overdueTasks} tone={s.overdueTasks > 0 ? 'danger' : 'default'} />
            <MetricCard label="Done" value={s.completedTasks} hint={`of ${s.totalTasks}`} />
            <MetricCard label="Milestones" value={`${s.completedMilestones}/${s.totalMilestones}`} />
          </MetricGrid>
        )}

        {status.length > 0 && <DonutChart title="Tasks by status" data={status} centerLabel={`${s?.totalTasks ?? 0}`} />}

        {(ov.data?.upcomingDeadlines ?? []).length > 0 && (
          <View style={[styles.card, {backgroundColor: tokens.surfaceSecondary}]}>
            <Text variant="labelSm">Upcoming deadlines</Text>
            {(ov.data?.upcomingDeadlines ?? []).slice(0, 5).map(d => (
              <Text key={d.id} variant="bodySm">
                {d.title} · {d.dueDate?.slice(0, 10) ?? '—'}
              </Text>
            ))}
          </View>
        )}

        <MoreOptionsToggle
          label="Progress history & settings"
          summary="History & notifications"
          expanded={historyOpen}
          onToggle={() => setHistoryOpen(v => !v)}
        >
          <View style={styles.moreStack}>
            <Button
              label="Open project settings & preferences"
              icon="sliders"
              variant="secondary"
              size="sm"
              onPress={() => setSettingsOpen(true)}
            />
            {(history.data ?? []).length === 0 ? (
              <Text variant="bodySm" color="muted">
                No manual progress history recorded yet.
              </Text>
            ) : (
              (history.data ?? []).slice(0, 10).map(h => (
                <Text key={h.id} variant="bodySm" color="secondary">
                  {new Date(h.createdAt).toLocaleDateString()} · {h.previousProgress ?? '—'}% to {h.progress ?? '—'}% {h.progressStatus != null ? `· ${label(h.progressStatus)}` : ''}
                  {h.note != null ? ` · ${h.note}` : ''}
                </Text>
              ))
            )}
          </View>
        </MoreOptionsToggle>

        {!online && <Text variant="bodySm" color="muted">Changes need a connection; you are looking at saved data.</Text>}
      </ScrollView>

      {notice != null && <Toast message={notice} />}

      <ActionMenuSheet
        visible={menuOpen}
        title={project.name}
        items={menuItems}
        onClose={() => setMenuOpen(false)}
      />

      {settingsOpen && (
        <Sheet title="Project settings & preferences" onClose={() => setSettingsOpen(false)}>
          <View style={styles.sheetBody}>
            {canUpdate && !archived && (
              <View style={[styles.card, {backgroundColor: tokens.surfaceSecondary}]}>
                <Text variant="labelMd">Manual progress override</Text>
                <TextField
                  label="Progress (%)"
                  value={progress}
                  onChangeText={v => setProgress(v.replace(/[^0-9]/g, '').slice(0, 3))}
                  keyboardType="number-pad"
                  error={progressError}
                  accessibilityLabel="Progress percent"
                />
                <Segmented
                  options={PROGRESS_STATUSES.slice(1, 5).map(v => ({value: v, label: label(v)}))}
                  value={progressStatus as (typeof PROGRESS_STATUSES)[number]}
                  onChange={setProgressStatus}
                />
                <TextField
                  label="Progress note"
                  value={note}
                  onChangeText={setNote}
                  placeholder="Note (optional)"
                  maxLength={1000}
                  accessibilityLabel="Progress note"
                />
                <Button label="Save progress" size="sm" loading={busy === 'progress'} disabled={!online || busy != null} onPress={saveProgress} />
              </View>
            )}

            <View style={[styles.card, {backgroundColor: tokens.surfaceSecondary}]}>
              <Text variant="labelMd">My project notifications</Text>
              {prefs.data == null ? (
                <Text variant="bodySm" color="muted">
                  {prefs.status === 'loading' ? 'Loading notification preferences…' : prefs.error ?? 'Preferences unavailable.'}
                </Text>
              ) : (
                <>
                  {(['inAppEnabled', 'emailEnabled', 'whatsappEnabled'] as const).map(k => (
                    <View key={k} style={styles.row}>
                      <Text variant="bodySm" style={styles.flex}>
                        {k === 'inAppEnabled' ? 'In the app' : k === 'emailEnabled' ? 'Email' : 'WhatsApp'}
                      </Text>
                      <Switch
                        value={prefs.data?.[k] === true}
                        disabled={!online || busy != null}
                        onValueChange={v => void run('prefs', () => saveNotificationPrefs(scope, project.id, {[k]: v}), () => prefs.refresh())}
                        accessibilityLabel={k}
                      />
                    </View>
                  ))}
                  {Object.entries(prefs.data.events).map(([ev, on]) => (
                    <View key={ev} style={styles.row}>
                      <Text variant="bodySm" style={styles.flex}>
                        {ev.replace(/([A-Z])/g, ' $1').toLowerCase()}
                      </Text>
                      <Switch
                        value={on}
                        disabled={!online || busy != null}
                        onValueChange={v => void run('prefs', () => saveNotificationPrefs(scope, project.id, {events: {...prefs.data?.events, [ev]: v}}), () => prefs.refresh())}
                        accessibilityLabel={ev}
                      />
                    </View>
                  ))}
                </>
              )}
            </View>
          </View>
        </Sheet>
      )}

      <ConfirmActionSheet
        visible={confirmArchiveOpen}
        title="Archive this project?"
        summary="It leaves the active portfolio; you can restore it later."
        confirmLabel="Archive"
        busy={busy === 'archive'}
        onClose={() => setConfirmArchiveOpen(false)}
        onConfirm={() => {
          setConfirmArchiveOpen(false);
          void run('archive', () => archiveProject(scope, project.id), () => setNotice('Project archived.'));
        }}
      />

      {deleteImpact != null && (
        <ConfirmActionSheet
          visible
          title={`Delete “${project.name}”?`}
          summary={`${describeImpact(deleteImpact.impact)} This cannot be undone from the phone.`}
          confirmLabel="Delete project"
          destructive
          busy={busy === 'delete'}
          error={deleteImpact.changedNotice}
          onClose={() => setDeleteImpact(null)}
          onConfirm={() => void confirmDeleteImpact()}
        />
      )}

      {editing && (
        <ProjectFormSheet
          scope={scope}
          project={project}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            onChanged();
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  body: {
    padding: spacing.base,
    gap: spacing.sm,
    paddingBottom: spacing.xl * 2,
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: 44},
  card: {gap: spacing.xs, borderRadius: radius.md, padding: spacing.base},
  moreStack: {gap: spacing.sm},
  sheetBody: {padding: spacing.base, gap: spacing.base},
});
