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
