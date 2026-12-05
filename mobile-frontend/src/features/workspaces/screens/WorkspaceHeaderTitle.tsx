import {useNavigation} from '@react-navigation/native';
import React, {useEffect, useRef} from 'react';
import {AccessibilityInfo, findNodeHandle, Pressable, StyleSheet, View} from 'react-native';

import {Icon} from '../../../design/components/Icon';
import {Text} from '../../../design/components/Text';
import {spacing, useTheme} from '../../../design/theme';
import {consumeHeaderFocus} from '../focus';
import {useScope} from '../index';

export function scopeKindLabel(scope: {isPersonal: boolean; organizationName: string | null}): string {
  if (scope.isPersonal) {
    return 'Personal';
  }
  return scope.organizationName ?? 'Workspace';
}

/** Header switcher: always shows the confirmed workspace and opens the native sheet. */
export function WorkspaceHeaderTitle(): React.JSX.Element {
  const scope = useScope();
  const navigation = useNavigation();
  const tokens = useTheme();
  const ref = useRef<View>(null);

  useEffect(() => {
    if (!consumeHeaderFocus()) {
      return;
    }
    const t = setTimeout(() => {
      const node = ref.current != null ? findNodeHandle(ref.current) : null;
      if (node != null) {
        AccessibilityInfo.setAccessibilityFocus(node);
      }
    }, 350);
    return () => clearTimeout(t);
  }, []);

  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={`${scope.workspaceName}, ${scopeKindLabel(scope)}. Switch workspace`}
      accessibilityHint="Opens the list of workspaces you can use"
      hitSlop={8}
      onPress={() => navigation.navigate('WorkspaceSwitcher')}
      style={({pressed}) => [styles.wrap, {opacity: pressed ? 0.6 : 1}]}
      // The visible title is short; the slop keeps the whole header area tappable.
    >
      <Text variant="caption" color="secondary" numberOfLines={1}>
        {scopeKindLabel(scope)}
      </Text>
      <View style={styles.row}>
        <Text variant="headingSm" numberOfLines={1} style={styles.name}>
          {scope.workspaceName}
        </Text>
        <Icon name="chevron-down" color={tokens.textMuted} size={12} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: {maxWidth: 260, paddingVertical: spacing.xs},
  row: {flexDirection: 'row', alignItems: 'center', gap: 6},
  name: {flexShrink: 1},
});
