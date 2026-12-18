/**
 * Universal Quick Create sheet (Mobile Part 2, B7). Opened from the Create button in the root header.
 * Lists only the create actions this person may use in this workspace (`buildQuickCreateActions`) and
 * opens the existing form for each one. Closing the sheet changes nothing.
 */

import {useNavigation} from '@react-navigation/native';
import React, {useMemo, useSyncExternalStore} from 'react';
import {ScrollView, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {evaluateCapability} from '../../../access/capabilities';
import {organizationAnswers} from '../../../access/organizationAnswers';
import {IconButton} from '../../../design/components/IconButton';
import {ListGroup, ListRow} from '../../../design/components/ListRow';
import {Modal} from '../../../design/components/Modal';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, spacing, useTheme} from '../../../design/theme';
import {useScope} from '../index';
import {buildQuickCreateActions, type QuickCreateDestination} from '../quickCreate';

/** Untyped bridge for destinations already checked against the param lists by `QuickCreateDestination`. */
type NavigateTo = (name: string, params?: object) => void;

export function useQuickCreateActions(): ReturnType<typeof buildQuickCreateActions> {
  const scope = useScope();
  const answers = useSyncExternalStore(organizationAnswers.subscribe, organizationAnswers.get);
  return useMemo(() => buildQuickCreateActions(id => evaluateCapability(id, scope, answers)), [scope, answers]);
}

export function QuickCreateSheet({visible, onClose}: {visible: boolean; onClose: () => void}): React.JSX.Element | null {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const rootNavigation = useNavigation();
  const actions = useQuickCreateActions();
  const navigate = rootNavigation.navigate as unknown as NavigateTo;

  const open = (d: QuickCreateDestination): void => {
    onClose();
    switch (d.kind) {
      case 'tasks':
        navigate('Tenant', {screen: 'TasksTab', params: {screen: d.screen, params: d.params}});
        return;
      case 'projects':
        navigate('Tenant', {screen: 'ProjectsTab', params: {screen: d.screen, params: d.params}});
        return;
      case 'more':
        navigate('Tenant', {screen: 'MoreTab', params: {screen: d.screen, params: d.params, initial: false}});
        return;
      case 'switcher':
        navigate('WorkspaceSwitcher');
        return;
      case 'account':
        navigate('TenantAccount', {screen: d.screen});
        return;
    }
  };

  if (!visible) {
    return null;
  }
  return (
    <Modal visible presentationStyle="pageSheet" animationType="slide" onRequestClose={onClose}>
      <View style={[styles.root, {backgroundColor: tokens.canvas, paddingBottom: insets.bottom}]}>
        <View style={[styles.header, {borderBottomColor: tokens.hairline}]}>
          <Text variant="headingMd" accessibilityRole="header" style={styles.flex}>
            Create
          </Text>
          <IconButton icon="close" label="Close" onPress={onClose} />
        </View>
        <ScrollView contentContainerStyle={styles.content}>
          {actions.length === 0 ? (
            <Text variant="bodyMd" color="secondary">
              You cannot create anything in this workspace with your current access.
            </Text>
          ) : (
            <ListGroup>
              {actions.map(a => (
                <ListRow
                  key={a.key}
                  icon={a.icon}
                  title={a.title}
                  subtitle={a.subtitle}
                  showChevron
                  onPress={() => open(a.destination)}
                  testID={`quick-create-${a.key}`}
                />
              ))}
            </ListGroup>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1},
  flex: {flex: 1},
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.md,
    borderBottomWidth: hairlineWidth,
  },
  content: {padding: spacing.base, gap: spacing.md},
});
