package com.intellixbot.mobile.nativeplugins

import android.Manifest
import android.media.MediaMetadataRetriever
import android.media.MediaRecorder
import android.net.Uri
import android.os.Build
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.File
import java.util.UUID

/**
 * Pure Android OS audio capture backed by MediaRecorder (AAC/MPEG-4 in internal cache).
 * Fail-closed when RECORD_AUDIO permission is denied or hardware initialization fails.
 */
class AtmpAudioRecorderModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  private var recorder: MediaRecorder? = null
  private var outputFile: File? = null
  private var state: String = "idle"
  private var startedAtMs: Long = 0L
  private var accumulatedActiveMs: Long = 0L

  override fun getName(): String = "AtmpAudioRecorder"

  @ReactMethod
  fun getState(promise: Promise) {
    promise.resolve(state)
  }

  @ReactMethod
  fun hasPermission(promise: Promise) {
    promise.resolve(NativeErrors.hasPermissions(reactContext, arrayOf(Manifest.permission.RECORD_AUDIO)))
  }

  @ReactMethod
  fun startRecording(promise: Promise) {
    NativeErrors.requestPermissions(reactContext, arrayOf(Manifest.permission.RECORD_AUDIO)) { granted, permanent ->
      if (!granted) {
        NativeErrors.rejectPermissionDenied(
          promise,
          permanent,
          "Microphone permission is required to record audio notes.",
        )
        return@requestPermissions
      }
      synchronized(this) {
        cleanupRecorderLocked(deleteFile = true)
        try {
          val dir = File(reactContext.cacheDir, "atmp-audio").apply { mkdirs() }
          val file = File(dir, "voice-${UUID.randomUUID()}.m4a")
          val mr = createMediaRecorder().apply {
            setAudioSource(MediaRecorder.AudioSource.MIC)
            setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            setAudioEncodingBitRate(64_000)
            setAudioSamplingRate(16_000)
            setOutputFile(file.absolutePath)
            prepare()
            start()
          }
          recorder = mr
          outputFile = file
          state = "recording"
          startedAtMs = System.currentTimeMillis()
          accumulatedActiveMs = 0L
          promise.resolve(null)
        } catch (t: Throwable) {
          cleanupRecorderLocked(deleteFile = true)
          promise.reject(
            NativeErrors.RETRYABLE_ERROR,
            "Unable to start microphone recording: ${t.message ?: "device busy"}",
            t,
          )
        }
      }
    }
  }

  @ReactMethod
  fun pauseRecording(promise: Promise) {
    synchronized(this) {
      val mr = recorder
      if (mr == null || state != "recording") {
        promise.resolve(null)
        return
      }
      try {
        mr.pause()
        accumulatedActiveMs += (System.currentTimeMillis() - startedAtMs).coerceAtLeast(0L)
        state = "paused"
        promise.resolve(null)
      } catch (t: Throwable) {
        promise.reject(NativeErrors.RETRYABLE_ERROR, "Unable to pause recording: ${t.message}", t)
      }
    }
  }

  @ReactMethod
  fun resumeRecording(promise: Promise) {
    synchronized(this) {
      val mr = recorder
      if (mr == null || state != "paused") {
        promise.resolve(null)
        return
      }
      try {
        mr.resume()
        startedAtMs = System.currentTimeMillis()
        state = "recording"
        promise.resolve(null)
      } catch (t: Throwable) {
        promise.reject(NativeErrors.RETRYABLE_ERROR, "Unable to resume recording: ${t.message}", t)
      }
    }
  }

  @ReactMethod
  fun stopRecording(promise: Promise) {
    synchronized(this) {
      val mr = recorder
      val file = outputFile
      if (mr == null || file == null) {
        promise.reject(NativeErrors.RETRYABLE_ERROR, "No active recording session.")
        return
      }
      try {
        if (state == "recording") {
          accumulatedActiveMs += (System.currentTimeMillis() - startedAtMs).coerceAtLeast(0L)
        }
        try {
          mr.stop()
        } finally {
          mr.reset()
          mr.release()
          recorder = null
          state = "idle"
        }

        if (!file.exists() || file.length() <= 0L) {
          file.delete()
          outputFile = null
          promise.reject(NativeErrors.RETRYABLE_ERROR, "Recorded audio clip is empty. Try again.")
          return
        }

        val durationSeconds = readDurationSeconds(file, accumulatedActiveMs)
        val payload = Arguments.createMap().apply {
          putString("uri", Uri.fromFile(file).toString())
          putString("fileName", file.name)
          putString("mimeType", "audio/m4a")
          putInt("durationSeconds", durationSeconds)
          putDouble("sizeBytes", file.length().toDouble())
        }
        outputFile = null
        promise.resolve(payload)
      } catch (t: Throwable) {
        cleanupRecorderLocked(deleteFile = true)
        promise.reject(
          NativeErrors.RETRYABLE_ERROR,
          "Could not finalize audio recording: ${t.message ?: "try again"}",
          t,
        )
      }
    }
  }

  @ReactMethod
  fun cancelRecording(promise: Promise) {
    synchronized(this) {
      cleanupRecorderLocked(deleteFile = true)
      promise.resolve(null)
    }
  }

  private fun createMediaRecorder(): MediaRecorder {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      MediaRecorder(reactContext)
    } else {
      @Suppress("DEPRECATION")
      MediaRecorder()
    }
  }

  private fun readDurationSeconds(file: File, fallbackMs: Long): Int {
    val retriever = MediaMetadataRetriever()
    return try {
      retriever.setDataSource(file.absolutePath)
      val rawMs = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()
      val effectiveMs = rawMs ?: fallbackMs
      ((effectiveMs + 500L) / 1000L).toInt().coerceAtLeast(1)
    } catch (_: Throwable) {
      ((fallbackMs + 500L) / 1000L).toInt().coerceAtLeast(1)
    } finally {
      try {
        retriever.release()
      } catch (_: Throwable) {
      }
    }
  }

  private fun cleanupRecorderLocked(deleteFile: Boolean) {
    try {
      recorder?.apply {
        try {
          stop()
        } catch (_: Throwable) {
        }
        reset()
        release()
      }
    } catch (_: Throwable) {
    } finally {
      recorder = null
      state = "idle"
    }
    if (deleteFile) {
      outputFile?.delete()
      outputFile = null
    }
  }

  override fun invalidate() {
    synchronized(this) {
      cleanupRecorderLocked(deleteFile = true)
    }
    super.invalidate()
  }
}
