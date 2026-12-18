package com.sosroad.app

import org.json.JSONObject
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.round
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.random.Random

data class MeshPeer(
  val endpoint: String,
  val name: String,
  val latencyMs: Long?,
  val lat: Double?,
  val lng: Double?,
  val deviceId: String = "",
)

/** kind is "sos", "call-request", "call-response" or "hazard". id is stable across relays, use it to dedupe UI. */
data class MeshAlert(
  val id: String,
  val deviceId: String,
  val name: String,
  val lat: Double?,
  val lng: Double?,
  val hops: Int,
  val kind: String,
  val note: String?,
  val battery: Int? = null,
  val accuracyM: Int? = null,
  /** Hazard type for kind "hazard". */
  val hazard: String? = null,
  /** For "call-response": id of the call request it answers. */
  val ref: String? = null,
  /** Sender's clock, so only roughly comparable with ours. */
  val sentAt: Long = 0L,
  val receivedAt: Long = 0L,
  /** Nearby endpoint the message arrived from (the relay, when hops > 0). */
  val endpoint: String? = null,
  /** True only for alerts made by MeshSim / MeshPractice, never by the radio. */
  val practice: Boolean = false,
)

/** Counters for one session. Bytes are UTF-8 payload bytes of transfers that Nearby reported done. */
data class MeshStats(
  var sentMessages: Long = 0,
  var sentBytes: Long = 0,
  var failedSends: Long = 0,
  var receivedMessages: Long = 0,
  var receivedBytes: Long = 0,
  var relayed: Long = 0,
  var duplicates: Long = 0,
  var rejected: Long = 0,
  var rateLimited: Long = 0,
  var echoes: Long = 0,
)

enum class MeshKind(val code: String, val label: String, val relays: Boolean) {
  BEACON("b", "beacon", false),
  PING("p", "ping", false),
  PONG("q", "pong", false),
  SOS("s", "sos", true),
  CALL_REQUEST("c", "call-request", false),
  CALL_RESPONSE("r", "call-response", true),
  HAZARD("z", "hazard", true);

  companion object {
    fun of(code: String): MeshKind? = entries.firstOrNull { it.code == code }
  }
}

/** One wire message. Optional fields are omitted from the JSON when null. */
data class MeshMessage(
  val kind: MeshKind,
  val id: String,
  val from: String,
  val sentAt: Long,
  val hops: Int = 0,
  val ttl: Int = 1,
  val name: String? = null,
  val lat: Double? = null,
  val lng: Double? = null,
  val accuracyM: Int? = null,
  val battery: Int? = null,
  val note: String? = null,
  val tag: String? = null,
  val ref: String? = null,
  val to: String? = null,
)

/**
 * Compact JSON wire format, version 2. Keys: v version, k kind, i id, f origin device, t sent ms,
 * h hops (omitted when 0), l ttl (omitted when 1), n name, a/o lat/lng (5 decimals, about 1 m),
 * c accuracy m, b battery %, x note, y hazard type, r ref id, d target device.
 * Not compatible with the React Native v1 envelopes; each side drops the other's messages.
 */
object MeshCodec {
  const val VERSION = 2
  const val MAX_TTL = 3
  const val MAX_BYTES = 2048
  const val MAX_NAME = 40
  const val MAX_NOTE = 280
  const val MAX_DEVICE_ID = 64

  /** Messages older than this, or further than MAX_SKEW_MS ahead of our clock, are dropped. */
  const val MAX_AGE_MS = 30 * 60_000L
  const val MAX_SKEW_MS = 10 * 60_000L

  private val ID = Regex("[A-Za-z0-9_-]{1,24}")
  private val TAG = Regex("[a-z0-9_-]{1,24}")
  private const val ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"

  private object Bad : RuntimeException() {
    override fun fillInStackTrace(): Throwable = this
  }

  fun newId(random: Random = Random.Default): String =
    buildString(10) { repeat(10) { append(ALPHABET[random.nextInt(ALPHABET.length)]) } }

  fun utf8Size(text: String): Int = text.toByteArray(Charsets.UTF_8).size

  fun encode(m: MeshMessage): String {
    val o = JSONObject()
    o.put("v", VERSION)
    o.put("k", m.kind.code)
    o.put("i", m.id)
    o.put("f", m.from)
    o.put("t", m.sentAt)
    if (m.hops != 0) o.put("h", m.hops)
    if (m.ttl != 1) o.put("l", m.ttl)
    m.name?.let { o.put("n", it) }
    if (m.lat != null && m.lng != null) {
      o.put("a", round5(m.lat))
      o.put("o", round5(m.lng))
    }
    m.accuracyM?.let { o.put("c", it) }
    m.battery?.let { o.put("b", it) }
    m.note?.let { o.put("x", it) }
    m.tag?.let { o.put("y", it) }
    m.ref?.let { o.put("r", it) }
    m.to?.let { o.put("d", it) }
    return o.toString()
  }

