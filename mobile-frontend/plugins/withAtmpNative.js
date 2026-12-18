const fs = require('node:fs');
const path = require('node:path');

const IOS_USAGE_DESCRIPTIONS = {
  NSCameraUsageDescription:
    'Capture a live selfie or scan office QR codes for attendance, and scan item, location and document codes in Inventory when you tap Scan.',
  NSMicrophoneUsageDescription:
    'Record voice notes for AI task creation, ideas, and task comments when you tap Record.',
  NSSpeechRecognitionUsageDescription:
    'Transcribe spoken audio live into task drafts, ideas, and comments when enabled by you.',
  NSLocationWhenInUseUsageDescription:
    'Verify your location when checking in, completing location-aware tasks, or logging field visits.',
  NSFaceIDUsageDescription:
    'Unlock IntellixBot with Face ID when you turn on app lock in Preferences.',
  NSLocationAlwaysAndWhenInUseUsageDescription:
    'Record authorized workspace location updates only after you accept tracking disclosure and during scheduled work windows.',
};

const ANDROID_PERMISSIONS = [
  'android.permission.CAMERA',
  'android.permission.RECORD_AUDIO',
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.ACCESS_BACKGROUND_LOCATION',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_LOCATION',
  'android.permission.POST_NOTIFICATIONS',
];

function loadConfigPlugins() {
  for (const id of ['@expo/config-plugins', 'expo/config-plugins']) {
    try {
      return require(id);
    } catch {
      // Try next resolution path.
    }
  }
  return null;
}

function applyAtmpIosInfoPlist(infoPlist) {
  const next = { ...infoPlist };
  for (const [k, v] of Object.entries(IOS_USAGE_DESCRIPTIONS)) {
    if (!next[k]) next[k] = v;
  }

  const bgModes = new Set(Array.isArray(next.UIBackgroundModes) ? next.UIBackgroundModes : []);
  bgModes.add('location');
  bgModes.add('remote-notification');
  next.UIBackgroundModes = Array.from(bgModes);

  const urlTypes = Array.isArray(next.CFBundleURLTypes) ? [...next.CFBundleURLTypes] : [];
  const hasAtmpScheme = urlTypes.some(
    (entry) => Array.isArray(entry?.CFBundleURLSchemes) && entry.CFBundleURLSchemes.includes('atmp'),
  );
  if (!hasAtmpScheme) {
    urlTypes.push({
      CFBundleTypeRole: 'Editor',
      CFBundleURLSchemes: ['atmp', 'com.intellixbot.mobile'],
    });
  }
  next.CFBundleURLTypes = urlTypes;

  return next;
}

function applyAtmpIosEntitlements(entitlements) {
  const next = { ...entitlements };
  const domains = new Set(
    Array.isArray(next['com.apple.developer.associated-domains'])
      ? next['com.apple.developer.associated-domains']
      : [],
  );
  domains.add('applinks:app.atmp.io');
  next['com.apple.developer.associated-domains'] = Array.from(domains);
  if (!next['aps-environment']) {
    next['aps-environment'] = 'production';
  }
  return next;
}

const APNS_MARKER = 'AtmpApnsTokenReceived';

