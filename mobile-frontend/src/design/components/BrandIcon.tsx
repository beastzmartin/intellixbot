import React from 'react';
import {View} from 'react-native';
import Svg, {Circle, Path, Rect} from 'react-native-svg';

export type BrandIconName = 'google' | 'whatsapp' | 'microsoft' | 'slack';

export const BRAND_ICON_NAMES: ReadonlyArray<BrandIconName> = ['google', 'whatsapp', 'microsoft', 'slack'];

/**
 * Official brand vector SVGs for supported auth providers & workspace
 * integrations (Master Prompt §05). Decorative: hidden from screen readers; the
 * enclosing control supplies the label.
 */
export function BrandIcon({name, size = 18}: {name: BrandIconName; size?: number}): React.JSX.Element {
  const hidden = {importantForAccessibility: 'no-hide-descendants' as const, accessibilityElementsHidden: true};

  if (name === 'google') {
    return (
      <View {...hidden}>
        <Svg width={size} height={size} viewBox="0 0 24 24">
          <Path
            d="M21.8 12.23c0-.71-.06-1.4-.18-2.06H12v3.9h5.49a4.69 4.69 0 0 1-2.03 3.08v2.56h3.29c1.92-1.77 3.05-4.38 3.05-7.48z"
            fill="#4285F4"
          />
          <Path
            d="M12 22c2.75 0 5.06-.91 6.75-2.46l-3.29-2.56c-.91.61-2.08.97-3.46.97-2.66 0-4.91-1.8-5.72-4.21H2.88v2.64A10 10 0 0 0 12 22z"
            fill="#34A853"
          />
          <Path
            d="M6.28 13.74A6 6 0 0 1 5.96 12c0-.61.11-1.2.32-1.74V7.62H2.88A10 10 0 0 0 2 12c0 1.61.39 3.13 1.08 4.38l3.2-2.64z"
            fill="#FBBC05"
          />
          <Path
            d="M12 6.05c1.5 0 2.84.52 3.9 1.53l2.92-2.92C17.05 2.99 14.74 2 12 2A10 10 0 0 0 2.88 7.62l3.4 2.64C7.09 7.85 9.34 6.05 12 6.05z"
            fill="#EA4335"
          />
        </Svg>
      </View>
    );
  }

  if (name === 'whatsapp') {
    return (
      <View {...hidden}>
        <Svg width={size} height={size} viewBox="0 0 24 24">
          <Circle cx={12} cy={12} r={10.5} fill="#25D366" />
          <Path
            d="M16.95 14.37c-.27-.14-1.6-.79-1.85-.88-.25-.09-.43-.14-.61.14-.18.27-.7.88-.86 1.06-.16.18-.32.2-.59.07-.27-.14-1.15-.42-2.19-1.35-.81-.72-1.35-1.61-1.51-1.88-.16-.27-.02-.42.12-.55.12-.12.27-.32.41-.48.14-.16.18-.27.27-.45.09-.18.05-.34-.02-.48-.07-.14-.61-1.48-.84-2.02-.22-.53-.45-.46-.61-.47h-.52c-.18 0-.48.07-.73.34-.25.27-.95.93-.95 2.27 0 1.34.97 2.63 1.11 2.81.14.18 1.91 2.92 4.63 4.09.65.28 1.15.45 1.55.57.65.21 1.24.18 1.71.11.52-.08 1.6-.65 1.82-1.29.23-.63.23-1.18.16-1.29-.07-.11-.25-.18-.52-.32z"
            fill="#FFFFFF"
          />
        </Svg>
      </View>
    );
  }

  if (name === 'microsoft') {
    return (
      <View {...hidden}>
        <Svg width={size} height={size} viewBox="0 0 24 24">
          <Rect x={2} y={2} width={9.5} height={9.5} fill="#F25022" rx={1} />
          <Rect x={12.5} y={2} width={9.5} height={9.5} fill="#7FBA00" rx={1} />
          <Rect x={2} y={12.5} width={9.5} height={9.5} fill="#00A4EF" rx={1} />
          <Rect x={12.5} y={12.5} width={9.5} height={9.5} fill="#FFB900" rx={1} />
        </Svg>
      </View>
    );
  }

  return (
    <View {...hidden}>
      <Svg width={size} height={size} viewBox="0 0 24 24">
        <Rect x={9.5} y={2} width={3.2} height={8} rx={1.6} fill="#36C5F0" />
        <Rect x={2} y={9.5} width={8} height={3.2} rx={1.6} fill="#E01E5A" />
        <Rect x={14} y={9.5} width={8} height={3.2} rx={1.6} fill="#2EB67D" />
        <Rect x={11.3} y={14} width={3.2} height={8} rx={1.6} fill="#ECB22E" />
      </Svg>
    </View>
  );
}
