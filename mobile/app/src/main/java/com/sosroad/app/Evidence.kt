package com.sosroad.app

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.hardware.camera2.CameraAccessException
import android.media.MediaRecorder
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.SystemClock
import android.util.AtomicFile
import android.util.Log
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.json.JSONException
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.RandomAccessFile
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException

/**
 * One SOS or practice incident on disk.
 *
 * [photo] and [audio] are set only when a finished, readable file exists. [metadata] is a copy
 * of what the parent passed to [Evidence.start] with one added key, `evidence`, describing what
 * was captured (see the README block in [Evidence]). [note] is one plain sentence for the user.
 */
data class Incident(
    val id: String,
    val createdAt: Long,
    val photo: File?,
    val audio: File?,
    val metadata: JSONObject,
    val capturing: Boolean,
    val note: String,
    val dir: File? = null,
) {
    /** Every saved photo, rear burst first then front. */
    val photos: List<File> get() = dir?.listFiles { f -> f.isFile && f.name.endsWith(".jpg") }?.sortedBy { it.name }.orEmpty()
}

/**
 * Local photo and audio evidence for SOS. Nothing here sends data anywhere.
 *
 * Ownership, so integration stays clean:
 * - The parent owns UI, permissions, the visible capture indicator, review, share, and stopping
 *   on background. This class never asks for permissions; a missing one becomes a `skipped` track
 *   whose note starts with "Integration:".
 * - Call [start], [stop] and [release] on the main thread from a visible Activity, right after the
 *   user confirms SOS or practice. Calls from another thread are re-posted to main.
 * - [start] returns at once and never throws. Capture runs in the background of this process and
 *   can never delay the emergency send. Results arrive through `onChange` on the main thread.
 * - [list] and [delete] do disk work and may be called from any thread, preferably a worker.
 *
 * What one [start] does: one rear JPEG (gives up after [PHOTO_TIMEOUT_MS]) and up to [AUDIO_MS]
 * of AAC audio, independently, so one failing never stops the other.
 *
 * Files live in `noBackupFilesDir/evidence/<id>/` (app-private, never backed up):
 * `photo.jpg`, `audio.aac` (ADTS, so a recording cut off by a crash still plays) and `meta.json`.
 * Final names only appear once a file is complete; temp files end in `.part`. If the process dies
 * mid-capture, the next [list] marks that incident `interrupted` and keeps whatever audio was recorded.
 *
 * `onChange` fires on start, when each track finishes, and once with `capturing = false`.
 * After [stop], one more call may follow within about 100 ms if a photo was already being written.
 *
 * `metadata.evidence` holds: version, state (capturing|done|interrupted|unreadable), startedAt,
 * endedAt, device {manufacturer, model, sdk}, photo {status, error?, cameraId, width, height, bytes,
 * jpegOrientation, focus, elapsedMs, ...}, audio {status, error?, format, durationMs, bytes, ...}.
 * Track status is one of: capturing, saving, saved, partial, skipped, failed, cancelled, interrupted.
 */
class Evidence(private val context: Context) {

    private val app: Context = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val root: File get() = File(app.noBackupFilesDir, DIR)
    private val diskLock = Any()

    private var ioExecutor: ExecutorService? = null
    private var cameraThread: HandlerThread? = null
    private var session: Session? = null

    @Volatile private var activeSnapshot: Incident? = null
    @Volatile private var released = false

    // ---- public API --------------------------------------------------------------------------

