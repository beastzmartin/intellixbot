package com.intellixbot.mobile.nativeplugins

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.File

/**
 * React Native bridge for live front-camera attendance selfie capture.
 * Enforces runtime CAMERA permission, hardware front-camera availability, and live-only capture.
 */
class AtmpCameraModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  companion object {
    private const val REQ_SELFIE_CAPTURE = 4201
  }

  private var pendingPromise: Promise? = null

  private val activityListener = object : BaseActivityEventListener() {
    override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
      if (requestCode != REQ_SELFIE_CAPTURE) return
      val promise = pendingPromise ?: return
      pendingPromise = null

      when (resultCode) {
        Activity.RESULT_OK -> {
          val path = data?.getStringExtra(AtmpCameraActivity.EXTRA_FILE_PATH)
          if (path.isNullOrBlank()) {
            promise.reject(NativeErrors.RETRYABLE_ERROR, "Captured selfie file is missing.")
            return
          }
          val file = File(path)
          if (!file.exists() || file.length() <= 0L) {
            promise.reject(NativeErrors.RETRYABLE_ERROR, "Captured selfie image is empty.")
            return
          }
          val map = Arguments.createMap().apply {
            putString("uri", Uri.fromFile(file).toString())
            putString("fileName", file.name)
            putString("mimeType", "image/jpeg")
            putInt("width", data.getIntExtra(AtmpCameraActivity.EXTRA_WIDTH, 640))
            putInt("height", data.getIntExtra(AtmpCameraActivity.EXTRA_HEIGHT, 480))
            putDouble("sizeBytes", file.length().toDouble())
            putString("captureSource", "LIVE_CAMERA")
          }
          promise.resolve(map)
        }
        Activity.RESULT_FIRST_USER -> {
          val code = data?.getStringExtra(AtmpCameraActivity.EXTRA_ERROR_CODE) ?: NativeErrors.RETRYABLE_ERROR
          val msg = data?.getStringExtra(AtmpCameraActivity.EXTRA_ERROR_MESSAGE) ?: "Selfie capture failed."
          promise.reject(code, msg)
        }
        else -> {
          promise.reject(NativeErrors.OPERATION_CANCELED, "Live selfie capture cancelled.")
        }
      }
    }
  }

  init {
    reactContext.addActivityEventListener(activityListener)
  }

  override fun getName(): String = "AtmpCamera"

  @ReactMethod
  fun isFrontCameraSupported(promise: Promise) {
    promise.resolve(
      reactContext.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_FRONT),
    )
  }

  @ReactMethod
  fun checkPermissionStatus(promise: Promise) {
    if (!reactContext.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_FRONT)) {
      promise.resolve("unavailable")
      return
    }
    val hasCam = NativeErrors.hasPermissions(reactContext, arrayOf(Manifest.permission.CAMERA))
    promise.resolve(if (hasCam) "granted" else "not_granted")
  }

  @ReactMethod
  fun captureFrontSelfie(promise: Promise) {
    if (!reactContext.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_FRONT)) {
      promise.reject(NativeErrors.UNSUPPORTED_DEVICE, "Front camera hardware is unavailable on this device.")
      return
    }
    val activity = reactContext.currentActivity
    if (activity == null) {
      promise.reject(NativeErrors.RETRYABLE_ERROR, "App must be active on screen to open camera.")
      return
    }
    if (pendingPromise != null) {
      promise.reject(NativeErrors.RETRYABLE_ERROR, "A camera capture is already in progress.")
      return
    }

    NativeErrors.requestPermissions(reactContext, arrayOf(Manifest.permission.CAMERA)) { granted, permanent ->
      if (!granted) {
        NativeErrors.rejectPermissionDenied(
          promise,
          permanent,
          "Camera permission is required for live selfie verification.",
        )
        return@requestPermissions
      }
      pendingPromise = promise
      try {
        val intent = Intent(activity, AtmpCameraActivity::class.java)
        activity.startActivityForResult(intent, REQ_SELFIE_CAPTURE)
      } catch (t: Throwable) {
        pendingPromise = null
        promise.reject(NativeErrors.RETRYABLE_ERROR, "Unable to launch front camera: ${t.message}", t)
      }
    }
  }

  override fun invalidate() {
    reactContext.removeActivityEventListener(activityListener)
    super.invalidate()
  }
}
