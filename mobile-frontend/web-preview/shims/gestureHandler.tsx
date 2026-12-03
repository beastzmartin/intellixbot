import React from 'react';
import {View, type ViewProps} from 'react-native';

export function GestureHandlerRootView({children, style, ...rest}: ViewProps): React.JSX.Element {
  return (
    <View style={style} {...rest}>
      {children}
    </View>
  );
}