function applyAtmpIosAppDelegate(contents, language) {
  if (typeof contents !== 'string' || contents.includes(APNS_MARKER)) {
    return contents;
  }
  const isSwift = language === 'swift';
  if (isSwift) {
    const snippet = [
      '  override func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {',
      `    NotificationCenter.default.post(name: Notification.Name("${APNS_MARKER}"), object: deviceToken)`,
      '    super.application(application, didRegisterForRemoteNotificationsWithDeviceToken: deviceToken)',
      '  }',
    ].join('\n');
    const lastBrace = contents.lastIndexOf('}');
    if (lastBrace === -1) return contents;
    return `${contents.slice(0, lastBrace)}\n${snippet}\n${contents.slice(lastBrace)}`;
  }

  const objcPost = `  [[NSNotificationCenter defaultCenter] postNotificationName:@"${APNS_MARKER}" object:deviceToken];`;
  if (contents.includes('didRegisterForRemoteNotificationsWithDeviceToken')) {
    return contents.replace(
      /(didRegisterForRemoteNotificationsWithDeviceToken:\(NSData\s*\*\)deviceToken\s*\{)/,
      `$1\n${objcPost}`,
    );
  }
  const objcMethod = [
    '- (void)application:(UIApplication *)application didRegisterForRemoteNotificationsWithDeviceToken:(NSData *)deviceToken {',
    objcPost,
    '  [super application:application didRegisterForRemoteNotificationsWithDeviceToken:deviceToken];',
    '}',
  ].join('\n');
  const endIdx = contents.lastIndexOf('@end');
  if (endIdx === -1) return contents;
  return `${contents.slice(0, endIdx)}\n${objcMethod}\n\n${contents.slice(endIdx)}`;
}

function withAtmpNative(config) {
  const cp = loadConfigPlugins();
  if (!cp) {
    throw new Error(
      'Expo config-plugins is required when running prebuild (install via `npx expo prebuild` / EAS).',
    );
  }
  const {
    withInfoPlist,
    withEntitlementsPlist,
    withAppDelegate,
    withAndroidManifest,
    withXcodeProject,
    withPodfileProperties,
    IOSConfig,
  } = cp;

  config = withInfoPlist(config, (cfg) => {
    cfg.modResults = applyAtmpIosInfoPlist(cfg.modResults || {});
    return cfg;
  });

  config = withEntitlementsPlist(config, (cfg) => {
    cfg.modResults = applyAtmpIosEntitlements(cfg.modResults || {});
    return cfg;
  });

  if (typeof withAppDelegate === 'function') {
    config = withAppDelegate(config, (cfg) => {
      cfg.modResults.contents = applyAtmpIosAppDelegate(
        cfg.modResults.contents,
        cfg.modResults.language,
      );
      return cfg;
    });
  }

  config = withXcodeProject(config, (cfg) => {
    const platformProjectRoot = cfg.modRequest.platformProjectRoot;
    const projectName = cfg.modRequest.projectName || 'IntellixBot';
    // Sources live in ios/AtmpNative and are referenced in place (paths relative to ios/), so the
    // project never holds a second, drifting copy. NOTE: `expo prebuild --clean` deletes ios/, including
    // these sources; restore them from git before running it.
    const srcDir = path.join(platformProjectRoot, 'AtmpNative');

    if (fs.existsSync(srcDir)) {
      const files = fs
        .readdirSync(srcDir)
        .filter((f) => f.endsWith('.swift') || f.endsWith('.m') || f.endsWith('.h'))
        .sort();

      for (const file of files) {
        const relPath = path.join('AtmpNative', file);
        if (cfg.modResults.hasFile(relPath)) {
          continue;
        }
        if (IOSConfig?.XcodeUtils?.addBuildSourceFileToGroup) {
          cfg.modResults = IOSConfig.XcodeUtils.addBuildSourceFileToGroup({
            filepath: relPath,
            groupName: projectName,
            project: cfg.modResults,
          });
        }
      }
    }
    return cfg;
  });

  // @react-native-firebase (push) needs static frameworks on iOS.
  if (typeof withPodfileProperties === 'function') {
    config = withPodfileProperties(config, (cfg) => {
      cfg.modResults['ios.useFrameworks'] = 'static';
      return cfg;
    });
  }

  config = withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults;
    const perms = Array.isArray(manifest.manifest['uses-permission'])
      ? [...manifest.manifest['uses-permission']]
      : [];
    for (const perm of ANDROID_PERMISSIONS) {
      if (!perms.some((p) => p?.$?.['android:name'] === perm)) {
        perms.push({ $: { 'android:name': perm } });
      }
    }
    manifest.manifest['uses-permission'] = perms;
    return cfg;
  });

  return config;
}

module.exports = withAtmpNative;
module.exports.applyAtmpIosInfoPlist = applyAtmpIosInfoPlist;
module.exports.applyAtmpIosEntitlements = applyAtmpIosEntitlements;
module.exports.applyAtmpIosAppDelegate = applyAtmpIosAppDelegate;
module.exports.IOS_USAGE_DESCRIPTIONS = IOS_USAGE_DESCRIPTIONS;
module.exports.ANDROID_PERMISSIONS = ANDROID_PERMISSIONS;
