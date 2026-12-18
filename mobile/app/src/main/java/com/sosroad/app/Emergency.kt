package com.sosroad.app

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.View
import android.widget.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.*

/**
 * One SOS from hold to "I'm safe". Every channel starts at once and none waits on another:
 * nearby phones, texts to SOS contacts, and local photo + audio evidence. The screen shows only
 * what each channel actually confirmed. Practice runs the same screen and sends nothing.
 */
internal class Emergency(private val host: MainActivity) {
    var active = false
        private set
    var testing = false
        private set

    private enum class Sms { WAITING, SENDING, SENT, DELIVERED, FAILED, HANDOFF, PRACTICE }
    private class Target(val person: Person, var state: Sms = Sms.WAITING, var reason: String? = null)

    private val ui = Handler(Looper.getMainLooper())
    private val texts by lazy { DirectSms(host.applicationContext) { e -> host.runOnUiThread { onSms(e) } } }
    private var id = ""
    private var started = 0L
    private var startedWall = 0L
    private var targets = listOf<Target>()
    private var sentWithFix = false
    private var followUpSent = false
    private var meshReached: Int? = null
    private var meshMs: Long? = null
    private var meshState = ""
    private var meshHadFix = false
    private var incident: Incident? = null
    private var record = false
    private var practiceReport: MeshPractice.Report? = null
    private var smsFirstMs: Long? = null

    // Evidence to nearby phones: key = endpoint + "|" + item name. Sent once per phone.
    private val delivered = HashSet<String>()
    private val tries = HashMap<String, Int>()
    private val thumbs = HashMap<String, String>()   // photo name -> base64 thumbnail
    private val hashes = HashMap<String, String>()
    private var pumping = false
    private var firstEvidenceMs: Long? = null

    private val tick = object : Runnable {
        override fun run() {
            if (!active) return
            maybeSendTexts()
            pumpEvidence()
            render()
            ui.postDelayed(this, 1000)
        }
    }

    // ---- start / end ---------------------------------------------------------------------------

    fun start(practice: Boolean, practiceRecord: Boolean) {
        if (active || !host.ready) return
        val data = host.data
        active = true
        testing = practice
        id = (if (practice) "practice-" else "sos-") + System.currentTimeMillis().toString(36)
        started = SystemClock.elapsedRealtime()
        startedWall = System.currentTimeMillis()
        sentWithFix = false; followUpSent = false
        meshReached = null; meshMs = null; incident = null; practiceReport = null; smsFirstMs = null
        delivered.clear(); tries.clear(); thumbs.clear(); hashes.clear(); firstEvidenceMs = null
        record = if (practice) practiceRecord else data.record
        targets = data.recipients.map { Target(it, if (practice) Sms.PRACTICE else Sms.WAITING) }
        host.window.decorView.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
        host.watchLocation()

        // 1. Nearby phones: immediate, no waiting on GPS.
        if (practice) runPractice()
        else if (!data.nearby) meshState = "off"
        else {
            host.syncRadio()
            if (!host.mesh.running) meshState = host.radioProblem() ?: "permission"
            else {
                meshState = "sending"
                meshHadFix = host.fix != null
                val t0 = SystemClock.elapsedRealtime()
                host.mesh.sendSos(host.fix, host.battery()) { n ->
                    meshReached = n; meshMs = SystemClock.elapsedRealtime() - t0; meshState = "done"; render()
                }
            }
        }
        // 2. Evidence: independent of everything else.
        if (record) {
            val meta = JSONObject().put("practice", practice).put("name", data.name)
            host.fix?.let { meta.put("lat", it.latitude).put("lng", it.longitude).put("accuracyM", it.accuracy) }
            host.evidence.start(id, meta) { incident = it; pumpEvidence(); render() }
        }
        // 3. Texts: sent now if we have a fix, otherwise after at most 4 s waiting for one.
        maybeSendTexts()

        host.push(screen(), noTabs = true) { askEnd() }
        host.onRefresh = { maybeSendTexts(); render() }
        ui.removeCallbacks(tick)
        ui.post(tick)
    }

