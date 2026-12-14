package com.intellixbot.mobile.nativeplugins

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import android.os.Looper
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

/**
 * Policy-and-disclosure-gated Android Foreground Service for authorized workspace location tracking.
 * Displays an explicit persistent notification whenever background GPS collection is active.
 */
class AtmpLocationService : Service() {
  companion object {
    const val CHANNEL_ID = "atmp_location_tracking"
    const val NOTIF_ID = 7401
    const val ACTION_START = "com.intellixbot.mobile.LOCATION_START"
    const val ACTION_STOP = "com.intellixbot.mobile.LOCATION_STOP"
    const val EXTRA_INTERVAL_MS = "intervalMs"
    const val EXTRA_DISCLOSURE_ACCEPTED = "disclosureAccepted"
    const val EXTRA_POLICY_AUTHORIZED = "policyAuthorized"

    @Volatile
    var onLocationReading: ((latitude: Double, longitude: Double, accuracy: Double, timestamp: Double, isMocked: Boolean) -> Unit)? = null
  }

  private var locationManager: LocationManager? = null
  private var listener: LocationListener? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    createNotificationChannel()
    locationManager = getSystemService(Context.LOCATION_SERVICE) as? LocationManager
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      stopSelfSafely()
      return START_NOT_STICKY
    }

    val disclosureAccepted = intent?.getBooleanExtra(EXTRA_DISCLOSURE_ACCEPTED, false) == true
    val policyAuthorized = intent?.getBooleanExtra(EXTRA_POLICY_AUTHORIZED, false) == true
    val hasFine = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
    val hasBackground = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q ||
      ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED

    if (!disclosureAccepted || !policyAuthorized || !hasFine || !hasBackground) {
      stopSelfSafely()
      return START_NOT_STICKY
    }

    val notif = NotificationCompat.Builder(this, CHANNEL_ID)
      .setContentTitle("Location tracking active")
      .setContentText("Intellix.Bot is recording authorized workspace location updates.")
      .setSmallIcon(android.R.drawable.ic_menu_mylocation)
      .setOngoing(true)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .build()

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
    } else {
      startForeground(NOTIF_ID, notif)
    }

    val intervalMs = (intent?.getLongExtra(EXTRA_INTERVAL_MS, 60_000L) ?: 60_000L).coerceAtLeast(15_000L)
    beginUpdates(intervalMs)
    return START_STICKY
  }

  @SuppressLint("MissingPermission")
  private fun beginUpdates(intervalMs: Long) {
    val lm = locationManager ?: return
    listener?.let { lm.removeUpdates(it) }

    val locListener = object : LocationListener {
      override fun onLocationChanged(location: Location) {
        val mocked = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
          location.isMock
        } else {
          @Suppress("DEPRECATION")
          location.isFromMockProvider
        }
        onLocationReading?.invoke(
          location.latitude,
          location.longitude,
          location.accuracy.toDouble(),
          location.time.toDouble(),
          mocked,
        )
      }

      override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
      override fun onProviderEnabled(provider: String) {}
      override fun onProviderDisabled(provider: String) {}
    }

    listener = locListener
    val provider = if (lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
      LocationManager.GPS_PROVIDER
    } else {
      LocationManager.NETWORK_PROVIDER
    }
    lm.requestLocationUpdates(provider, intervalMs, 15f, locListener, Looper.getMainLooper())
  }

  private fun stopSelfSafely() {
    listener?.let { locationManager?.removeUpdates(it) }
    listener = null
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  override fun onDestroy() {
    listener?.let { locationManager?.removeUpdates(it) }
    listener = null
    super.onDestroy()
  }

  private fun createNotificationChannel() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val ch = NotificationChannel(
        CHANNEL_ID,
        "Workspace Location Tracking",
        NotificationManager.IMPORTANCE_LOW,
      ).apply {
        description = "Shown only while authorized background work location tracking is active."
      }
      val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      nm.createNotificationChannel(ch)
    }
  }
}
