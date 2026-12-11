import {useNavigation} from '@react-navigation/native';
import React, {useState, useSyncExternalStore} from 'react';
import {ScrollView, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {Icon} from '../../../design/components/Icon';
import {IconButton} from '../../../design/components/IconButton';
import {ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {SearchField} from '../../../design/components/SearchField';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import {reorderWorkspaces, setWorkspacePreference} from '../../daily/api';
import {moveItem} from '../../daily/logic';
import {notificationCenter} from '../../notifications/notificationCenter';
import {canLeaveWorkspace, postLeaveWorkspace} from '../api';
import {requestHeaderFocus} from '../focus';
import {useScope, useShellState, workspaceContext} from '../index';

import {WorkspaceList} from './WorkspaceList';

/**
 * Native form sheet above the tabs. Selecting closes the sheet, then switches.
 * Rows show the server's unread count per workspace; "Organize" pins workspaces
 * and reorders them, then context is re-read so server order shows.
 */
export function WorkspaceSwitcherSheet(): React.JSX.Element | null {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const scope = useScope();
  const state = useShellState();
  const counts = useSyncExternalStore(l => notificationCenter.subscribe(l), notificationCenter.getState);
  const [organizing, setOrganizing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [leaving, setLeaving] = useState<{id: string; name: string} | null>(null);
  const [leaveBusy, setLeaveBusy] = useState(false);
  const [leaveError, setLeaveError] = useState<string | null>(null);
  const [leftNotice, setLeftNotice] = useState<string | null>(null);
  if (state.phase !== 'ready') {
    return null;
  }
  const list = state.snapshot.workspaces;

  const run = async (work: () => Promise<{ok: boolean; isNetworkError?: boolean}>): Promise<void> => {
    setBusy(true);
    setSaveError(null);
    const r = await work();
    setBusy(false);
    if (!r.ok) {
      setSaveError('Could not save order. Check your connection and try again.');
    }
    await workspaceContext.revalidate();
  };

  const leave = async (): Promise<void> => {
    if (leaving == null || leaveBusy) {
      return;
    }
    setLeaveBusy(true);
    setLeaveError(null);
    const r = await postLeaveWorkspace(leaving.id);
    setLeaveBusy(false);
    if (!r.ok) {
      setLeaveError(r.isNetworkError ? 'You are offline. Connect and try again.' : r.problem.detail ?? 'Could not leave this workspace.');
      return;
    }
    setLeftNotice(`You left ${leaving.name}. Your account and other workspaces are unchanged.`);
    setLeaving(null);
    // The server already moved the remembered workspace; a fresh read applies it here too.
    await workspaceContext.revalidate();
  };

  const leaveSheet = (
    <ConfirmActionSheet
      visible={leaving != null}
      title={`Leave ${leaving?.name ?? 'workspace'}?`}
      summary="You lose access right away on every device. To come back, an administrator has to invite you again."
      details={[
        {label: 'Your past work', value: 'Tasks, comments and approvals stay in the workspace under your name'},
        {label: 'Open tasks', value: 'Stay assigned to you as a former member until someone reassigns them'},
      ]}
      confirmLabel="Leave workspace"
      destructive
      busy={leaveBusy}
      error={leaveError}
      onConfirm={() => void leave()}
      onClose={() => {
        if (!leaveBusy) {
          setLeaving(null);
          setLeaveError(null);
        }
      }}
    />
  );

  if (organizing) {
    return (
      <ScrollView
        style={{backgroundColor: tokens.canvas}}
        contentContainerStyle={[styles.body, {paddingBottom: insets.bottom + spacing['2xl']}]}
      >
        <View style={styles.head}>
          <Text variant="headingMd" accessibilityRole="header" style={styles.flex}>
            Manage workspaces
          </Text>
          <Button label="Done" variant="ghost" size="sm" onPress={() => setOrganizing(false)} />
        </View>
        {saveError != null && (
          <View
            accessibilityRole="alert"
            style={[styles.noticeBanner, {backgroundColor: tokens.semanticWarningSurface}]}
          >
            <Icon name="alert" color={tokens.semanticWarning} size={16} />
            <Text variant="bodySm" color="warning" style={styles.flex}>
              {saveError}
            </Text>
          </View>
        )}
        {leftNotice != null && (
          <View accessibilityRole="alert" style={[styles.noticeBanner, {backgroundColor: tokens.semanticInfoSurface}]}>
            <Text variant="bodySm" style={styles.flex}>
              {leftNotice}
            </Text>
          </View>
        )}
        {list.map((w, i) => (
          <ListRow
            key={w.id}
            title={w.name}
            subtitle={w.isPinned === true ? 'Pinned' : null}
            trailing={
              <View style={styles.row}>
                {canLeaveWorkspace(w) && (
                  <IconButton
                    icon="log-out"
                    label={`Leave ${w.name}`}
                    disabled={busy || leaveBusy}
                    onPress={() => {
                      setLeftNotice(null);
                      setLeaveError(null);
                      setLeaving({id: w.id, name: w.name});
                    }}
                  />
                )}
                <IconButton
                  icon="pin"
                  active={w.isPinned === true}
                  label={`${w.isPinned === true ? 'Unpin' : 'Pin'} ${w.name}`}
                  disabled={busy}
                  onPress={() => void run(() => setWorkspacePreference(w.id, {isPinned: w.isPinned !== true}))}
                />
                <IconButton
                  icon="chevron-up"
                  label={`Move ${w.name} up`}
                  disabled={busy || i === 0}
                  onPress={() => void run(() => reorderWorkspaces(moveItem(list, i, -1).map(x => x.id)))}
                />
                <IconButton
                  icon="chevron-down"
                  label={`Move ${w.name} down`}
                  disabled={busy || i === list.length - 1}
                  onPress={() => void run(() => reorderWorkspaces(moveItem(list, i, 1).map(x => x.id)))}
                />
              </View>
            }
          />
        ))}
        <Button label="Done" variant="secondary" onPress={() => setOrganizing(false)} style={styles.pad} />
        {leaveSheet}
      </ScrollView>
    );
  }

  const q = query.trim().toLowerCase();
  const shown = q === '' ? list : list.filter(w => `${w.name} ${w.organization?.name ?? ''}`.toLowerCase().includes(q));

  return (
    <View style={[styles.flex, {backgroundColor: tokens.canvas, paddingBottom: insets.bottom}]}>
      <View style={styles.head}>
        <Text variant="headingMd" accessibilityRole="header" style={styles.flex}>
          Switch workspace
        </Text>
        {(list.length > 1 || list.some(canLeaveWorkspace)) && (
          <Button label="Manage" size="sm" variant="ghost" accessibilityLabel="Organize or leave workspaces" onPress={() => setOrganizing(true)} />
        )}
      </View>
      <View style={styles.searchWrap}>
        <SearchField
          value={query}
          onChangeText={setQuery}
          placeholder="Search workspaces"
          accessibilityLabel="Search workspaces"
        />
      </View>
      {shown.length === 0 ? (
        <ScreenState kind="empty-search" message={`No workspace matches “${query.trim()}”.`} />
      ) : (
        <WorkspaceList
          snapshot={{...state.snapshot, workspaces: shown}}
          currentId={scope.workspaceId}
          unread={counts.byWorkspace}
          onSelect={id => {
            navigation.goBack();
            if (id !== scope.workspaceId) {
              requestHeaderFocus();
              workspaceContext.switchTo(id);
            }
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  body: {paddingBottom: spacing['2xl']},
  head: {flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.base, paddingTop: spacing.xl, paddingBottom: spacing.sm},
  row: {flexDirection: 'row', alignItems: 'center'},
  pad: {margin: spacing.base},
  searchWrap: {paddingHorizontal: spacing.base, paddingBottom: spacing.sm},
  noticeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: spacing.base,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
  },
});