    fun start(id: String, metadata: JSONObject, onChange: (Incident) -> Unit) {
        if (!onMain()) {
            Log.w(TAG, "start() called off the main thread; re-posting. Call it from the Activity.")
            main.post { start(id, metadata, onChange) }
            return
        }
        val input = try { JSONObject(metadata.toString()) } catch (_: JSONException) { JSONObject() }
        if (released) return refuse(id, input, onChange, "start() after release(); create a new Evidence")
        if (!ID_RE.matches(id)) return refuse(id, input, onChange, "id must match [A-Za-z0-9_-]{1,64}")

        session?.let { current ->
            if (current.id == id && !current.ended) { deliver(current.onChange, snapshot(current)); return }
            finish(current) // a real SOS after practice wins; the old one is closed and kept
        }
        if (id in live) return refuse(id, input, onChange, "id $id is already capturing in another Evidence")
        val dir = File(root, id)
        if (File(dir, META).exists() || File(dir, PHOTO).exists() || File(dir, AUDIO).exists()) {
            return refuse(id, input, onChange, "incident $id already exists; use a new id per SOS (nothing was overwritten)")
        }

        val s = Session(id, System.currentTimeMillis(), dir, input, onChange)
        session = s
        live += id

        val roomy = (dir.mkdirs() || dir.isDirectory) && root.usableSpace >= MIN_FREE_BYTES
        when {
            !roomy -> s.photo.end(SKIPPED, "storage is full or unavailable")
            !app.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY) ->
                s.photo.end(SKIPPED, "this device has no camera")
            !granted(Manifest.permission.CAMERA) ->
                s.photo.end(SKIPPED, "Integration: ${EvidenceCamera.CAMERA_PERMISSION_TEXT}")
            else -> s.photo.status = CAPTURING
        }
        when {
            !roomy -> s.audio.end(SKIPPED, "storage is full or unavailable")
            !granted(Manifest.permission.RECORD_AUDIO) ->
                s.audio.end(SKIPPED, "Integration: RECORD_AUDIO permission not granted; the parent must request it before start()")
            else -> s.audio.status = CAPTURING
        }

