/**
 * Dynamic Expo config on top of app.json.
 *
 * Firebase Cloud Messaging (push) is switched on only when the per-environment Firebase files exist:
 *   firebase/google-services.json       (Android, Firebase console → Android app com.intellixbot.mobile)
 *   firebase/GoogleService-Info.plist   (iOS, Firebase console → iOS app com.intellixbot.mobile)
 * They are git-ignored. Without them the React Native Firebase config plugins are left out (they refuse
 * to run without the files) and the app reports push as "not available in this build".
 */
const fs = require('node:fs');
const path = require('node:path');

const FIREBASE_PLUGINS = ['@react-native-firebase/app', '@react-native-firebase/messaging'];

module.exports = ({config}) => {
  const androidFile = path.join(__dirname, 'firebase', 'google-services.json');
  const iosFile = path.join(__dirname, 'firebase', 'GoogleService-Info.plist');
  const hasAndroid = fs.existsSync(androidFile);
  const hasIos = fs.existsSync(iosFile);

  const next = {...config, plugins: [...(config.plugins ?? [])]};
  if (hasAndroid) {
    next.android = {...config.android, googleServicesFile: './firebase/google-services.json'};
  }
  if (hasIos) {
    next.ios = {...config.ios, googleServicesFile: './firebase/GoogleService-Info.plist'};
  }
  if (hasAndroid || hasIos) {
    for (const plugin of FIREBASE_PLUGINS) {
      if (!next.plugins.includes(plugin)) {
        next.plugins.push(plugin);
      }
    }
  }
  return next;
};
