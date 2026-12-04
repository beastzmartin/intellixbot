import React from 'react';
import {View, type ViewProps} from 'react-native';

export function GestureHandlerRootView({children, style, ...rest}: ViewProps): React.JSX.Element {
  return (
    <View style={style} {...rest}>
      {children}
    </View>
  );
}

/**
 * Repo unit 13: swipe actions are native-only. In the browser preview the row
 * renders as-is; every swipe action also has a visible button on the row.
 */
export function Swipeable({children}: {children?: React.ReactNode; renderLeftActions?: unknown; renderRightActions?: unknown}): React.JSX.Element {
  return <>{children}</>;
}