        if (s.photo.status == CAPTURING) s.photoJob = scope.launch { runPhoto(s) }
        if (s.audio.status == CAPTURING) startAudio(s)
        update(s)
    }

    /** Ends the current capture now. Audio recorded so far is kept. Safe to call repeatedly. */
    fun stop() {
        if (!onMain()) { main.post { stop() }; return }
        session?.let { finish(it) }
    }

    /** Newest first. Includes the live incident, if any. Call from a worker thread when you can. */
    fun list(): List<Incident> {
        val dirs = root.listFiles { f -> f.isDirectory && ID_RE.matches(f.name) } ?: return emptyList()
        val active = activeSnapshot
        return dirs.map { d -> if (active != null && active.id == d.name) active else read(d) }
            .sortedByDescending { it.createdAt }
    }

    /**
     * Deletes an incident and its files. Returns false if the id is unknown, invalid, or still
     * capturing (call [stop] first and wait for `capturing = false`).
     */
    fun delete(id: String): Boolean {
        if (!ID_RE.matches(id)) return false
        if (id in live) {
            Log.w(TAG, "delete($id) refused: still capturing; stop() first")
            return false
        }
        synchronized(diskLock) {
            val dir = File(root, id)
            return dir.exists() && dir.deleteRecursively()
        }
    }

    /** Stops capture and frees the camera thread. Call from the Activity's onDestroy. */
    fun release() {
        if (!onMain()) { main.post { release() }; return }
        if (released) return
        stop()
        released = true
        scope.cancel()
        cameraThread?.quitSafely()
        cameraThread = null
        ioExecutor?.shutdown() // queued metadata writes still finish
    }

    // ---- photo -------------------------------------------------------------------------------

    private suspend fun runPhoto(s: Session) {
        // Rear burst first (the scene), then front (the person holding the phone). Each camera is
        // tried on its own and its photos hit the disk at once, so they can be sent to nearby
        // phones while the other camera is still working.
        val infos = ArrayList<JSONObject>()
        val errors = ArrayList<String>()
        for ((front, count) in listOf(false to REAR_SHOTS, true to FRONT_SHOTS)) {
            val shots = try {
                withTimeout(PHOTO_TIMEOUT_MS) { EvidenceCamera(context, cameraHandler()).capture(front, count) }
            } catch (e: TimeoutCancellationException) {
                errors += (if (front) "front" else "rear") + " camera gave no photo within ${PHOTO_TIMEOUT_MS / 1000}s"; continue
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                errors += describe(e); continue
            }
            val error = withContext(NonCancellable + Dispatchers.IO) {
                try {
                    synchronized(diskLock) {
                        shots.forEach { shot ->
                            val n = infos.size + 1
                            val name = if (n == 1) PHOTO else "photo-$n-${shot.info.optString("camera")}.jpg"
                            writeAtomic(File(s.dir, name), shot.bytes)
                            infos += shot.info.put("file", name)
                        }
                    }
                    null
                } catch (e: IOException) {
                    "photo could not be saved (${e.message ?: "disk error"})"
                }
            }
            if (error != null) errors += error
            s.photo.info = JSONObject().put("count", infos.size).put("shots", org.json.JSONArray(infos))
            update(s)
        }
        if (infos.isEmpty()) return photoFailed(s, errors.joinToString("; ").ifEmpty { "no photo" })
        if (errors.isNotEmpty()) s.photo.info.put("errors", errors.joinToString("; "))
        if (s.photo.status == CAPTURING) s.photo.end(SAVED)
        update(s)
    }

    private fun photoFailed(s: Session, why: String) {
        if (s.photo.status != CAPTURING) return
        s.photo.end(FAILED, why)
        update(s)
    }

    // ---- audio -------------------------------------------------------------------------------

    private fun startAudio(s: Session) {
        val part = File(s.dir, AUDIO + PART)
        val rec = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(context) else @Suppress("DEPRECATION") MediaRecorder()
        try {
            rec.setAudioSource(MediaRecorder.AudioSource.MIC)
            rec.setOutputFormat(MediaRecorder.OutputFormat.AAC_ADTS)
            rec.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            rec.setAudioChannels(1)
            rec.setAudioSamplingRate(SAMPLE_RATE)
            rec.setAudioEncodingBitRate(BIT_RATE)
            rec.setMaxDuration(AUDIO_MS.toInt())
            rec.setOutputFile(part.absolutePath)
            rec.setOnInfoListener { _, what, _ ->
                if (what == MediaRecorder.MEDIA_RECORDER_INFO_MAX_DURATION_REACHED ||
                    what == MediaRecorder.MEDIA_RECORDER_INFO_MAX_FILESIZE_REACHED
                ) main.post { finishAudio(s, reachedMax = true) }
            }
            rec.setOnErrorListener { _, what, extra ->
                main.post { finishAudio(s, error = "recorder error $what/$extra") }
            }
            rec.prepare()
            rec.start()
        } catch (e: Exception) {
            rec.release()
            part.delete()
            s.audio.end(FAILED, audioStartText(e))
            return
        }
        s.recorder = rec
        s.audioStartedAt = SystemClock.elapsedRealtime()
        s.audio.info = JSONObject()
            .put("format", "aac-adts")
            .put("mime", "audio/aac")
            .put("sampleRate", SAMPLE_RATE)
            .put("bitRate", BIT_RATE)
            .put("channels", 1)
            .put("maxMs", AUDIO_MS)
        // Watchdog in case the max-duration callback never comes.
        s.audioWatchdog = scope.launch { delay(AUDIO_MS + AUDIO_GRACE_MS); finishAudio(s, reachedMax = true) }
    }

    private fun finishAudio(s: Session, reachedMax: Boolean = false, error: String? = null, early: Boolean = false) {
        val rec = s.recorder ?: return
        s.recorder = null
        s.audioWatchdog?.cancel()
        val heard = SystemClock.elapsedRealtime() - s.audioStartedAt
        val durationMs = if (reachedMax) AUDIO_MS else minOf(heard, AUDIO_MS)
        val silenced = Build.VERSION.SDK_INT >= 29 &&
            (try { rec.activeRecordingConfiguration?.isClientSilenced } catch (_: Exception) { null } == true)
        try { rec.stop() } catch (_: RuntimeException) {
            // Throws when stopped right after start or after max duration; the ADTS data is still usable.
        }
        rec.release()

        val part = File(s.dir, AUDIO + PART)
        val done = File(s.dir, AUDIO)
        val kept = part.length() >= MIN_AUDIO_BYTES && part.renameTo(done)
        if (!kept) part.delete()
        s.audio.info.put("durationMs", durationMs).put("bytes", if (kept) done.length() else 0L)
        if (silenced) s.audio.info.put("silencedAtStop", true)
        when {
            !kept -> s.audio.end(FAILED, error ?: "no audio data was recorded (microphone busy or blocked?)")
            error != null -> s.audio.end(PARTIAL, error)
            silenced -> s.audio.end(PARTIAL, "the system muted the microphone (privacy toggle or call)")
            early && durationMs < AUDIO_MS -> s.audio.end(PARTIAL, "stopped early")
            else -> s.audio.end(SAVED)
        }
        if (kept) syncLater(done)
        update(s)
    }

    // ---- session state (main thread only) ----------------------------------------------------

    private fun finish(s: Session) {
        if (s.ended) return
        if (s.photo.status == CAPTURING) {
            s.photoJob?.cancel()
            s.photo.end(CANCELLED, "stopped before the camera delivered a photo")
        }
        if (s.recorder != null) finishAudio(s, early = true) // may already end the session
        if (!s.ended) {
            s.ended = true
            update(s)
        }
    }

    /** Persists and reports the session; ends and settles it once both tracks are done. */
    private fun update(s: Session) {
        if (s.photo.terminal && s.audio.terminal) s.ended = true
        if (s.ended && s.endedAt == 0L) s.endedAt = System.currentTimeMillis()
        if (s.ended && session === s) session = null
        val settled = s.ended && s.photo.terminal && s.audio.terminal
        val snap = snapshot(s)
        activeSnapshot = if (settled) null else snap
        val json = diskJson(s.id, s.createdAt, snap.note, s.input, evidenceJson(s)).toString()
        persist(s.dir, json) { if (settled) live -= s.id }
        deliver(s.onChange, snap)
    }

    private fun snapshot(s: Session) = Incident(
        id = s.id,
        createdAt = s.createdAt,
        photo = File(s.dir, PHOTO).takeIf { s.photo.status == SAVED },
        audio = File(s.dir, AUDIO).takeIf { s.audio.status == SAVED || s.audio.status == PARTIAL },
        metadata = JSONObject(s.input.toString()).put("evidence", evidenceJson(s)),
        capturing = !s.ended,
        note = noteFor(s.ended, s.photo.status, s.photo.error, s.audio.status, s.audio.error,
            s.audio.info.optLong("durationMs", 0L)),
        dir = s.dir,
    )

    private fun evidenceJson(s: Session) = JSONObject()
        .put("version", VERSION)
        .put("state", if (s.ended) "done" else "capturing")
        .put("startedAt", s.createdAt)
        .put("endedAt", if (s.endedAt == 0L) JSONObject.NULL else s.endedAt)
        .put("device", JSONObject()
            .put("manufacturer", Build.MANUFACTURER)
            .put("model", Build.MODEL)
            .put("sdk", Build.VERSION.SDK_INT))
        .put("photo", s.photo.json(PHOTO))
        .put("audio", s.audio.json(AUDIO))

    private fun refuse(id: String, input: JSONObject, onChange: (Incident) -> Unit, why: String) {
        Log.w(TAG, "start($id) refused: $why")
        val note = "Integration: $why"
        val evidence = JSONObject().put("version", VERSION).put("state", "refused").put("error", note)
        deliver(onChange, Incident(id, System.currentTimeMillis(), null, null,
            input.put("evidence", evidence), capturing = false, note = note))
    }

    private fun deliver(cb: (Incident) -> Unit, incident: Incident) {
        try { cb(incident) } catch (e: Exception) { Log.e(TAG, "onChange threw; capture keeps going", e) }
    }

    // ---- disk --------------------------------------------------------------------------------

    private fun persist(dir: File, json: String, after: () -> Unit) {
        val task = Runnable {
            try {
                synchronized(diskLock) {
                    // Never resurrect a deleted incident.
                    if (dir.isDirectory) writeMeta(File(dir, META), json)
                }
            } catch (e: IOException) {
                Log.e(TAG, "meta.json write failed for ${dir.name}", e)
            } finally {
                after()
            }
        }
        val ex = io()
        if (ex == null) task.run() else try { ex.execute(task) } catch (_: RejectedExecutionException) { task.run() }
    }

    private fun syncLater(file: File) {
        val task = Runnable {
            try { RandomAccessFile(file, "rw").use { it.fd.sync() } } catch (_: IOException) {}
        }
        try { io()?.execute(task) } catch (_: RejectedExecutionException) {}
    }

    private fun read(dir: File): Incident = synchronized(diskLock) { readLocked(dir) }

    private fun readLocked(dir: File): Incident {
        val metaFile = File(dir, META)
        val json = try {
            JSONObject(String(AtomicFile(metaFile).readFully(), Charsets.UTF_8))
        } catch (_: Exception) {
            null
        }
        if (json == null) {
            val evidence = JSONObject().put("version", VERSION).put("state", "unreadable")
            return Incident(dir.name, dir.lastModified(), existing(dir, PHOTO), existing(dir, AUDIO),
                JSONObject().put("evidence", evidence), false,
                "Details for this incident are missing or damaged; any saved files are kept.")
        }
        val evidence = json.optJSONObject("evidence") ?: JSONObject()
        if (evidence.optString("state") == "capturing" && dir.name !in live) recover(dir, json, evidence)
        val photo = evidence.optJSONObject("photo") ?: JSONObject()
        val audio = evidence.optJSONObject("audio") ?: JSONObject()
        val input = json.optJSONObject("input") ?: JSONObject()
        return Incident(
            id = dir.name,
            createdAt = json.optLong("createdAt", dir.lastModified()),
            photo = existing(dir, PHOTO),
            audio = existing(dir, AUDIO),
            dir = dir,
            metadata = input.put("evidence", evidence),
            capturing = evidence.optString("state") == "capturing",
            note = json.optString("note", ""),
        )
    }

    /** The app died mid-capture: keep what made it to disk and say so plainly. */
    private fun recover(dir: File, json: JSONObject, evidence: JSONObject) {
        val photo = evidence.optJSONObject("photo") ?: JSONObject().also { evidence.put("photo", it) }
        val audio = evidence.optJSONObject("audio") ?: JSONObject().also { evidence.put("audio", it) }
        File(dir, PHOTO + PART).delete()
        if (File(dir, PHOTO).exists()) {
            photo.put("status", SAVED).remove("error")
        } else if (photo.optString("status") in OPEN) {
            photo.put("status", INTERRUPTED).put("error", "the app closed before the photo was saved")
        }
        val part = File(dir, AUDIO + PART)
        if (part.length() >= MIN_AUDIO_BYTES && part.renameTo(File(dir, AUDIO))) {
            audio.put("status", INTERRUPTED).put("error", "the app closed during recording; the part recorded is kept")
                .put("bytes", File(dir, AUDIO).length())
        } else {
            part.delete()
            if (audio.optString("status") in OPEN) {
                audio.put("status", INTERRUPTED).put("error", "the app closed before any audio was saved")
            }
        }
        evidence.put("state", "interrupted").put("recoveredAt", System.currentTimeMillis())
        json.put("note", noteFor(true, photo.optString("status"), photo.optString("error").ifEmpty { null },
            audio.optString("status"), audio.optString("error").ifEmpty { null }, audio.optLong("durationMs", 0L)))
        json.put("evidence", evidence)
        try { writeMeta(File(dir, META), json.toString()) } catch (e: IOException) {
            Log.e(TAG, "could not record recovery for ${dir.name}", e)
        }
    }

    // ---- helpers -----------------------------------------------------------------------------

    private fun io(): ExecutorService? {
        if (released) return ioExecutor?.takeUnless { it.isShutdown }
        return ioExecutor ?: Executors.newSingleThreadExecutor { r -> Thread(r, "evidence-io") }.also { ioExecutor = it }
    }

    private fun cameraHandler(): Handler {
        val t = cameraThread ?: HandlerThread("evidence-camera").also { it.start(); cameraThread = it }
        return Handler(t.looper)
    }

    private fun granted(permission: String) =
        ContextCompat.checkSelfPermission(app, permission) == PackageManager.PERMISSION_GRANTED

    private fun onMain() = Looper.myLooper() == Looper.getMainLooper()

    private class Track {
        var status = PENDING
        var error: String? = null
        var info = JSONObject()
        val terminal get() = status !in OPEN

        fun end(status: String, error: String? = null) {
            this.status = status
            this.error = error
        }

        fun json(file: String): JSONObject = JSONObject(info.toString())
            .put("status", status)
            .put("file", if (status == SAVED || status == PARTIAL) file else JSONObject.NULL)
            .also { if (error != null) it.put("error", error) }
    }

    private class Session(
        val id: String,
        val createdAt: Long,
        val dir: File,
        val input: JSONObject,
        val onChange: (Incident) -> Unit,
    ) {
        val photo = Track()
        val audio = Track()
        var photoJob: Job? = null
        var recorder: MediaRecorder? = null
        var audioStartedAt = 0L
        var audioWatchdog: Job? = null
        var ended = false
        var endedAt = 0L
    }

    companion object {
        const val AUDIO_MS = 10_000L
        const val PHOTO_TIMEOUT_MS = 5_000L
        const val REAR_SHOTS = 3
        const val FRONT_SHOTS = 2

        private const val TAG = "Evidence"
        private const val VERSION = 1
        private const val DIR = "evidence"
        private const val META = "meta.json"
        private const val PHOTO = "photo.jpg"
        private const val AUDIO = "audio.aac"
        private const val PART = ".part"
        private const val SAMPLE_RATE = 22_050
        private const val BIT_RATE = 32_000  // speech stays clear; 10 s is ~40 KB to send
        private const val AUDIO_GRACE_MS = 1_500L
        private const val MIN_AUDIO_BYTES = 1_024L
        private const val MIN_FREE_BYTES = 8L * 1024 * 1024

        private const val PENDING = "pending"
        private const val CAPTURING = "capturing"
        private const val SAVING = "saving"
        private const val SAVED = "saved"
        private const val PARTIAL = "partial"
        private const val SKIPPED = "skipped"
        private const val FAILED = "failed"
        private const val CANCELLED = "cancelled"
        private const val INTERRUPTED = "interrupted"
        private val OPEN = setOf(PENDING, CAPTURING, SAVING)

        private val ID_RE = Regex("[A-Za-z0-9_-]{1,64}")

        /** Ids capturing anywhere in this process, so list() never "recovers" a live incident. */
        private val live: MutableSet<String> = ConcurrentHashMap.newKeySet()

        private fun existing(dir: File, name: String) = File(dir, name).takeIf { it.isFile && it.length() > 0 }

        private fun writeAtomic(target: File, bytes: ByteArray) {
            val part = File(target.path + PART)
            FileOutputStream(part).use { it.write(bytes); it.fd.sync() }
            if (!part.renameTo(target)) {
                part.delete()
                throw IOException("rename failed")
            }
        }

        private fun writeMeta(file: File, json: String) {
            val af = AtomicFile(file)
            val out = af.startWrite()
            try {
                out.write(json.toByteArray(Charsets.UTF_8))
                af.finishWrite(out) // fsyncs before replacing the old file
            } catch (e: IOException) {
                af.failWrite(out)
                throw e
            }
        }

        private fun diskJson(id: String, createdAt: Long, note: String, input: JSONObject, evidence: JSONObject) =
            JSONObject()
                .put("version", VERSION)
                .put("id", id)
                .put("createdAt", createdAt)
                .put("note", note)
                .put("input", input)
                .put("evidence", evidence)

        private fun describe(e: Exception): String = when (e) {
            is EvidenceError -> e.message ?: "camera failed"
            is CameraAccessException -> EvidenceCamera.accessText(e)
            is SecurityException -> "Integration: ${EvidenceCamera.CAMERA_PERMISSION_TEXT}"
            else -> "camera failed (${e.javaClass.simpleName}${e.message?.let { ": $it" } ?: ""})"
        }

        private fun audioStartText(e: Exception): String = when (e) {
            is SecurityException -> "Integration: RECORD_AUDIO permission not granted; the parent must request it before start()"
            is IOException -> "could not open the audio file (${e.message ?: "disk error"})"
            else -> "microphone unavailable (in use by a call or another app?)"
        }

        private fun noteFor(
            ended: Boolean, photo: String, photoError: String?, audio: String, audioError: String?, audioMs: Long,
        ): String {
            val secs = String.format(java.util.Locale.US, "%.1f", audioMs / 1000.0)
            val p = when (photo) {
                CAPTURING -> "taking photo"
                SAVING -> "saving photo"
                SAVED -> "photo saved"
                SKIPPED -> "no photo: $photoError"
                FAILED -> "photo failed: $photoError"
                CANCELLED -> "no photo: $photoError"
                INTERRUPTED -> "photo lost: $photoError"
                else -> "photo pending"
            }
            val a = when (audio) {
                CAPTURING -> "recording up to ${AUDIO_MS / 1000}s of audio"
                SAVED -> "audio saved (${secs}s)"
                PARTIAL -> "audio saved (${secs}s, $audioError)"
                SKIPPED -> "no audio: $audioError"
                FAILED -> "audio failed: $audioError"
                INTERRUPTED -> "audio cut off: $audioError"
                else -> "audio pending"
            }
            val body = "$p; $a."
            return if (ended) body.replaceFirstChar { it.uppercase() } else "Capturing: $body"
        }
    }
}
