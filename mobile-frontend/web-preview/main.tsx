// Configure runtime globals before importing React Native app modules
(globalThis as Record<string, unknown>).__DEV__ = true;
(globalThis as Record<string, unknown>).APP_ENV = 'development';
(globalThis as Record<string, unknown>).API_BASE_URL = window.location.origin;
(globalThis as Record<string, unknown>).WS_BASE_URL = window.location.origin.replace(/^http/, 'ws');

import {AppRegistry} from 'react-native';

import App from '../src/app/App';

AppRegistry.registerComponent('AtmpMobile', () => App);

const rootTag = document.getElementById('root');
if (rootTag != null) {
  AppRegistry.runApplication('AtmpMobile', {rootTag});
}
