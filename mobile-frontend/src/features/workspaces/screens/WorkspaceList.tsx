import React from 'react';
import {SectionList, StyleSheet} from 'react-native';

import type {ContextWorkspace} from '../../../api/responses';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {Text} from '../../../design/components/Text';
import {spacing} from '../../../design/theme';
import {groupWorkspaces, type ContextSnapshot} from '../types';

function unavailableReason(w: ContextWorkspace): string | null {
  if (w.signInRequirements != null && w.signInRequirements.length > 0) {
    return 'Needs a different sign-in method';
  }
  if (w.status === 'SUSPENDED') {
    return 'Suspended';
  }
  if (w.status !== 'ACTIVE') {
    return 'Archived';
  }
  return null;
}

/** Choices grouped by the server's actual Personal / Organization relationship. */
export function WorkspaceList({
  snapshot,
  currentId,
  onSelect,
  ListHeaderComponent,
}: {
  snapshot: ContextSnapshot;
  currentId: string | null;
  onSelect: (workspaceId: string) => void;
  ListHeaderComponent?: React.ReactElement | null;
}): React.JSX.Element {
  const sections = groupWorkspaces(snapshot).map(g => ({key: g.key, title: g.title, data: [...g.workspaces]}));
  return (
    <SectionList
      sections={sections}
      keyExtractor={w => w.id}
      ListHeaderComponent={ListHeaderComponent ?? null}
      stickySectionHeadersEnabled={false}
      renderSectionHeader={({section}) => <SectionHeader title={section.title} />}
      renderItem={({item}) => {
        const reason = unavailableReason(item);
        const current = item.id === currentId;
        return (
          <ListRow
            title={item.name}
            subtitle={reason ?? item.role?.name ?? null}
            meta={item.memberCount != null && !item.isPersonal ? String(item.memberCount) : null}
            trailing={
              current ? (
                <Text variant="labelSm" color="brand">
                  Current
                </Text>
              ) : null
            }
            disabled={reason != null}
            accessibilityState={{disabled: reason != null, selected: current}}
            accessibilityLabel={`${item.name}${current ? ', current workspace' : ''}${reason != null ? `, ${reason}` : ''}`}
            onPress={reason == null ? () => onSelect(item.id) : undefined}
          />
        );
      }}
      contentContainerStyle={styles.content}
    />
  );
}

const styles = StyleSheet.create({content: {paddingBottom: spacing['2xl']}});