    fun askEnd() {
        if (!active) return
        if (testing) { end(); return }
        host.confirm(tr("End SOS?", "SOS बंद करें?", "SOS थांबवायचा?"),
            tr("Nearby phones stop getting your alert. Texts already sent can't be recalled.",
                "आसपास के फ़ोन को सूचना बंद होगी। भेजे गए SMS वापस नहीं होंगे।",
                "जवळच्या फोनला सूचना थांबेल. पाठवलेले SMS परत घेता येणार नाहीत."),
            tr("I'm safe, end SOS", "मैं सुरक्षित हूँ", "मी सुरक्षित आहे")) { end() }
    }

    private fun end() {
        active = false
        ui.removeCallbacks(tick)
        host.mesh.endSos()
        if (record) host.evidence.stop()
        val wasPractice = testing
        testing = false
        host.rehearsal(false)
        host.watchLocation()
        if (!wasPractice && targets.any { it.state == Sms.SENT || it.state == Sms.DELIVERED }) {
            host.toast(tr("SOS ended. Consider telling your contacts you're safe.",
                "SOS बंद। संपर्कों को बताएँ कि आप सुरक्षित हैं।", "SOS थांबला. संपर्कांना सुरक्षित असल्याचे कळवा."))
        }
    }

    /** Camera and mic can't run in the background, so evidence stops; texts and nearby keep going. */
    fun background() { if (record) host.evidence.stop() }

    fun release() {
        ui.removeCallbacksAndMessages(null)
        runCatching { texts.dispose() }
        host.evidence.release()
    }

    // ---- texts ---------------------------------------------------------------------------------

    private fun direct() = host.data.sms && host.granted(Manifest.permission.SEND_SMS) && texts.capability() == "ready"

