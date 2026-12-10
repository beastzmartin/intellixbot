import {useNavigation} from '@react-navigation/native';
import React, {useEffect, useRef, useSyncExternalStore} from 'react';
import {AccessibilityInfo, findNodeHandle, Pressable, StyleSheet, useWindowDimensions, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {CountBadge} from '../../../design/components/Badge';
import {Icon} from '../../../design/components/Icon';
import {IconButton} from '../../../design/components/IconButton';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, sizes, spacing, useTheme} from '../../../design/theme';
import {openTarget} from '../../../navigation/openTarget';
import {Avatar} from '../../account/Avatar';
import {notificationCenter} from '../../notifications/notificationCenter';
import {consumeHeaderFocus} from '../focus';
import {useScope, useShellState} from '../index';

export function scopeKindLabel(scope: {isPersonal: boolean; organizationName: string | null}): string {
  if (scope.isPersonal) {
    return 'Personal';
  }
  return scope.organizationName ?? 'Workspace';
}

/**
 * Header workspace switcher pill: shows a compact organization/personal badge
 * + active workspace name + chevron-down. Adapts width to keep space for the
 * global Search / Bell / Account utility actions on the right.
 */
export function WorkspaceHeaderTitle(): React.JSX.Element {
  const scope = useScope();
  const navigation = useNavigation();
  const tokens = useTheme();
  const {width} = useWindowDimensions();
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

  const maxPillWidth = Math.max(132, Math.min(248, width - 176));

  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={`${scope.workspaceName}, ${scopeKindLabel(scope)}. Switch workspace`}
      accessibilityHint="Opens the list of workspaces you can use"
      hitSlop={6}
      onPress={() => navigation.navigate('WorkspaceSwitcher')}
      style={({pressed}) => [
        styles.pill,
        {
          maxWidth: maxPillWidth,
          backgroundColor: pressed ? tokens.surfacePressed : tokens.surfaceElevated,
          borderColor: tokens.hairline,
        },
      ]}
    >
      <View style={[styles.kindBadge, {backgroundColor: tokens.brandSubtle}]}>
        <Text variant="caption" color="brand" numberOfLines={1}>
          {scope.isPersonal ? 'Personal' : 'Org'}
        </Text>
      </View>
      <Text variant="labelMd" numberOfLines={1} style={styles.name}>
        {scope.workspaceName}
      </Text>
      <Icon name="chevron-down" color={tokens.textMuted} size={12} />
    </Pressable>
  );
}

/**
 * Global utility cluster on every root tab header: Search, Notification Bell
 * with live unread count, and Account Avatar pill.
 */
export function TenantHeaderActions(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const rootNavigation = useNavigation();
  const state = useShellState();
  const canSearch = useCapability('search.read', scope) === 'allowed';
  const unread = useSyncExternalStore(l => notificationCenter.subscribe(l), notificationCenter.getState);
  const unreadCount = unread.byWorkspace[scope.workspaceId] ?? 0;
  const displayName = state.phase === 'ready' ? state.snapshot.displayName : null;

  return (
    <View style={styles.actionsRow}>
      {canSearch && (
        <IconButton
          icon="search"
          label="Search workspace"
          onPress={() => openTarget({kind: 'search', workspaceId: scope.workspaceId})}
        />
      )}
      <Pressable
        onPress={() => openTarget({kind: 'notifications', workspaceId: scope.workspaceId})}
        accessibilityRole="button"
        accessibilityLabel={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
        style={({pressed}) => [
          styles.bellHit,
          {backgroundColor: pressed ? tokens.surfacePressed : 'transparent'},
        ]}
      >
        <Icon name="bell" color={tokens.textSecondary} size={19} />
        {unreadCount > 0 && (
          <View style={styles.badgePos} pointerEvents="none">
            <CountBadge count={unreadCount} tone="brand" />
          </View>
        )}
      </Pressable>
      <Pressable
        onPress={() => rootNavigation.navigate('TenantAccount')}
        accessibilityRole="button"
        accessibilityLabel="Account and settings"
        style={({pressed}) => [
          styles.avatarHit,
          {
            borderColor: tokens.hairline,
            backgroundColor: pressed ? tokens.surfacePressed : 'transparent',
          },
        ]}
      >
        <Avatar name={displayName} url={null} size={28} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    minHeight: 36,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.xs,
    borderRadius: radius.full,
    borderWidth: hairlineWidth,
  },
  kindBadge: {
    paddingHorizontal: spacing.xs + 2,
    paddingVertical: 1,
    borderRadius: radius.sm,
  },
  name: {flexShrink: 1},
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  bellHit: {
    width: sizes.touch,
    height: sizes.touch,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgePos: {
    position: 'absolute',
    top: 4,
    right: 2,
    transform: [{scale: 0.85}],
  },
  avatarHit: {
    width: sizes.touch,
    height: sizes.touch,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
