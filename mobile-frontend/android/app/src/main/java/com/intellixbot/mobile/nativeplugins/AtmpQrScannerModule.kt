package com.intellixbot.mobile.nativeplugins

import android.Manifest
import android.content.pm.PackageManager
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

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

  override fun getName(): String = "AtmpQrScanner"

  @ReactMethod
  fun scanQrCode(promise: Promise) {
    if (!reactContext.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
      promise.reject(NativeErrors.UNSUPPORTED_DEVICE, "Camera hardware is unavailable to scan kiosk QR codes.")
      return
    }
    NativeErrors.requestPermissions(reactContext, arrayOf(Manifest.permission.CAMERA)) { granted, permanent ->
      if (!granted) {
        NativeErrors.rejectPermissionDenied(
          promise,
          permanent,
          "Camera permission is required to scan office QR codes.",
        )
        return@requestPermissions
      }

      val hasMlKit = try {
        Class.forName("com.google.mlkit.vision.barcode.BarcodeScanning")
        true
      } catch (_: ClassNotFoundException) {
        false
      }
      if (!hasMlKit) {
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
    }
  }
}
