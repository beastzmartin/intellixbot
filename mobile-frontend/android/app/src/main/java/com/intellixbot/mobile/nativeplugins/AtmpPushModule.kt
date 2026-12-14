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
 * - Checks via reflection whether PROPOSED @react-native-firebase/messaging (FirebaseMessaging)
 *   is linked; fails closed with MISSING_PROPOSED_SDK if absent rather than faking a push token.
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
    // Firebase Cloud Messaging requires PROPOSED @react-native-firebase/messaging + google-services.json.
    val hasFirebaseMessaging = try {
      Class.forName("com.google.firebase.messaging.FirebaseMessaging")
      true
    } catch (_: ClassNotFoundException) {
      false
    }
    if (!hasFirebaseMessaging) {
      promise.reject(
        NativeErrors.MISSING_PROPOSED_SDK,
        "PROPOSED dependency missing: Firebase Messaging SDK (@react-native-firebase/messaging + google-services.json) is required for FCM push tokens on Android. In-app WebSocket notifications remain active.",
      )
      return
    }
    promise.reject(
      NativeErrors.MISSING_PROPOSED_SDK,
      "Use @react-native-firebase/messaging integration when Firebase config is provisioned.",
    )
  }

  @ReactMethod
  fun getInitialNotification(promise: Promise) {
    promise.resolve(null)
  }
}
