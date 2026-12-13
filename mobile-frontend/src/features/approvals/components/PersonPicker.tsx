/** Searchable list of workspace people with real avatars; the server still validates the choice. */

import React, {useEffect, useState} from 'react';
import {ActivityIndicator, Pressable, StyleSheet, View} from 'react-native';

import {Icon} from '../../../design/components/Icon';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {radius, sizes, spacing, useTheme} from '../../../design/theme';
import {Avatar} from '../../account/Avatar';
import {loadPeoplePage} from '../../directory/api';
import type {ConfirmedScope} from '../../workspaces/types';

export interface PickedPerson {
  id: string;
  name: string;
}

export function PersonPicker({scope, label, selected, onSelect, excludeSelf}: {scope: ConfirmedScope; label: string; selected: PickedPerson | null; onSelect: (p: PickedPerson | null) => void; excludeSelf?: boolean}): React.JSX.Element {
  const tokens = useTheme();
  const [query, setQuery] = useState('');
  const [people, setPeople] = useState<Array<PickedPerson & {avatarUrl: string | null; detail: string | null}> | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void loadPeoplePage(scope, query, 0, controller.signal).then(res => {
        if (res == null || controller.signal.aborted) {
          return;
        }
        if (!res.ok) {
          setError(res.isNetworkError ? 'You are offline.' : (res.problem.detail ?? 'People could not be loaded.'));
          setPeople([]);
          return;
        }
        setError(null);
        setPeople(
          res.data.items
            .filter(m => m.kind === 'MEMBER' && m.userId != null && !(excludeSelf === true && m.userId === scope.accountId))
            .map(m => ({id: m.userId as string, name: m.name, avatarUrl: m.avatarUrl ?? null, detail: m.designation ?? null})),
        );
      });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [scope, query, excludeSelf]);

  const rows = (people ?? []).slice(0, 8);
  return (
    <View style={styles.wrap}>
      <TextField label={label} tone="canvas" value={query} onChangeText={setQuery} placeholder="Search by name" autoCorrect={false} />
      {selected != null && (
        <Text variant="bodySm" color="brand">
          Selected: {selected.name}
        </Text>
      )}
      {people == null && <ActivityIndicator color={tokens.brandPrimary} />}
      {error != null && (
        <Text variant="bodySm" color="danger">
          {error}
        </Text>
      )}
      {people != null && error == null && rows.length === 0 && (
        <Text variant="bodySm" color="secondary">
          No matching members.
        </Text>
      )}
      {rows.map(p => {
        const on = selected?.id === p.id;
        return (
          <Pressable
            key={p.id}
            onPress={() => onSelect(on ? null : {id: p.id, name: p.name})}
            accessibilityRole="radio"
            accessibilityState={{checked: on}}
            accessibilityLabel={p.name}
            style={({pressed}) => [styles.row, {backgroundColor: pressed ? tokens.surfacePressed : on ? tokens.surfaceSecondary : 'transparent'}]}
          >
            <Avatar name={p.name} url={p.avatarUrl} size={28} />
            <View style={styles.flex}>
              <Text variant="bodyMd">{p.name}</Text>
              {p.detail != null && (
                <Text variant="bodySm" color="secondary">
                  {p.detail}
                </Text>
              )}
            </View>
            {on && <Icon name="check" color={tokens.brandPrimary} />}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  wrap: {gap: spacing.xs},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: sizes.control.md, paddingHorizontal: spacing.sm, borderRadius: radius.md},
});
