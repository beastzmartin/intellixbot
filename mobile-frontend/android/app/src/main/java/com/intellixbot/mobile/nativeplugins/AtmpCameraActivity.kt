package com.intellixbot.mobile.nativeplugins

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.ImageFormat
import android.graphics.Matrix
import android.graphics.RectF
import android.graphics.SurfaceTexture
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.media.ImageReader
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.util.Size
import android.view.Gravity
import android.view.Surface
import android.view.TextureView
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.content.ContextCompat
import java.io.File
import java.io.FileOutputStream
import java.util.UUID

/**
 * Dedicated live front-camera attendance selfie activity backed strictly by Camera2.
 * Never delegates to external gallery/media pickers, ensuring live physical camera capture only.
 */
class AtmpCameraActivity : Activity() {
  companion object {
    const val EXTRA_FILE_PATH = "filePath"
    const val EXTRA_WIDTH = "width"
    const val EXTRA_HEIGHT = "height"
    const val EXTRA_ERROR_CODE = "errorCode"
    const val EXTRA_ERROR_MESSAGE = "errorMessage"
  }

  private lateinit var textureView: TextureView
  private lateinit var captureButton: Button
  private var cameraDevice: CameraDevice? = null
  private var captureSession: CameraCaptureSession? = null
  private var imageReader: ImageReader? = null
  private var backgroundThread: HandlerThread? = null
  private var backgroundHandler: Handler? = null
  private var frontCameraId: String? = null
  private var previewSize: Size = Size(1280, 720)
  private var captureInProgress = false

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)

    if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
      finishWithError(NativeErrors.PERMISSION_DENIED, "Camera permission is required for attendance selfies.")
      return
    }

    val manager = getSystemService(Context.CAMERA_SERVICE) as? CameraManager
    frontCameraId = manager?.let { findFrontCameraId(it) }
    if (frontCameraId == null) {
      finishWithError(NativeErrors.UNSUPPORTED_DEVICE, "No front-facing camera hardware found on this device.")
      return
    }

    val root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }
    textureView = TextureView(this)
    root.addView(textureView, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))

    val header = TextView(this).apply {
      text = "Live Selfie Verification"
      setTextColor(Color.WHITE)
      textSize = 16f
      gravity = Gravity.CENTER
      setPadding(32, 64, 32, 24)
      setBackgroundColor(Color.argb(140, 0, 0, 0))
    }
    root.addView(
      header,
      FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.TOP),
    )

    val controls = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER
      setPadding(32, 32, 32, 64)
      setBackgroundColor(Color.argb(160, 0, 0, 0))
    }

    val cancelButton = Button(this).apply {
      text = "Cancel"
      setOnClickListener {
        setResult(RESULT_CANCELED)
        finish()
      }
    }
    captureButton = Button(this).apply {
      text = "Capture Selfie"
      isEnabled = false
      setOnClickListener { takePhoto() }
    }

    controls.addView(cancelButton)
    controls.addView(captureButton)
    root.addView(
      controls,
      FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM),
    )
    setContentView(root)
  }

  override fun onResume() {
    super.onResume()
    startBackgroundThread()
    if (textureView.isAvailable) {
      openCamera(textureView.width, textureView.height)
    } else {
      textureView.surfaceTextureListener = object : TextureView.SurfaceTextureListener {
        override fun onSurfaceTextureAvailable(surface: SurfaceTexture, width: Int, height: Int) {
          openCamera(width, height)
        }

        override fun onSurfaceTextureSizeChanged(surface: SurfaceTexture, width: Int, height: Int) {
          configureTransform(width, height)
        }

        override fun onSurfaceTextureDestroyed(surface: SurfaceTexture): Boolean = true
        override fun onSurfaceTextureUpdated(surface: SurfaceTexture) {}
      }
    }
  }

  override fun onPause() {
    closeCamera()
    stopBackgroundThread()
    super.onPause()
  }

  private fun findFrontCameraId(manager: CameraManager): String? {
    return try {
      manager.cameraIdList.firstOrNull { id ->
        val facing = manager.getCameraCharacteristics(id).get(CameraCharacteristics.LENS_FACING)
        facing == CameraCharacteristics.LENS_FACING_FRONT
      }
    } catch (_: Throwable) {
      null
    }
  }

  @SuppressLint("MissingPermission")
  private fun openCamera(viewWidth: Int, viewHeight: Int) {
    val camId = frontCameraId ?: return
    val manager = getSystemService(Context.CAMERA_SERVICE) as CameraManager
    try {
      val chars = manager.getCameraCharacteristics(camId)
      val map = chars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
      val jpegSizes = map?.getOutputSizes(ImageFormat.JPEG) ?: arrayOf(Size(1280, 720))
      val chosen = jpegSizes
        .filter { it.width <= 1920 && it.height <= 1920 }
        .maxByOrNull { it.width * it.height } ?: jpegSizes.first()
      previewSize = Size(chosen.width.coerceAtMost(1280), chosen.height.coerceAtMost(960))

      imageReader = ImageReader.newInstance(chosen.width, chosen.height, ImageFormat.JPEG, 2)
      configureTransform(viewWidth, viewHeight)

      manager.openCamera(
        camId,
        object : CameraDevice.StateCallback() {
          override fun onOpened(camera: CameraDevice) {
            cameraDevice = camera
            createPreviewSession()
          }

          override fun onDisconnected(camera: CameraDevice) {
            camera.close()
            cameraDevice = null
          }

          override fun onError(camera: CameraDevice, error: Int) {
            camera.close()
            cameraDevice = null
            finishWithError(NativeErrors.RETRYABLE_ERROR, "Camera device error ($error). Please retry.")
          }
        },
        backgroundHandler,
      )
    } catch (t: Throwable) {
      finishWithError(NativeErrors.RETRYABLE_ERROR, "Unable to open front camera: ${t.message}")
    }
  }

  private fun createPreviewSession() {
    val camera = cameraDevice ?: return
    val reader = imageReader ?: return
    val texture = textureView.surfaceTexture ?: return
    texture.setDefaultBufferSize(previewSize.width, previewSize.height)
    val previewSurface = Surface(texture)

    try {
      val previewBuilder = camera.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
        addTarget(previewSurface)
        set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE)
      }
      camera.createCaptureSession(
        listOf(previewSurface, reader.surface),
        object : CameraCaptureSession.StateCallback() {
          override fun onConfigured(session: CameraCaptureSession) {
            if (cameraDevice == null) return
            captureSession = session
            try {
              session.setRepeatingRequest(previewBuilder.build(), null, backgroundHandler)
              runOnUiThread { captureButton.isEnabled = true }
            } catch (t: Throwable) {
              finishWithError(NativeErrors.RETRYABLE_ERROR, "Camera preview failed: ${t.message}")
            }
          }

          override fun onConfigureFailed(session: CameraCaptureSession) {
            finishWithError(NativeErrors.RETRYABLE_ERROR, "Unable to configure live camera preview.")
          }
        },
        backgroundHandler,
      )
    } catch (t: Throwable) {
      finishWithError(NativeErrors.RETRYABLE_ERROR, "Failed creating preview session: ${t.message}")
    }
  }

  private fun takePhoto() {
    val camera = cameraDevice ?: return
    val session = captureSession ?: return
    val reader = imageReader ?: return
    if (captureInProgress) return
    captureInProgress = true
    captureButton.isEnabled = false

    val manager = getSystemService(Context.CAMERA_SERVICE) as CameraManager
    val sensorOrientation = frontCameraId?.let {
      manager.getCameraCharacteristics(it).get(CameraCharacteristics.SENSOR_ORIENTATION)
    } ?: 270
    @Suppress("DEPRECATION")
    val rotation = windowManager.defaultDisplay.rotation
    val jpegOrientation = (sensorOrientation + when (rotation) {
      Surface.ROTATION_0 -> 0
      Surface.ROTATION_90 -> 90
      Surface.ROTATION_180 -> 180
      Surface.ROTATION_270 -> 270
      else -> 0
    }) % 360

    reader.setOnImageAvailableListener({ r ->
      val img = r.acquireLatestImage() ?: return@setOnImageAvailableListener
      try {
        val buf = img.planes[0].buffer
        val bytes = ByteArray(buf.remaining())
        buf.get(bytes)

        val dir = File(cacheDir, "atmp-selfies").apply { mkdirs() }
        val file = File(dir, "selfie-${UUID.randomUUID()}.jpg")
        FileOutputStream(file).use { it.write(bytes) }

        val resultIntent = Intent().apply {
          putExtra(EXTRA_FILE_PATH, file.absolutePath)
          putExtra(EXTRA_WIDTH, img.width)
          putExtra(EXTRA_HEIGHT, img.height)
        }
        runOnUiThread {
          setResult(RESULT_OK, resultIntent)
          finish()
        }
      } catch (t: Throwable) {
        finishWithError(NativeErrors.RETRYABLE_ERROR, "Failed saving live selfie image: ${t.message}")
      } finally {
        img.close()
      }
    }, backgroundHandler)

    try {
      val captureBuilder = camera.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE).apply {
        addTarget(reader.surface)
        set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE)
        set(CaptureRequest.JPEG_ORIENTATION, jpegOrientation)
      }
      session.stopRepeating()
      session.capture(captureBuilder.build(), null, backgroundHandler)
    } catch (t: Throwable) {
      captureInProgress = false
      finishWithError(NativeErrors.RETRYABLE_ERROR, "Failed capturing selfie: ${t.message}")
    }
  }

  private fun configureTransform(viewWidth: Int, viewHeight: Int) {
    if (viewWidth == 0 || viewHeight == 0) return
    @Suppress("DEPRECATION")
    val rotation = windowManager.defaultDisplay.rotation
    val matrix = Matrix()
    val viewRect = RectF(0f, 0f, viewWidth.toFloat(), viewHeight.toFloat())
    val bufferRect = RectF(0f, 0f, previewSize.height.toFloat(), previewSize.width.toFloat())
    val centerX = viewRect.centerX()
    val centerY = viewRect.centerY()
    if (Surface.ROTATION_90 == rotation || Surface.ROTATION_270 == rotation) {
      bufferRect.offset(centerX - bufferRect.centerX(), centerY - bufferRect.centerY())
      matrix.setRectToRect(viewRect, bufferRect, Matrix.ScaleToFit.FILL)
      val scale = maxOf(
        viewHeight.toFloat() / previewSize.height,
        viewWidth.toFloat() / previewSize.width,
      )
      matrix.postScale(scale, scale, centerX, centerY)
      matrix.postRotate((90 * (rotation - 2)).toFloat(), centerX, centerY)
    }
    runOnUiThread { textureView.setTransform(matrix) }
  }

  private fun closeCamera() {
    try {
      captureSession?.close()
      captureSession = null
      cameraDevice?.close()
      cameraDevice = null
      imageReader?.close()
      imageReader = null
    } catch (_: Throwable) {
    }
  }

  private fun startBackgroundThread() {
    backgroundThread = HandlerThread("AtmpCameraThread").also { it.start() }
    backgroundHandler = Handler(backgroundThread!!.looper)
  }

  private fun stopBackgroundThread() {
    try {
      backgroundThread?.quitSafely()
      backgroundThread?.join(500)
    } catch (_: Throwable) {
    } finally {
      backgroundThread = null
      backgroundHandler = null
    }
  }

  private fun finishWithError(code: String, message: String) {
    runOnUiThread {
      val data = Intent().apply {
        putExtra(EXTRA_ERROR_CODE, code)
        putExtra(EXTRA_ERROR_MESSAGE, message)
      }
      setResult(RESULT_FIRST_USER, data)
      finish()
    }
  }
}
