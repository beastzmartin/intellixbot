import React from 'react';
import {Text as RNText, type TextProps as RNTextProps, StyleSheet} from 'react-native';

import {useTheme} from '../theme';
import {typographyScale} from '../typography';

export type TextVariant = keyof typeof typographyScale;
export type TextColor =
  | 'primary'
  | 'secondary'
  | 'tertiary'
  | 'muted'
  | 'disabled'
  | 'brand'
  | 'danger'
  | 'success'
  | 'warning'
  | 'inverse'
  | 'onBrand';

interface TextProps extends RNTextProps {
  variant?: TextVariant;
  color?: TextColor;
  children: React.ReactNode;
}

export function Text({
  variant = 'bodyMd',
  color = 'primary',
  style,
  children,
  ...rest
}: TextProps): React.JSX.Element {
  const theme = useTheme();

  const colorValue = (() => {
    switch (color) {
      case 'primary':
        return theme.textPrimary;
      case 'secondary':
        return theme.textSecondary;
      case 'tertiary':
        return theme.textTertiary;
      case 'muted':
        return theme.textMuted;
      case 'disabled':
        return theme.textDisabled;
      case 'brand':
        return theme.brandPrimary;
      case 'danger':
        return theme.semanticDanger;
      case 'success':
        return theme.semanticSuccess;
      case 'warning':
        return theme.semanticWarning;
      case 'inverse':
        return theme.textInverse;
      case 'onBrand':
        return theme.textOnBrand;
    }
  })();

  return (
    <RNText
      allowFontScaling
      style={[typographyScale[variant], styles.base, {color: colorValue}, style]}
      {...rest}
    >
      {children}
    </RNText>
  );
}

const styles = StyleSheet.create({
  base: {
    includeFontPadding: false,
  },
});
