package com.sosroad.app

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MeshProtocolTest {
  private val now = System.currentTimeMillis()

  private fun sos(hops: Int = 0) = MeshMessage(
    MeshKind.SOS, "abcDEF1234", "device-a", now, hops = hops, ttl = 3, name = "Asha",
    lat = 18.520431234, lng = 73.856743, accuracyM = 12, battery = 41, note = "car crash",
  )

  private fun mutate(change: JSONObject.() -> Unit): String =
    JSONObject(MeshCodec.encode(sos())).apply(change).toString()

  @Test
  fun roundTripKeepsFieldsAndRoundsCoordinates() {
    val decoded = MeshCodec.decode(MeshCodec.encode(sos(hops = 2)), now)
    assertNotNull(decoded)
    decoded!!
    assertEquals(MeshKind.SOS, decoded.kind)
    assertEquals("device-a", decoded.from)
    assertEquals(2, decoded.hops)
    assertEquals(3, decoded.ttl)
    assertEquals(18.52043, decoded.lat!!, 1e-9)
    assertEquals(73.85674, decoded.lng!!, 1e-9)
    assertEquals(12, decoded.accuracyM)
    assertEquals(41, decoded.battery)
    assertEquals("car crash", decoded.note)
  }

  @Test
  fun framesAreCompact() {
    val sosBytes = MeshCodec.utf8Size(MeshCodec.encode(sos()))
    val ping = MeshCodec.encode(MeshMessage(MeshKind.PING, "abcDEF1234", "device-a", now))
    val beacon = MeshCodec.encode(MeshMessage(MeshKind.BEACON, "abcDEF1234", "device-a", now, lat = 18.52043, lng = 73.85674))
    println("measured frame bytes: sos=$sosBytes ping=${MeshCodec.utf8Size(ping)} beacon=${MeshCodec.utf8Size(beacon)}")
    assertTrue("sos frame $sosBytes bytes", sosBytes < 200)
    assertTrue(MeshCodec.utf8Size(ping) < 80)
    assertTrue(MeshCodec.utf8Size(beacon) < 110)
  }

  @Test
  fun beaconWithoutPositionMeansCleared() {
    val m = MeshCodec.decode(MeshCodec.encode(MeshMessage(MeshKind.BEACON, "x1", "d", now)), now)!!
    assertNull(m.lat)
    assertNull(m.lng)
  }

  @Test
  fun rejectsMalformedAndOutOfRange() {
    val bad = listOf(
      "not json",
      "[]",
      mutate { put("v", 1) },
      mutate { put("k", "w") },
      mutate { put("i", "has space") },
      mutate { put("i", "x".repeat(25)) },
      mutate { put("f", "") },
      mutate { put("t", now.toString()) },
      mutate { put("t", now - MeshCodec.MAX_AGE_MS - 1) },
      mutate { put("t", now + MeshCodec.MAX_SKEW_MS + 1_000) },
      mutate { put("l", 4) },
      mutate { put("h", 3) },
      mutate { put("h", -1) },
      mutate { put("h", 1.5) },
      mutate { put("a", 91.0) },
      mutate { put("o", -181.0) },
      mutate { remove("o") },
      mutate { put("b", 101) },
      mutate { put("n", JSONObject.NULL) },
      mutate { put("n", "x".repeat(200)) },
      mutate { put("x", "x".repeat(MeshCodec.MAX_NOTE * 2 + 1)) },
      mutate { put("k", "p"); put("l", 3) },
      mutate { put("k", "q"); remove("l") },
      mutate { put("k", "z") },
      mutate { put("k", "r") },
      mutate { put("pad", "x".repeat(MeshCodec.MAX_BYTES)) },
    )
    bad.forEachIndexed { i, text -> assertNull("case $i should be rejected: $text".take(200), MeshCodec.decode(text, now)) }
  }

  @Test
  fun stripsControlCharactersFromText() {
    val m = MeshCodec.decode(mutate { put("n", " A\u0000sha\n ") }, now)!!
    assertEquals("Asha", m.name)
  }

  @Test
  fun ignoresUnknownKeysForForwardCompatibility() {
    assertNotNull(MeshCodec.decode(mutate { put("future", 1) }, now))
  }
}
