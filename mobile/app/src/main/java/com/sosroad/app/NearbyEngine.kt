package com.sosroad.app

import android.content.Context
import android.util.Log
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.nearby.Nearby
import com.google.android.gms.nearby.connection.AdvertisingOptions
import com.google.android.gms.nearby.connection.ConnectionInfo
import com.google.android.gms.nearby.connection.ConnectionLifecycleCallback
import com.google.android.gms.nearby.connection.ConnectionResolution
import com.google.android.gms.nearby.connection.ConnectionsClient
import com.google.android.gms.nearby.connection.ConnectionsStatusCodes
import com.google.android.gms.nearby.connection.DiscoveredEndpointInfo
import com.google.android.gms.nearby.connection.DiscoveryOptions
import com.google.android.gms.nearby.connection.EndpointDiscoveryCallback
import com.google.android.gms.nearby.connection.Payload
import com.google.android.gms.nearby.connection.PayloadCallback
import com.google.android.gms.nearby.connection.PayloadTransferUpdate
import com.google.android.gms.nearby.connection.Strategy
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicLong
import kotlin.random.Random

class NearbyEngine(
  context: Context,
  private val serviceId: String = SERVICE_ID,
  private val emit: (Map<String, Any?>) -> Unit
) {
  private class PeerRecord(
    val endpointId: String,
    var name: String,
    var deviceId: String,
    val firstSeen: Long,
    var lastSeen: Long,
    var lastFix: Map<String, Any?>? = null
  ) {
    fun toMap(): Map<String, Any?> {
      val result = LinkedHashMap<String, Any?>()
      result["endpointId"] = endpointId
      result["name"] = name
      result["deviceId"] = deviceId
      result["firstSeen"] = firstSeen
      result["lastSeen"] = lastSeen
      lastFix?.let { result["lastFix"] = it }
      return result
    }
  }

  private val client: ConnectionsClient = Nearby.getConnectionsClient(context)
  private val strategy: Strategy = Strategy.P2P_CLUSTER
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

  private val lock = Any()
  private val peers = LinkedHashMap<String, PeerRecord>()
  private val connected = LinkedHashSet<String>()
  private val pending = LinkedHashSet<String>()
  private val discovered = HashSet<String>()
  private val connectionRetries = HashMap<String, Int>()
  private val retryScheduled = HashSet<String>()
  private class Transfer(val endpointId: String, val result: CompletableDeferred<Boolean>)

  private val transfers = ConcurrentHashMap<Long, Transfer>()
  /** Evidence files arriving, and the small JSON header sent just before each one. */
  private val incomingFiles = ConcurrentHashMap<Long, Pair<String, Payload>>()
  private val fileHeaders = ConcurrentHashMap<Long, JSONObject>()
  private var generation = 0L
  private val endpointNames = ConcurrentHashMap<String, String>()

  private val bytesSent = AtomicLong(0L)
  private val bytesReceived = AtomicLong(0L)

  @Volatile
  private var running = false

  @Volatile
  private var advertising = false

  @Volatile
  private var discovering = false

  @Volatile
  private var localDeviceId = "unknown"

  @Volatile
  private var localName = "SOS Road user"

  @Volatile
  private var localFix: Map<String, Any?>? = null

  private val connectionLifecycleCallback = object : ConnectionLifecycleCallback() {
    override fun onConnectionInitiated(endpointId: String, connectionInfo: ConnectionInfo) {
      try {
        if (!running) return
        endpointNames[endpointId] = connectionInfo.endpointName
        synchronized(lock) { pending.add(endpointId) }
        client.acceptConnection(endpointId, payloadCallback)
          .addOnFailureListener { error ->
            synchronized(lock) { pending.remove(endpointId) }
            onError("acceptConnection failed: ${error.message}")
            scheduleConnectionRetry(endpointId)
          }
      } catch (throwable: Throwable) {
        onError("onConnectionInitiated: ${throwable.message}")
      }
    }

    override fun onConnectionResult(endpointId: String, resolution: ConnectionResolution) {
      try {
        if (!running) return
        synchronized(lock) { pending.remove(endpointId) }
        if (resolution.status.statusCode != ConnectionsStatusCodes.STATUS_OK) {
          onError("connection failed (${resolution.status.statusCode})")
          scheduleConnectionRetry(endpointId)
          return
        }
        synchronized(lock) {
          connected.add(endpointId)
          connectionRetries.remove(endpointId)
        }
        val identity = parseEndpointName(endpointNames[endpointId])
        upsertPeer(endpointId, identity.second, identity.first)
        emit(
          mapOf(
            "type" to "connected",
            "endpointId" to endpointId,
            "name" to identity.second,
            "deviceId" to identity.first
          )
        )
        sendLocalFixTo(endpointId)
      } catch (throwable: Throwable) {
        onError("onConnectionResult: ${throwable.message}")
      }
    }

    override fun onDisconnected(endpointId: String) {
      try {
        synchronized(lock) {
          connected.remove(endpointId)
          pending.remove(endpointId)
          peers.remove(endpointId)
        }
        // Fail sends to this endpoint now instead of letting each wait for its timeout.
        transfers.values.filter { it.endpointId == endpointId }.forEach { it.result.complete(false) }
        if (!running) return
        emit(mapOf("type" to "disconnected", "endpointId" to endpointId))
        scheduleConnectionRetry(endpointId)
      } catch (throwable: Throwable) {
        onError("onDisconnected: ${throwable.message}")
      }
    }
  }

  private val payloadCallback = object : PayloadCallback() {
    override fun onPayloadReceived(endpointId: String, payload: Payload) {
      try {
        if (!running) return
        if (payload.type == Payload.Type.FILE) { incomingFiles[payload.id] = endpointId to payload; return }
        if (payload.type != Payload.Type.BYTES) return
        val bytes = payload.asBytes() ?: return
        bytesReceived.addAndGet(bytes.size.toLong())
        emitBytes()
        handleIncomingBytes(endpointId, bytes)
      } catch (throwable: Throwable) {
        onError("onPayloadReceived: ${throwable.message}")
      }
    }

    override fun onPayloadTransferUpdate(endpointId: String, update: PayloadTransferUpdate) {
      if (update.status == PayloadTransferUpdate.Status.IN_PROGRESS) return
      transfers.remove(update.payloadId)?.result?.complete(update.status == PayloadTransferUpdate.Status.SUCCESS)
      val incoming = incomingFiles.remove(update.payloadId) ?: return
      if (update.status != PayloadTransferUpdate.Status.SUCCESS) return
      val meta = fileHeaders.remove(update.payloadId) ?: return
      bytesReceived.addAndGet(update.totalBytes)
      emitBytes()
      emit(mapOf("type" to "evidenceFile", "endpointId" to endpointId, "meta" to meta, "payload" to incoming.second))
    }
  }

  private val discoveryCallback = object : EndpointDiscoveryCallback() {
    override fun onEndpointFound(endpointId: String, info: DiscoveredEndpointInfo) {
      try {
        if (!running) return
        synchronized(lock) { discovered.add(endpointId) }
        endpointNames[endpointId] = info.endpointName
        val identity = parseEndpointName(info.endpointName)
        upsertPeer(endpointId, identity.second, identity.first)
        synchronized(lock) { peers[endpointId]?.toMap() }?.let { peer ->
          emit(mapOf("type" to "peerFound", "peer" to peer))
        }
        if (localDeviceId <= identity.first || identity.first == "unknown") {
          requestConnectionIfNeeded(endpointId)
        } else {
          // Give the preferred initiator a head start without requiring discovery in both directions.
          scheduleConnectionRetry(endpointId)
        }
      } catch (throwable: Throwable) {
        onError("onEndpointFound: ${throwable.message}")
      }
    }

    override fun onEndpointLost(endpointId: String) {
      try {
        val stillConnected = synchronized(lock) {
          discovered.remove(endpointId)
          connectionRetries.remove(endpointId)
          if (endpointId !in connected && endpointId !in pending) endpointNames.remove(endpointId)
          endpointId in connected
        }
        if (stillConnected) return
        synchronized(lock) { peers.remove(endpointId) }
        emit(mapOf("type" to "peerLost", "endpointId" to endpointId))
      } catch (throwable: Throwable) {
        onError("onEndpointLost: ${throwable.message}")
      }
    }
  }

  fun start(deviceId: String, name: String) {
    if (running) {
      if (deviceId.isNotBlank()) localDeviceId = deviceId
      if (name.isNotBlank()) localName = name
      return
    }
    localDeviceId = deviceId.ifBlank { "unknown" }
    localName = name.ifBlank { "SOS Road user" }
    running = true
    startAdvertising()
    startDiscovery()
  }

  fun stop() {
    running = false
    runCatching { client.stopAdvertising() }
    runCatching { client.stopDiscovery() }
    runCatching { client.stopAllEndpoints() }
    synchronized(lock) {
      generation += 1
      advertising = false
      discovering = false
      discovered.clear()
      connectionRetries.clear()
      retryScheduled.clear()
      endpointNames.clear()
      transfers.values.forEach { it.result.complete(false) }
      transfers.clear()
      connected.clear()
      pending.clear()
      peers.clear()
    }
  }

  fun dispose() {
    stop()
    scope.cancel()
  }

  fun publishFix(fix: Map<String, Any?>) {
    val parsed = parseFixMap(fix) ?: return
    localFix = parsed
  }

  fun getPeers(): List<Map<String, Any?>> =
    synchronized(lock) { peers.values.filter { it.endpointId in connected }.map { it.toMap() } }

  /**
   * Sends one evidence file: a small JSON header (BYTES) first so the receiver knows what it is
   * and its SHA-256, then the file itself (FILE payload, which Nearby moves over the fastest link
   * it has, upgrading to Wi-Fi when it can). Returns true once the whole file has arrived.
   */
  suspend fun sendFile(endpointId: String, header: JSONObject, file: java.io.File): Boolean {
    if (!synchronized(lock) { endpointId in connected }) return false
    val payload = try { Payload.fromFile(file) } catch (e: Exception) { onError("file: ${e.message}"); return false }
    header.put("__ev", 1).put("pid", payload.id)
    if (!sendBytes(endpointId, header.toString().toByteArray(Charsets.UTF_8))) { payload.close(); return false }
    val result = CompletableDeferred<Boolean>()
    transfers[payload.id] = Transfer(endpointId, result)
    return try {
      client.sendPayload(endpointId, payload).addOnFailureListener { result.complete(false) }
      val ok = withTimeoutOrNull(transferTimeoutMs(file.length().toInt())) { result.await() } == true
      if (!ok) runCatching { client.cancelPayload(payload.id) }
      if (ok) { bytesSent.addAndGet(file.length()); emitBytes() }
      ok
    } finally {
      transfers.remove(payload.id)
    }
  }

  /** Endpoints with an open connection right now. */
  fun connectedEndpoints(): List<String> = synchronized(lock) { connected.toList() }

  suspend fun send(endpointId: String, json: String): Boolean =
    sendBytes(endpointId, json.toByteArray(Charsets.UTF_8))

  suspend fun broadcast(json: String): Int = kotlinx.coroutines.coroutineScope {
    val bytes = json.toByteArray(Charsets.UTF_8)
    val targets = synchronized(lock) { connected.toList() }
    targets.map { endpointId -> async { sendBytes(endpointId, bytes) } }
      .awaitAll()
      .count { it }
  }

  private suspend fun sendBytes(endpointId: String, bytes: ByteArray): Boolean {
    if (bytes.size > MAX_PAYLOAD_BYTES) {
      onError("payload too large: ${bytes.size} > $MAX_PAYLOAD_BYTES bytes")
      return false
    }
    if (!synchronized(lock) { endpointId in connected }) return false

    val payload = Payload.fromBytes(bytes)
    val result = CompletableDeferred<Boolean>()
    transfers[payload.id] = Transfer(endpointId, result)
    return try {
      client.sendPayload(endpointId, payload).addOnFailureListener { error ->
        onError("sendPayload failed: ${error.message}")
        result.complete(false)
      }.addOnCanceledListener { result.complete(false) }
      val sent = withTimeoutOrNull(transferTimeoutMs(bytes.size)) { result.await() }
      if (sent == null) {
        // Cancel so a send reported as failed cannot still arrive later as a surprise copy.
        runCatching { client.cancelPayload(payload.id) }
        onError("sendPayload timed out after ${transferTimeoutMs(bytes.size)} ms (${bytes.size} bytes)")
      }
      if (sent == true) {
        bytesSent.addAndGet(bytes.size.toLong())
        emitBytes()
      }
      sent == true
    } catch (cancelled: kotlinx.coroutines.CancellationException) {
      throw cancelled
    } catch (error: Exception) {
      onError("sendPayload: ${error.message}")
      false
    } finally {
      transfers.remove(payload.id)
    }
  }

  private fun startAdvertising(attempt: Int = 0) {
    if (!running) return
    val shouldStart = synchronized(lock) {
      if (advertising) false else {
        advertising = true
        true
      }
    }
    if (!shouldStart) return
    val session = synchronized(lock) { generation }

    val options = AdvertisingOptions.Builder().setStrategy(strategy).build()
    val endpointName = "$localDeviceId|$localName"
    try {
      client.startAdvertising(endpointName, serviceId, connectionLifecycleCallback, options)
        .addOnFailureListener { error ->
          if (!running || synchronized(lock) { session != generation }) return@addOnFailureListener
          synchronized(lock) { advertising = false }
          onError("startAdvertising failed: ${error.message}")
          scheduleRestart(session, attempt) { startAdvertising(attempt + 1) }
        }
    } catch (throwable: Throwable) {
      synchronized(lock) { advertising = false }
      onError("startAdvertising: ${throwable.message}")
      scheduleRestart(session, attempt) { startAdvertising(attempt + 1) }
    }
  }

  private fun startDiscovery(attempt: Int = 0) {
    if (!running) return
    val shouldStart = synchronized(lock) {
      if (discovering) false else {
        discovering = true
        true
      }
    }
    if (!shouldStart) return
    val session = synchronized(lock) { generation }

    val options = DiscoveryOptions.Builder().setStrategy(strategy).build()
    try {
      client.startDiscovery(serviceId, discoveryCallback, options)
        .addOnFailureListener { error ->
          if (!running || synchronized(lock) { session != generation }) return@addOnFailureListener
          synchronized(lock) { discovering = false }
          onError("startDiscovery failed: ${error.message}")
          scheduleRestart(session, attempt) { startDiscovery(attempt + 1) }
        }
    } catch (throwable: Throwable) {
      synchronized(lock) { discovering = false }
      onError("startDiscovery: ${throwable.message}")
      scheduleRestart(session, attempt) { startDiscovery(attempt + 1) }
    }
  }

  private fun scheduleRestart(session: Long, attempt: Int, block: () -> Unit) {
    if (!running) return
    scope.launch {
      delay(RESTART_DELAY_MS shl attempt.coerceAtMost(4))
      if (running && synchronized(lock) { session == generation }) block()
    }
  }

  private fun requestConnectionIfNeeded(endpointId: String) {
    if (!running) return
    val proceed = synchronized(lock) {
      if (endpointId !in discovered || endpointId in connected || endpointId in pending) {
        false
      } else {
        pending.add(endpointId)
        true
      }
    }
    if (!proceed) return

    val localEndpointName = "$localDeviceId|$localName"
    try {
      client.requestConnection(localEndpointName, endpointId, connectionLifecycleCallback)
        .addOnFailureListener { error ->
          // Both phones dialled at once and the other side's connection won. Its handshake is
          // still running, so keep the endpoint pending instead of dialling again mid-setup.
          if ((error as? ApiException)?.statusCode ==
              ConnectionsStatusCodes.STATUS_ALREADY_CONNECTED_TO_ENDPOINT) return@addOnFailureListener
          synchronized(lock) { pending.remove(endpointId) }
          onError("requestConnection failed: ${error.message}")
          scheduleConnectionRetry(endpointId)
        }
    } catch (throwable: Throwable) {
      synchronized(lock) { pending.remove(endpointId) }
      onError("requestConnection: ${throwable.message}")
      scheduleConnectionRetry(endpointId)
    }
  }

  private fun scheduleConnectionRetry(endpointId: String) {
    val retry = synchronized(lock) {
      if (!running || endpointId !in discovered || endpointId in connected ||
          !retryScheduled.add(endpointId)) return
      val attempt = connectionRetries[endpointId] ?: 0
      connectionRetries[endpointId] = (attempt + 1).coerceAtMost(5)
      generation to retryDelayMs(endpointId, attempt)
    }
    scope.launch {
      delay(retry.second)
      synchronized(lock) {
        if (retry.first != generation) return@launch
        retryScheduled.remove(endpointId)
      }
      requestConnectionIfNeeded(endpointId)
    }
  }

  // Both phones see the same disconnect at the same moment. With equal fixed backoff they
  // would redial each other in lockstep and collide on every attempt, so the phone with the
  // higher device id waits an extra head start and every delay gets random jitter.
  private fun retryDelayMs(endpointId: String, attempt: Int): Long {
    val base = RETRY_BASE_MS shl attempt
    val remoteId = parseEndpointName(endpointNames[endpointId]).first
    val preferred = remoteId == "unknown" || localDeviceId <= remoteId
    val headStart = if (preferred) 0L else RETRY_HEAD_START_MS
    return base + headStart + Random.nextLong(base / 2 + 1)
  }

  // A 30 KB payload can take well over 5 s on a Bluetooth LE only link.
  private fun transferTimeoutMs(size: Int): Long =
    TRANSFER_BASE_TIMEOUT_MS + size.toLong() * 1000L / TRANSFER_MIN_BYTES_PER_SEC

  private fun sendLocalFixTo(endpointId: String) {
    val fix = localFix ?: return
    val payload = JSONObject()
    payload.put("__sosNearbyFix", true)
    for ((key, value) in fix) {
      payload.put(key, value)
    }
    val bytes = payload.toString().toByteArray(Charsets.UTF_8)
    if (bytes.size > MAX_PAYLOAD_BYTES) return
    scope.launch { sendBytes(endpointId, bytes) }
  }

  private fun handleIncomingBytes(endpointId: String, bytes: ByteArray) {
    val text = String(bytes, Charsets.UTF_8)
    val json = try {
      JSONObject(text)
    } catch (throwable: Throwable) {
      return
    }

    if (json.has("__ev")) {
      if (json.has("pid")) fileHeaders[json.getLong("pid")] = json
      emit(mapOf("type" to "evidenceHeader", "endpointId" to endpointId, "meta" to json))
      return
    }

    if (json.optBoolean("__sosNearbyFix", false)) {
      parseFixJson(json)?.let { fix -> onPeerFix(endpointId, fix) }
      return
    }

    synchronized(lock) { peers[endpointId]?.lastSeen = System.currentTimeMillis() }

    val envelope = jsonToAny(json)
    emit(
      mapOf(
        "type" to "message",
        "endpointId" to endpointId,
        "envelope" to envelope,
        "bytes" to bytes.size
      )
    )
  }

  private fun onPeerFix(endpointId: String, fix: Map<String, Any?>) {
    val now = System.currentTimeMillis()
    synchronized(lock) {
      peers[endpointId]?.let { peer ->
        peer.lastFix = fix
        peer.lastSeen = now
      }
    }
    emit(mapOf("type" to "peerFix", "endpointId" to endpointId, "fix" to fix))
  }

  private fun upsertPeer(endpointId: String, name: String, deviceId: String) {
    val now = System.currentTimeMillis()
    synchronized(lock) {
      val existing = peers[endpointId]
      if (existing == null) {
        peers[endpointId] = PeerRecord(endpointId, name, deviceId, now, now)
      } else {
        if (name.isNotBlank()) existing.name = name
        if (deviceId.isNotBlank()) existing.deviceId = deviceId
        existing.lastSeen = now
      }
    }
  }

  private fun emitBytes() {
    emit(
      mapOf(
        "type" to "bytes",
        "sent" to bytesSent.get(),
        "received" to bytesReceived.get()
      )
    )
  }

  private fun onError(message: String) {
    Log.w(TAG, message)
    try {
      emit(mapOf("type" to "error", "message" to message))
    } catch (throwable: Throwable) {
      Log.w(TAG, "failed to emit error: ${throwable.message}")
    }
  }

  private fun parseEndpointName(rawName: String?): Pair<String, String> {
    val value = rawName.orEmpty()
    if (value.isBlank()) return "unknown" to "Unknown"
    val separator = value.indexOf('|')
    if (separator <= 0) return "unknown" to value
    val deviceId = value.substring(0, separator).ifBlank { "unknown" }
    val name = value.substring(separator + 1).ifBlank { "Unknown" }
    return deviceId to name
  }

  private fun parseFixMap(source: Map<String, Any?>): Map<String, Any?>? {
    val lat = (source["lat"] as? Number)?.toDouble() ?: return null
    val lng = (source["lng"] as? Number)?.toDouble() ?: return null
    val fix = LinkedHashMap<String, Any?>()
    fix["lat"] = lat
    fix["lng"] = lng
    (source["accuracyM"] as? Number)?.let { fix["accuracyM"] = it.toDouble() }
    (source["speedMps"] as? Number)?.let { fix["speedMps"] = it.toDouble() }
    (source["altitudeM"] as? Number)?.let { fix["altitudeM"] = it.toDouble() }
    (source["headingDeg"] as? Number)?.let { fix["headingDeg"] = it.toDouble() }
    fix["timestamp"] = (source["timestamp"] as? Number)?.toLong() ?: System.currentTimeMillis()
    return fix
  }

  private fun parseFixJson(json: JSONObject): Map<String, Any?>? {
    if (!json.has("lat") || !json.has("lng")) return null
    val fix = LinkedHashMap<String, Any?>()
    fix["lat"] = json.optDouble("lat")
    fix["lng"] = json.optDouble("lng")
    if (json.has("accuracyM")) fix["accuracyM"] = json.optDouble("accuracyM")
    if (json.has("speedMps")) fix["speedMps"] = json.optDouble("speedMps")
    if (json.has("altitudeM")) fix["altitudeM"] = json.optDouble("altitudeM")
    if (json.has("headingDeg")) fix["headingDeg"] = json.optDouble("headingDeg")
    fix["timestamp"] = if (json.has("timestamp")) json.optLong("timestamp") else System.currentTimeMillis()
    return fix
  }

  private fun jsonToAny(value: Any?): Any? = when (value) {
    null, JSONObject.NULL -> null
    is JSONObject -> {
      val map = LinkedHashMap<String, Any?>()
      val keys = value.keys()
      while (keys.hasNext()) {
        val key = keys.next()
        map[key] = jsonToAny(value.opt(key))
      }
      map
    }
    is JSONArray -> {
      val list = ArrayList<Any?>()
      for (index in 0 until value.length()) {
        list.add(jsonToAny(value.opt(index)))
      }
      list
    }
    else -> value
  }

  companion object {
    const val SERVICE_ID = "com.sosroad.app.mesh"
    const val MAX_PAYLOAD_BYTES = 30000

    private const val TAG = "SosNearby"
    private const val RESTART_DELAY_MS = 2000L
    private const val RETRY_BASE_MS = 1000L
    private const val RETRY_HEAD_START_MS = 3000L
    private const val TRANSFER_BASE_TIMEOUT_MS = 5000L
    private const val TRANSFER_MIN_BYTES_PER_SEC = 2000L

    fun isAvailable(context: Context): Boolean = runCatching {
      GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context) == ConnectionResult.SUCCESS
    }.getOrDefault(false)
  }
}
