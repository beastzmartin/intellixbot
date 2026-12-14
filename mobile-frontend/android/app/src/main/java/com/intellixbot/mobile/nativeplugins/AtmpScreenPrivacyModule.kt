package com.intellixbot.mobile.nativeplugins

import android.view.WindowManager
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

/**
 * Controls Android FLAG_SECURE on the current Activity window so sensitive employee/salary screens
 * cannot be screenshotted or previewed in the task switcher when screen privacy is active.
 */
class AtmpScreenPrivacyModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "AtmpScreenPrivacy"

  @ReactMethod
  fun enable(promise: Promise) {
    val activity = reactContext.currentActivity
    if (activity == null) {
      promise.resolve(false)
      return
    }
    activity.runOnUiThread {
      try {
        activity.window?.setFlags(
          WindowManager.LayoutParams.FLAG_SECURE,
          WindowManager.LayoutParams.FLAG_SECURE,
        )
        promise.resolve(true)
      } catch (t: Throwable) {
        promise.reject(NativeErrors.RETRYABLE_ERROR, "Could not enable screen privacy.", t)
      }
    }
  }

  @ReactMethod
  fun disable(promise: Promise) {
    val activity = reactContext.currentActivity
    if (activity == null) {
      promise.resolve(false)
      return
    }
    activity.runOnUiThread {
      try {
        activity.window?.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
        promise.resolve(true)
      } catch (t: Throwable) {
        promise.reject(NativeErrors.RETRYABLE_ERROR, "Could not disable screen privacy.", t)
      }
    }
  }
}
