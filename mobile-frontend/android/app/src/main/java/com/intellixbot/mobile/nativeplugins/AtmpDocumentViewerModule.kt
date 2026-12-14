package com.intellixbot.mobile.nativeplugins

import android.content.Intent
import androidx.core.content.FileProvider
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import java.util.concurrent.Executors

/**
 * Streams an authenticated workspace document (PDF, CSV, XLSX, DOCX, image) over TLS
 * into app cache using Bearer auth without leaking tokens into public intents or URL query strings,
 * then hands a scoped content:// FileProvider URI to Android ACTION_VIEW.
 */
class AtmpDocumentViewerModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  companion object {
    private const val MAX_DOCUMENT_BYTES = 25 * 1024 * 1024
    private val ALLOWED_MIME_PREFIXES = listOf(
      "application/pdf",
      "text/csv",
      "text/plain",
      "image/",
      "application/vnd.openxmlformats-officedocument.",
      "application/vnd.ms-excel",
      "application/msword",
    )
  }

  private val executor = Executors.newSingleThreadExecutor()

  override fun getName(): String = "AtmpDocumentViewer"

  @ReactMethod
  fun openAuthenticatedDocument(
    url: String,
    authHeader: String,
    fileName: String,
    mimeType: String,
    promise: Promise,
  ) {
    val cleanMime = mimeType.trim().lowercase().substringBefore(';').ifBlank { "application/pdf" }
    if (ALLOWED_MIME_PREFIXES.none { cleanMime.startsWith(it) }) {
      promise.reject(NativeErrors.UNSUPPORTED_DEVICE, "Unsupported document MIME type ($cleanMime).")
      return
    }

    val parsedUrl = try {
      URL(url)
    } catch (_: Throwable) {
      promise.reject(NativeErrors.UNSUPPORTED_DEVICE, "Invalid document URL.")
      return
    }
    if (parsedUrl.protocol != "https" && parsedUrl.protocol != "http") {
      promise.reject(NativeErrors.UNSUPPORTED_DEVICE, "Unsupported URL scheme for document viewing.")
      return
    }

    executor.execute {
      var tempFile: File? = null
      try {
        val conn = (parsedUrl.openConnection() as HttpURLConnection).apply {
          requestMethod = "GET"
          connectTimeout = 12_000
          readTimeout = 20_000
          instanceFollowRedirects = false
          if (authHeader.isNotBlank()) {
            setRequestProperty("Authorization", authHeader)
          }
        }
        val status = conn.responseCode
        if (status == 401 || status == 403) {
          promise.reject(NativeErrors.PERMISSION_DENIED, "You are not authorized to view this document.")
          conn.disconnect()
          return@execute
        }
        if (status !in 200..299) {
          promise.reject(NativeErrors.RETRYABLE_ERROR, "Server returned HTTP $status while downloading document.")
          conn.disconnect()
          return@execute
        }

        val dir = File(reactContext.cacheDir, "atmp-docs").apply {
          mkdirs()
          // Clean old temporary cached documents older than 1 hour.
          listFiles()?.filter { System.currentTimeMillis() - it.lastModified() > 3_600_000L }?.forEach { it.delete() }
        }
        val safeName = fileName.replace(Regex("[^A-Za-z0-9._-]"), "_").ifBlank { "document.pdf" }
        val file = File(dir, "${UUID.randomUUID()}_$safeName")
        tempFile = file

        var totalBytes = 0
        conn.inputStream.use { input ->
          FileOutputStream(file).use { output ->
            val buf = ByteArray(16 * 1024)
            while (true) {
              val read = input.read(buf)
              if (read <= 0) break
              totalBytes += read
              if (totalBytes > MAX_DOCUMENT_BYTES) {
                throw IllegalStateException("Document exceeds 25 MB mobile preview limit.")
              }
              output.write(buf, 0, read)
            }
          }
        }
        conn.disconnect()

        val authority = "${reactContext.packageName}.fileprovider"
        val contentUri = FileProvider.getUriForFile(reactContext, authority, file)
        val viewIntent = Intent(Intent.ACTION_VIEW).apply {
          setDataAndType(contentUri, cleanMime)
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        val resolved = viewIntent.resolveActivity(reactContext.packageManager)
        if (resolved == null) {
          file.delete()
          promise.reject(
            NativeErrors.UNSUPPORTED_DEVICE,
            "No viewer app installed on this device can open $cleanMime files.",
          )
          return@execute
        }
        reactContext.startActivity(viewIntent)
        promise.resolve(true)
      } catch (t: Throwable) {
        tempFile?.delete()
        promise.reject(
          NativeErrors.RETRYABLE_ERROR,
          "Could not open document: ${t.message ?: "download failed"}",
          t,
        )
      }
    }
  }

  override fun invalidate() {
    executor.shutdownNow()
    super.invalidate()
  }
}
