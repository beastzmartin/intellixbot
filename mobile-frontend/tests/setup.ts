/* Jest setup: native modules the unit tests never exercise for real. */
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@react-native-community/netinfo', () => ({
  fetch: jest.fn().mockResolvedValue({isConnected: true}),
  addEventListener: jest.fn(() => () => undefined),
}));
jest.mock('react-native-keychain', () => ({
  setInternetCredentials: jest.fn().mockResolvedValue(true),
  getInternetCredentials: jest.fn().mockResolvedValue(false),
  resetInternetCredentials: jest.fn().mockResolvedValue(true),
  getSecurityLevel: jest.fn().mockResolvedValue(2),
  SECURITY_LEVEL: {ANY: 0, SECURE_SOFTWARE: 1, SECURE_HARDWARE: 2},
  STORAGE_TYPE: {KC: 'KeystoreAESCBC'},
  ACCESSIBLE: {WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'w'},
  ACCESS_CONTROL: {USER_PRESENCE: 'u', BIOMETRY_ANY_OR_DEVICE_PASSCODE: 'b'},
}));
jest.mock('react-native-svg', () => {
  const React = require('react');
  const {View} = require('react-native');
  const createSvgEl = (name: string) => {
    const Comp = ({children, ...props}: {children?: unknown; [key: string]: unknown}) =>
      React.createElement(View, {...props, accessibilityRole: props.accessibilityRole}, children);
    Comp.displayName = name;
    return Comp;
  };
  const Svg = createSvgEl('Svg');
  return {
    __esModule: true,
    default: Svg,
    Svg,
    Circle: createSvgEl('Circle'),
    Ellipse: createSvgEl('Ellipse'),
    G: createSvgEl('G'),
    Line: createSvgEl('Line'),
    Path: createSvgEl('Path'),
    Polygon: createSvgEl('Polygon'),
    Polyline: createSvgEl('Polyline'),
    Rect: createSvgEl('Rect'),
    Defs: createSvgEl('Defs'),
    LinearGradient: createSvgEl('LinearGradient'),
    RadialGradient: createSvgEl('RadialGradient'),
    Stop: createSvgEl('Stop'),
  };
});
jest.mock('react-native-haptic-feedback', () => ({
  __esModule: true,
  HapticFeedbackTypes: {
    selection: 'selection',
    impactLight: 'impactLight',
    impactMedium: 'impactMedium',
    notificationSuccess: 'notificationSuccess',
    notificationWarning: 'notificationWarning',
    notificationError: 'notificationError',
  },
  trigger: jest.fn(),
  default: {trigger: jest.fn()},
}));
jest.mock('@react-native-documents/picker', () => ({
  __esModule: true,
  errorCodes: {OPERATION_CANCELED: 'OPERATION_CANCELED', IN_PROGRESS: 'ASYNC_OP_IN_PROGRESS', UNABLE_TO_OPEN_FILE_TYPE: 'UNABLE_TO_OPEN_FILE_TYPE'},
  isErrorWithCode: (err: unknown) => typeof err === 'object' && err !== null && 'code' in err,
  pick: jest.fn().mockResolvedValue([]),
  types: {allFiles: '*/*', images: 'image/*', pdf: 'application/pdf', csv: 'text/csv'},
}));
jest.mock('@react-native-community/datetimepicker', () => {
  const React = require('react');
  const {View} = require('react-native');
  const MockPicker = (props: Record<string, unknown>) => React.createElement(View, {testID: props.testID ?? 'native-datetimepicker'});
  return {
    __esModule: true,
    default: MockPicker,
    DateTimePickerAndroid: {open: jest.fn(), dismiss: jest.fn().mockResolvedValue(false)},
  };
});