  /** Returns null for anything malformed, oversized, out of range, stale or from the future. */
  fun decode(text: String, now: Long): MeshMessage? {
    if (text.length > MAX_BYTES || utf8Size(text) > MAX_BYTES) return null
    val o = try {
      JSONObject(text)
    } catch (_: Exception) {
      return null
    }
    return decode(o, now)
  }

  fun decode(o: JSONObject, now: Long): MeshMessage? = try {
    parse(o, now)
  } catch (_: Bad) {
    null
  }

  private fun parse(o: JSONObject, now: Long): MeshMessage {
    if (int(o, "v") != VERSION) throw Bad
    val kind = MeshKind.of(str(o, "k") ?: throw Bad) ?: throw Bad
    val id = str(o, "i")?.takeIf { ID.matches(it) } ?: throw Bad
    val from = str(o, "f")?.takeIf { it.length in 1..MAX_DEVICE_ID && it.none(Char::isISOControl) } ?: throw Bad
    val sentAt = long(o, "t") ?: throw Bad
    if (sentAt < now - MAX_AGE_MS || sentAt > now + MAX_SKEW_MS) throw Bad
    val hops = int(o, "h") ?: 0
    val ttl = int(o, "l") ?: 1
    if (ttl !in 1..MAX_TTL || hops !in 0 until ttl) throw Bad
    if (!kind.relays && ttl != 1) throw Bad

    val lat = num(o, "a")
    val lng = num(o, "o")
    if ((lat == null) != (lng == null)) throw Bad
    if (lat != null && lng != null && !validCoords(lat, lng)) throw Bad
    val accuracy = int(o, "c")?.also { if (it !in 0..100_000) throw Bad }
    val battery = int(o, "b")?.also { if (it !in 0..100) throw Bad }
    val name = text(o, "n", MAX_NAME * 2)?.let { cleanText(it, MAX_NAME) }
    val note = text(o, "x", MAX_NOTE * 2)?.let { cleanText(it, MAX_NOTE) }
    val tag = str(o, "y")?.also { if (!TAG.matches(it)) throw Bad }
    val ref = str(o, "r")?.also { if (!ID.matches(it)) throw Bad }
    val to = str(o, "d")?.also { if (it.length !in 1..MAX_DEVICE_ID) throw Bad }

    when (kind) {
      MeshKind.PONG -> if (ref == null) throw Bad
      MeshKind.HAZARD -> if (lat == null || tag == null) throw Bad
      MeshKind.CALL_RESPONSE -> if (to == null) throw Bad
      else -> Unit
    }
    return MeshMessage(kind, id, from, sentAt, hops, ttl, name, lat, lng, accuracy, battery, note, tag, ref, to)
  }

  fun validCoords(lat: Double, lng: Double): Boolean =
    lat.isFinite() && lng.isFinite() && lat in -90.0..90.0 && lng in -180.0..180.0

  fun cleanText(value: String?, max: Int): String? =
    value?.filterNot(Char::isISOControl)?.trim()?.take(max)?.ifEmpty { null }

  fun meters(lat1: Double, lng1: Double, lat2: Double, lng2: Double): Double {
    val r = 6_371_000.0
    val dLat = Math.toRadians(lat2 - lat1)
    val dLng = Math.toRadians(lng2 - lng1)
    val a = sin(dLat / 2) * sin(dLat / 2) +
      cos(Math.toRadians(lat1)) * cos(Math.toRadians(lat2)) * sin(dLng / 2) * sin(dLng / 2)
    return 2 * r * atan2(sqrt(a), sqrt(1 - a))
  }

  private fun round5(value: Double): Double = round(value * 100_000.0) / 100_000.0

  private fun str(o: JSONObject, key: String): String? {
    if (!o.has(key)) return null
    return o.opt(key) as? String ?: throw Bad
  }

  private fun text(o: JSONObject, key: String, max: Int): String? =
    str(o, key)?.also { if (it.length > max) throw Bad }

  private fun num(o: JSONObject, key: String): Double? {
    if (!o.has(key)) return null
    val n = o.opt(key) as? Number ?: throw Bad
    return n.toDouble().also { if (!it.isFinite()) throw Bad }
  }

  private fun long(o: JSONObject, key: String): Long? {
    val d = num(o, key) ?: return null
    if (d != floor(d) || d > 9.0e15 || d < -9.0e15) throw Bad
    return (o.opt(key) as Number).toLong()
  }

  private fun int(o: JSONObject, key: String): Int? {
    val l = long(o, key) ?: return null
    if (l > Int.MAX_VALUE || l < Int.MIN_VALUE) throw Bad
    return l.toInt()
  }
}
