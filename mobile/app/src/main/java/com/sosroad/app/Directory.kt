package com.sosroad.app

import android.content.Context
import android.util.Log
import org.json.JSONObject
import kotlin.math.*

/** One place on the map. phone, address and hours are blank when the source had none. */
internal data class Place(
    val id: String, val name: String, val kind: String, val lat: Double, val lng: Double,
    val address: String, val phone: String, val hours: String,
) {
    val group: Kind get() = Kind.of(kind)
}

/** Groups shown as filter chips. Order is the order on screen: help first, comfort last. */
internal enum class Kind(val icon: Int, val color: Int, vararg val kinds: String) {
    HOSPITAL(R.string.ic_local_hospital, 0xffd93025.toInt(), "hospital", "clinic", "ambulance"),
    POLICE(R.string.ic_local_police, 0xff1a5fd0.toInt(), "police", "fire"),
    REPAIR(R.string.ic_car_repair, 0xff8d5105.toInt(), "garage", "puncture", "tow"),
    FUEL(R.string.ic_local_gas_station, 0xff0b7a55.toInt(), "fuel"),
    PHARMACY(R.string.ic_local_pharmacy, 0xffc2185b.toInt(), "pharmacy"),
    ATM(R.string.ic_local_atm, 0xff3c4043.toInt(), "atm"),
    FOOD(R.string.ic_restaurant, 0xffe8710a.toInt(), "food", "water", "shop"),
    STAY(R.string.ic_hotel, 0xff7b1fa2.toInt(), "lodging"),
    TRANSIT(R.string.ic_directions_bus, 0xff00796b.toInt(), "bus", "railway", "transit", "parking", "toilet");

    fun title() = when (this) {
        HOSPITAL -> tr("Hospitals","अस्पताल","रुग्णालये")
        POLICE -> tr("Police & fire","पुलिस और फायर","पोलीस व अग्निशमन")
        REPAIR -> tr("Repair & tyres","मरम्मत और टायर","दुरुस्ती व टायर")
        FUEL -> tr("Fuel","पेट्रोल पंप","पेट्रोल पंप")
        PHARMACY -> tr("Pharmacy","दवा दुकान","औषध दुकान")
        ATM -> tr("ATM","ATM","ATM")
        FOOD -> tr("Food & shops","खाना और दुकानें","जेवण व दुकाने")
        STAY -> tr("Stay","ठहरने की जगह","राहण्याची सोय")
        TRANSIT -> tr("Transit","यातायात","वाहतूक")
    }

    companion object {
        private val byKind = entries.flatMap { k -> k.kinds.map { it to k } }.toMap()
        fun of(kind: String) = byKind[kind] ?: FOOD
    }
}

internal fun kindLabel(kind: String) = when (kind) {
    "hospital" -> tr("Hospital","अस्पताल","रुग्णालय")
    "clinic" -> tr("Clinic","क्लिनिक","दवाखाना")
    "ambulance" -> tr("Ambulance","एम्बुलेंस","रुग्णवाहिका")
    "police" -> tr("Police station","पुलिस स्टेशन","पोलीस ठाणे")
    "fire" -> tr("Fire station","फायर स्टेशन","अग्निशमन केंद्र")
    "garage" -> tr("Garage","गैराज","गॅरेज")
    "puncture" -> tr("Tyre & puncture","टायर पंक्चर","टायर पंक्चर")
    "tow" -> tr("Towing","टोइंग","टोइंग")
    "fuel" -> tr("Fuel station","पेट्रोल पंप","पेट्रोल पंप")
    "pharmacy" -> tr("Pharmacy","दवा दुकान","औषध दुकान")
    "atm" -> "ATM"
    "food" -> tr("Food","खाना","जेवण")
    "shop" -> tr("Shop","दुकान","दुकान")
    "water" -> tr("Drinking water","पीने का पानी","पिण्याचे पाणी")
    "lodging" -> tr("Hotel","होटल","हॉटेल")
    "bus" -> tr("Bus station","बस स्टैंड","बस स्थानक")
    "railway" -> tr("Railway station","रेलवे स्टेशन","रेल्वे स्थानक")
    "parking" -> tr("Parking","पार्किंग","पार्किंग")
    "toilet" -> tr("Toilet","शौचालय","शौचालय")
    else -> tr("Place","जगह","ठिकाण")
}

