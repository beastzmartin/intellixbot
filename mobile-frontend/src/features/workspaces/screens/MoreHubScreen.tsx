/**
 * More tab root (DEC-336): every destination that is not one of the four primary
 * tabs, grouped and searchable. Rows come from `buildMoreHub()` (capabilities
 * only); the active module's group comes first. No network call of its own.
 */

import {useNavigation} from '@react-navigation/native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useMemo, useState, useSyncExternalStore} from 'react';
import {StyleSheet, View} from 'react-native';

import {evaluateCapability} from '../../../access/capabilities';
import {organizationAnswers} from '../../../access/organizationAnswers';
import {ListGroup, ListRow} from '../../../design/components/ListRow';
import {ScreenContainer} from '../../../design/components/Screen';
import {ScreenState} from '../../../design/components/ScreenState';
import {SearchField} from '../../../design/components/SearchField';
import {sizes, spacing} from '../../../design/theme';
import {getPersistentStorage} from '../../../infrastructure/offline/storageAdapter';
import type {MoreStackParamList} from '../../../navigation/types';
import {isModuleAvailableForScope, useScope, useShellState, type AppModule} from '../index';
import {buildMoreHub, filterMoreHub, RecentMoreItems, resolveRecentMoreItems, type MoreDestination, type MoreItem} from '../moreHub';

type Props = NativeStackScreenProps<MoreStackParamList, 'MoreHub'>;

const recentMore = new RecentMoreItems(getPersistentStorage());

/** Untyped bridge for a destination already checked against MoreStackParamList by `MoreDestination`. */
type NavigateByName = (screen: string, params?: object) => void;

export function MoreHubScreen({navigation}: Props): React.JSX.Element {
  const scope = useScope();
  const shell = useShellState();
  const rootNavigation = useNavigation();
  const answers = useSyncExternalStore(organizationAnswers.subscribe, organizationAnswers.get);
  const [query, setQuery] = useState('');

  const activeModule: AppModule =
    scope.activeModule != null && isModuleAvailableForScope(scope.activeModule, scope) ? scope.activeModule : 'tasks';
  const received = shell.phase === 'ready' ? shell.snapshot.pendingInvitations.length : 0;

  const groups = useMemo(
    () =>
      buildMoreHub({
        can: id => evaluateCapability(id, scope, answers),
        activeModule,
        isPersonal: scope.isPersonal,
        hasOrganization: scope.organizationId != null,
        receivedInvitations: received,
      }),
    [scope, answers, activeModule, received],
  );
  const visible = useMemo(() => filterMoreHub(groups, query), [groups, query]);

  const [recentKeys, setRecentKeys] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    setRecentKeys([]);
    void recentMore.list(scope.accountId, scope.workspaceId).then(keys => live && setRecentKeys(keys));
    return () => {
      live = false;
    };
  }, [scope.accountId, scope.workspaceId]);
  const recentItems = useMemo(() => (query.trim() === '' ? resolveRecentMoreItems(groups, recentKeys) : []), [groups, recentKeys, query]);

  const open = useCallback(
    (d: MoreDestination, item?: MoreItem): void => {
      if (item != null) {
        void recentMore.add(scope.accountId, scope.workspaceId, item.key).then(setRecentKeys);
      }
      switch (d.kind) {
        case 'more':
          (navigation.navigate as unknown as NavigateByName)(d.screen, d.params);
          return;
        case 'tasks':
          if (d.screen === 'TasksHome') {
            rootNavigation.navigate('Tenant', {screen: 'TasksTab', params: {screen: 'TasksHome', params: d.params}});
          } else {
            rootNavigation.navigate('Tenant', {screen: 'TasksTab', params: {screen: d.screen}});
          }
          return;
        case 'switcher':
          rootNavigation.navigate('WorkspaceSwitcher');
          return;
        case 'account':
          rootNavigation.navigate('TenantAccount', {screen: d.screen});
          return;
      }
    },
    [navigation, rootNavigation, scope.accountId, scope.workspaceId],
  );

  return (
    <ScreenContainer scroll keyboardAvoiding contentContainerStyle={styles.content}>
      <View style={styles.column}>
        <SearchField value={query} onChangeText={setQuery} placeholder="Search tools and settings" accessibilityLabel="Search More" />
        {recentItems.length > 0 && (
          <ListGroup title="Recent">
            {recentItems.map(item => (
              <ListRow
                key={`recent-${item.key}`}
                icon={item.icon}
                title={item.title}
                subtitle={item.subtitle}
                showChevron
                onPress={() => open(item.destination, item)}
                testID={`more-recent-${item.key}`}
              />
            ))}
          </ListGroup>
        )}
        {visible.length === 0 ? (
          <ScreenState kind="empty-search" message={`Nothing in More matches “${query.trim()}”.`} />
        ) : (
          visible.map(group => (
            <ListGroup key={group.id} title={group.title}>
              {group.items.map(item => (
                <ListRow
                  key={item.key}
                  icon={item.icon}
                  title={item.title}
                  subtitle={item.subtitle}
                  meta={item.meta}
                  showChevron
                  onPress={() => open(item.destination, item)}
                  testID={`more-item-${item.key}`}
                />
              ))}
            </ListGroup>
          ))
        )}
      </View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: {paddingHorizontal: spacing.base, paddingTop: spacing.base, paddingBottom: spacing['2xl']},
  column: {width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center', gap: spacing.lg},
});
