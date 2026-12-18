package com.sosroad.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.database.sqlite.SQLiteDatabase
import android.location.Location
import android.os.Looper
import android.os.SystemClock
import android.telephony.PhoneNumberUtils
import android.util.Log
import com.google.android.gms.location.*
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

data class Person(val id: String, val name: String, val phone: String, val active: Boolean)
data class RoadWarning(val lat: Double, val lng: Double, val kind: String, val note: String, val time: Long)

fun phoneNumber(value: String): String {
    val raw = value.trim()
    if (!Regex("""\+?[\d ().-]+""").matches(raw)) return ""
    val digits = raw.filter(Char::isDigit)
    if (digits.length !in 7..15) return ""
    return if (raw.startsWith('+')) "+$digits" else digits
}

fun phoneKey(number: String): String {
    val digits = phoneNumber(number).filter(Char::isDigit)
    return when {
        digits.length == 12 && digits.startsWith("91") -> digits.drop(2)
        digits.length == 11 && digits.startsWith('0') -> digits.drop(1)
        else -> digits
    }
}

fun Context.granted(permission: String) = checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED
fun Context.hasLocation() = granted(Manifest.permission.ACCESS_FINE_LOCATION) || granted(Manifest.permission.ACCESS_COARSE_LOCATION)
/** Permission can be granted while Location itself is switched off in quick settings. */
fun Context.locationOn() = getSystemService(android.location.LocationManager::class.java)?.isLocationEnabled != false
fun Location.current() = (SystemClock.elapsedRealtimeNanos() - elapsedRealtimeNanos) in 0L..120_000_000_000L
fun Location.url() = "https://maps.google.com/?q=${latitude},${longitude}"
fun Person.displayNumber() = PhoneNumberUtils.formatNumber(phone, "IN") ?: phone

class RoadData(private val app: Context) {
    private val prefs = app.getSharedPreferences("sosroad-v2", Context.MODE_PRIVATE)
    var people = listOf<Person>()
        private set
    var warnings = listOf<RoadWarning>()
        private set
    val id by lazy {
        prefs.getString("id", null) ?: UUID.randomUUID().toString().take(17).also {
            prefs.edit().putString("id", it).apply()
        }
    }
    var name: String
        get() = prefs.getString("name", null)?.takeIf { it.isNotBlank() } ?: "Driver " + id.filter(Char::isLetterOrDigit).takeLast(4).uppercase()
        set(value) { prefs.edit().putString("name", value.trim().replace("|", " ").take(36)).apply() }
    var emergency: String
        get() = prefs.getString("emergency","112")?.takeIf { it.matches(Regex("""\d{3,15}""")) } ?: "112"
        set(value) { prefs.edit().putString("emergency",value).apply() }
    var hold: Int
        get() = prefs.getInt("hold",3).coerceIn(2,8)
        set(value) { prefs.edit().putInt("hold",value).apply() }
    var locale: String
        get() = prefs.getString("locale","en") ?: "en"
        set(value) { prefs.edit().putString("locale",value).apply(); language = value }
    var sms: Boolean
        get() = prefs.getBoolean("sms",false)
        set(value) { prefs.edit().putBoolean("sms",value).apply() }
    var record: Boolean
        get() = prefs.getBoolean("record",false)
        set(value) { prefs.edit().putBoolean("record",value).apply() }
    var nearby: Boolean
        get() = prefs.getBoolean("nearby",false)
        set(value) { prefs.edit().putBoolean("nearby",value).apply() }
    var onboarded: Boolean
        get() = prefs.getBoolean("onboarded", false) || people.isNotEmpty()
        set(value) { prefs.edit().putBoolean("onboarded",value).apply() }
    var share: Boolean
        get() = prefs.getBoolean("share",false)
        set(value) { prefs.edit().putBoolean("share",value).apply() }

    fun read() {
        if (!prefs.contains("migrated")) migrate()
        val contacts = runCatching { JSONArray(prefs.getString("contacts","[]")) }.getOrDefault(JSONArray())
        people = buildList {
            for (i in 0 until contacts.length()) {
                val row = contacts.optJSONObject(i) ?: continue
                val phone = row.optString("phone")
                add(Person(row.optString("id").ifBlank { UUID.randomUUID().toString() },
                    row.optString("name").ifBlank { phone }, phone, row.optBoolean("isSos")))
            }
        }
        val items = runCatching { JSONArray(prefs.getString("hazards","[]")) }.getOrDefault(JSONArray())
        warnings = buildList {
            for (i in 0 until items.length()) {
                val row = items.optJSONObject(i) ?: continue
                val age = System.currentTimeMillis() - row.optLong("createdAt")
                if (age in 0..HAZARD_LIFETIME) add(RoadWarning(row.optDouble("lat"), row.optDouble("lng"),
                    row.optString("kind"), row.optString("note", ""), row.optLong("createdAt")))
            }
        }
    }

