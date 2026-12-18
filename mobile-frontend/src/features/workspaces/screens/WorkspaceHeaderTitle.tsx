import {useNavigation} from '@react-navigation/native';
import React, {useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {AccessibilityInfo, findNodeHandle, Pressable, ScrollView, StyleSheet, useWindowDimensions, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {useCapability} from '../../../access/usePermission';
import {Avatar} from '../../../design/components/Avatar';
import {CountBadge} from '../../../design/components/Badge';
import {Icon, type IconName} from '../../../design/components/Icon';
import {IconButton} from '../../../design/components/IconButton';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, sizes, spacing, useTheme} from '../../../design/theme';
import {triggerHaptic} from '../../../infrastructure/haptics/hapticsAdapter';
import {openTarget} from '../../../navigation/openTarget';
import {notificationCenter} from '../../notifications/notificationCenter';
import {consumeHeaderFocus} from '../focus';
import {isModuleAvailableForScope, useScope, useShellState, workspaceContext, type AppModule, type ConfirmedScope} from '../index';

import {QuickCreateSheet, useQuickCreateActions} from './QuickCreateSheet';

export function scopeKindLabel(scope: {isPersonal: boolean; organizationName: string | null}): string {
  if (scope.isPersonal) {
    return 'Personal';
  }
  return scope.organizationName ?? 'Workspace';
}

export interface ModuleOption {
  readonly key: AppModule;
  readonly label: string;
  readonly icon: IconName;
}

export function resolveAvailableModules(scope: ConfirmedScope): ModuleOption[] {
  const mods: ModuleOption[] = [{key: 'tasks', label: 'Tasks', icon: 'check-circle'}];
  if (isModuleAvailableForScope('attendance', scope)) {
    mods.push({key: 'attendance', label: 'Attendance', icon: 'clock'});
  }
  if (isModuleAvailableForScope('hrms', scope)) {
    mods.push({key: 'hrms', label: 'HRMS', icon: 'briefcase'});
  }
  return mods;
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
  const pillSurface = tokens.surface === tokens.surfaceSecondary ? tokens.surfaceElevated : tokens.surfaceSecondary;
  const monogram = (scope.workspaceName.trim()[0] ?? (scope.isPersonal ? 'P' : 'W')).toUpperCase();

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
          backgroundColor: pressed ? tokens.surfacePressed : pillSurface,
        },
      ]}
    >
      <View style={[styles.kindBadge, {backgroundColor: tokens.surfaceInverse}]}>
        <Text variant="caption" style={{color: tokens.textInverse}} numberOfLines={1}>
          {monogram}
        </Text>
      </View>
      <Text variant="labelMd" numberOfLines={1} style={styles.name}>
        {scope.workspaceName}
      </Text>
      <Icon name="chevron-down" color={tokens.textMuted} size={14} />
    </Pressable>
  );
}

/**
 * Global utility cluster on every root tab header: Create (only when this person may create
 * something here), Search, Notification Bell with live unread count, and Account Avatar pill.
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
  const canCreateAnything = useQuickCreateActions().length > 0;
  const [createOpen, setCreateOpen] = useState(false);

  return (
    <View style={styles.actionsRow}>
      {canCreateAnything && (
        <IconButton icon="plus" label="Create" onPress={() => setCreateOpen(true)} />
      )}
      {canCreateAnything && <QuickCreateSheet visible={createOpen} onClose={() => setCreateOpen(false)} />}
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
        <Icon name="bell" color={tokens.textSecondary} size={20} />
        {unreadCount > 0 && (
          <View style={styles.badgePos} pointerEvents="none">
            <CountBadge count={unreadCount} tone="danger" />
          </View>
        )}
      </Pressable>
      <Pressable
        onPress={() => rootNavigation.navigate('TenantAccount')}
        accessibilityRole="button"
        accessibilityLabel="Account and settings"
        style={({pressed}) => [
          styles.avatarHit,
          {backgroundColor: pressed ? tokens.surfacePressed : 'transparent'},
        ]}
      >
        <Avatar name={displayName} url={null} size={28} />
      </Pressable>
    </View>
  );
}

/**
 * Top-bar Module Switcher mounted directly below the Workspace switcher pill.
 * Strictly gated across all 4 authorization layers (PERSONAL, GUEST/CLIENT,
 * enabledModules + memberModuleAccess, and server navigation / RBAC grants).
 */
