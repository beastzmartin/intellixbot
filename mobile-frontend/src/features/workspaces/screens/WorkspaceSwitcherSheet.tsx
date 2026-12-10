import {useNavigation} from '@react-navigation/native';
import React, {useState, useSyncExternalStore} from 'react';
import {ScrollView, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {Notice} from '../../../components/workflow';
import {Button} from '../../../design/components/Button';
import {IconButton} from '../../../design/components/IconButton';
import {ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {SearchField} from '../../../design/components/SearchField';
import {Text} from '../../../design/components/Text';
import {spacing, useTheme} from '../../../design/theme';
import {reorderWorkspaces, setWorkspacePreference} from '../../daily/api';
import {moveItem} from '../../daily/logic';
import {notificationCenter} from '../../notifications/notificationCenter';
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

  if (organizing) {
    return (
      <ScrollView
        style={{backgroundColor: tokens.canvas}}
        contentContainerStyle={[styles.body, {paddingBottom: insets.bottom + spacing['2xl']}]}
      >
        <View style={styles.head}>
          <Text variant="headingMd" accessibilityRole="header" style={styles.flex}>
            Organize workspaces
          </Text>
          <Button label="Done" variant="ghost" size="sm" onPress={() => setOrganizing(false)} />
        </View>
        {saveError != null && <Notice tone="warning" text={saveError} />}
        {list.map((w, i) => (
          <ListRow
            key={w.id}
            title={w.name}
            subtitle={w.isPinned === true ? 'Pinned' : null}
            trailing={
              <View style={styles.row}>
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
        {list.length > 1 && <Button label="Organize" size="sm" variant="ghost" onPress={() => setOrganizing(true)} />}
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
});
