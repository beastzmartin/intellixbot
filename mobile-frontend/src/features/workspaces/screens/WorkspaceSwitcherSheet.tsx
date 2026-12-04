import {useNavigation} from '@react-navigation/native';
import React, {useState, useSyncExternalStore} from 'react';
import {Alert, ScrollView, StyleSheet, TextInput, View} from 'react-native';

import {Button} from '../../../design/components/Button';
import {ListRow} from '../../../design/components/ListRow';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import {reorderWorkspaces, setWorkspacePreference} from '../../daily/api';
import {moveItem} from '../../daily/logic';
import {notificationCenter} from '../../notifications/notificationCenter';
import {requestHeaderFocus} from '../focus';
import {useScope, useShellState, workspaceContext} from '../index';

import {WorkspaceList} from './WorkspaceList';

/**
 * Native form sheet above the tabs. Selecting closes the sheet, then switches.
 * Repo units 13–14: rows show the server's unread count per workspace;
 * "Organize" pins workspaces and reorders them (PUT /me/workspaces/{id}/preference,
 * PUT /me/workspaces/reorder), then the context is re-read so the server order shows.
 */
export function WorkspaceSwitcherSheet(): React.JSX.Element | null {
  const tokens = useTheme();
  const navigation = useNavigation();
  const scope = useScope();
  const state = useShellState();
  const counts = useSyncExternalStore(l => notificationCenter.subscribe(l), notificationCenter.getState);
  const [organizing, setOrganizing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  if (state.phase !== 'ready') {
    return null;
  }
  const list = state.snapshot.workspaces;

  const run = async (work: () => Promise<{ok: boolean; isNetworkError?: boolean}>): Promise<void> => {
    setBusy(true);
    const r = await work();
    setBusy(false);
    if (!r.ok) {
      Alert.alert('Not saved', 'This needs a connection.');
    }
    await workspaceContext.revalidate();
  };

  if (organizing) {
    return (
      <ScrollView style={{backgroundColor: tokens.canvas}} contentContainerStyle={styles.body}>
        <Text variant="headingMd" accessibilityRole="header" style={styles.title}>
          Organize workspaces
        </Text>
        {list.map((w, i) => (
          <ListRow
            key={w.id}
            title={w.name}
            subtitle={w.isPinned === true ? 'Pinned' : null}
            trailing={
              <View style={styles.row}>
                <Button label={w.isPinned === true ? 'Unpin' : 'Pin'} size="sm" variant="ghost" disabled={busy} accessibilityLabel={`${w.isPinned === true ? 'Unpin' : 'Pin'} ${w.name}`} onPress={() => void run(() => setWorkspacePreference(w.id, {isPinned: w.isPinned !== true}))} />
                <Button label="↑" size="sm" variant="ghost" disabled={busy || i === 0} accessibilityLabel={`Move ${w.name} up`} onPress={() => void run(() => reorderWorkspaces(moveItem(list, i, -1).map(x => x.id)))} />
                <Button label="↓" size="sm" variant="ghost" disabled={busy || i === list.length - 1} accessibilityLabel={`Move ${w.name} down`} onPress={() => void run(() => reorderWorkspaces(moveItem(list, i, 1).map(x => x.id)))} />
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
    <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
      <View style={styles.head}>
        <Text variant="headingMd" accessibilityRole="header" style={styles.flex}>
          Switch workspace
        </Text>
        {list.length > 1 && <Button label="Organize" size="sm" variant="ghost" onPress={() => setOrganizing(true)} />}
      </View>
      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder="Search workspaces"
        placeholderTextColor={tokens.textMuted}
        accessibilityLabel="Search workspaces"
        autoCorrect={false}
        style={[styles.search, {color: tokens.textPrimary, borderColor: tokens.borderDefault, backgroundColor: tokens.surface}]}
      />
      {shown.length === 0 && (
        <Text variant="bodySm" color="secondary" style={styles.pad}>
          No workspace matches “{query.trim()}”.
        </Text>
      )}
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
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  body: {paddingBottom: spacing['2xl']},
  head: {flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.base, paddingTop: spacing.xl, paddingBottom: spacing.sm},
  title: {paddingHorizontal: spacing.base, paddingTop: spacing.xl, paddingBottom: spacing.sm},
  row: {flexDirection: 'row', alignItems: 'center'},
  pad: {margin: spacing.base},
  search: {minHeight: 44, borderWidth: 1, borderRadius: radius.md, marginHorizontal: spacing.base, paddingHorizontal: spacing.md, fontSize: 16},
});
