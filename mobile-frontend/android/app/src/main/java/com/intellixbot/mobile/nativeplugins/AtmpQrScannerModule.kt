package com.intellixbot.mobile.nativeplugins

import android.Manifest
import android.content.pm.PackageManager
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.util.concurrent.atomic.AtomicBoolean

/**
 * QR code scanner bridge for Android attendance kiosks.
 *
 * Strictly verifies CAMERA runtime permission and camera hardware, then inspects whether
 * the PROPOSED ML Kit Barcode Scanner SDK (`com.google.mlkit.vision.barcode.BarcodeScanning`)
 * is linked in the native APK build. Fails closed rather than launching arbitrary external scanner apps
 * or silently bypassing QR verification.
 */
class AtmpQrScannerModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  private val scanInProgress = AtomicBoolean(false)

  override fun getName(): String = "AtmpQrScanner"

  private fun hasProposedMlKitSdk(): Boolean {
    return try {
      Class.forName("com.google.mlkit.vision.barcode.BarcodeScanning")
      true
    } catch (_: ClassNotFoundException) {
      false
    }
  }

  @ReactMethod
  fun getCapabilityStatus(promise: Promise) {
    val hasHardware = reactContext.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)
    val hasPermission = NativeErrors.hasPermissions(reactContext, arrayOf(Manifest.permission.CAMERA))
    val hasMlKit = hasProposedMlKitSdk()
    val permStatus = when {
      !hasHardware -> "unavailable"
      hasPermission -> "granted"
      else -> "not_granted"
    }
    val map = Arguments.createMap().apply {
      putBoolean("supported", hasHardware && hasMlKit)
      putBoolean("hasCameraHardware", hasHardware)
      putBoolean("hasCameraPermission", hasPermission)
      putString("permissionStatus", permStatus)
      putBoolean("hasProposedScannerSdk", hasMlKit)
      putString("sdkDependency", "com.google.mlkit:barcode-scanning + androidx.camera:camera-camera2")
      putString("engine", "PROPOSED_MLKIT")
    }
    promise.resolve(map)
  }

  @ReactMethod
  fun scanQrCode(promise: Promise) {
    if (!reactContext.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
      promise.reject(NativeErrors.UNSUPPORTED_DEVICE, "Camera hardware is unavailable to scan kiosk QR codes.")
      return
    }
    if (!scanInProgress.compareAndSet(false, true)) {
      promise.reject(NativeErrors.RETRYABLE_ERROR, "QR scan is already in progress.")
      return
    }
    try {
      NativeErrors.requestPermissions(reactContext, arrayOf(Manifest.permission.CAMERA)) { granted, permanent ->
        try {
          if (!granted) {
            NativeErrors.rejectPermissionDenied(
              promise,
              permanent,
              "Camera permission is required to scan office QR codes.",
            )
            return@requestPermissions
          }

          if (!hasProposedMlKitSdk()) {
            promise.reject(
              NativeErrors.MISSING_PROPOSED_SDK,
              "PROPOSED native dependency missing: com.google.mlkit:barcode-scanning + androidx.camera:camera-camera2 are required for embedded Android QR scanning. Paste the signed kiosk QR token manually.",
            )
            return@requestPermissions
          }
          promise.reject(
            NativeErrors.UNSUPPORTED_DEVICE,
            "Native ML Kit QR view integration required.",
          )
        } finally {
          scanInProgress.set(false)
        }
      }
    } catch (t: Throwable) {
      scanInProgress.set(false)
      promise.reject(NativeErrors.RETRYABLE_ERROR, "Unable to open QR scanner: ${t.message}", t)
    }
  }
}
