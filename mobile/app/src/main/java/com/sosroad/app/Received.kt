package com.sosroad.app

import android.content.Context
import android.os.Build
import android.util.Base64
import android.util.Log
import com.google.android.gms.nearby.connection.Payload
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.Executors

/**
 * Evidence other phones sent us during their SOS. Kept in app storage (never uploaded, never
 * backed up) with a manifest of who sent what, when and where, plus the SHA-256 the sender
 * computed and whether our copy matches it, so it can be handed to investigators intact.
 */
internal class Received(private val app: Context) {
    data class Folder(val dir: File, val manifest: JSONObject) {
        val files: List<File> get() = dir.listFiles { f -> f.isFile && f.name != MANIFEST }?.sortedBy { it.name }.orEmpty()
        val photos: List<File> get() = files.filter { it.name.endsWith(".jpg") && !(it.name.startsWith("thumb-") && hasFull(it)) }
        private fun hasFull(thumb: File) = files.any { it.name.endsWith(".jpg") && !it.name.startsWith("thumb-") }
    }

    private val root = File(app.noBackupFilesDir, "received")
    private val io = Executors.newSingleThreadExecutor()

    /** Header-only messages: thumbnails ride inside them so the first picture lands in one hop. */
    fun header(meta: JSONObject, done: (String?) -> Unit) = io.execute {
        val thumb = meta.optString("thumb")
        if (thumb.isEmpty()) return@execute
        val result = runCatching {
            val bytes = Base64.decode(thumb, Base64.NO_WRAP)
            val dir = folder(meta)
            val name = "thumb-" + safe(meta.optString("name", "photo.jpg"))
            File(dir, name).writeBytes(bytes)
            record(dir, meta, name, bytes.size.toLong(), sha256(bytes) == meta.optString("sha256"))
            meta.optString("from")
        }.onFailure { Log.w(TAG, "thumb", it) }.getOrNull()
        done(result)
    }

    fun file(meta: JSONObject, payload: Payload, done: (String?) -> Unit) = io.execute {
        val result = runCatching {
            val dir = folder(meta)
            val name = safe(meta.optString("name", "file.bin"))
            val out = File(dir, name)
            val src = payload.asFile() ?: error("no file in payload")
            if (Build.VERSION.SDK_INT >= 29) {
                val uri = src.asUri() ?: error("no uri")
                app.contentResolver.openInputStream(uri)!!.use { input -> out.outputStream().use { input.copyTo(it) } }
                runCatching { app.contentResolver.delete(uri, null, null) }
            } else {
                @Suppress("DEPRECATION") val f = src.asJavaFile() ?: error("no file")
                f.copyTo(out, overwrite = true); f.delete()
            }
            val ok = sha256(out) == meta.optString("sha256")
            record(dir, meta, name, out.length(), ok)
            meta.optString("from")
        }.onFailure { Log.w(TAG, "file", it) }.getOrNull()
        runCatching { payload.close() }
        done(result)
    }

    fun list(): List<Folder> = (root.listFiles { f -> f.isDirectory } ?: emptyArray()).mapNotNull { d ->
        runCatching { Folder(d, JSONObject(File(d, MANIFEST).readText())) }.getOrNull()
    }.sortedByDescending { it.manifest.optLong("receivedAt") }

    fun delete(folder: Folder) = folder.dir.deleteRecursively()

    @Synchronized private fun folder(meta: JSONObject): File {
        val id = safe(meta.optString("from_id", "x") + "-" + meta.optString("incident", "sos"))
        return File(root, id).apply { mkdirs() }
    }

    @Synchronized private fun record(dir: File, meta: JSONObject, name: String, bytes: Long, verified: Boolean) {
        val file = File(dir, MANIFEST)
        val m = runCatching { JSONObject(file.readText()) }.getOrElse {
            JSONObject().put("incident", meta.optString("incident")).put("from", meta.optString("from"))
                .put("fromDevice", meta.optString("from_id")).put("startedAt", meta.optLong("startedAt"))
                .put("receivedAt", System.currentTimeMillis()).put("files", JSONArray())
                .put("note", "Received over SOS Road nearby link. sha256 is the sender's hash; verified means this copy matches it.")
        }
        if (meta.has("lat")) m.put("lat", meta.optDouble("lat")).put("lng", meta.optDouble("lng")).put("accuracyM", meta.optInt("acc"))
        m.getJSONArray("files").put(JSONObject().put("name", name).put("kind", meta.optString("kind")).put("bytes", bytes)
            .put("sha256", meta.optString("sha256")).put("verified", verified).put("receivedAt", System.currentTimeMillis())
            .put("capturedAt", meta.optLong("capturedAt")))
        m.put("updatedAt", System.currentTimeMillis())
        file.writeText(m.toString(2))
    }

    companion object {
        private const val TAG = "Received"
        const val MANIFEST = "manifest.json"
        private fun safe(s: String) = s.replace(Regex("[^A-Za-z0-9._-]"), "_").take(80)
        fun sha256(bytes: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
        fun sha256(file: File): String {
            val md = MessageDigest.getInstance("SHA-256")
            file.inputStream().use { input -> val buf = ByteArray(64 * 1024); while (true) { val n = input.read(buf); if (n < 0) break; md.update(buf, 0, n) } }
            return md.digest().joinToString("") { "%02x".format(it) }
        }
    }
}
