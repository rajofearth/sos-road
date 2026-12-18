package com.sosroad.app

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.ImageFormat
import android.hardware.camera2.CameraAccessException
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureFailure
import android.hardware.camera2.CaptureRequest
import android.hardware.camera2.CaptureResult
import android.hardware.camera2.TotalCaptureResult
import android.hardware.display.DisplayManager
import android.media.ImageReader
import android.os.Build
import android.os.Handler
import android.os.SystemClock
import android.util.Size
import android.view.Display
import android.view.Surface
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** A failure with a message that is safe to show in Incident.note. */
internal class EvidenceError(message: String) : Exception(message)

internal class PhotoShot(val bytes: ByteArray, val info: JSONObject)

/**
 * One rear still with Camera2, no preview on screen. A small YUV stream runs first so
 * auto exposure and auto focus can settle (capped at [CONVERGE_MS]), then one JPEG is taken
 * with the orientation baked in for how the screen is turned right now.
 *
 * Call [capture] from the main thread. Camera callbacks run on [handler]. Every camera
 * object is closed when [capture] returns, throws, or its coroutine is cancelled.
 */
internal class EvidenceCamera(private val context: Context, private val handler: Handler) {

    /** Opens one camera, settles exposure briefly, then takes [count] stills back to back. */
    suspend fun capture(front: Boolean = false, count: Int = 1): List<PhotoShot> {
        val t0 = SystemClock.elapsedRealtime()
        val mgr = context.getSystemService(Context.CAMERA_SERVICE) as? CameraManager
            ?: throw EvidenceError("camera service unavailable")
        val id = pick(mgr, front) ?: throw EvidenceError(if (front) "this device has no front camera" else "this device has no rear camera")
        val chars = mgr.getCameraCharacteristics(id)
        val map = chars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
            ?: throw EvidenceError("rear camera reports no output sizes")
        val jpegSize = pickJpeg(map.getOutputSizes(ImageFormat.JPEG))
            ?: throw EvidenceError("rear camera has no JPEG output")
        val warmSize = pickWarm(map.getOutputSizes(ImageFormat.YUV_420_888))
        val sensor = chars.get(CameraCharacteristics.SENSOR_ORIENTATION) ?: 90
        val afMode = pickAf(chars)
        val displayDeg = displayDegrees()
        val jpegOrientation = if (front) (sensor + displayDeg) % 360 else (sensor - displayDeg + 360) % 360

        val res = Resources()
        val shots = kotlinx.coroutines.channels.Channel<ByteArray>(count + 1)
        val failure = CompletableDeferred<Exception>()
        val ready = CompletableDeferred<Unit>()
        val warm = Warmup()
        val fatal: (Exception) -> Unit = { e -> failure.complete(e); ready.complete(Unit) }
        try {
            val jpeg = ImageReader.newInstance(jpegSize.width, jpegSize.height, ImageFormat.JPEG, count + 1)
            res.readers += jpeg
            jpeg.setOnImageAvailableListener({ r ->
                try {
                    r.acquireNextImage()?.use { img ->
                        val buf = img.planes[0].buffer
                        val bytes = ByteArray(buf.remaining())
                        buf.get(bytes)
                        shots.trySend(bytes)
                    }
                } catch (e: IllegalStateException) {
                    failure.complete(EvidenceError("photo buffer was closed before it could be read"))
                }
            }, handler)

            val preview = warmSize?.let { size ->
                ImageReader.newInstance(size.width, size.height, ImageFormat.YUV_420_888, 2).also { r ->
                    res.readers += r
                    r.setOnImageAvailableListener({ rr ->
                        try { rr.acquireLatestImage()?.close() } catch (_: IllegalStateException) {}
                    }, handler)
                }
            }

            val device = openCamera(mgr, id, res, fatal)
            val session = createSession(device, listOfNotNull(preview?.surface, jpeg.surface), res)

            if (preview != null) {
                val req = device.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
                    addTarget(preview.surface)
                    set(CaptureRequest.CONTROL_MODE, CaptureRequest.CONTROL_MODE_AUTO)
                    set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON)
                    afMode?.let { set(CaptureRequest.CONTROL_AF_MODE, it) }
                }
                val watch = object : CameraCaptureSession.CaptureCallback() {
                    override fun onCaptureCompleted(s: CameraCaptureSession, r: CaptureRequest, result: TotalCaptureResult) {
                        warm.frames++
                        warm.ae = result.get(CaptureResult.CONTROL_AE_STATE)
                        warm.af = result.get(CaptureResult.CONTROL_AF_STATE)
                        if (warm.frames >= 2 && aeReady(warm.ae) && afReady(afMode, warm.af)) ready.complete(Unit)
                    }
                }
                session.setRepeatingRequest(req.build(), watch, handler)
                if (afMode == CaptureRequest.CONTROL_AF_MODE_AUTO) {
                    req.set(CaptureRequest.CONTROL_AF_TRIGGER, CaptureRequest.CONTROL_AF_TRIGGER_START)
                    session.capture(req.build(), watch, handler)
                }
                withTimeoutOrNull(CONVERGE_MS) { ready.await() }
            }

