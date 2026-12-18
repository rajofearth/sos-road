package com.sosroad.app

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.random.Random

/**
 * In-process mesh of real MeshNodes joined by fake links. Nothing touches the radio.
 * Loss, duplicates and failures come from a seeded Random, so a seed repeats a run.
 * Times are measured with System.nanoTime; a link delay is a real wait you chose, not a radio figure.
 * Use from one thread, like MeshNode.
 */
class MeshSim(
  private val scope: CoroutineScope,
  seed: Long = 1L,
  private val clock: () -> Long = System::currentTimeMillis,
) {
  /** One direction of a link. loss and duplicate are probabilities per transfer. */
  class LinkSpec(
    var loss: Double = 0.0,
    var delayMs: Long = 0L,
    var duplicate: Double = 0.0,
    var down: Boolean = false,
  ) {
    /** Completed on disconnect so transfers in flight fail at once, as NearbyEngine does. */
    internal val cut = CompletableDeferred<Unit>()
  }

  inner class Node(val deviceId: String, val name: String) {
    val endpoint = "ep-$deviceId"
    val alerts = ArrayList<MeshAlert>()
    /** System.nanoTime of each entry in alerts. */
    val alertTicks = ArrayList<Long>()
    private val waiters = ArrayList<Pair<(MeshAlert) -> Boolean, CompletableDeferred<MeshAlert>>>()
    private val transport = MeshTransport { ep, text -> deliver(this@Node, ep, text) }
    val mesh = MeshNode(deviceId, name, transport, scope, onAlert = ::record, clock = clock, practice = true)

    private fun record(alert: MeshAlert) {
      alerts += alert
      alertTicks += System.nanoTime()
      val hit = waiters.filter { it.first(alert) }
      waiters.removeAll(hit)
      hit.forEach { it.second.complete(alert) }
    }

    suspend fun awaitAlert(timeoutMs: Long = 5_000L, match: (MeshAlert) -> Boolean = { true }): MeshAlert? {
      alerts.firstOrNull(match)?.let { return it }
      val waiter = match to CompletableDeferred<MeshAlert>()
      waiters += waiter
      return withTimeoutOrNull(timeoutMs) { waiter.second.await() }.also { waiters.remove(waiter) }
    }
  }

  private val random = Random(seed)
  private val nodes = LinkedHashMap<String, Node>()
  private val links = HashMap<Pair<String, String>, LinkSpec>()
  private var inFlight = 0
  private var idle: CompletableDeferred<Unit>? = null

  val all: List<Node> get() = nodes.values.toList()

  fun node(deviceId: String, name: String = deviceId): Node {
    require(deviceId !in nodes) { "duplicate node $deviceId" }
    return Node(deviceId, name).also { nodes[deviceId] = it }
  }

  /** Joins a and b both ways, then tells both nodes, like Nearby's connection callbacks. */
  fun connect(a: Node, b: Node, ab: LinkSpec = LinkSpec(), ba: LinkSpec = LinkSpec()) {
    links[a.deviceId to b.deviceId] = ab
    links[b.deviceId to a.deviceId] = ba
    a.mesh.connected(b.endpoint, b.deviceId, b.name)
    b.mesh.connected(a.endpoint, a.deviceId, a.name)
  }

  fun disconnect(a: Node, b: Node) {
    links.remove(a.deviceId to b.deviceId)?.cut?.complete(Unit)
    links.remove(b.deviceId to a.deviceId)?.cut?.complete(Unit)
    a.mesh.disconnected(b.endpoint)
    b.mesh.disconnected(a.endpoint)
  }

  fun link(from: Node, to: Node): LinkSpec? = links[from.deviceId to to.deviceId]

  /** Hands raw text to a node as if it arrived from another, e.g. to replay a captured message. */
  fun inject(to: Node, from: Node, text: String) = to.mesh.receive(from.endpoint, text)

  /** Waits until no transfer is in flight. False on timeout. */
  suspend fun settle(timeoutMs: Long = 10_000L): Boolean {
    if (inFlight == 0) return true
    val wait = idle ?: CompletableDeferred<Unit>().also { idle = it }
    return withTimeoutOrNull(timeoutMs) { wait.await() } != null
  }

  fun close() {
    nodes.values.forEach { it.mesh.close() }
  }

  private suspend fun deliver(from: Node, endpoint: String, text: String): Boolean {
    val to = nodes.values.firstOrNull { it.endpoint == endpoint } ?: return false
    val key = from.deviceId to to.deviceId
    val spec = links[key] ?: return false
    inFlight++
    try {
      if (spec.delayMs > 0 && withTimeoutOrNull(spec.delayMs) { spec.cut.await() } != null) return false
      if (spec.down || links[key] !== spec) return false
      if (spec.loss > 0.0 && random.nextDouble() < spec.loss) return false
      to.mesh.receive(from.endpoint, text)
      if (spec.duplicate > 0.0 && random.nextDouble() < spec.duplicate) to.mesh.receive(from.endpoint, text)
      return true
    } finally {
      inFlight--
      if (inFlight == 0) {
        idle?.complete(Unit)
        idle = null
      }
    }
  }
}

