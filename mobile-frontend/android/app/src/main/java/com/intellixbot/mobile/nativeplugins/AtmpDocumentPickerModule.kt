package com.intellixbot.mobile.nativeplugins

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import java.io.File
import java.io.FileOutputStream
import java.util.UUID

/**
 * Pure Android SAF document/file picker backed by Intent.ACTION_OPEN_DOCUMENT.
 * Copies the selected document stream into internal app cache so multipart/base64 uploads
 * do not suffer from temporary content:// URI permission revocation.
 */
class AtmpDocumentPickerModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  companion object {
    private const val REQ_PICK_DOCUMENT = 4301
    private const val MAX_COPY_BYTES = 25L * 1024L * 1024L
  }

  private var pendingPromise: Promise? = null

  private val activityListener = object : BaseActivityEventListener() {
    override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
      if (requestCode != REQ_PICK_DOCUMENT) return
      val promise = pendingPromise ?: return
      pendingPromise = null

      if (resultCode != Activity.RESULT_OK || data?.data == null) {
        promise.reject(NativeErrors.OPERATION_CANCELED, "File selection cancelled.")
        return
      }

      val uri = data.data!!
      try {
        val meta = readMetadata(uri)
        if (meta.isVirtual) {
          promise.reject(
            NativeErrors.UNSUPPORTED_DEVICE,
            "Virtual cloud documents cannot be read directly. Export or download a local copy first.",
          )
          return
        }
        if (meta.sizeBytes > MAX_COPY_BYTES) {
          promise.reject(NativeErrors.RETRYABLE_ERROR, "Selected file exceeds the 25 MB mobile upload limit.")
          return
        }

        val dir = File(reactContext.cacheDir, "atmp-picked").apply { mkdirs() }
        val safeName = meta.displayName.replace(Regex("[^A-Za-z0-9._-]"), "_").ifBlank { "attachment.bin" }
        val target = File(dir, "${UUID.randomUUID()}_$safeName")

        var totalBytes = 0L
        reactContext.contentResolver.openInputStream(uri)?.use { input ->
          FileOutputStream(target).use { output ->
            val buf = ByteArray(16 * 1024)
            while (true) {
              val read = input.read(buf)
              if (read <= 0) break
              totalBytes += read
              if (totalBytes > MAX_COPY_BYTES) {
                target.delete()
                promise.reject(NativeErrors.RETRYABLE_ERROR, "Selected file exceeds the 25 MB mobile upload limit.")
                return
              }
              output.write(buf, 0, read)
            }
          }
        } ?: run {
          promise.reject(NativeErrors.RETRYABLE_ERROR, "Could not open selected file.")
          return
        }

        val map = Arguments.createMap().apply {
          putString("uri", Uri.fromFile(target).toString())
          putString("name", meta.displayName)
          putString("mimeType", meta.mimeType)
          putDouble("size", totalBytes.toDouble())
        }
        promise.resolve(map)
      } catch (t: Throwable) {
        promise.reject(NativeErrors.RETRYABLE_ERROR, "Unable to read selected file: ${t.message}", t)
      }
    }
  }

  init {
    reactContext.addActivityEventListener(activityListener)
  }

  override fun getName(): String = "AtmpDocumentPicker"

  @ReactMethod
  fun pickDocument(mimeTypes: ReadableArray?, promise: Promise) {
    val activity = reactContext.currentActivity
    if (activity == null) {
      promise.reject(NativeErrors.RETRYABLE_ERROR, "App must be active on screen to pick files.")
      return
    }
    if (pendingPromise != null) {
      promise.reject(NativeErrors.RETRYABLE_ERROR, "File picker is already open.")
      return
    }

    val mimes = ArrayList<String>()
    if (mimeTypes != null) {
      for (i in 0 until mimeTypes.size()) {
        val m = mimeTypes.getString(i)?.trim()
        if (!m.isNullOrEmpty()) mimes.add(m)
      }
    }

    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
      addCategory(Intent.CATEGORY_OPENABLE)
      type = if (mimes.size == 1) mimes[0] else "*/*"
      if (mimes.size > 1) {
        putExtra(Intent.EXTRA_MIME_TYPES, mimes.toTypedArray())
      }
    }

    pendingPromise = promise
    try {
      activity.startActivityForResult(intent, REQ_PICK_DOCUMENT)
    } catch (t: Throwable) {
      pendingPromise = null
      promise.reject(NativeErrors.UNSUPPORTED_DEVICE, "No document picker available on this device.", t)
    }
  }

  private data class PickedMeta(
    val displayName: String,
    val mimeType: String,
    val sizeBytes: Long,
    val isVirtual: Boolean,
  )

  private fun readMetadata(uri: Uri): PickedMeta {
    val cr = reactContext.contentResolver
    val mimeType = cr.getType(uri) ?: "application/octet-stream"
    var name = "attachment"
    var size = 0L
    var isVirtual = false

    cr.query(uri, null, null, null, null)?.use { c ->
      if (c.moveToFirst()) {
        val nameIdx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
        if (nameIdx >= 0) {
          c.getString(nameIdx)?.let { if (it.isNotBlank()) name = it }
        }
        val sizeIdx = c.getColumnIndex(OpenableColumns.SIZE)
        if (sizeIdx >= 0 && !c.isNull(sizeIdx)) {
          size = c.getLong(sizeIdx)
        }
        val flagsIdx = c.getColumnIndex(DocumentsContract.Document.COLUMN_FLAGS)
        if (flagsIdx >= 0 && !c.isNull(flagsIdx)) {
          val flags = c.getInt(flagsIdx)
          isVirtual = (flags and DocumentsContract.Document.FLAG_VIRTUAL_DOCUMENT) != 0
        }
      }
    }
    return PickedMeta(name, mimeType, size, isVirtual)
  }

  override fun invalidate() {
    reactContext.removeActivityEventListener(activityListener)
    super.invalidate()
  }
}
