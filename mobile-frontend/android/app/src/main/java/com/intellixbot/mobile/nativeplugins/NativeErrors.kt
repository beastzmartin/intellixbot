package com.intellixbot.mobile.nativeplugins

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.modules.core.PermissionAwareActivity
import com.facebook.react.modules.core.PermissionListener
import java.util.concurrent.atomic.AtomicInteger

/**
 * Standardized native failure codes and runtime permission helper for Intellix.Bot Android modules.
 *
 * Codes map deterministically to the JS capability classification layer:
 * - PERMISSION_DENIED / PERMISSION_DENIED_PERMANENT -> permission-denied
 * - SERVICE_DISABLED -> disabled-service
 * - UNSUPPORTED_DEVICE / MISSING_PROPOSED_SDK -> unsupported-device
 * - CONSENT_REQUIRED -> consent-required
 * - OPERATION_CANCELED -> cancelled
 * - RETRYABLE_ERROR -> retry
 */
object NativeErrors {
  const val PERMISSION_DENIED = "PERMISSION_DENIED"
  const val PERMISSION_DENIED_PERMANENT = "PERMISSION_DENIED_PERMANENT"
  const val SERVICE_DISABLED = "SERVICE_DISABLED"
  const val UNSUPPORTED_DEVICE = "UNSUPPORTED_DEVICE"
  const val MISSING_PROPOSED_SDK = "MISSING_PROPOSED_SDK"
  const val CONSENT_REQUIRED = "CONSENT_REQUIRED"
  const val OPERATION_CANCELED = "OPERATION_CANCELED"
  const val RETRYABLE_ERROR = "RETRYABLE_ERROR"

  private val requestCodeSeq = AtomicInteger(4100)

  fun hasPermissions(context: ReactApplicationContext, permissions: Array<String>): Boolean {
    return permissions.all { perm ->
      ContextCompat.checkSelfPermission(context, perm) == PackageManager.PERMISSION_GRANTED
    }
  }

  fun isPermanentlyDenied(activity: Activity?, permissions: Array<String>): Boolean {
    if (activity == null) return false
    return permissions.any { perm ->
      ContextCompat.checkSelfPermission(activity, perm) != PackageManager.PERMISSION_GRANTED &&
        !ActivityCompat.shouldShowRequestPermissionRationale(activity, perm)
    }
  }

  fun requestPermissions(
    context: ReactApplicationContext,
    permissions: Array<String>,
    onResult: (granted: Boolean, permanentlyDenied: Boolean) -> Unit,
  ) {
    if (hasPermissions(context, permissions)) {
      onResult(true, false)
      return
    }
    val activity = context.currentActivity
    if (activity !is PermissionAwareActivity) {
      onResult(false, false)
      return
    }
    val reqCode = requestCodeSeq.incrementAndGet()
    activity.requestPermissions(
      permissions,
      reqCode,
      PermissionListener { code, _, grantResults ->
        if (code != reqCode) return@PermissionListener false
        val allGranted = grantResults.isNotEmpty() && grantResults.all { it == PackageManager.PERMISSION_GRANTED }
        val permanent = !allGranted && isPermanentlyDenied(activity, permissions)
        onResult(allGranted, permanent)
        true
      },
    )
  }

  fun openAppSettings(context: ReactApplicationContext): Boolean {
    return try {
      val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
        data = Uri.fromParts("package", context.packageName, null)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      context.startActivity(intent)
      true
    } catch (_: Throwable) {
      false
    }
  }

  fun rejectPermissionDenied(promise: Promise, permanent: Boolean, detail: String) {
    promise.reject(
      if (permanent) PERMISSION_DENIED_PERMANENT else PERMISSION_DENIED,
      detail,
    )
  }
}