/**
 * Safe one-phone practice: runs a real SOS through 1 to 6 simulated phones in memory.
 * Uses the production codec and MeshNode, never the radio, and every alert has practice = true.
 */
object MeshPractice {
  enum class Topology { LINE, FULL }

  data class Report(
    val nodes: Int,
    val topology: Topology,
    /** Phones the origin reached directly (the same number sendSos reports). */
    val direct: Int,
    /** Other phones that showed the alert. */
    val reached: Int,
    /** Per phone, ms from SOS start to alert, measured. Null for the origin and phones not reached. */
    val alertMs: List<Double?>,
    val hops: List<Int?>,
    val messages: Long,
    val bytes: Long,
    val sosBytes: Int,
    val relayed: Long,
    val duplicates: Long,
    val failedSends: Long,
    val settled: Boolean,
  ) {
    fun summary(): String {
      val times = alertMs.mapIndexedNotNull { i, ms -> ms?.let { "phone ${i + 1} %.2f ms (hops ${hops[i]})".format(it) } }
      return "practice ${topology.name.lowercase()} with $nodes phones: reached $reached of ${nodes - 1}, " +
        "$messages messages, $bytes bytes, $duplicates duplicates dropped, $failedSends failed sends. " +
        times.joinToString("; ") + ". Times are in-memory, not radio."
    }
  }

  suspend fun run(
    nodes: Int = 3,
    topology: Topology = Topology.LINE,
    loss: Double = 0.0,
    delayMs: Long = 0L,
    duplicate: Double = 0.0,
    seed: Long = 1L,
    lat: Double? = null,
    lng: Double? = null,
    battery: Int? = null,
    timeoutMs: Long = 10_000L,
    onAlert: (MeshAlert) -> Unit = {},
  ): Report = coroutineScope {
    require(nodes in 1..6) { "nodes must be 1 to 6" }
    val sim = MeshSim(this, seed)
    try {
      val phones = (0 until nodes).map { sim.node("practice-${it + 1}", "Practice ${it + 1}") }
      fun spec() = MeshSim.LinkSpec(loss = loss, delayMs = delayMs, duplicate = duplicate)
      when (topology) {
        Topology.LINE -> phones.zipWithNext { a, b -> sim.connect(a, b, spec(), spec()) }
        Topology.FULL -> for (i in phones.indices) for (j in i + 1 until phones.size) sim.connect(phones[i], phones[j], spec(), spec())
      }
      val origin = phones[0]
      val before = origin.mesh.stats.sentBytes
      val start = System.nanoTime()
      val direct = origin.mesh.sos(lat, lng, null, battery)
      val settled = sim.settle(timeoutMs)
      val sosBytes = if (direct > 0) ((origin.mesh.stats.sentBytes - before) / direct).toInt() else 0
      val firsts = phones.map { phone -> phone.alerts.indexOfFirst { it.kind == "sos" }.takeIf { it >= 0 }?.let { phone to it } }
      firsts.forEach { pair -> pair?.let { (phone, i) -> onAlert(phone.alerts[i]) } }
      val stats = phones.map { it.mesh.stats }
      Report(
        nodes = nodes,
        topology = topology,
        direct = direct,
        reached = firsts.count { it != null },
        alertMs = firsts.map { pair -> pair?.let { (phone, i) -> (phone.alertTicks[i] - start) / 1_000_000.0 } },
        hops = firsts.map { pair -> pair?.let { (phone, i) -> phone.alerts[i].hops } },
        messages = stats.sumOf { it.sentMessages },
        bytes = stats.sumOf { it.sentBytes },
        sosBytes = sosBytes,
        relayed = stats.sumOf { it.relayed },
        duplicates = stats.sumOf { it.duplicates },
        failedSends = stats.sumOf { it.failedSends },
        settled = settled,
      )
    } finally {
      sim.close()
    }
  }
}
