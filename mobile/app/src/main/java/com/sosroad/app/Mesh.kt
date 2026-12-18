package com.sosroad.app

import android.content.Context
import android.location.Location
import android.os.Handler
import android.os.Looper
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * Main-thread mesh API on top of NearbyEngine. Call everything from the main thread; callbacks
 * arrive there too. Every onResult fires exactly once, with 0/false when stopped or not running.
 * Location leaves the phone only while sharing is on, or inside an SOS, call request or hazard.
 */
class Mesh(
  context: Context,
  val onChange: () -> Unit,
  val onAlert: (MeshAlert) -> Unit,
) {
  private val appContext = context.applicationContext
  private val main = Handler(Looper.getMainLooper())
  private var engine: NearbyEngine? = null
  private var session: CoroutineScope? = null
  private var node: MeshNode? = null
  private var released = false
  private var share = false
  private var shareFix: Location? = null

  val peers: List<MeshPeer> get() = node?.peers ?: emptyList()
  var running = false
    private set
  var error: String? = null
    private set
  /** Payload bytes Nearby finished sending / receiving, from the engine's own counters. */
  var sent = 0L
    private set
  var received = 0L
    private set
  val stats: MeshStats get() = node?.stats ?: MeshStats()
  /** Evidence events from the engine: "evidenceHeader" (may carry a thumbnail) and "evidenceFile". */
  var onEvidence: ((Map<String, Any?>) -> Unit)? = null

  fun endpoints(): List<String> = if (running) engine?.connectedEndpoints().orEmpty() else emptyList()

  suspend fun sendFile(endpoint: String, header: JSONObject, file: java.io.File): Boolean =
    engine?.takeIf { running }?.sendFile(endpoint, header, file) ?: false

  suspend fun sendHeader(endpoint: String, header: JSONObject): Boolean =
    engine?.takeIf { running }?.send(endpoint, header.put("__ev", 1).toString()) ?: false

  fun start(deviceId: String, name: String) {
    if (released || running) return
    if (!NearbyEngine.isAvailable(appContext)) {
      error = "Google Play services is missing or out of date, so nearby phones cannot be reached"
      onChange()
      return
    }
    error = null
    val id = deviceId.ifBlank { "unknown" }
    val nearby = engine ?: NearbyEngine(appContext, "com.sosroad.app.mesh.v2") { event -> onMain { handle(event) } }.also { engine = it }
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    session = scope
    val mesh = MeshNode(id, name, MeshTransport { endpoint, text -> nearby.send(endpoint, text) }, scope, onChange, onAlert)
    node = mesh
    if (share) mesh.location(shareFix?.latitude, shareFix?.longitude, true)
    try {
      nearby.start(id, mesh.name)
    } catch (t: Throwable) {
      error = "Could not start nearby: ${t.message}"
      stop()
      return
    }
    running = true
    onChange()
  }

  fun stop() {
    engine?.stop()
    node?.close()
    node = null
    session?.cancel()
    session = null
    running = false
    onChange()
  }

  fun release() {
    if (released) return
    stop()
    engine?.dispose()
    engine = null
    released = true
  }

  /** Call on every fix and whenever the sharing switch changes. Turning sharing off clears us on peers. */
  fun location(fix: Location?, share: Boolean) {
    this.share = share
    shareFix = if (share) fix else null
    node?.location(fix?.latitude, fix?.longitude, share)
  }

  fun endSos() { node?.endSos() }

  fun sendSos(fix: Location?, battery: Int, onResult: (Int) -> Unit) =
    launchOp(0, onResult) { it.sos(fix?.latitude, fix?.longitude, fix?.accuracyM(), battery) }

  /** Measures round trip; the result shows up as MeshPeer.latencyMs via onChange. */
  fun ping(endpoint: String) = launchOp<Long?>(null, {}) { it.ping(endpoint) }

  fun requestCall(endpoint: String, fix: Location?, onResult: (Boolean) -> Unit) =
    launchOp(false, onResult) { it.requestCall(endpoint, fix?.latitude, fix?.longitude, fix?.accuracyM()) }

  fun respondCall(deviceId: String, onResult: (Boolean) -> Unit = {}) =
    launchOp(false, onResult) { it.respondCall(deviceId) }

  fun hazard(lat: Double, lng: Double, kind: String, note: String, onResult: (Int) -> Unit = {}) =
    launchOp(0, onResult) { it.hazard(lat, lng, kind, note) }

  private fun <T> launchOp(fail: T, onResult: (T) -> Unit, block: suspend (MeshNode) -> T) {
    val mesh = node
    val scope = session
    if (mesh == null || scope == null || !running) {
      onResult(fail)
      return
    }
    var done = false
    val finish = { value: T ->
      if (!done) {
        done = true
        onResult(value)
      }
    }
    scope.launch { finish(block(mesh)) }.invokeOnCompletion { onMain { finish(fail) } }
  }

  private fun handle(event: Map<String, Any?>) {
    when (event["type"]) {
      "bytes" -> {
        sent = (event["sent"] as? Number)?.toLong() ?: sent
        received = (event["received"] as? Number)?.toLong() ?: received
        onChange()
        return
      }
      "evidenceHeader", "evidenceFile" -> {
        onEvidence?.invoke(event)
        return
      }
      "error" -> {
        if (!running) return
        error = event["message"] as? String
        onChange()
        return
      }
    }
    val mesh = node ?: return
    val endpoint = event["endpointId"] as? String ?: return
    when (event["type"]) {
      "connected" -> mesh.connected(endpoint, event["deviceId"] as? String ?: "unknown", event["name"] as? String ?: "Unknown")
      "disconnected" -> mesh.disconnected(endpoint)
      "message" -> {
        val envelope = event["envelope"] as? Map<*, *> ?: return
        val text = try {
          JSONObject(envelope).toString()
        } catch (_: Exception) {
          return
        }
        mesh.receive(endpoint, text, (event["bytes"] as? Number)?.toInt() ?: MeshCodec.utf8Size(text))
      }
      // peerFound/peerLost cover unconnected phones; peerFix is the old app's position push, ignored.
    }
  }

  private fun onMain(block: () -> Unit) {
    if (Looper.myLooper() === Looper.getMainLooper()) block() else main.post(block)
  }

  private fun Location.accuracyM(): Int? = if (hasAccuracy()) accuracy.toInt() else null
}
