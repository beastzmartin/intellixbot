// Configure runtime globals before importing React Native app modules
(globalThis as Record<string, unknown>).__DEV__ = true;
(globalThis as Record<string, unknown>).APP_ENV = 'development';
(globalThis as Record<string, unknown>).API_BASE_URL = window.location.origin;
(globalThis as Record<string, unknown>).WS_BASE_URL = window.location.origin.replace(/^http/, 'ws');

import {AppRegistry} from 'react-native';

import App from '../src/app/App';
import {setThemePreference, THEME_PREFERENCE_STORAGE_KEY} from '../src/design/theme';

const urlTheme = new URLSearchParams(window.location.search).get('theme');

try {
  if (urlTheme === 'light' || urlTheme === 'dark' || urlTheme === 'system') {
    window.localStorage.setItem(THEME_PREFERENCE_STORAGE_KEY, urlTheme);
    setThemePreference(urlTheme);
  } else {
    const saved = window.localStorage.getItem(THEME_PREFERENCE_STORAGE_KEY);
    setThemePreference(saved === 'dark' || saved === 'system' ? saved : 'light');
  }
} catch {
  setThemePreference(
    urlTheme === 'dark' || urlTheme === 'system' ? urlTheme : 'light',
  );
}

AppRegistry.registerComponent('AtmpMobile', () => App);

const rootTag = document.getElementById('root');
if (rootTag != null) {
  AppRegistry.runApplication('AtmpMobile', {rootTag});
}
