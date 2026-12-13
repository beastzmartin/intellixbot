import React from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import {SafeAreaView, type Edge} from 'react-native-safe-area-context';

import {sizes, spacing, useTheme} from '../theme';

import {useToastClearance} from './Toast';

export interface ScreenProps {
  children: React.ReactNode;
  /** Default false so list screens (`FlatList`/`SectionList`) never nest scrolling containers. */
  scroll?: boolean | undefined;
  /** Horizontal 16pt padding around body content (set false for full-bleed lists/sections). */
  padded?: boolean | undefined;
  edges?: ReadonlyArray<Edge> | undefined;
  keyboardAvoiding?: boolean | undefined;
  refreshing?: boolean | undefined;
  onRefresh?: (() => void) | undefined;
  maxWidth?: number | undefined;
  style?: StyleProp<ViewStyle> | undefined;
  contentContainerStyle?: StyleProp<ViewStyle> | undefined;
  footer?: React.ReactNode | undefined;
  testID?: string | undefined;
}

/**
 * Canonical Graphite page container (`#FFFFFF` light / `#111214` dark): handles
 * safe-area insets, toast clearance, optional scroll + pull-to-refresh, and
 * readable tablet max-width centering (`sizes.maxContent`).
 */
export function ScreenContainer({
  children,
  scroll = false,
  padded = false,
  edges = ['left', 'right'],
  keyboardAvoiding = false,
  refreshing = false,
  onRefresh,
  maxWidth = sizes.maxContent,
  style,
  contentContainerStyle,
  footer,
  testID,
}: ScreenProps): React.JSX.Element {
  const tokens = useTheme();
  const toastClearance = useToastClearance();
  const bottomPad = spacing.xl + toastClearance;

  const inner = scroll ? (
    <ScrollView
      style={styles.flex}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        onRefresh != null ? (
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={tokens.brandPrimary}
            colors={[tokens.brandPrimary]}
          />
        ) : undefined
      }
      contentContainerStyle={[
        styles.scrollContent,
        padded && styles.padded,
        maxWidth > 0 && {maxWidth, width: '100%', alignSelf: 'center'},
        {paddingBottom: bottomPad},
        contentContainerStyle,
      ]}
    >
      {children}
    </ScrollView>
  ) : (
    <View
      style={[
        styles.flex,
        padded && styles.padded,
        maxWidth > 0 && {maxWidth, width: '100%', alignSelf: 'center'},
        contentContainerStyle,
      ]}
    >
      {children}
    </View>
  );

  const wrapped = keyboardAvoiding ? (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      {inner}
      {footer}
    </KeyboardAvoidingView>
  ) : (
    <>
      {inner}
      {footer}
    </>
  );

  return (
    <SafeAreaView testID={testID} edges={[...edges]} style={[styles.flex, {backgroundColor: tokens.canvas}, style]}>
      {wrapped}
    </SafeAreaView>
  );
}

export {ScreenContainer as Screen};

const styles = StyleSheet.create({
  flex: {flex: 1},
  padded: {paddingHorizontal: spacing.base},
  scrollContent: {flexGrow: 1},
});
