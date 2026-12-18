package com.intellixbot.mobile.nativeplugins

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

/**
 * Registers all pure-OS Intellix.Bot native modules into React Native on Android.
 */
class AtmpNativePackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> = listOf(
    AtmpAudioRecorderModule(reactContext),
    AtmpAudioPlayerModule(reactContext),
    AtmpSpeechRecognizerModule(reactContext),
    AtmpCameraModule(reactContext),
    AtmpQrScannerModule(reactContext),
    AtmpLocationModule(reactContext),
    AtmpDocumentPickerModule(reactContext),
    AtmpDocumentViewerModule(reactContext),
    AtmpPushModule(reactContext),
    AtmpGoogleIdentityModule(reactContext),
    AtmpScreenPrivacyModule(reactContext),
  )

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}
