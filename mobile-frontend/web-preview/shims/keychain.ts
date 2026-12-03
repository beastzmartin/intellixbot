const PREFIX = '@atmp_web_keychain/';

export const SECURITY_LEVEL = {
  ANY: 0,
  SECURE_SOFTWARE: 1,
  SECURE_HARDWARE: 2,
} as const;

export const STORAGE_TYPE = {
  KC: 'KeystoreAESCBC',
} as const;

export const ACCESSIBLE = {
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'AccessibleWhenUnlockedThisDeviceOnly',
} as const;

export const ACCESS_CONTROL = {
  USER_PRESENCE: 'UserPresence',
  BIOMETRY_ANY_OR_DEVICE_PASSCODE: 'BiometryAnyOrDevicePasscode',
} as const;

export async function getSecurityLevel(): Promise<number> {
  return SECURITY_LEVEL.SECURE_HARDWARE;
}

export async function setInternetCredentials(
  server: string,
  username: string,
  password: string,
): Promise<{service: string; storage: string}> {
  window.localStorage.setItem(`${PREFIX}${server}`, JSON.stringify({username, password}));
  return {service: server, storage: STORAGE_TYPE.KC};
}

export async function getInternetCredentials(
  server: string,
): Promise<{username: string; password: string; service: string} | false> {
  const raw = window.localStorage.getItem(`${PREFIX}${server}`);
  if (raw == null) {
    return false;
  }
  try {
    const parsed = JSON.parse(raw) as {username: string; password: string};
    return {username: parsed.username, password: parsed.password, service: server};
  } catch {
    return false;
  }
}

export async function hasInternetCredentials(server: string): Promise<boolean> {
  return window.localStorage.getItem(`${PREFIX}${server}`) !== null;
}

export async function resetInternetCredentials(server: string): Promise<boolean> {
  window.localStorage.removeItem(`${PREFIX}${server}`);
  return true;
}