    private fun message(followUp: Boolean): String {
        val data = host.data
        val f = host.fix
        val time = SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date(startedWall))
        val where = if (f != null) "${f.url()} (±${f.accuracy.toInt()} m)" else tr("location not available yet", "जगह अभी नहीं मिली", "ठिकाण अजून मिळाले नाही")
        val battery = host.battery().takeIf { it >= 0 }?.let { " · ${tr("Battery", "बैटरी", "बॅटरी")} $it%" }.orEmpty()
        return if (followUp) tr("SOS location update from ${data.name}: $where", "${data.name} की SOS जगह: $where", "${data.name} चे SOS ठिकाण: $where")
        else tr("SOS from ${data.name}. I need help. Location: $where. Sent $time$battery. Call me or ${data.emergency}.",
            "${data.name} की ओर से SOS। मुझे मदद चाहिए। जगह: $where। समय $time$battery। मुझे या ${data.emergency} पर कॉल करें।",
            "${data.name} कडून SOS. मला मदत हवी आहे. ठिकाण: $where. वेळ $time$battery. मला किंवा ${data.emergency} ला कॉल करा.")
    }

    private fun maybeSendTexts() {
        // Nearby phones got the alert before GPS was ready: send it once more with the location.
        if (active && !testing && !meshHadFix && host.fix != null && host.mesh.running && meshState == "done") {
            meshHadFix = true
            host.mesh.sendSos(host.fix, host.battery()) { n -> if (n > 0) { meshReached = maxOf(meshReached ?: 0, n); render() } }
        }
        if (!active || testing || targets.isEmpty()) return
        val waiting = targets.filter { it.state == Sms.WAITING }
        val waited = SystemClock.elapsedRealtime() - started
        if (waiting.isNotEmpty() && (host.fix != null || waited >= FIX_WAIT_MS)) {
            sentWithFix = host.fix != null
            val body = message(false)
            if (direct()) {
                waiting.forEach { t ->
                    val r = texts.send(id, id + "-" + t.person.id, phoneNumber(t.person.phone), body)
                    if (r == "started") t.state = Sms.SENDING else { t.state = Sms.FAILED; t.reason = r }
                }
                if (waiting.all { it.state == Sms.FAILED }) handoff(waiting, body)
            } else handoff(waiting, body)
            render()
        }
        // One follow-up with the location if the first text went without it.
        if (!sentWithFix && !followUpSent && host.fix != null && direct() &&
            targets.any { it.state == Sms.SENT || it.state == Sms.DELIVERED || it.state == Sms.SENDING }) {
            followUpSent = true
            val body = message(true)
            targets.forEach { texts.send(id + "f", id + "f-" + it.person.id, phoneNumber(it.person.phone), body) }
        }
    }

    /** No permission or SIM for direct texts: open Messages with everything filled in. */
    private fun handoff(list: List<Target>, body: String) {
        val numbers = list.joinToString(";") { phoneNumber(it.person.phone) }
        val ok = host.launch(Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:$numbers")).putExtra("sms_body", body))
        list.forEach { it.state = if (ok) Sms.HANDOFF else Sms.FAILED; if (!ok) it.reason = "noApp" }
    }

    private fun onSms(e: Map<String, Any?>) {
        val token = e["token"] as? String ?: return
        val t = targets.firstOrNull { id + "-" + it.person.id == token } ?: return
        when (e["state"]) {
            "sent" -> if (t.state != Sms.DELIVERED) t.state = Sms.SENT
            "delivered" -> t.state = Sms.DELIVERED
            "failed" -> { t.state = Sms.FAILED; t.reason = e["reason"] as? String }
        }
        if (smsFirstMs == null && t.state in setOf(Sms.SENT, Sms.DELIVERED)) smsFirstMs = SystemClock.elapsedRealtime() - started
        render()
    }

    // ---- evidence to nearby phones ------------------------------------------------------------

    private data class Item(val name: String, val file: java.io.File?, val kind: String, val rank: Int)

    /**
     * Order matters when a phone may only be in range for seconds: one tiny thumbnail per camera
     * first (single message, ~10 KB), then the first rear and front photo, then audio, then the
     * rest of the burst. Each file is independent, so whatever arrived before a drop is usable.
     */
    private fun items(): List<Item> {
        val inc = incident ?: return emptyList()
        val photos = inc.photos
        val firstRear = photos.firstOrNull { !it.name.contains("front") }
        val firstFront = photos.firstOrNull { it.name.contains("front") }
        val out = ArrayList<Item>()
        listOfNotNull(firstRear, firstFront).forEach { out += Item("thumb:" + it.name, it, "thumb", 0) }
        listOfNotNull(firstRear, firstFront).forEach { out += Item(it.name, it, "photo", 1) }
        inc.audio?.let { out += Item(it.name, it, "audio", 2) }
        photos.filter { it != firstRear && it != firstFront }.forEach { out += Item(it.name, it, "photo", 3) }
        return out.sortedBy { it.rank }
    }

    private fun pumpEvidence() {
        if (!active || testing || pumping || !host.mesh.running) return
        val endpoints = host.mesh.endpoints()
        val todo = items().flatMap { item -> endpoints.map { it to item } }
            .filter { (ep, item) -> "$ep|${item.name}" !in delivered && (tries["$ep|${item.name}"] ?: 0) < 3 }
        if (todo.isEmpty()) return
        pumping = true
        host.scope.launch {
            try {
                for ((ep, item) in todo) {
                    if (!active) break
                    val key = "$ep|${item.name}"
                    tries[key] = (tries[key] ?: 0) + 1
                    val ok = withContext(Dispatchers.IO) { sendItem(ep, item) }
                    if (ok) {
                        delivered += key
                        if (firstEvidenceMs == null) firstEvidenceMs = SystemClock.elapsedRealtime() - started
                        render()
                    }
                }
            } finally { pumping = false }
            if (active) ui.post { pumpEvidence() }   // new files may have landed meanwhile
        }
    }

    private suspend fun sendItem(endpoint: String, item: Item): Boolean {
        val file = item.file ?: return false
        if (!file.isFile) return false
        val f = host.fix
        val header = JSONObject().put("incident", id).put("from", host.data.name).put("from_id", host.data.id)
            .put("startedAt", startedWall).put("kind", item.kind).put("name", file.name).put("capturedAt", file.lastModified())
        if (f != null) header.put("lat", f.latitude).put("lng", f.longitude).put("acc", f.accuracy.toInt())
        return if (item.kind == "thumb") {
            val b64 = thumbs.getOrPut(file.name) { thumbnail(file) }
            header.put("thumb", b64).put("sha256", Received.sha256(android.util.Base64.decode(b64, android.util.Base64.NO_WRAP)))
            host.mesh.sendHeader(endpoint, header)
        } else {
            header.put("sha256", hashes.getOrPut(file.name) { Received.sha256(file) }).put("bytes", file.length())
            host.mesh.sendFile(endpoint, header, file)
        }
    }

    /** ~320 px JPEG, small enough to ride in a single Nearby message (under 30 KB with JSON). */
    private fun thumbnail(file: java.io.File): String {
        val bounds = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
        android.graphics.BitmapFactory.decodeFile(file.path, bounds)
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= 320) sample *= 2
        val bmp = android.graphics.BitmapFactory.decodeFile(file.path, android.graphics.BitmapFactory.Options().apply { inSampleSize = sample })
        var quality = 60
        while (true) {
            val out = java.io.ByteArrayOutputStream()
            bmp.compress(android.graphics.Bitmap.CompressFormat.JPEG, quality, out)
            if (out.size() < 18_000 || quality <= 25) { bmp.recycle(); return android.util.Base64.encodeToString(out.toByteArray(), android.util.Base64.NO_WRAP) }
            quality -= 15
        }
    }

    // ---- practice ------------------------------------------------------------------------------

    private fun runPractice() {
        meshState = "practice"
        val f = host.fix
        val battery = host.battery()
        host.scope.launch {
            // One private thread: the mesh code isn't thread-safe, and timing must not include UI work.
            val report = withContext(simThread) {
                MeshPractice.run(nodes = 3, topology = MeshPractice.Topology.LINE, delayMs = 35,
                    lat = f?.latitude, lng = f?.longitude, battery = battery)
            }
            practiceReport = report
            render()
        }
    }

    // ---- screen --------------------------------------------------------------------------------

    private lateinit var timer: TextView
    private lateinit var banner: TextView
    private lateinit var rows: LinearLayout

    private fun screen(): View = with(host) {
        val tint = if (testing) ocean else alert
        val body = box().apply {
            setBackgroundColor(paper)
            put(box().apply {
                setBackgroundColor(tint)
                pad(20, 18, 20, 22)
                put(row().apply {
                    put(icon(if (testing) R.string.ic_play_arrow else R.string.ic_emergency, WHITE, 26), dp(28), dp(28), right = 10)
                    put(label(if (testing) tr("Practice SOS", "SOS अभ्यास", "SOS सराव") else tr("SOS is on", "SOS चालू है", "SOS सुरू आहे"),
                        24, WHITE, 700, 1), 0, WRAP, 1f)
                    timer = label("0:00", 22, WHITE, 650, 1)
                    put(timer, WRAP)
                })
                banner = label("", 15, 0xf0ffffff.toInt(), 450, 3)
                put(banner, top = 8)
            })
            rows = box().apply { pad(16, 14, 16, 8) }
            put(ScrollView(host).apply { isVerticalScrollBarEnabled = false; addView(rows) }, MATCH, 0, 1f)
            put(box().apply {
                pad(16, 8, 16, 14)
                put(button(tr("Call ${data.emergency}", "${data.emergency} पर कॉल करें", "${data.emergency} ला कॉल करा"),
                    R.string.ic_call, if (testing) mist else alert, if (testing) dim else WHITE, 28) { dial(data.emergency) }, MATCH, dp(58))
                put(row().apply {
                    put(button(tr("Share location", "जगह शेयर करें", "ठिकाण शेअर करा"), R.string.ic_share, WHITE, ink, 24) { shareHere() },
                        0, dp(52), 1f, right = 8)
                    put(button(if (testing) tr("Finish", "समाप्त", "संपवा") else tr("I'm safe", "मैं सुरक्षित हूँ", "मी सुरक्षित"),
                        R.string.ic_check, WHITE, ink, 24) { askEnd() }, 0, dp(52), 1f)
                }, top = 8)
            })
        }
        render()
        body
    }

    private fun render() {
        if (!active || !::rows.isInitialized) return
        val elapsed = (SystemClock.elapsedRealtime() - started) / 1000
        timer.text = "%d:%02d".format(elapsed / 60, elapsed % 60)
        banner.text = when {
            testing -> tr("Nothing is sent and no one is called. This shows exactly what a real SOS does.",
                "कुछ नहीं भेजा जाएगा। असली SOS ऐसे ही चलता है।", "काहीही पाठवले जात नाही. खरा SOS असाच चालतो.")
            targets.any { it.state == Sms.DELIVERED } -> tr("Your SOS reached your contacts.", "आपका SOS संपर्कों तक पहुँचा।", "तुमचा SOS संपर्कांपर्यंत पोहोचला.")
            (meshReached ?: 0) > 0 -> tr("Nearby phones have your alert.", "आसपास के फ़ोन को सूचना मिली।", "जवळच्या फोनला सूचना मिळाली.")
            else -> tr("Stay on this screen if you can. Call ${host.data.emergency} if you're in danger.",
                "हो सके तो यहीं रहें। खतरा हो तो ${host.data.emergency} पर कॉल करें।", "शक्य असल्यास इथेच राहा. धोका असल्यास ${host.data.emergency} ला कॉल करा.")
        }
        rows.removeAllViews()
        with(host) {
            rows.put(section(tr("What happened", "क्या हुआ", "काय झाले")))
            val card = group()
            card.put(status(R.string.ic_wifi_tethering, tr("Nearby phones", "आसपास के फ़ोन", "जवळचे फोन"), meshLine()))
            card.rule(56)
            if (targets.isEmpty()) card.put(status(R.string.ic_sms, tr("Text contacts", "संपर्कों को SMS", "संपर्कांना SMS"),
                tr("No SOS contacts. Add them in Contacts.", "कोई SOS संपर्क नहीं। संपर्क में जोड़ें।", "SOS संपर्क नाहीत. संपर्कमध्ये जोडा.") to amber))
            targets.forEachIndexed { i, t ->
                if (i > 0) card.rule(56)
                card.put(status(R.string.ic_sms, t.person.name, smsLine(t)))
            }
            card.rule(56)
            card.put(status(R.string.ic_my_location, tr("Your location", "आपकी जगह", "तुमचे ठिकाण"), fixLine()))
            card.rule(56)
            card.put(status(R.string.ic_camera_alt, tr("Photo & audio", "फ़ोटो और ऑडियो", "फोटो व ऑडिओ"), evidenceLine()))
            rows.put(card)
            practiceReport?.let { r -> rows.put(section(tr("Relay rehearsal · 3 simulated phones", "रिले अभ्यास · 3 फ़ोन", "रिले सराव · 3 फोन"))); rows.put(practiceCard(r)) }
            if (testing && targets.isNotEmpty()) {
                rows.put(section(tr("Text your contacts would get", "संपर्कों को यह SMS जाएगा", "संपर्कांना हा SMS जाईल")))
                rows.put(label(message(false), 15, ink).apply { background = round(WHITE, 18); pad(16, 14) })
            }
        }
    }

    private fun meshLine(): Pair<String, Int> = when (meshState) {
        "off" -> tr("Off. Turn on in Settings to alert phones without signal.", "बंद। सेटिंग में चालू करें।", "बंद. सेटिंगमध्ये सुरू करा.") to dim
        "permission" -> tr("Needs Bluetooth and Wi-Fi permission", "ब्लूटूथ/वाई-फ़ाई अनुमति चाहिए", "ब्लूटूथ/वाय-फाय परवानगी हवी") to amber
        "sending" -> tr("Sending…", "भेज रहे हैं…", "पाठवत आहोत…") to dim
        "practice" -> practiceReport?.let { r ->
            tr("${r.reached} of ${r.nodes - 1} simulated phones reached", "${r.reached}/${r.nodes - 1} फ़ोन तक पहुँचा", "${r.reached}/${r.nodes - 1} फोनपर्यंत पोहोचला") to good
        } ?: (tr("Simulating 3 phones…", "3 फ़ोन सिम्युलेट…", "3 फोन सिम्युलेट…") to dim)
        "done" -> {
            val n = meshReached ?: 0
            if (n == 0 && host.radioProblem() != null) host.radioProblem()!! to amber
            else if (n == 0) tr("No SOS Road phones in range yet. New phones get it as they connect.",
                "अभी कोई फ़ोन पास नहीं। जुड़ते ही मिलेगा।", "अजून जवळ फोन नाही. जोडल्यावर मिळेल.") to amber
            else tr("Reached $n ${if (n == 1) "phone" else "phones"} in ${meshMs} ms", "$n फ़ोन तक ${meshMs} ms में", "$n फोनपर्यंत ${meshMs} ms मध्ये") to good
        }
        else -> (host.radioProblem() ?: meshState) to amber
    }

    private fun smsLine(t: Target): Pair<String, Int> = when (t.state) {
        Sms.WAITING -> tr("Waiting up to 4 s for GPS…", "GPS के लिए रुके…", "GPS ची वाट…") to dim
        Sms.SENDING -> tr("Sending…", "भेज रहे हैं…", "पाठवत आहोत…") to dim
        Sms.SENT -> tr("Sent. Waiting for delivery report", "भेजा गया", "पाठवला") to good
        Sms.DELIVERED -> tr("Delivered", "पहुँच गया", "पोहोचला") to good
        Sms.HANDOFF -> tr("Opened in Messages. Tap send there if you haven't.", "Messages में खुला, वहाँ भेजें", "Messages मध्ये उघडले, तिथे पाठवा") to amber
        Sms.PRACTICE -> tr("Would text ${t.person.displayNumber()}", "${t.person.displayNumber()} को SMS जाता", "${t.person.displayNumber()} ला SMS जाईल") to dim
        Sms.FAILED -> tr("Not sent", "नहीं भेजा", "पाठवला नाही") + (t.reason?.let { " · ${smsReason(it)}" } ?: "") to alert
    }

    private fun smsReason(r: String) = when (r) {
        "noSim" -> tr("no SIM", "SIM नहीं", "SIM नाही")
        "noService", "radioOff" -> tr("no signal", "नेटवर्क नहीं", "नेटवर्क नाही")
        "denied" -> tr("SMS permission off", "SMS अनुमति बंद", "SMS परवानगी बंद")
        "noApp" -> tr("no messaging app", "मैसेज ऐप नहीं", "मेसेज अ‍ॅप नाही")
        else -> r
    }

    private fun fixLine(): Pair<String, Int> {
        val f = host.fix
        return when {
            !host.hasLocation() -> tr("Location permission off", "जगह की अनुमति बंद", "ठिकाण परवानगी बंद") to amber
            f == null && !host.locationOn() -> tr("Location is off. Turn it on in quick settings.", "लोकेशन बंद है। क्विक सेटिंग में चालू करें।", "लोकेशन बंद आहे. क्विक सेटिंगमध्ये सुरू करा.") to amber
            f == null -> tr("Finding GPS…", "GPS खोज रहे हैं…", "GPS शोधत आहोत…") to dim
            else -> tr("Accurate to ${f.accuracy.toInt()} m · included in alerts", "सटीकता ${f.accuracy.toInt()} मी", "अचूकता ${f.accuracy.toInt()} मी") to good
        }
    }

    private fun evidenceLine(): Pair<String, Int> {
        if (!record) return tr("Off. Turn on in Settings to keep a local record.", "बंद। सेटिंग में चालू करें।", "बंद. सेटिंगमध्ये सुरू करा.") to dim
        val i = incident ?: return tr("Starting…", "शुरू हो रहा है…", "सुरू होत आहे…") to dim
        val photo = i.photos.isNotEmpty()
        val audio = i.audio != null
        val phones = delivered.map { it.substringBefore('|') }.toSet().size
        val shared = if (phones > 0) tr(" · ${delivered.size} sent to $phones ${if (phones == 1) "phone" else "phones"} (first in ${firstEvidenceMs} ms)",
            " · $phones फ़ोन को ${delivered.size} भेजे", " · $phones फोनला ${delivered.size} पाठवले") else ""
        return when {
            i.capturing -> tr("Recording · ${i.photos.size} photos", "रिकॉर्डिंग · ${i.photos.size} फ़ोटो", "रेकॉर्डिंग · ${i.photos.size} फोटो") + shared to dim
            photo || audio -> listOfNotNull(if (photo) tr("${i.photos.size} photos", "${i.photos.size} फ़ोटो", "${i.photos.size} फोटो") else null, if (audio) tr("audio", "ऑडियो", "ऑडिओ") else null)
                .joinToString(" + ") + tr(" saved", " सेव", " सेव") + shared to good
            else -> i.note.removePrefix("Integration: ") to amber
        }
    }

    private fun status(iconId: Int, title: String, line: Pair<String, Int>) = with(host) {
        row().apply {
            pad(16, 13, 14, 13)
            put(icon(iconId, line.second, 22), dp(26), dp(26), right = 14)
            put(box().apply {
                put(label(title, 16, ink, 550, 1))
                put(label(line.first, 14, line.second, 450, 3), top = 3)
            }, 0, WRAP, 1f)
        }
    }

    private fun practiceCard(r: MeshPractice.Report) = with(host) {
        group().apply {
            fun stat(k: String, v: String) = put(row().apply {
                pad(16, 11)
                put(label(k, 15, dim), 0, WRAP, 1f)
                put(label(v, 15, ink, 600), WRAP)
            })
            r.alertMs.forEachIndexed { i, ms ->
                if (i == 0) return@forEachIndexed
                val via = when (val h = r.hops[i]) {
                    null -> "—"
                    0 -> tr("direct", "सीधे", "थेट")
                    else -> tr("via $h relay${if (h == 1) "" else "s"}", "$h रिले से", "$h रिलेमार्गे")
                }
                stat(tr("Phone ${i + 1}", "फ़ोन ${i + 1}", "फोन ${i + 1}") + " · " + via,
                    ms?.let { "%.0f ms".format(it) } ?: tr("not reached", "नहीं पहुँचा", "पोहोचला नाही"))
            }
            stat(tr("SOS packet size", "SOS पैकेट", "SOS पॅकेट"), "${r.sosBytes} bytes")
            stat(tr("Total radio traffic", "कुल डेटा", "एकूण डेटा"), "${r.messages} msgs · ${r.bytes} bytes")
            stat(tr("Duplicates dropped", "डुप्लिकेट हटाए", "डुप्लिकेट काढले"), "${r.duplicates}")
            put(label(tr("Simulated with 35 ms per radio hop. Real Bluetooth/Wi-Fi timing will differ.",
                "35 ms प्रति हॉप से सिम्युलेट।", "35 ms प्रति हॉपने सिम्युलेट."), 12, muted).apply { pad(16, 4, 16, 12) })
        }
    }

    companion object {
        private const val FIX_WAIT_MS = 4_000L
        @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
        private val simThread = Dispatchers.Default.limitedParallelism(1)
    }
}