            val still = device.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE).apply {
                addTarget(jpeg.surface)
                set(CaptureRequest.CONTROL_MODE, CaptureRequest.CONTROL_MODE_AUTO)
                set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON)
                afMode?.let { set(CaptureRequest.CONTROL_AF_MODE, it) }
                set(CaptureRequest.JPEG_ORIENTATION, jpegOrientation)
                set(CaptureRequest.JPEG_QUALITY, JPEG_QUALITY)
            }
            val out = ArrayList<PhotoShot>(count)
            repeat(count) {
                session.capture(still.build(), object : CameraCaptureSession.CaptureCallback() {
                    override fun onCaptureFailed(s: CameraCaptureSession, r: CaptureRequest, f: CaptureFailure) {
                        failure.complete(EvidenceError("camera dropped the still (reason ${f.reason})"))
                    }
                }, handler)
                val bytes = kotlinx.coroutines.selects.select<ByteArray> {
                    shots.onReceive { it }
                    failure.onAwait { throw it }
                }
                val info = JSONObject()
                    .put("camera", if (front) "front" else "rear")
                    .put("cameraId", id)
                    .put("width", jpegSize.width)
                    .put("height", jpegSize.height)
                    .put("bytes", bytes.size)
                    .put("jpegOrientation", jpegOrientation)
                    .put("focus", afName(afMode))
                    .put("settled", ready.isCompleted && preview != null && warm.frames >= 2)
                    .put("elapsedMs", SystemClock.elapsedRealtime() - t0)
                out += PhotoShot(bytes, info)
            }
            return out
        } finally {
            res.close(handler)
        }
    }

    @SuppressLint("MissingPermission") // the caller checks CAMERA before calling capture()
    private suspend fun openCamera(
        mgr: CameraManager, id: String, res: Resources, fatal: (Exception) -> Unit,
    ): CameraDevice = suspendCancellableCoroutine { cont ->
        val cb = object : CameraDevice.StateCallback() {
            override fun onOpened(d: CameraDevice) {
                if (res.adopt(d) && cont.isActive) cont.resume(d)
            }

            override fun onDisconnected(d: CameraDevice) = fail(d, EvidenceError("camera was taken by another app"))
            override fun onError(d: CameraDevice, code: Int) = fail(d, EvidenceError(deviceErrorText(code)))

            private fun fail(d: CameraDevice, e: EvidenceError) {
                d.close()
                fatal(e)
                if (cont.isActive) cont.resumeWithException(e)
            }
        }
        try {
            mgr.openCamera(id, cb, handler)
        } catch (e: CameraAccessException) {
            cont.resumeWithException(EvidenceError(accessText(e)))
        } catch (e: SecurityException) {
            cont.resumeWithException(EvidenceError(CAMERA_PERMISSION_TEXT))
        } catch (e: IllegalArgumentException) {
            cont.resumeWithException(EvidenceError("camera $id is not available"))
        }
    }

    @Suppress("DEPRECATION") // the List<Surface> overload works on API 24 through 36
    private suspend fun createSession(
        device: CameraDevice, surfaces: List<Surface>, res: Resources,
    ): CameraCaptureSession = suspendCancellableCoroutine { cont ->
        try {
            device.createCaptureSession(surfaces, object : CameraCaptureSession.StateCallback() {
                override fun onConfigured(s: CameraCaptureSession) {
                    if (res.adopt(s) && cont.isActive) cont.resume(s)
                }

                override fun onConfigureFailed(s: CameraCaptureSession) {
                    s.close()
                    if (cont.isActive) cont.resumeWithException(EvidenceError("camera refused the capture setup"))
                }
            }, handler)
        } catch (e: CameraAccessException) {
            cont.resumeWithException(EvidenceError(accessText(e)))
        } catch (e: IllegalStateException) {
            cont.resumeWithException(EvidenceError("camera closed before it was ready"))
        }
    }

    private fun pick(mgr: CameraManager, front: Boolean): String? = mgr.cameraIdList.firstOrNull { id ->
        try {
            mgr.getCameraCharacteristics(id).get(CameraCharacteristics.LENS_FACING) ==
                if (front) CameraCharacteristics.LENS_FACING_FRONT else CameraCharacteristics.LENS_FACING_BACK
        } catch (_: Exception) {
            false
        }
    }

    private fun pickAf(chars: CameraCharacteristics): Int? {
        val minFocus = chars.get(CameraCharacteristics.LENS_INFO_MINIMUM_FOCUS_DISTANCE) ?: 0f
        if (minFocus <= 0f) return null // fixed focus
        val modes = chars.get(CameraCharacteristics.CONTROL_AF_AVAILABLE_MODES) ?: return null
        return when {
            CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE in modes -> CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE
            CaptureRequest.CONTROL_AF_MODE_AUTO in modes -> CaptureRequest.CONTROL_AF_MODE_AUTO
            else -> null
        }
    }

    private fun displayDegrees(): Int {
        val rotation = (
            if (Build.VERSION.SDK_INT >= 30) {
                try { context.display?.rotation } catch (_: UnsupportedOperationException) { null }
            } else null
            ) ?: (context.getSystemService(Context.DISPLAY_SERVICE) as? DisplayManager)
            ?.getDisplay(Display.DEFAULT_DISPLAY)?.rotation
        return when (rotation) {
            Surface.ROTATION_90 -> 90
            Surface.ROTATION_180 -> 180
            Surface.ROTATION_270 -> 270
            else -> 0
        }
    }

    private class Warmup {
        @Volatile var frames = 0
        @Volatile var ae: Int? = null
        @Volatile var af: Int? = null
    }

    /** Owns every camera object so cancellation from any point closes all of them once. */
    private class Resources {
        private var closed = false
        private var device: CameraDevice? = null
        private var session: CameraCaptureSession? = null
        val readers = mutableListOf<ImageReader>()

        @Synchronized fun adopt(d: CameraDevice): Boolean {
            if (closed) { d.close(); return false }
            device = d
            return true
        }

        @Synchronized fun adopt(s: CameraCaptureSession): Boolean {
            if (closed) { s.close(); return false }
            session = s
            return true
        }

        fun close(handler: Handler) {
            val s: CameraCaptureSession?
            val d: CameraDevice?
            synchronized(this) {
                closed = true
                s = session; d = device
                session = null; device = null
            }
            try { s?.close() } catch (_: Exception) {}
            try { d?.close() } catch (_: Exception) {}
            val rs = readers.toList()
            readers.clear()
            // Close readers on the camera thread so a listener is never mid-read.
            val closeAll = Runnable { rs.forEach { try { it.close() } catch (_: Exception) {} } }
            if (!handler.post(closeAll)) closeAll.run()
        }
    }

    companion object {
        const val CONVERGE_MS = 700L
        private const val JPEG_QUALITY: Byte = 78
        private const val MAX_LONG_SIDE = 1280  // ~100-200 KB: readable faces and plates, quick to send
        private const val WARM_AREA = 640 * 480
        const val CAMERA_PERMISSION_TEXT =
            "CAMERA permission not granted; the parent must request it before start()"

        private fun pickJpeg(sizes: Array<Size>?): Size? {
            if (sizes.isNullOrEmpty()) return null
            return sizes.filter { maxOf(it.width, it.height) <= MAX_LONG_SIDE }
                .maxByOrNull { it.width.toLong() * it.height }
                ?: sizes.minByOrNull { it.width.toLong() * it.height }
        }

        private fun pickWarm(sizes: Array<Size>?): Size? {
            if (sizes.isNullOrEmpty()) return null
            return sizes.filter { it.width * it.height <= WARM_AREA }.maxByOrNull { it.width * it.height }
                ?: sizes.minByOrNull { it.width.toLong() * it.height }
        }

        private fun aeReady(ae: Int?) = ae == null ||
            ae == CaptureResult.CONTROL_AE_STATE_CONVERGED ||
            ae == CaptureResult.CONTROL_AE_STATE_FLASH_REQUIRED ||
            ae == CaptureResult.CONTROL_AE_STATE_LOCKED

        private fun afReady(mode: Int?, af: Int?): Boolean {
            if (mode == null || af == null) return true
            val locked = af == CaptureResult.CONTROL_AF_STATE_FOCUSED_LOCKED ||
                af == CaptureResult.CONTROL_AF_STATE_NOT_FOCUSED_LOCKED
            return if (mode == CaptureRequest.CONTROL_AF_MODE_AUTO) locked
            else locked || af == CaptureResult.CONTROL_AF_STATE_PASSIVE_FOCUSED ||
                af == CaptureResult.CONTROL_AF_STATE_PASSIVE_UNFOCUSED
        }

        private fun afName(mode: Int?) = when (mode) {
            CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE -> "continuous"
            CaptureRequest.CONTROL_AF_MODE_AUTO -> "auto"
            else -> "fixed"
        }

        fun accessText(e: CameraAccessException) = when (e.reason) {
            CameraAccessException.CAMERA_DISABLED -> "camera is disabled by device policy"
            CameraAccessException.CAMERA_DISCONNECTED -> "camera disconnected"
            CameraAccessException.CAMERA_IN_USE -> "camera is in use by another app"
            CameraAccessException.MAX_CAMERAS_IN_USE -> "too many cameras are open"
            CameraAccessException.CAMERA_ERROR -> "camera reported an error"
            else -> "camera unavailable (reason ${e.reason})"
        }

        private fun deviceErrorText(code: Int) = when (code) {
            CameraDevice.StateCallback.ERROR_CAMERA_IN_USE -> "camera is in use by another app"
            CameraDevice.StateCallback.ERROR_MAX_CAMERAS_IN_USE -> "too many cameras are open"
            CameraDevice.StateCallback.ERROR_CAMERA_DISABLED -> "camera is disabled by device policy"
            CameraDevice.StateCallback.ERROR_CAMERA_DEVICE -> "camera hardware error"
            CameraDevice.StateCallback.ERROR_CAMERA_SERVICE -> "camera service crashed"
            else -> "camera error $code"
        }
    }
}