export function WorkspaceModuleBar({onModuleSelect}: {onModuleSelect?: (module: AppModule) => void} = {}): React.JSX.Element | null {
  const scope = useScope();
  const tokens = useTheme();
  const rootNavigation = useNavigation();

  const modules = useMemo(() => resolveAvailableModules(scope), [scope]);
  if (modules.length <= 1) {
    return null;
  }

  const activeModule: AppModule = modules.some(m => m.key === scope.activeModule) ? (scope.activeModule ?? 'tasks') : 'tasks';

  const selectModule = (mod: AppModule): void => {
    triggerHaptic('selection');
    workspaceContext.setActiveModule(mod);
    if (onModuleSelect != null) {
      onModuleSelect(mod);
      return;
    }
    try {
      rootNavigation.navigate('Tenant', {
        screen: 'WorkspaceTab',
        params: {screen: 'WorkspaceHome'},
      });
    } catch {
      // Standalone header preview or test harness without full Tenant stack
    }
  };

  const trackSurface = tokens.surface === tokens.surfaceSecondary ? tokens.surfaceElevated : tokens.surfaceSecondary;
  return (
    <View style={styles.moduleRowWrap}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={[styles.moduleBar, {backgroundColor: trackSurface}]}
        accessibilityRole="tablist"
        accessibilityLabel="Workspace modules"
      >
        {modules.map(mod => {
          const selected = activeModule === mod.key;
          return (
            <Pressable
              key={mod.key}
              onPress={() => selectModule(mod.key)}
              hitSlop={4}
              accessibilityRole="tab"
              accessibilityState={{selected}}
              accessibilityLabel={`${mod.label} module`}
              style={({pressed}) => [
                styles.modulePill,
                selected
                  ? {backgroundColor: tokens.surfaceInverse}
                  : pressed
                    ? {backgroundColor: tokens.surfacePressed}
                    : null,
              ]}
            >
              <Icon
                name={mod.icon}
                size={15}
                color={selected ? tokens.textInverse : tokens.textSecondary}
              />
              <Text
                variant="labelSm"
                style={{color: selected ? tokens.textInverse : tokens.textSecondary}}
              >
                {mod.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

/**
 * Global two-row root Top Bar (`MOBILE_NAVIGATION_STANDARDS.md` + user directive):
 *  Row 1: Workspace Switcher pill (left) + Search / Notifications / Account (right)
 *  Row 2 (below Workspace): Permission-gated Module Switcher (`Tasks` / `Attendance` / `HRMS`)
 */
export function TenantRootTopBar(): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        styles.topBar,
        {
          paddingTop: insets.top,
          backgroundColor: tokens.canvas,
          borderBottomColor: tokens.hairline,
        },
      ]}
    >
      <View style={styles.topRow}>
        <WorkspaceHeaderTitle />
        <TenantHeaderActions />
      </View>
      <WorkspaceModuleBar />
    </View>
  );
}

const styles = StyleSheet.create({
  topBar: {
    borderBottomWidth: hairlineWidth,
  },
  topRow: {
    minHeight: 52,
    paddingHorizontal: spacing.base,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  moduleRowWrap: {
    paddingHorizontal: spacing.base,
    paddingBottom: spacing.sm,
    alignItems: 'flex-start',
  },
  moduleBar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.md,
    padding: 3,
    gap: 2,
  },
  modulePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    minHeight: 32,
    borderRadius: radius.md - 2,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 36,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radius.md,
  },
  kindBadge: {
    width: 22,
    height: 22,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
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
