package com.intellixbot.mobile.nativeplugins

import android.media.AudioAttributes
import android.media.MediaPlayer
import android.net.Uri
import android.os.Handler
import android.os.Looper
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule

/**
 * Pure Android OS authenticated audio playback via MediaPlayer with Bearer header forwarding
 * and real playback progress/completion/error event emission.
 */
class AtmpAudioPlayerModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  private var player: MediaPlayer? = null
  private var activeUrl: String? = null
  private val mainHandler = Handler(Looper.getMainLooper())
  private var progressRunnable: Runnable? = null

  override fun getName(): String = "AtmpAudioPlayer"

  @ReactMethod
  fun addListener(@Suppress("UNUSED_PARAMETER") eventName: String) {
    // Required by RN NativeEventEmitter contract.
  }

  @ReactMethod
  fun removeListeners(@Suppress("UNUSED_PARAMETER") count: Int) {
    // Required by RN NativeEventEmitter contract.
  }

  @ReactMethod
  fun play(url: String, authHeader: String, promise: Promise) {
    mainHandler.post {
      try {
        val parsed = Uri.parse(url)
        val scheme = parsed.scheme?.lowercase()
        if (scheme != "https" && scheme != "http") {
          promise.reject(NativeErrors.UNSUPPORTED_DEVICE, "Unsupported audio stream URL.")
          return@post
        }

        val current = player
        if (current != null && activeUrl == url) {
          current.start()
          startProgressTicker()
          emitState("playing", current.currentPosition / 1000, (current.duration.coerceAtLeast(0)) / 1000, null)
          promise.resolve(null)
          return@post
        }

        releasePlayer()
        val headers = HashMap<String, String>().apply {
          if (authHeader.isNotBlank()) put("Authorization", authHeader)
        }

        val mp = MediaPlayer().apply {
          setAudioAttributes(
            AudioAttributes.Builder()
              .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
              .setUsage(AudioAttributes.USAGE_MEDIA)
              .build(),
          )
          setDataSource(reactContext, parsed, headers)
          setOnPreparedListener { ready ->
            ready.start()
            startProgressTicker()
            emitState("playing", 0, (ready.duration.coerceAtLeast(0)) / 1000, null)
            promise.resolve(null)
          }
          setOnCompletionListener { done ->
            stopProgressTicker()
            done.seekTo(0)
            emitState("idle", 0, (done.duration.coerceAtLeast(0)) / 1000, null)
          }
          setOnErrorListener { _, what, extra ->
            stopProgressTicker()
            releasePlayer()
            emitState("error", 0, 0, "Audio decode or stream error ($what/$extra).")
            true
          }
          prepareAsync()
        }
        player = mp
        activeUrl = url
      } catch (t: Throwable) {
        releasePlayer()
        emitState("error", 0, 0, t.message ?: "Unable to stream audio.")
        promise.reject(NativeErrors.RETRYABLE_ERROR, t.message ?: "Unable to stream audio.", t)
      }
    }
  }

  @ReactMethod
  fun pause(promise: Promise) {
    mainHandler.post {
      try {
        player?.let { mp ->
          if (mp.isPlaying) {
            mp.pause()
          }
          stopProgressTicker()
          emitState("paused", mp.currentPosition / 1000, (mp.duration.coerceAtLeast(0)) / 1000, null)
        }
        promise.resolve(null)
      } catch (t: Throwable) {
        promise.reject(NativeErrors.RETRYABLE_ERROR, "Unable to pause audio.", t)
      }
    }
  }

  @ReactMethod
  fun seekTo(seconds: Double, promise: Promise) {
    mainHandler.post {
      try {
        player?.let { mp ->
          val targetMs = (seconds.coerceAtLeast(0.0) * 1000.0).toInt()
          mp.seekTo(targetMs)
          emitState(
            if (mp.isPlaying) "playing" else "paused",
            mp.currentPosition / 1000,
            (mp.duration.coerceAtLeast(0)) / 1000,
            null,
          )
        }
        promise.resolve(null)
      } catch (t: Throwable) {
        promise.reject(NativeErrors.RETRYABLE_ERROR, "Unable to seek audio.", t)
      }
    }
  }

  @ReactMethod
  fun stop(promise: Promise) {
    mainHandler.post {
      releasePlayer()
      promise.resolve(null)
    }
  }

  private fun startProgressTicker() {
    stopProgressTicker()
    val runnable = object : Runnable {
      override fun run() {
        val mp = player ?: return
        if (mp.isPlaying) {
          emitState("playing", mp.currentPosition / 1000, (mp.duration.coerceAtLeast(0)) / 1000, null)
          mainHandler.postDelayed(this, 500L)
        }
      }
    }
    progressRunnable = runnable
    mainHandler.postDelayed(runnable, 500L)
  }

  private fun stopProgressTicker() {
    progressRunnable?.let { mainHandler.removeCallbacks(it) }
    progressRunnable = null
  }

  private fun releasePlayer() {
    stopProgressTicker()
    activeUrl = null
    try {
      player?.apply {
        reset()
        release()
      }
    } catch (_: Throwable) {
    } finally {
      player = null
    }
  }

  private fun emitState(status: String, positionSeconds: Int, durationSeconds: Int, errorMessage: String?) {
    if (!reactContext.hasActiveReactInstance()) return
    val payload = Arguments.createMap().apply {
      putString("status", status)
      putInt("positionSeconds", positionSeconds)
      putInt("durationSeconds", durationSeconds)
      if (errorMessage != null) putString("errorMessage", errorMessage)
    }
    reactContext
      .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
      .emit("AtmpAudioPlayerEvent", payload)
  }

  override fun invalidate() {
    mainHandler.post { releasePlayer() }
    super.invalidate()
  }
}