internal fun meters(aLat: Double, aLng: Double, bLat: Double, bLng: Double): Double {
    val r = 6_371_000.0
    val dLat = Math.toRadians(bLat - aLat)
    val dLng = Math.toRadians(bLng - aLng)
    val h = sin(dLat/2).pow(2) + cos(Math.toRadians(aLat)) * cos(Math.toRadians(bLat)) * sin(dLng/2).pow(2)
    return 2 * r * asin(sqrt(h.coerceIn(0.0, 1.0)))
}

internal fun distanceText(m: Double) = when {
    m < 950 -> "${(m / 10).roundToInt() * 10} m"
    m < 9_950 -> "%.1f km".format(m / 1000)
    else -> "${(m / 1000).roundToInt()} km"
}

/** Bundled city places: OpenStreetMap (ODbL) plus Overture Maps (CDLA-Permissive-2.0). Fully offline. */
internal class Directory(private val app: Context) {
    @Volatile var places: List<Place> = emptyList()
        private set
    @Volatile var loaded = false
        private set
    /** Centre of the bundled city, used when there is no GPS fix. */
    val cityLat = 19.8762
    val cityLng = 75.3433

    /** Blocking; call off the main thread. About 2,200 rows parse in well under 100 ms on a mid phone. */
    fun load(): List<Place> {
        if (loaded) return places
        val out = ArrayList<Place>(2400)
        for (file in arrayOf("places.json")) {
            runCatching {
                val rows = JSONObject(app.assets.open(file).bufferedReader().use { it.readText() }).getJSONArray("p")
                for (i in 0 until rows.length()) {
                    val r = rows.getJSONObject(i)
                    val name = r.optString("n").trim()
                    val lat = r.optDouble("la"); val lng = r.optDouble("lo")
                    if (name.isEmpty() || lat.isNaN() || lng.isNaN()) continue
                    out += Place(r.optString("i"), name, r.optString("t"), lat, lng,
                        r.optString("a").trim(), phoneNumber(r.optString("p")), r.optString("h").trim())
                }
            }.onFailure { Log.w("Directory", "Could not read $file", it) }
        }
        places = out
        loaded = true
        return out
    }

    /** Nearest first. Matches name, kind label or address when [query] is not blank. */
    fun search(lat: Double, lng: Double, kind: Kind?, query: String, limit: Int = 80): List<Pair<Place, Double>> {
        val q = query.trim().lowercase()
        return places.asSequence()
            .filter { kind == null || it.group == kind }
            .filter { q.isEmpty() || it.name.lowercase().contains(q) || it.address.lowercase().contains(q) ||
                kindLabel(it.kind).lowercase().contains(q) }
            .map { it to meters(lat, lng, it.lat, it.lng) }
            // In "All", help comes first: a hospital 3 km away outranks a hotel 1 km away.
            .sortedBy { if (kind == null && q.isEmpty() && it.first.group.ordinal > Kind.PHARMACY.ordinal) it.second * 3 else it.second }
            .take(limit)
            .toList()
    }

    fun count(kind: Kind?) = if (kind == null) places.size else places.count { it.group == kind }

    fun geoJson(kind: Kind?): String {
        val sb = StringBuilder(places.size * 110)
        sb.append("{\"type\":\"FeatureCollection\",\"features\":[")
        var first = true
        places.forEachIndexed { i, p ->
            if (kind != null && p.group != kind) return@forEachIndexed
            if (!first) sb.append(',')
            first = false
            sb.append("{\"type\":\"Feature\",\"id\":").append(i)
                .append(",\"geometry\":{\"type\":\"Point\",\"coordinates\":[").append(p.lng).append(',').append(p.lat)
                .append("]},\"properties\":{\"i\":").append(i).append(",\"g\":\"").append(p.group.name)
                .append("\",\"c\":\"").append(String.format("#%06X", p.group.color and 0xffffff))
                .append("\",\"n\":").append(JSONObject.quote(p.name)).append("}}")
        }
        return sb.append("]}").toString()
    }
}