    // Read the previous Expo AsyncStorage database once. Never edit or drop its tables.
    private fun migrate() {
        val file = app.getDatabasePath("RKStorage")
        if (!file.isFile) {
            prefs.edit().putBoolean("migrated", true).apply()
            return
        }
        runCatching {
            val old = mutableMapOf<String,String>()
            SQLiteDatabase.openDatabase(file.path, null, SQLiteDatabase.OPEN_READONLY).use { db ->
                db.rawQuery("SELECT key,value FROM catalystLocalStorage WHERE key IN " +
                    "('sosroad:settings','sosroad:contacts','sosroad:hazards','sosroad:deviceId')",null).use { c ->
                    while (c.moveToNext()) old[c.getString(0).removePrefix("sosroad:")] = c.getString(1)
                }
            }
            val settings = JSONObject(old["settings"] ?: "{}")
            val edit = prefs.edit().putBoolean("migrated",true)
            if (!prefs.contains("contacts")) old["contacts"]?.let { edit.putString("contacts",it) }
            if (!prefs.contains("hazards")) old["hazards"]?.let { edit.putString("hazards",it) }
            old["deviceId"]?.trim('"')?.takeIf { it.isNotBlank() }?.let { edit.putString("id",it) }
            val nick = settings.optString("relayName")
            if (nick.isNotBlank() && nick != "SOS Road user") edit.putString("name",nick)
            edit.putString("locale",settings.optString("lang","en"))
                .putInt("hold",settings.optInt("holdMs",3000) / 1000)
                .putString("emergency",settings.optString("sosNumber","112"))
                .putBoolean("nearby",settings.optBoolean("relayEnabled",true))
                .putBoolean("share",settings.optBoolean("sharePosition",false)).apply()
        }.onFailure { Log.w("Road","Contact migration will retry",it) }
    }

    val recipients: List<Person>
        get() = people.filter { it.active && phoneNumber(it.phone).isNotBlank() }.distinctBy { phoneKey(it.phone) }

    fun savePeople(next: List<Person>) {
        people = next
        val data = JSONArray()
        next.forEach { data.put(JSONObject().put("id",it.id).put("name",it.name).put("phone",it.phone).put("isSos",it.active)) }
        prefs.edit().putString("contacts", data.toString()).apply()
        if (recipients.isEmpty()) sms = false
    }

    fun warn(warning: RoadWarning) {
        warnings = (listOf(warning) + warnings).filter { System.currentTimeMillis()-it.time in 0..HAZARD_LIFETIME }.take(50)
        val data = JSONArray()
        warnings.forEach { data.put(JSONObject().put("lat",it.lat).put("lng",it.lng).put("kind",it.kind)
            .put("note",it.note).put("createdAt",it.time)) }
        prefs.edit().putString("hazards",data.toString()).apply()
    }

    companion object { const val HAZARD_LIFETIME = 6 * 3600_000L }
}

@SuppressLint("MissingPermission")
internal class RoadLocation(private val app: Context, private val receive: (Location) -> Unit) {
    private val client by lazy { LocationServices.getFusedLocationProviderClient(app) }
    private var callback: LocationCallback? = null
    private var active = false
    private fun accept(location: Location?) {
        if (location != null && callback != null && location.current() && app.hasLocation()) receive(location)
    }
    fun watch(precise: Boolean) {
        if (!app.hasLocation()) { stop(); return }
        if (callback != null && active == precise) return
        stop()
        active = precise
        val listener = object : LocationCallback() {
            override fun onLocationResult(result: LocationResult) { if (callback === this) accept(result.lastLocation) }
        }
        callback = listener
        runCatching {
            client.lastLocation.addOnSuccessListener { if (callback === listener) accept(it) }
            val request = LocationRequest.Builder(if (precise) Priority.PRIORITY_HIGH_ACCURACY else Priority.PRIORITY_BALANCED_POWER_ACCURACY,
                if (precise) 4000L else 30000L).setMaxUpdateDelayMillis(0).build()
            client.requestLocationUpdates(request, listener, Looper.getMainLooper()).addOnFailureListener {
                if (callback === listener) callback = null
            }
        }.onFailure { callback = null }
    }
    fun stop() {
        callback?.let { runCatching { client.removeLocationUpdates(it) } }
        callback = null
    }
}
