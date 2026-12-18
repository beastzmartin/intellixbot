package com.intellixbot.mobile.nativeplugins

import androidx.core.content.ContextCompat
import androidx.credentials.CredentialManager
import androidx.credentials.CredentialManagerCallback
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetCredentialResponse
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.NoCredentialException
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.android.libraries.identity.googleid.GoogleIdTokenParsingException
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Nonce-bound Google sign-in for Android (Credential Manager + Google ID library).
 *
 * `@react-native-google-signin/google-signin` (free edition, all versions up to 17) does not pass a nonce
 * to Google, so its ID tokens never carry the single-use nonce the backend issues from
 * `POST /auth/google/native/start` and every sign-in is rejected. `GetSignInWithGoogleOption.setNonce`
 * makes Google sign the nonce into the ID token. Only the ID token is returned; nothing is logged.
 */
class AtmpGoogleIdentityModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  private val inFlight = AtomicBoolean(false)

  override fun getName(): String = "AtmpGoogleIdentity"

  @ReactMethod
  fun signInWithNonce(webClientId: String, nonce: String, promise: Promise) {
    val activity = reactContext.currentActivity
    if (activity == null) {
      promise.reject(NativeErrors.RETRYABLE_ERROR, "Google sign-in needs the app in the foreground.")
      return
    }
    if (webClientId.isBlank() || nonce.length < 16 || nonce.length > 512) {
      promise.reject("INVALID_ARGUMENT", "Google sign-in was started without a valid client id or nonce.")
      return
    }
    if (!inFlight.compareAndSet(false, true)) {
      promise.reject(NativeErrors.RETRYABLE_ERROR, "Google sign-in is already open.")
      return
    }

    val option = GetSignInWithGoogleOption.Builder(webClientId).setNonce(nonce).build()
    val request = GetCredentialRequest.Builder().addCredentialOption(option).build()
    val manager = CredentialManager.create(activity)

    try {
      manager.getCredentialAsync(
        activity,
        request,
        null,
        ContextCompat.getMainExecutor(activity),
        object : CredentialManagerCallback<GetCredentialResponse, GetCredentialException> {
          override fun onResult(result: GetCredentialResponse) {
            inFlight.set(false)
            val credential = result.credential
            if (credential !is CustomCredential ||
              credential.type != GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL
            ) {
              promise.reject(NativeErrors.RETRYABLE_ERROR, "Google returned an unexpected credential type.")
              return
            }
            try {
              val google = GoogleIdTokenCredential.createFrom(credential.data)
              val map = Arguments.createMap()
              map.putString("idToken", google.idToken)
              promise.resolve(map)
            } catch (_: GoogleIdTokenParsingException) {
              promise.reject(NativeErrors.RETRYABLE_ERROR, "Google returned an unreadable sign-in token.")
            }
          }

          override fun onError(e: GetCredentialException) {
            inFlight.set(false)
            when (e) {
              is GetCredentialCancellationException -> promise.resolve(null)
              is NoCredentialException ->
                promise.reject(
                  NativeErrors.SERVICE_DISABLED,
                  "No Google account is available on this device. Add one in system settings, or sign in another way.",
                )
              else -> promise.reject(NativeErrors.RETRYABLE_ERROR, "Google sign-in did not complete. Please try again.")
            }
          }
        },
      )
    } catch (_: Exception) {
      inFlight.set(false)
      promise.reject(NativeErrors.UNSUPPORTED_DEVICE, "Google sign-in is not available on this device.")
    }
  }
}
