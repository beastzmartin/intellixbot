import {
  CheckCheck,
  CheckSquare,
  Clock,
  Contact,
  Ellipsis,
  FolderKanban,
  LayoutGrid,
  Lightbulb,
  User,
  type LucideProps,
} from 'lucide-react-native';
import React from 'react';
import {View} from 'react-native';

/**
 * Vector SVG tab bar glyphs backed by `lucide-react-native` + `react-native-svg`
 * (DEC-226). Decorative: hidden from screen readers; the tab label speaks.
 */
export type GlyphName =
  | 'workspace'
  | 'directory'
  | 'tasks'
  | 'approvals'
  | 'ideas'
  | 'account'
  | 'attendance'
  | 'hub'
  | 'projects'
  | 'more';

const GLYPH_ICONS: Record<GlyphName, React.ComponentType<LucideProps>> = {
  workspace: LayoutGrid,
  hub: LayoutGrid,
  directory: Contact,
  tasks: CheckSquare,
  approvals: CheckCheck,
  ideas: Lightbulb,
  account: User,
  attendance: Clock,
  projects: FolderKanban,
  more: Ellipsis,
};

export function Glyph({name, color, size = 22}: {name: GlyphName; color: string; size?: number}): React.JSX.Element {
  const Component = GLYPH_ICONS[name];
  return (
    <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <Component color={color} size={size} strokeWidth={1.75} />
    </View>
  );
}
