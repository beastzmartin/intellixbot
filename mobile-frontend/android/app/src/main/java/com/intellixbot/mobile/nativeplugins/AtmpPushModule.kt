package com.intellixbot.mobile.nativeplugins

import android.Manifest
import android.os.Build
import androidx.core.app.NotificationManagerCompat
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

/**
 * Push notification bridge for Android:
 * - Handles real Android 13+ POST_NOTIFICATIONS permission state and runtime prompts.
 * - Token registration is owned by @react-native-firebase/messaging (see firebaseBootstrap.ts);
 *   this module fails closed with MISSING_PROPOSED_SDK rather than faking a push token.
 */
class AtmpPushModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "AtmpPush"

  @ReactMethod
  fun addListener(@Suppress("UNUSED_PARAMETER") eventName: String) {
  }

  @ReactMethod
  fun removeListeners(@Suppress("UNUSED_PARAMETER") count: Int) {
  }

  @ReactMethod
  fun permissionStatus(promise: Promise) {
    val enabled = NotificationManagerCompat.from(reactContext).areNotificationsEnabled()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      val granted = NativeErrors.hasPermissions(reactContext, arrayOf(Manifest.permission.POST_NOTIFICATIONS))
      when {
        granted && enabled -> promise.resolve("granted")
        !granted && NativeErrors.isPermanentlyDenied(reactContext.currentActivity, arrayOf(Manifest.permission.POST_NOTIFICATIONS)) ->
          promise.resolve("blocked")
        else -> promise.resolve("not-determined")
      }
      return
    }
    promise.resolve(if (enabled) "granted" else "blocked")
  }

  @ReactMethod
  fun requestPermission(promise: Promise) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      NativeErrors.requestPermissions(reactContext, arrayOf(Manifest.permission.POST_NOTIFICATIONS)) { granted, permanent ->
        when {
          granted -> promise.resolve("granted")
          permanent -> promise.resolve("blocked")
          else -> promise.resolve("denied")
        }
      }
      return
    }
    val enabled = NotificationManagerCompat.from(reactContext).areNotificationsEnabled()
    promise.resolve(if (enabled) "granted" else "blocked")
  }

  @ReactMethod
  fun getToken(promise: Promise) {
    // FCM tokens come from @react-native-firebase/messaging (firebaseBootstrap.ts) when the build
    // contains google-services.json. This fallback module never invents a token.
    promise.reject(
      NativeErrors.MISSING_PROPOSED_SDK,
      "Push needs Firebase configuration (google-services.json) in this build. In-app notifications keep working.",
    )
  }

  @ReactMethod
  fun getInitialNotification(promise: Promise) {
    promise.resolve(null)
  }
}
