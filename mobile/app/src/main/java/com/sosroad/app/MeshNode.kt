package com.sosroad.app

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.cancel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/** Sends one message to one connected endpoint. True only when the transfer really completed. */
fun interface MeshTransport {
  suspend fun send(endpoint: String, text: String): Boolean
}

/**
 * Transport-free mesh logic: validation, dedupe, replay and rate limits, relaying, pings,
 * opt-in position beacons and SOS/call/hazard alerts.
 *
 * Confine every call to one thread (the main thread in the app, runBlocking in tests).
 * Public suspend operations run inside the node's job, so close() settles them with their
 * failure value (0, false or null) instead of leaving callers waiting.
 */
class MeshNode(
  val deviceId: String,
  name: String,
  private val transport: MeshTransport,
  parent: CoroutineScope,
  private val onChange: () -> Unit = {},
  private val onAlert: (MeshAlert) -> Unit = {},
  private val clock: () -> Long = System::currentTimeMillis,
  private val ticks: () -> Long = System::nanoTime,
  val practice: Boolean = false,
) {
  private class Link(val endpoint: String, val deviceId: String, val name: String) {
    var lat: Double? = null
    var lng: Double? = null
    var latencyMs: Long? = null
  }

  private class Probe(val id: String, val start: Long, val result: CompletableDeferred<Long?>)

  val name: String = MeshCodec.cleanText(name, MeshCodec.MAX_NAME) ?: "SOS Road user"

  private val job = SupervisorJob(parent.coroutineContext[Job])
  private val scope = CoroutineScope(parent.coroutineContext + job)
  private val links = LinkedHashMap<String, Link>()
  private val seen = LinkedHashMap<String, Long>()
  private val recent = HashMap<String, ArrayDeque<Long>>()
  private val probes = HashMap<String, Probe>()
  private val callRequests = LinkedHashMap<String, String>()
  private val counters = MeshStats()

  private var sharing = false
  private var fixLat: Double? = null
  private var fixLng: Double? = null
  private var beaconLat: Double? = null
  private var beaconLng: Double? = null
  private var beaconAt = 0L
  private var positionShared = false
  private var ownSos: MeshMessage? = null

  var closed = false
    private set

  val peers: List<MeshPeer>
    get() = links.values.map { MeshPeer(it.endpoint, it.name, it.latencyMs, it.lat, it.lng, it.deviceId) }

  val stats: MeshStats get() = counters.copy()

  fun connected(endpoint: String, peerDeviceId: String, peerName: String) {
    if (closed) return
    val old = links[endpoint]
    val link = Link(endpoint, peerDeviceId, MeshCodec.cleanText(peerName, MeshCodec.MAX_NAME) ?: "Unknown")
    if (old != null && old.deviceId == peerDeviceId) {
      link.lat = old.lat
      link.lng = old.lng
      link.latencyMs = old.latencyMs
    }
    links[endpoint] = link
    val lat = fixLat
    val lng = fixLng
    if (sharing && lat != null && lng != null) {
      positionShared = true
      launchSend(listOf(endpoint), beacon(lat, lng))
    }
    // A phone that comes into range shortly after our SOS still gets it. Same id, so no repeats.
    ownSos?.takeIf { clock() - it.sentAt < RESEND_SOS_MS }?.let { launchSend(listOf(endpoint), MeshCodec.encode(it)) }
    onChange()
  }

  fun disconnected(endpoint: String) {
    links.remove(endpoint) ?: return
    probes.remove(endpoint)?.result?.complete(null)
    onChange()
  }

  fun receive(endpoint: String, text: String, size: Int = MeshCodec.utf8Size(text)) {
    if (closed) return
    counters.receivedMessages++
    counters.receivedBytes += size
    val now = clock()
    val msg = MeshCodec.decode(text, now)
    if (msg == null) {
      counters.rejected++
      return
    }
    if (msg.from == deviceId) {
      counters.echoes++
      return
    }
    val link = links[endpoint] ?: if (msg.hops == 0) {
      // Payload raced ahead of our own connection callback; connected() keeps what we learn here.
      Link(endpoint, msg.from, msg.name ?: "Unknown").also { links[endpoint] = it }
    } else {
      counters.rejected++
      return
    }
    when (msg.kind) {
      MeshKind.BEACON -> {
        link.lat = msg.lat
        link.lng = msg.lng
        onChange()
      }
      MeshKind.PING -> {
        if (!allow("ping:$endpoint", now)) {
          counters.rateLimited++
          return
        }
        launchSend(listOf(endpoint), MeshCodec.encode(MeshMessage(MeshKind.PONG, MeshCodec.newId(), deviceId, now, ref = msg.id)))
      }
      MeshKind.PONG -> {
        val probe = probes[endpoint]
        if (probe != null && probe.id == msg.ref) probe.result.complete((ticks() - probe.start) / 1_000_000L)
      }
      else -> handleRelayable(endpoint, link, msg, now)
    }
  }

  /** Opt-in live position. share=false clears our position on every connected peer, once. */
  fun location(lat: Double?, lng: Double?, share: Boolean) {
    if (closed) return
    if (!share) {
      sharing = false
      fixLat = null
      fixLng = null
      beaconLat = null
      beaconLng = null
      if (positionShared) {
        positionShared = false
        launchSend(links.keys.toList(), MeshCodec.encode(MeshMessage(MeshKind.BEACON, MeshCodec.newId(), deviceId, clock())))
      }
      return
    }
    sharing = true
    if (lat == null || lng == null || !MeshCodec.validCoords(lat, lng)) return
    fixLat = lat
    fixLng = lng
    if (links.isEmpty()) return
    val now = clock()
    val moved = beaconLat?.let { MeshCodec.meters(it, beaconLng ?: return@let null, lat, lng) }
    val due = moved == null || moved >= MOVE_M || (now - beaconAt >= REFRESH_MS && moved >= MIN_MOVE_M)
    if (!due) return
    beaconLat = lat
    beaconLng = lng
    beaconAt = now
    positionShared = true
    launchSend(links.keys.toList(), beacon(lat, lng))
  }

  /** Stop forwarding this incident to late arrivals when the user ends it. */
  fun endSos() { ownSos = null }

  /** Returns how many connected phones got the SOS directly. Relays carry it further. */
  suspend fun sos(lat: Double?, lng: Double?, accuracyM: Int?, battery: Int?): Int = op(0) {
    val hasFix = lat != null && lng != null && MeshCodec.validCoords(lat, lng)
    val msg = MeshMessage(
      MeshKind.SOS, MeshCodec.newId(), deviceId, clock(), ttl = MeshCodec.MAX_TTL, name = name,
      lat = if (hasFix) lat else null, lng = if (hasFix) lng else null,
      accuracyM = if (hasFix) accuracyM?.coerceIn(0, 100_000) else null,
      battery = battery?.takeIf { it in 0..100 },
    )
    remember(msg)
    ownSos = msg
    fanOut(links.keys.toList(), MeshCodec.encode(msg))
  }

  suspend fun hazard(lat: Double, lng: Double, kind: String, note: String?): Int = op(0) {
    if (!MeshCodec.validCoords(lat, lng)) return@op 0
    val tag = kind.lowercase().filter { it in 'a'..'z' || it in '0'..'9' || it == '-' || it == '_' }.take(24).ifEmpty { "other" }
    val msg = MeshMessage(
      MeshKind.HAZARD, MeshCodec.newId(), deviceId, clock(), ttl = MeshCodec.MAX_TTL, name = name,
      lat = lat, lng = lng, note = MeshCodec.cleanText(note, MeshCodec.MAX_NOTE), tag = tag,
    )
    remember(msg)
    fanOut(links.keys.toList(), MeshCodec.encode(msg))
  }

  /** Direct only: asks one neighbour to place a call for us. True when the transfer completed. */
  suspend fun requestCall(endpoint: String, lat: Double?, lng: Double?, accuracyM: Int?): Boolean = op(false) {
    if (endpoint !in links) return@op false
    val hasFix = lat != null && lng != null && MeshCodec.validCoords(lat, lng)
    val msg = MeshMessage(
      MeshKind.CALL_REQUEST, MeshCodec.newId(), deviceId, clock(), name = name,
      lat = if (hasFix) lat else null, lng = if (hasFix) lng else null,
      accuracyM = if (hasFix) accuracyM?.coerceIn(0, 100_000) else null,
    )
    sendTo(endpoint, MeshCodec.encode(msg))
  }

  /** Tells a requester we are calling. Goes direct when connected, otherwise through relays. */
  suspend fun respondCall(targetDeviceId: String): Boolean = op(false) {
    if (targetDeviceId.isBlank() || targetDeviceId.length > MeshCodec.MAX_DEVICE_ID || links.isEmpty()) return@op false
    val msg = MeshMessage(
      MeshKind.CALL_RESPONSE, MeshCodec.newId(), deviceId, clock(), ttl = MeshCodec.MAX_TTL, name = name,
      ref = callRequests[targetDeviceId], to = targetDeviceId,
    )
    remember(msg)
    val direct = links.values.filter { it.deviceId == targetDeviceId }.map { it.endpoint }
    fanOut(direct.ifEmpty { links.keys.toList() }, MeshCodec.encode(msg)) > 0
  }

  /** Round trip in ms, or null on failure or timeout. A ping already in flight is shared. */
  suspend fun ping(endpoint: String, timeoutMs: Long = PING_TIMEOUT_MS): Long? = op(null) {
    if (endpoint !in links) return@op null
    probes[endpoint]?.let { return@op it.result.await() }
    val probe = Probe(MeshCodec.newId(), ticks(), CompletableDeferred())
    probes[endpoint] = probe
    try {
      val text = MeshCodec.encode(MeshMessage(MeshKind.PING, probe.id, deviceId, clock()))
      if (!sendTo(endpoint, text)) probe.result.complete(null)
      val ms = withTimeoutOrNull(timeoutMs) { probe.result.await() }
      links[endpoint]?.latencyMs = ms
      onChange()
      ms
    } finally {
      probe.result.complete(null)
      if (probes[endpoint] === probe) probes.remove(endpoint)
    }
  }

  fun close() {
    if (closed) return
    closed = true
    probes.values.forEach { it.result.complete(null) }
    probes.clear()
    links.clear()
    job.cancel()
  }

  private fun handleRelayable(endpoint: String, link: Link, msg: MeshMessage, now: Long) {
    prune(now)
    val key = msg.from + "/" + msg.id
    if (seen.containsKey(key)) {
      counters.duplicates++
      return
    }
    if (!allow(msg.from, now)) {
      counters.rateLimited++
      return
    }
    seen[key] = now + SEEN_MS
    trim(seen, SEEN_LIMIT)
    when (msg.kind) {
      MeshKind.CALL_REQUEST -> {
        callRequests.remove(msg.from)
        callRequests[msg.from] = msg.id
        trim(callRequests, CALL_LIMIT)
        alert(msg, endpoint, link)
      }
      MeshKind.CALL_RESPONSE -> if (msg.to == deviceId) alert(msg, endpoint, link) else forward(msg, endpoint)
      else -> {
        forward(msg, endpoint)
        alert(msg, endpoint, link)
      }
    }
  }

  private fun forward(msg: MeshMessage, via: String) {
    if (msg.hops + 1 >= msg.ttl) return
    val others = links.values.filter { it.endpoint != via && it.deviceId != msg.from }
    val direct = msg.to?.let { to -> others.filter { it.deviceId == to } }.orEmpty()
    val targets = direct.ifEmpty { others }.map { it.endpoint }
    if (targets.isEmpty()) return
    val text = MeshCodec.encode(msg.copy(hops = msg.hops + 1))
    scope.launch(start = CoroutineStart.UNDISPATCHED) { counters.relayed += fanOut(targets, text) }
  }

  private fun alert(msg: MeshMessage, endpoint: String, link: Link) {
    onAlert(
      MeshAlert(
        id = "${msg.from}:${msg.id}",
        deviceId = msg.from,
        name = msg.name ?: if (msg.hops == 0) link.name else "Unknown",
        lat = msg.lat,
        lng = msg.lng,
        hops = msg.hops,
        kind = msg.kind.label,
        note = msg.note,
        battery = msg.battery,
        accuracyM = msg.accuracyM,
        hazard = msg.tag,
        ref = msg.ref,
        sentAt = msg.sentAt,
        receivedAt = clock(),
        endpoint = endpoint,
        practice = practice,
      )
    )
  }

  private fun beacon(lat: Double, lng: Double): String =
    MeshCodec.encode(MeshMessage(MeshKind.BEACON, MeshCodec.newId(), deviceId, clock(), lat = lat, lng = lng))

  private fun remember(msg: MeshMessage) {
    val now = clock()
    prune(now)
    seen[msg.from + "/" + msg.id] = now + SEEN_MS
    trim(seen, SEEN_LIMIT)
  }

  private fun prune(now: Long) {
    val it = seen.entries.iterator()
    while (it.hasNext() && it.next().value < now) it.remove()
  }

  private fun allow(key: String, now: Long): Boolean {
    val times = recent.getOrPut(key) { ArrayDeque() }
    while (times.isNotEmpty() && times.first() <= now - RATE_WINDOW_MS) times.removeFirst()
    if (times.size >= RATE_LIMIT) return false
    times.addLast(now)
    if (recent.size > RATE_KEYS) recent.entries.removeAll { e -> e.value.lastOrNull()?.let { it <= now - RATE_WINDOW_MS } ?: true }
    return true
  }

  private fun launchSend(targets: List<String>, text: String) {
    if (targets.isEmpty() || closed) return
    scope.launch(start = CoroutineStart.UNDISPATCHED) { fanOut(targets, text) }
  }

  private suspend fun fanOut(targets: List<String>, text: String): Int = coroutineScope {
    targets.map { async(start = CoroutineStart.UNDISPATCHED) { sendTo(it, text) } }.awaitAll().count { it }
  }

  private suspend fun sendTo(endpoint: String, text: String): Boolean {
    val ok = try {
      transport.send(endpoint, text)
    } catch (e: CancellationException) {
      throw e
    } catch (_: Exception) {
      false
    }
    if (ok) {
      counters.sentMessages++
      counters.sentBytes += MeshCodec.utf8Size(text)
    } else {
      counters.failedSends++
    }
    return ok
  }

  private suspend fun <T> op(fail: T, block: suspend CoroutineScope.() -> T): T {
    if (closed) return fail
    val result = scope.async(start = CoroutineStart.UNDISPATCHED, block = block)
    return try {
      result.await()
    } catch (e: CancellationException) {
      currentCoroutineContext().ensureActive()
      fail
    }
  }

  private fun <K, V> trim(map: LinkedHashMap<K, V>, limit: Int) {
    val it = map.entries.iterator()
    while (map.size > limit && it.hasNext()) {
      it.next()
      it.remove()
    }
  }

  companion object {
    const val PING_TIMEOUT_MS = 5_000L
    const val RESEND_SOS_MS = 10 * 60_000L
    /** Longer than MeshCodec.MAX_AGE_MS so a replay is caught by either the id or the timestamp. */
    const val SEEN_MS = MeshCodec.MAX_AGE_MS + 10 * 60_000L
    const val SEEN_LIMIT = 1024
    const val RATE_LIMIT = 30
    const val RATE_WINDOW_MS = 60_000L
    const val MOVE_M = 25.0
    const val MIN_MOVE_M = 5.0
    const val REFRESH_MS = 120_000L
    private const val RATE_KEYS = 256
    private const val CALL_LIMIT = 32
  }
}
