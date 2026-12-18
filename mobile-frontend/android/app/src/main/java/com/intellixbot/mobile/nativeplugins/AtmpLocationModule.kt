package com.intellixbot.mobile.nativeplugins

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Native Android foreground GPS + authorized disclosure-gated background location tracking bridge.
 *
 * Security & privacy invariants:
 * - Foreground single fix honors maximumAgeMs == 0 (never trusts stale cached fixes).
 * - Reports OS mock-location flags (`isMock` / `isFromMockProvider`).
 * - Background tracking rejects unless BOTH `disclosureAccepted === true` and
 *   `trackingAuthorized === true`, and `ACCESS_FINE_LOCATION` + `ACCESS_BACKGROUND_LOCATION`
 *   are granted.
 */
class AtmpLocationModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  private val mainHandler = Handler(Looper.getMainLooper())
  private var receiverRegistered = false

  private fun emitBackgroundReading(
    latitude: Double,
    longitude: Double,
    accuracy: Double,
    timestamp: Double,
    isMocked: Boolean,
  ) {
    if (!reactContext.hasActiveReactInstance()) return
    val map = Arguments.createMap().apply {
      putDouble("latitude", latitude)
      putDouble("longitude", longitude)
      putDouble("accuracy", accuracy)
      putDouble("timestamp", timestamp)
      putBoolean("isMocked", isMocked)
    }
    reactContext
      .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
      .emit("AtmpLocationUpdate", map)
  }

  override fun getName(): String = "AtmpLocation"

  @ReactMethod
  fun addListener(@Suppress("UNUSED_PARAMETER") eventName: String) {
  }

  @ReactMethod
  fun removeListeners(@Suppress("UNUSED_PARAMETER") count: Int) {
  }

  @ReactMethod
  fun checkPermissionStatus(promise: Promise) {
    val lm = reactContext.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
    if (lm != null && !isLocationEnabled(lm)) {
      promise.resolve("services_off")
      return
    }
    val fine = NativeErrors.hasPermissions(reactContext, arrayOf(Manifest.permission.ACCESS_FINE_LOCATION))
    if (fine) {
      promise.resolve("granted")
      return
    }
    val coarse = NativeErrors.hasPermissions(reactContext, arrayOf(Manifest.permission.ACCESS_COARSE_LOCATION))
    promise.resolve(if (coarse) "approximate" else "not_granted")
  }

  @ReactMethod
  fun requestPermission(promise: Promise) {
    val lm = reactContext.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
    if (lm != null && !isLocationEnabled(lm)) {
      promise.resolve("services_off")
      return
    }
    NativeErrors.requestPermissions(
      reactContext,
      arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION),
    ) { granted, _ ->
      if (granted) {
        promise.resolve("granted")
      } else {
        val coarseOnly = NativeErrors.hasPermissions(reactContext, arrayOf(Manifest.permission.ACCESS_COARSE_LOCATION))
        promise.resolve(if (coarseOnly) "approximate" else "denied")
      }
    }
  }

  @ReactMethod
  fun requestBackgroundPermission(promise: Promise) {
    if (!NativeErrors.hasPermissions(reactContext, arrayOf(Manifest.permission.ACCESS_FINE_LOCATION))) {
      promise.resolve("denied")
      return
    }
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      promise.resolve("granted")
      return
    }
    NativeErrors.requestPermissions(reactContext, arrayOf(Manifest.permission.ACCESS_BACKGROUND_LOCATION)) { granted, _ ->
      promise.resolve(if (granted) "granted" else "denied")
    }
  }

  @ReactMethod
  fun openSettings(promise: Promise) {
    promise.resolve(NativeErrors.openAppSettings(reactContext))
  }

  @SuppressLint("MissingPermission")
  @ReactMethod
  fun getCurrentPosition(options: ReadableMap?, promise: Promise) {
    val lm = reactContext.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
    if (lm == null) {
      promise.reject(NativeErrors.UNSUPPORTED_DEVICE, "Location service unavailable.")
      return
    }
    if (!isLocationEnabled(lm)) {
      promise.reject(NativeErrors.SERVICE_DISABLED, "Location services are disabled.")
      return
    }
    val hasFine = NativeErrors.hasPermissions(reactContext, arrayOf(Manifest.permission.ACCESS_FINE_LOCATION))
    val hasCoarse = NativeErrors.hasPermissions(reactContext, arrayOf(Manifest.permission.ACCESS_COARSE_LOCATION))
    if (!hasFine && !hasCoarse) {
      val perm = NativeErrors.isPermanentlyDenied(
        reactContext.currentActivity,
        arrayOf(Manifest.permission.ACCESS_FINE_LOCATION),
      )
      NativeErrors.rejectPermissionDenied(promise, perm, "Location permission denied.")
      return
    }

    val timeoutMs = (if (options?.hasKey("timeoutMs") == true) options.getInt("timeoutMs") else 10_000)
      .toLong()
      .coerceIn(1_500L, 30_000L)
    val maximumAgeMs = if (options?.hasKey("maximumAgeMs") == true) options.getInt("maximumAgeMs").toLong() else 0L
    val provider = chooseProvider(lm, hasFine)
    if (provider == null) {
      promise.reject(NativeErrors.SERVICE_DISABLED, "No location provider enabled.")
      return
    }

    val settled = AtomicBoolean(false)
    val cancelSignal = CancellationSignal()

    val resolveLoc = { loc: Location ->
      val ageMs = (System.currentTimeMillis() - loc.time).coerceAtLeast(0L)
      if (maximumAgeMs == 0L && ageMs > 15_000L) {
        if (settled.compareAndSet(false, true)) {
          promise.reject(NativeErrors.RETRYABLE_ERROR, "Only stale cached location available; fresh GPS fix timed out.")
        }
      } else if (settled.compareAndSet(false, true)) {
        val mocked = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
          loc.isMock
        } else {
          @Suppress("DEPRECATION")
          loc.isFromMockProvider
        }
        val payload = Arguments.createMap().apply {
          putDouble("latitude", loc.latitude)
          putDouble("longitude", loc.longitude)
          putDouble("accuracy", loc.accuracy.toDouble())
          putDouble("timestamp", loc.time.toDouble())
          putBoolean("isMocked", mocked)
          putBoolean("isApproximate", !hasFine)
        }
        promise.resolve(payload)
      }
    }

    mainHandler.postDelayed({
      if (settled.compareAndSet(false, true)) {
        cancelSignal.cancel()
        promise.reject(NativeErrors.RETRYABLE_ERROR, "Timed out waiting for a fresh GPS fix.")
      }
    }, timeoutMs)

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      lm.getCurrentLocation(provider, cancelSignal, reactContext.mainExecutor) { loc ->
        if (loc != null) {
          resolveLoc(loc)
        } else if (settled.compareAndSet(false, true)) {
          promise.reject(NativeErrors.RETRYABLE_ERROR, "Unable to obtain a current GPS reading.")
        }
      }
      return
    }

    mainHandler.post {
      @Suppress("DEPRECATION")
      lm.requestSingleUpdate(
        provider,
        object : LocationListener {
          override fun onLocationChanged(location: Location) {
            resolveLoc(location)
          }

          override fun onStatusChanged(p: String?, status: Int, extras: Bundle?) {}
          override fun onProviderEnabled(p: String) {}
          override fun onProviderDisabled(p: String) {
            if (settled.compareAndSet(false, true)) {
              promise.reject(NativeErrors.SERVICE_DISABLED, "Location provider disabled.")
            }
          }
        },
        Looper.getMainLooper(),
      )
    }
  }

  @ReactMethod
  fun startBackgroundTracking(options: ReadableMap?, promise: Promise) {
    val disclosureAccepted = options?.hasKey("disclosureAccepted") == true && options.getBoolean("disclosureAccepted")
    val policyAuthorized = options?.hasKey("trackingAuthorized") == true && options.getBoolean("trackingAuthorized")
    if (!disclosureAccepted || !policyAuthorized) {
      promise.reject(
        NativeErrors.CONSENT_REQUIRED,
        "Background location tracking requires accepted workspace disclosure and active tracking policy.",
      )
      return
    }
    val hasFine = NativeErrors.hasPermissions(reactContext, arrayOf(Manifest.permission.ACCESS_FINE_LOCATION))
    val hasBackground = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q ||
      NativeErrors.hasPermissions(reactContext, arrayOf(Manifest.permission.ACCESS_BACKGROUND_LOCATION))
    if (!hasFine || !hasBackground) {
      NativeErrors.rejectPermissionDenied(
        promise,
        false,
        "Background ('Allow all the time') location permission is required when enabled by workspace policy.",
      )
      return
    }
    val intervalMs = (if (options?.hasKey("intervalSeconds") == true) options.getInt("intervalSeconds") else 60)
      .toLong() * 1000L

    ensureReceiverRegistered()
    val intent = Intent(reactContext, AtmpLocationService::class.java).apply {
      action = AtmpLocationService.ACTION_START
      putExtra(AtmpLocationService.EXTRA_DISCLOSURE_ACCEPTED, true)
      putExtra(AtmpLocationService.EXTRA_POLICY_AUTHORIZED, true)
      putExtra(AtmpLocationService.EXTRA_INTERVAL_MS, intervalMs)
    }
    ContextCompat.startForegroundService(reactContext, intent)
    promise.resolve(true)
  }

  @ReactMethod
  fun stopBackgroundTracking(promise: Promise) {
    try {
      val intent = Intent(reactContext, AtmpLocationService::class.java)
      reactContext.stopService(intent)
    } catch (_: Exception) {
      // Service already stopped
    }
    promise.resolve(true)
  }

  private fun isLocationEnabled(lm: LocationManager): Boolean {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      lm.isLocationEnabled
    } else {
      lm.isProviderEnabled(LocationManager.GPS_PROVIDER) || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)
    }
  }

  private fun chooseProvider(lm: LocationManager, hasFine: Boolean): String? {
    if (hasFine && lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) return LocationManager.GPS_PROVIDER
    if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) return LocationManager.NETWORK_PROVIDER
    return null
  }

  private fun ensureReceiverRegistered() {
    if (!receiverRegistered) {
      AtmpLocationService.onLocationReading = { lat, lng, acc, ts, mocked ->
        emitBackgroundReading(lat, lng, acc, ts, mocked)
      }
      receiverRegistered = true
    }
  }

  override fun invalidate() {
    if (receiverRegistered) {
      AtmpLocationService.onLocationReading = null
      receiverRegistered = false
    }
    super.invalidate()
  }
}
