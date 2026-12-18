package com.sosroad.app

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MeshSimTest {
  private fun sim(seed: Long = 1L, block: suspend CoroutineScope.(MeshSim) -> Unit): Unit = runBlocking {
    val sim = MeshSim(this, seed)
    try {
      block(sim)
    } finally {
      sim.close()
    }
  }

  private fun ms(fromNanos: Long) = (System.nanoTime() - fromNanos) / 1_000_000.0

  private fun MeshSim.Node.sosAlerts() = alerts.filter { it.kind == "sos" }

  @Test
  fun onePhoneAloneSettlesEverythingWithFailure() = sim { s ->
    val a = s.node("a")
    assertEquals(0, a.mesh.sos(18.5, 73.8, 5, 90))
    assertEquals(0, a.mesh.hazard(18.5, 73.8, "flood", "road under water"))
    assertNull(a.mesh.ping("ep-nobody"))
    assertFalse(a.mesh.requestCall("ep-nobody", null, null, null))
    assertFalse(a.mesh.respondCall("nobody"))
    assertEquals(0L, a.mesh.stats.sentBytes)
    assertTrue(a.alerts.isEmpty())
  }

  @Test
  fun twoPhonesDeliverDirectlyWithMatchingBytes() = sim { s ->
    val a = s.node("a", "Asha")
    val b = s.node("b", "Bilal")
    s.connect(a, b)
    val start = System.nanoTime()
    assertEquals(1, a.mesh.sos(18.52043, 73.85674, 8, 50))
    val alert = b.awaitAlert { it.kind == "sos" }
    val elapsed = ms(start)
    assertNotNull(alert)
    alert!!
    assertEquals(0, alert.hops)
    assertEquals("a", alert.deviceId)
    assertEquals("Asha", alert.name)
    assertEquals(18.52043, alert.lat!!, 1e-9)
    assertEquals(50, alert.battery)
    assertEquals(8, alert.accuracyM)
    assertTrue(alert.practice)
    assertTrue(s.settle())
    assertTrue(a.alerts.isEmpty())
    assertEquals(a.mesh.stats.sentBytes, b.mesh.stats.receivedBytes)
    println("2 phones: sos ${a.mesh.stats.sentBytes} bytes, alert after %.3f ms in memory".format(elapsed))
  }

  @Test
  fun threePhoneLineRelaysOnceWithoutEcho() = sim { s ->
    val (a, b, c) = listOf("a", "b", "c").map { s.node(it) }
    s.connect(a, b)
    s.connect(b, c)
    val start = System.nanoTime()
    assertEquals(1, a.mesh.sos(null, null, null, 70))
    val far = c.awaitAlert { it.kind == "sos" }
    val elapsed = ms(start)
    assertTrue(s.settle())
    assertEquals(1, far!!.hops)
    assertNull(far.lat)
    assertEquals(b.endpoint, far.endpoint)
    assertEquals(b.sosAlerts().single().id, far.id)
    assertEquals(1L, b.mesh.stats.relayed)
    assertTrue(a.alerts.isEmpty())
    assertEquals(0L, a.mesh.stats.echoes)
    val total = listOf(a, b, c).sumOf { it.mesh.stats.sentBytes }
    println("3 phone line: relayed alert after %.3f ms in memory, $total bytes sent in total".format(elapsed))
  }

  @Test
  fun fullMeshDropsDuplicatesAndShowsOneAlertEach() = sim { s ->
    val (a, b, c) = listOf("a", "b", "c").map { s.node(it) }
    s.connect(a, b)
    s.connect(a, c)
    s.connect(b, c)
    assertEquals(2, a.mesh.sos(18.5, 73.8, null, null))
    assertTrue(s.settle())
    assertEquals(1, b.sosAlerts().size)
    assertEquals(1, c.sosAlerts().size)
    assertTrue(listOf(b, c).sumOf { it.mesh.stats.duplicates } >= 1)
    assertTrue(a.alerts.isEmpty())
  }

  @Test
  fun duplicatedTransfersShowOneAlert() = sim { s ->
    val a = s.node("a")
    val b = s.node("b")
    s.connect(a, b, ab = MeshSim.LinkSpec(duplicate = 1.0))
    assertEquals(1, a.mesh.sos(null, null, null, null))
    assertTrue(s.settle())
    assertEquals(1, b.alerts.size)
    assertEquals(1L, b.mesh.stats.duplicates)
  }

  @Test
  fun lostTransferIsReportedNotCounted() = sim { s ->
    val a = s.node("a")
    val b = s.node("b")
    s.connect(a, b, ab = MeshSim.LinkSpec(loss = 1.0))
    assertEquals(0, a.mesh.sos(null, null, null, null))
    assertTrue(s.settle())
    assertTrue(b.alerts.isEmpty())
    assertEquals(1L, a.mesh.stats.failedSends)
    assertEquals(0L, a.mesh.stats.sentBytes)
  }

  @Test
  fun partialFailureCountsOnlyRealDeliveries() = sim { s ->
    val (a, b, c) = listOf("a", "b", "c").map { s.node(it) }
    s.connect(a, b)
    s.connect(a, c, ab = MeshSim.LinkSpec(down = true))
    assertEquals(1, a.mesh.sos(null, null, null, null))
    assertTrue(s.settle())
    assertEquals(1, b.alerts.size)
    assertTrue(c.alerts.isEmpty())
  }

  @Test
  fun relayLossStopsAtTheBrokenHop() = sim { s ->
    val (a, b, c) = listOf("a", "b", "c").map { s.node(it) }
    s.connect(a, b)
    s.connect(b, c, ab = MeshSim.LinkSpec(loss = 1.0))
    assertEquals(1, a.mesh.sos(null, null, null, null))
    assertTrue(s.settle())
    assertEquals(1, b.alerts.size)
    assertTrue(c.alerts.isEmpty())
    assertEquals(1L, b.mesh.stats.failedSends)
    assertEquals(0L, b.mesh.stats.relayed)
  }

  @Test
  fun hopLimitStopsAfterThreeHops() = sim { s ->
    val phones = listOf("a", "b", "c", "d", "e").map { s.node(it) }
    phones.zipWithNext { x, y -> s.connect(x, y) }
    phones[0].mesh.sos(null, null, null, null)
    assertTrue(s.settle())
    assertEquals(listOf(0, 1, 2), phones.subList(1, 4).map { it.alerts.single().hops })
    assertTrue(phones[4].alerts.isEmpty())
  }

  @Test
  fun sameSeedRepeatsALossyRun() {
    fun run(seed: Long): List<Any> {
      var result: List<Any> = emptyList()
      sim(seed) { s ->
        val phones = (1..4).map { s.node("p$it") }
        for (i in phones.indices) for (j in i + 1 until phones.size) {
          s.connect(phones[i], phones[j], MeshSim.LinkSpec(loss = 0.5), MeshSim.LinkSpec(loss = 0.5))
        }
        val direct = phones[0].mesh.sos(null, null, null, null)
        s.settle()
        result = listOf(direct) + phones.map { it.alerts.size } + phones.map { it.mesh.stats.sentBytes to it.mesh.stats.failedSends }
      }
      return result
    }
    val first = run(7)
    assertEquals(first, run(7))
    println("seed 7, 4 phones, 50% loss: $first")
  }

  @Test
  fun pingMeasuresRealRoundTripAndSharesInFlightProbe() = sim { s ->
    val a = s.node("a")
    val b = s.node("b")
    s.connect(a, b, MeshSim.LinkSpec(delayMs = 30), MeshSim.LinkSpec(delayMs = 30))
    val first = async { a.mesh.ping(b.endpoint) }
    val second = async { a.mesh.ping(b.endpoint) }
    val rtt = first.await()
    assertNotNull(rtt)
    assertEquals(rtt, second.await())
    assertTrue("rtt $rtt ms", rtt!! >= 59)
    assertEquals(rtt, a.mesh.peers.single().latencyMs)
    assertEquals(1L, b.mesh.stats.receivedMessages)
    println("ping over two 30 ms links: measured $rtt ms")
  }

  @Test
  fun pingFailsFastOnLossOrDisconnect() = sim { s ->
    val (a, b, c) = listOf("a", "b", "c").map { s.node(it) }
    s.connect(a, b, ab = MeshSim.LinkSpec(loss = 1.0))
    val start = System.nanoTime()
    assertNull(a.mesh.ping(b.endpoint))
    assertTrue(ms(start) < 1_000)
    s.connect(a, c, MeshSim.LinkSpec(delayMs = 60_000))
    val pending = async { a.mesh.ping(c.endpoint) }
    yield()
    s.disconnect(a, c)
    assertNull(pending.await())
    assertTrue(ms(start) < 5_000)
  }

  @Test
  fun positionIsOptInAvoidsRepeatsAndClearsOnOptOut() = sim { s ->
    val a = s.node("a")
    val b = s.node("b")
    s.connect(a, b)
    a.mesh.location(18.5, 73.8, share = false)
    assertTrue(s.settle())
    assertEquals(0L, a.mesh.stats.sentBytes)
    assertNull(b.mesh.peers.single().lat)

    a.mesh.location(18.5, 73.8, share = true)
    assertTrue(s.settle())
    assertEquals(18.5, b.mesh.peers.single().lat!!, 1e-9)
    val afterFirst = a.mesh.stats.sentMessages

    a.mesh.location(18.5, 73.8, share = true)
    a.mesh.location(18.50005, 73.8, share = true)
    assertTrue(s.settle())
    assertEquals("same spot and a 5 m move send nothing", afterFirst, a.mesh.stats.sentMessages)

    a.mesh.location(18.501, 73.8, share = true)
    assertTrue(s.settle())
    assertEquals(afterFirst + 1, a.mesh.stats.sentMessages)
    assertEquals(18.501, b.mesh.peers.single().lat!!, 1e-9)

    val c = s.node("c")
    s.connect(a, c)
    assertTrue(s.settle())
    assertEquals(18.501, c.mesh.peers.single().lat!!, 1e-9)

    a.mesh.location(null, null, share = false)
    assertTrue(s.settle())
    assertNull(b.mesh.peers.single().lat)
    assertNull(c.mesh.peers.single().lat)
    val afterClear = a.mesh.stats.sentMessages
    a.mesh.location(18.6, 73.9, share = false)
    assertTrue(s.settle())
    assertEquals(afterClear, a.mesh.stats.sentMessages)
  }

  @Test
  fun callRequestAndResponseRoundTrip() = sim { s ->
    val a = s.node("a", "Asha")
    val b = s.node("b", "Bilal")
    s.connect(a, b)
    assertTrue(a.mesh.requestCall(b.endpoint, 18.5, 73.8, 15))
    val request = b.awaitAlert { it.kind == "call-request" }!!
    assertEquals(18.5, request.lat!!, 1e-9)
    assertEquals("Asha", request.name)
    assertTrue(b.mesh.respondCall("a"))
    val response = a.awaitAlert { it.kind == "call-response" }!!
    assertEquals(request.id.substringAfter(':'), response.ref)
    assertEquals("Bilal", response.name)
  }

  @Test
  fun callResponseIsRoutedThroughARelayWithoutAlertingIt() = sim { s ->
    val (a, b, c) = listOf("a", "b", "c").map { s.node(it) }
    s.connect(a, b)
    s.connect(b, c)
    assertTrue(c.mesh.respondCall("a"))
    assertTrue(s.settle())
    assertEquals(1, a.alerts.single().hops)
    assertTrue(b.alerts.isEmpty())
    assertTrue(c.alerts.isEmpty())
  }

  @Test
  fun hazardRelaysWithCleanType() = sim { s ->
    val (a, b, c) = listOf("a", "b", "c").map { s.node(it) }
    s.connect(a, b)
    s.connect(b, c)
    assertEquals(1, a.mesh.hazard(18.5, 73.8, "Pot hole!", "deep, left lane"))
    val alert = c.awaitAlert { it.kind == "hazard" }!!
    assertEquals("pothole", alert.hazard)
    assertEquals("deep, left lane", alert.note)
    assertEquals(1, alert.hops)
  }

  @Test
  fun replaysStaleEchoAndJunkAreDropped() = sim { s ->
    val a = s.node("a")
    val b = s.node("b")
    s.connect(a, b)
    val now = System.currentTimeMillis()
    val captured = MeshCodec.encode(MeshMessage(MeshKind.SOS, "replay1", "a", now, ttl = 3))
    s.inject(b, a, captured)
    s.inject(b, a, captured)
    s.inject(b, a, MeshCodec.encode(MeshMessage(MeshKind.SOS, "old1", "a", now - MeshCodec.MAX_AGE_MS - 1, ttl = 3)))
    s.inject(b, a, MeshCodec.encode(MeshMessage(MeshKind.SOS, "mine1", "b", now, ttl = 3)))
    s.inject(b, a, "{\"v\":2")
    assertEquals(1, b.alerts.size)
    val stats = b.mesh.stats
    assertEquals(1L, stats.duplicates)
    assertEquals(2L, stats.rejected)
    assertEquals(1L, stats.echoes)
  }

  @Test
  fun floodFromOneOriginIsRateLimited() = sim { s ->
    val a = s.node("a")
    val b = s.node("b")
    s.connect(a, b)
    val now = System.currentTimeMillis()
    repeat(40) { s.inject(b, a, MeshCodec.encode(MeshMessage(MeshKind.SOS, "f$it", "a", now, ttl = 3))) }
    assertEquals(MeshNode.RATE_LIMIT, b.alerts.size)
    assertEquals(40L - MeshNode.RATE_LIMIT, b.mesh.stats.rateLimited)
  }

  @Test
  fun phoneArrivingAfterSosStillGetsItOnce() = sim { s ->
    val a = s.node("a")
    val b = s.node("b")
    s.connect(a, b)
    assertEquals(1, a.mesh.sos(null, null, null, null))
    val c = s.node("c")
    s.connect(a, c)
    assertTrue(s.settle())
    assertEquals(1, c.alerts.size)
    s.disconnect(a, b)
    s.connect(a, b)
    assertTrue(s.settle())
    assertEquals(1, b.alerts.size)
    assertEquals(1L, b.mesh.stats.duplicates)
  }

  @Test
  fun closeSettlesPendingOperations() = sim { s ->
    val a = s.node("a")
    val b = s.node("b")
    s.connect(a, b, MeshSim.LinkSpec(delayMs = 60_000))
    val start = System.nanoTime()
    val ping = async { a.mesh.ping(b.endpoint) }
    val sos = async { a.mesh.sos(null, null, null, null) }
    val call = async { a.mesh.requestCall(b.endpoint, null, null, null) }
    yield()
    a.mesh.close()
    assertNull(ping.await())
    assertEquals(0, sos.await())
    assertFalse(call.await())
    assertEquals(0, a.mesh.sos(null, null, null, null))
    assertTrue(s.settle(1_000))
    assertTrue(ms(start) < 5_000)
  }

  @Test
  fun practiceRunReportsMeasuredNumbers() = runBlocking {
    val line = MeshPractice.run(nodes = 3)
    println(line.summary())
    assertTrue(line.settled)
    assertEquals(1, line.direct)
    assertEquals(2, line.reached)
    assertNull(line.alertMs[0])
    assertNotNull(line.alertMs[1])
    assertNotNull(line.alertMs[2])
    assertEquals(listOf(null, 0, 1), line.hops)
    assertTrue(line.sosBytes in 1..199)
    assertEquals(2L, line.messages)
    assertTrue(line.bytes > line.sosBytes)

    val alone = MeshPractice.run(nodes = 1)
    assertEquals(0, alone.direct)
    assertEquals(0, alone.reached)

    val lossyA = MeshPractice.run(nodes = 4, topology = MeshPractice.Topology.FULL, loss = 0.3, seed = 3)
    val lossyB = MeshPractice.run(nodes = 4, topology = MeshPractice.Topology.FULL, loss = 0.3, seed = 3)
    println(lossyA.summary())
    assertEquals(lossyA.copy(alertMs = emptyList()), lossyB.copy(alertMs = emptyList()))
  }
}
