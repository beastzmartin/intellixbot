package com.intellixbot.mobile.nativeplugins

import android.Manifest
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.util.Locale

/**
 * Live audio transcription using Android's OS SpeechRecognizer on the main Looper.
 * Fails closed when speech recognition service is unavailable on the device or mic permission is denied.
 */
class AtmpSpeechRecognizerModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  private var recognizer: SpeechRecognizer? = null
  private val mainHandler = Handler(Looper.getMainLooper())

  override fun getName(): String = "AtmpSpeechRecognizer"

  @ReactMethod
  fun addListener(@Suppress("UNUSED_PARAMETER") eventName: String) {
  }

  @ReactMethod
  fun removeListeners(@Suppress("UNUSED_PARAMETER") count: Int) {
  }

  @ReactMethod
  fun isAvailable(promise: Promise) {
    mainHandler.post {
      promise.resolve(SpeechRecognizer.isRecognitionAvailable(reactContext))
    }
  }

  @ReactMethod
  fun startListening(languageTag: String?, promise: Promise) {
    NativeErrors.requestPermissions(reactContext, arrayOf(Manifest.permission.RECORD_AUDIO)) { granted, permanent ->
      if (!granted) {
        NativeErrors.rejectPermissionDenied(
          promise,
          permanent,
          "Microphone permission is required for live voice transcription.",
        )
        return@requestPermissions
      }

      mainHandler.post {
        if (!SpeechRecognizer.isRecognitionAvailable(reactContext)) {
          promise.reject(
            NativeErrors.UNSUPPORTED_DEVICE,
            "On-device speech recognition service is not installed or enabled on this device.",
          )
          return@post
        }

        destroyRecognizer()
        try {
          val sr = SpeechRecognizer.createSpeechRecognizer(reactContext)
          sr.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) {
              emitEvent("ready", null, null, null)
            }

            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}

            override fun onEndOfSpeech() {
              emitEvent("end", null, null, null)
            }

            override fun onError(error: Int) {
              val (code, msg) = mapSpeechError(error)
              emitEvent("error", null, code, msg)
            }

            override fun onResults(results: Bundle?) {
              val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim() ?: ""
              emitEvent("final", text, null, null)
            }

            override fun onPartialResults(partialResults: Bundle?) {
              val text = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim() ?: ""
              if (text.isNotEmpty()) {
                emitEvent("partial", text, null, null)
              }
            }

            override fun onEvent(eventType: Int, params: Bundle?) {}
          })

          val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            val resolvedLang = if (!languageTag.isNullOrBlank() && languageTag != "auto") languageTag else Locale.getDefault().toLanguageTag()
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, resolvedLang)
          }

          recognizer = sr
          sr.startListening(intent)
          promise.resolve(null)
        } catch (t: Throwable) {
          destroyRecognizer()
          promise.reject(
            NativeErrors.RETRYABLE_ERROR,
            "Could not start live speech recognition: ${t.message ?: "service error"}",
            t,
          )
        }
      }
    }
  }

  @ReactMethod
  fun stopListening(promise: Promise) {
    mainHandler.post {
      try {
        recognizer?.stopListening()
      } catch (_: Throwable) {
      }
      promise.resolve(null)
    }
  }

  @ReactMethod
  fun cancelListening(promise: Promise) {
    mainHandler.post {
      destroyRecognizer()
      promise.resolve(null)
    }
  }

  private fun destroyRecognizer() {
    try {
      recognizer?.cancel()
      recognizer?.destroy()
    } catch (_: Throwable) {
    } finally {
      recognizer = null
    }
  }

  private fun mapSpeechError(error: Int): Pair<String, String> = when (error) {
    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS ->
      NativeErrors.PERMISSION_DENIED to "Microphone permission denied for live transcription."
    SpeechRecognizer.ERROR_AUDIO ->
      NativeErrors.RETRYABLE_ERROR to "Audio capture error during speech recognition."
    SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT ->
      NativeErrors.RETRYABLE_ERROR to "Network speech service unavailable. Check connection or record & upload instead."
    SpeechRecognizer.ERROR_NO_MATCH ->
      NativeErrors.RETRYABLE_ERROR to "No speech recognized. Speak clearly and try again."
    SpeechRecognizer.ERROR_RECOGNIZER_BUSY ->
      NativeErrors.RETRYABLE_ERROR to "Speech recognizer is busy. Wait a moment and retry."
    SpeechRecognizer.ERROR_CLIENT, SpeechRecognizer.ERROR_SERVER ->
      NativeErrors.SERVICE_DISABLED to "Speech recognition service unavailable on device."
    else ->
      NativeErrors.RETRYABLE_ERROR to "Speech recognition failed (code $error)."
  }

  private fun emitEvent(type: String, text: String?, code: String?, message: String?) {
    if (!reactContext.hasActiveReactInstance()) return
    val map = Arguments.createMap().apply {
      putString("type", type)
      if (text != null) putString("text", text)
      if (code != null) putString("code", code)
      if (message != null) putString("message", message)
    }
    reactContext
      .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
      .emit("AtmpSpeechEvent", map)
  }

  override fun invalidate() {
    mainHandler.post { destroyRecognizer() }
    super.invalidate()
  }
}
