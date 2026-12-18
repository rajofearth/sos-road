package com.sosroad.app

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.ContactsContract
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.*
import androidx.core.content.FileProvider
import java.io.File
import java.util.UUID
import kotlin.concurrent.thread

private val avatarColors = intArrayOf(0xff1a73e8.toInt(), 0xff0b8043.toInt(), 0xffd93025.toInt(), 0xff8e24aa.toInt(),
    0xffe37400.toInt(), 0xff00796b.toInt(), 0xff3949ab.toInt(), 0xffc2185b.toInt())

private fun MainActivity.avatar(name: String, size: Int = 42): View {
    val initials = name.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }.take(2).joinToString("") { it.take(1).uppercase() }.ifEmpty { "?" }
    return label(initials, size * 2 / 5, WHITE, 650).apply {
        gravity = Gravity.CENTER
        background = round(avatarColors[(name.hashCode() and 0x7fffffff) % avatarColors.size], size / 2)
    }
}

private fun MainActivity.switch(on: Boolean, change: (Boolean) -> Unit) = Switch(this).apply {
    isChecked = on
    setOnCheckedChangeListener { _, value -> change(value) }
}

/** Plain reason nearby can't work right now, or null. Bluetooth off is the common one. */
internal fun MainActivity.radioProblem(): String? {
    val bt = getSystemService(android.bluetooth.BluetoothManager::class.java)?.adapter
    return when {
        bt == null -> tr("This phone has no Bluetooth", "इस फ़ोन में ब्लूटूथ नहीं है", "या फोनमध्ये ब्लूटूथ नाही")
        !bt.isEnabled -> tr("Bluetooth is off. Tap to turn it on.", "ब्लूटूथ बंद है। चालू करने के लिए टैप करें।", "ब्लूटूथ बंद आहे. सुरू करण्यासाठी टॅप करा.")
        else -> mesh.error?.let { tr("Nearby radio isn't ready. Try turning Bluetooth off and on.", "रेडियो तैयार नहीं। ब्लूटूथ बंद-चालू करें।", "रेडिओ तयार नाही. ब्लूटूथ बंद-सुरू करा.") }
    }
}

internal fun MainActivity.fixRadio() {
    launch(Intent(android.provider.Settings.ACTION_BLUETOOTH_SETTINGS))
}

/** Saved by the old app without the country code: "+" then a 10-digit Indian mobile number. */
internal fun missingCountryCode(phone: String): Boolean {
    val n = phoneNumber(phone)
    return n.startsWith("+") && n.length == 11 && n[1] in '6'..'9'
}

// ---- Contacts ----------------------------------------------------------------------------------

internal fun MainActivity.contactsPage(): View {
    val add = iconButton(R.string.ic_person_add, tr("Add contact", "संपर्क जोड़ें", "संपर्क जोडा"), ink, WHITE, 22) { addContact() }
    return page(tr("Contacts", "संपर्क", "संपर्क"), accessory = add) {
        val people = data.people
        val sos = people.count { it.active }
        put(label(when {
            people.isEmpty() -> tr("Add the people who should get a text with your location when you hold SOS.",
                "SOS दबाने पर जिन्हें आपकी जगह का SMS जाए, उन्हें जोड़ें।", "SOS दाबल्यावर ज्यांना तुमच्या ठिकाणाचा SMS जावा त्यांना जोडा.")
            else -> tr("$sos of ${people.size} get your SOS text. Tap the switch to change.",
                "${people.size} में से $sos को SOS SMS जाएगा।", "${people.size} पैकी $sos ना SOS SMS जाईल.")
        }, 15, dim), bottom = 6)
        if (people.isEmpty()) {
            put(box(align = Gravity.CENTER_HORIZONTAL).apply {
                background = round(WHITE, 24)
                pad(24, 28)
                put(icon(R.string.ic_contacts, ocean, 44), dp(48), dp(48), bottom = 12)
                put(label(tr("No SOS contacts yet", "अभी कोई SOS संपर्क नहीं", "अजून SOS संपर्क नाहीत"), 18, ink, 650).apply { gravity = Gravity.CENTER })
                put(button(tr("Choose from phone", "फ़ोन से चुनें", "फोनमधून निवडा"), R.string.ic_contacts, ink) { pickContact() }, MATCH, dp(52), top = 18)
                put(button(tr("Type a number", "नंबर लिखें", "नंबर टाका"), R.string.ic_add, mist, ink) { editContact(null) }, MATCH, dp(52), top = 8)
            }, top = 10)
        } else {
            put(section(tr("SOS contacts", "SOS संपर्क", "SOS संपर्क")))
            put(group().apply {
                people.sortedWith(compareByDescending<Person> { it.active }.thenBy { it.name.lowercase() }).forEachIndexed { i, p ->
                    if (i > 0) rule(72)
                    put(row().apply {
                        pad(16, 11, 12, 11)
                        put(avatar(p.name), dp(42), dp(42), right = 14)
                        put(box().apply {
                            put(label(p.name, 16, ink, 550, 1))
                            val bad = phoneNumber(p.phone).isBlank()
                            val noCode = missingCountryCode(p.phone)
                            put(label(p.displayNumber() + when {
                                bad -> " · " + tr("invalid number", "गलत नंबर", "चुकीचा नंबर")
                                noCode -> " · " + tr("missing +91? Tap to fix", "+91 छूटा? ठीक करें", "+91 राहिला? दुरुस्त करा")
                                else -> ""
                            }, 13, if (bad || noCode) alert else dim, 400, 1), top = 3)
                        }, 0, WRAP, 1f, right = 8)
                        put(switch(p.active) { on ->
                            data.savePeople(data.people.map { if (it.id == p.id) it.copy(active = on) else it })
                            openTab(2)
                        }, WRAP, WRAP)
                        tap(radius = 0) { editContact(p) }
                    })
                }
            })
            put(row().apply {
                put(button(tr("From phone", "फ़ोन से", "फोनमधून"), R.string.ic_contacts, WHITE, ink) { pickContact() }, 0, dp(52), 1f, right = 8)
                put(button(tr("Type number", "नंबर लिखें", "नंबर टाका"), R.string.ic_add, WHITE, ink) { editContact(null) }, 0, dp(52), 1f)
            }, top = 12)
            put(item(R.string.ic_send, tr("Send a test text", "टेस्ट SMS भेजें", "टेस्ट SMS पाठवा"),
                tr("Check the number works before you need it", "ज़रूरत से पहले नंबर जाँचें", "गरज पडण्याआधी नंबर तपासा")) { testText() }.apply {
                background = round(WHITE, 20)
            }, top = 12)
        }

        // Nearby SOS Road phones, with a measured round trip.
        put(section(tr("SOS Road phones near you", "आसपास के SOS Road फ़ोन", "जवळचे SOS Road फोन")))
        val peers = mesh.peers
        put(group().apply {
            when {
                !data.nearby -> put(item(R.string.ic_bluetooth, tr("Nearby is off", "आसपास बंद है", "जवळपास बंद आहे"),
                    tr("Turn on to reach phones without mobile signal", "बिना नेटवर्क फ़ोन तक पहुँचने के लिए चालू करें", "नेटवर्कशिवाय फोनपर्यंत पोहोचण्यासाठी सुरू करा")) { openTab(3) })
                radioProblem() != null -> put(item(R.string.ic_bluetooth, tr("Nearby can't start", "आसपास शुरू नहीं हुआ", "जवळपास सुरू झाले नाही"),
                    radioProblem(), tint = amber) { fixRadio() })
                peers.isEmpty() -> put(item(R.string.ic_wifi_tethering, tr("Looking for phones…", "फ़ोन खोज रहे हैं…", "फोन शोधत आहोत…"),
                    tr("Phones with SOS Road open appear here within a few seconds", "SOS Road खुले फ़ोन यहाँ दिखेंगे", "SOS Road उघडे असलेले फोन इथे दिसतील")))
                else -> peers.forEachIndexed { i, peer ->
                    if (i > 0) rule(72)
                    put(row().apply {
                        pad(16, 11, 12, 11)
                        put(avatar(peer.name), dp(42), dp(42), right = 14)
                        put(box().apply {
                            put(label(peer.name, 16, ink, 550, 1))
                            put(label(peer.latencyMs?.let { tr("Round trip $it ms", "राउंड ट्रिप $it ms", "राउंड ट्रिप $it ms") }
                                ?: tr("Connected · tap Test to time the link", "जुड़ा · समय जाँचें", "जोडलेले · वेळ तपासा"), 13,
                                if ((peer.latencyMs ?: 0) > 1000) amber else dim, 400, 1), top = 3)
                        }, 0, WRAP, 1f, right = 8)
                        put(label(tr("Test", "जाँचें", "तपासा"), 14, ocean, 600).apply {
                            gravity = Gravity.CENTER; pad(14, 0)
                            tap(ice, 18) { mesh.ping(peer.endpoint) }
                        }, WRAP, dp(38))
                    })
                }
            }
        })
        if (incoming.isNotEmpty()) {
            put(section(tr("Alerts received", "मिली सूचनाएँ", "मिळालेल्या सूचना")))
            put(group().apply {
                incoming.take(10).forEachIndexed { i, a ->
                    if (i > 0) rule(56)
                    val mins = ((System.currentTimeMillis() - a.receivedAt) / 60000).coerceAtLeast(0)
                    put(item(if (a.kind == "sos") R.string.ic_emergency else R.string.ic_warning,
                        (if (a.kind == "sos") "SOS · " else "") + a.name,
                        tr("$mins min ago · ${a.hops} hops", "$mins मिनट पहले", "$mins मिनिटांपूर्वी"), tint = if (a.kind == "sos") alert else ink) {
                        showIncoming(a)
                    })
                }
            })
        }
        onRefresh = { if (mesh.peers.size != peers.size || mesh.peers.map { it.latencyMs } != peers.map { it.latencyMs }) openTab(2) }
    }
}

private fun MainActivity.addContact() = panel(tr("Add SOS contact", "SOS संपर्क जोड़ें", "SOS संपर्क जोडा")) { d ->
    put(item(R.string.ic_contacts, tr("Choose from phone contacts", "फ़ोन संपर्क से चुनें", "फोन संपर्कातून निवडा")) { d.dismiss(); pickContact() })
    put(item(R.string.ic_add, tr("Type a name and number", "नाम और नंबर लिखें", "नाव व नंबर टाका")) { d.dismiss(); editContact(null) })
}

private fun MainActivity.pickContact() {
    val pick = Intent(Intent.ACTION_PICK, ContactsContract.CommonDataKinds.Phone.CONTENT_URI)
    onResult = { code, result ->
        val uri = result?.data
        if (code == android.app.Activity.RESULT_OK && uri != null) thread {
            val row = runCatching {
                contentResolver.query(uri, arrayOf(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                    ContactsContract.CommonDataKinds.Phone.NUMBER), null, null, null)?.use { c ->
                    if (c.moveToFirst()) c.getString(0).orEmpty() to c.getString(1).orEmpty() else null
                }
            }.getOrNull()
            runOnUiThread {
                if (row == null) toast(tr("Couldn't read that contact", "संपर्क नहीं पढ़ पाए", "संपर्क वाचता आला नाही"))
                else saveContact(null, row.first, row.second)
            }
        }
    }
    if (!launchForResult(pick)) onResult = null
}

private fun MainActivity.saveContact(existing: Person?, name: String, phone: String): Boolean {
    val number = phoneNumber(phone)
    if (number.isBlank()) { toast(tr("Enter a full phone number", "पूरा फ़ोन नंबर डालें", "पूर्ण फोन नंबर टाका")); return false }
    val dup = data.people.firstOrNull { it.id != existing?.id && phoneKey(it.phone) == phoneKey(number) }
    if (dup != null) { toast(tr("${dup.name} already has this number", "${dup.name} का यही नंबर है", "${dup.name} चा हाच नंबर आहे")); return false }
    val person = Person(existing?.id ?: UUID.randomUUID().toString(), name.trim().ifBlank { number }, number, existing?.active ?: true)
    data.savePeople(if (existing == null) data.people + person else data.people.map { if (it.id == existing.id) person else it })
    (afterContactSave ?: { openTab(2) })()
    return true
}

private fun MainActivity.editContact(p: Person?) = panel(if (p == null) tr("New SOS contact", "नया SOS संपर्क", "नवीन SOS संपर्क") else p.name) { d ->
    val name = field(tr("Name", "नाम", "नाव"), p?.name.orEmpty(), InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_WORDS)
    val start = p?.phone.orEmpty().let { if (missingCountryCode(it)) "+91" + phoneNumber(it).drop(1) else it }
    val phone = field(tr("Phone with country code, e.g. +91…", "देश कोड सहित नंबर, जैसे +91…", "देश कोडसह नंबर, उदा. +91…"), start, InputType.TYPE_CLASS_PHONE)
    if (p != null && start != p.phone) put(label(tr("We added +91. Check it's right, then save.", "+91 जोड़ा गया। जाँचकर सेव करें।", "+91 जोडले. तपासून सेव्ह करा."), 14, amber), bottom = 10)
    put(name)
    put(phone, top = 10)
    put(button(tr("Save", "सेव करें", "सेव्ह करा")) { if (saveContact(p, name.text.toString(), phone.text.toString())) d.dismiss() }, top = 16)
    if (p != null) {
        put(row().apply {
            put(button(tr("Call", "कॉल", "कॉल"), R.string.ic_call, mist, ink) { dial(p.phone) }, 0, dp(52), 1f, right = 8)
            put(button(tr("Delete", "हटाएँ", "हटवा"), R.string.ic_delete, rose, alert) {
                d.dismiss(); data.savePeople(data.people.filter { it.id != p.id }); openTab(2)
            }, 0, dp(52), 1f)
        }, top = 8)
    }
}

private fun MainActivity.testText() {
    val list = data.recipients
    if (list.isEmpty()) return
    val body = tr("Test from SOS Road: ${data.name} added you as an emergency contact. No action needed.",
        "SOS Road टेस्ट: ${data.name} ने आपको आपातकालीन संपर्क बनाया है।", "SOS Road टेस्ट: ${data.name} यांनी तुम्हाला आपत्कालीन संपर्क केले आहे.")
    launch(Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:" + list.joinToString(";") { phoneNumber(it.phone) })).putExtra("sms_body", body))
}

// ---- Settings ----------------------------------------------------------------------------------

internal fun MainActivity.settingsPage(): View = page(tr("Settings", "सेटिंग", "सेटिंग")) {
    // Profile
    put(group().apply {
        put(row().apply {
            pad(16, 14)
            put(avatar(data.name, 52), dp(52), dp(52), right = 14)
            put(box().apply {
                put(label(data.name, 19, ink, 650, 1))
                put(label(tr("Name shown in your SOS and to nearby phones", "SOS में दिखने वाला नाम", "SOS मध्ये दिसणारे नाव"), 13, dim, 400, 2), top = 3)
            }, 0, WRAP, 1f)
            put(icon(R.string.ic_edit, dim, 20), dp(22), dp(22))
            tap(radius = 0) { editName() }
        })
    })

    put(section(tr("When you hold SOS", "SOS दबाने पर", "SOS दाबल्यावर")))
    put(group().apply {
        val canText = packageManager.hasSystemFeature("android.hardware.telephony")
        put(item(R.string.ic_sms, tr("Text contacts automatically", "संपर्कों को अपने-आप SMS", "संपर्कांना आपोआप SMS"),
            when {
                !canText -> tr("This device can't send texts", "यह डिवाइस SMS नहीं भेज सकता", "हे डिव्हाइस SMS पाठवू शकत नाही")
                data.recipients.isEmpty() -> tr("Add an SOS contact first", "पहले SOS संपर्क जोड़ें", "आधी SOS संपर्क जोडा")
                data.sms && granted(Manifest.permission.SEND_SMS) -> tr("Sends in the background, no extra taps", "बिना टैप के भेजता है", "टॅपशिवाय पाठवते")
                else -> tr("Off: Messages opens and you tap send", "बंद: Messages खुलेगा, आप भेजें", "बंद: Messages उघडेल, तुम्ही पाठवा")
            }, end = switch(data.sms && granted(Manifest.permission.SEND_SMS)) { on ->
                if (!on) { data.sms = false; openTab(3) }
                else if (data.recipients.isEmpty()) { toast(tr("Add an SOS contact first", "पहले SOS संपर्क जोड़ें", "आधी SOS संपर्क जोडा")); openTab(3) }
                else ask(listOf(Manifest.permission.SEND_SMS)) {
                    data.sms = granted(Manifest.permission.SEND_SMS)
                    if (!data.sms) permissionHelp()
                    openTab(3)
                }
            }.apply { isEnabled = canText }))
        rule(56)
        put(item(R.string.ic_wifi_tethering, tr("Alert nearby phones", "आसपास के फ़ोन को सूचना", "जवळच्या फोनला सूचना"),
            tr("Bluetooth + Wi-Fi, works with no mobile signal", "ब्लूटूथ + वाई-फ़ाई, बिना नेटवर्क", "ब्लूटूथ + वाय-फाय, नेटवर्कशिवाय"),
            end = switch(data.nearby && radioPermissions().all { granted(it) }) { on ->
                if (!on) { data.nearby = false; syncRadio(); openTab(3) }
                else ask(radioPermissions()) {
                    data.nearby = radioPermissions().all { granted(it) }
                    if (!data.nearby) permissionHelp()
                    syncRadio(); openTab(3)
                }
            }))
        rule(56)
        put(item(R.string.ic_camera_alt, tr("Record photo and audio", "फ़ोटो और ऑडियो रिकॉर्ड करें", "फोटो व ऑडिओ रेकॉर्ड करा"),
            tr("5 photos (back + front) and 10 s audio, sent to nearby phones as evidence", "5 फ़ोटो (पीछे + आगे) और 10 सेकंड ऑडियो, आसपास के फ़ोन को सबूत", "5 फोटो (मागे + पुढे) व 10 सेकंद ऑडिओ, जवळच्या फोनला पुरावा"),
            end = switch(data.record && granted(Manifest.permission.CAMERA) && granted(Manifest.permission.RECORD_AUDIO)) { on ->
                if (!on) { data.record = false; openTab(3) }
                else ask(listOf(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO)) {
                    data.record = granted(Manifest.permission.CAMERA) || granted(Manifest.permission.RECORD_AUDIO)
                    if (!data.record) permissionHelp()
                    openTab(3)
                }
            }))
        rule(56)
        put(item(R.string.ic_timer, tr("Hold time", "दबाने का समय", "दाबण्याचा वेळ"),
            tr("Stops pocket presses", "जेब में गलती से दबने से रोकता है", "खिशात चुकून दाबणे टाळते"),
            end = row().apply {
                put(iconButton(R.string.ic_remove, tr("Shorter", "कम", "कमी"), mist, ink, 18) { data.hold = data.hold - 1; openTab(3) }, dp(36), dp(36))
                put(label("${data.hold} s", 16, ink, 650).apply { gravity = Gravity.CENTER }, dp(44))
                put(iconButton(R.string.ic_add, tr("Longer", "ज़्यादा", "जास्त"), mist, ink, 18) { data.hold = data.hold + 1; openTab(3) }, dp(36), dp(36))
            }))
        rule(56)
        put(item(R.string.ic_call, tr("Emergency number", "आपातकालीन नंबर", "आपत्कालीन नंबर"), data.emergency) { editEmergency() })
    })

    put(section(tr("Location", "जगह", "ठिकाण")))
    put(group().apply {
        put(item(R.string.ic_my_location, tr("Location access", "जगह की अनुमति", "ठिकाण परवानगी"),
            if (hasLocation()) tr("On · added to every SOS", "चालू · हर SOS में", "सुरू · प्रत्येक SOS मध्ये") else tr("Off · tap to allow", "बंद · अनुमति दें", "बंद · परवानगी द्या")) {
            if (hasLocation()) permissionHelp() else locate { openTab(3) }
        })
        rule(56)
        put(item(R.string.ic_near_me, tr("Show me to nearby phones", "आसपास के फ़ोन को मेरी जगह दिखाएँ", "जवळच्या फोनला माझे ठिकाण दाखवा"),
            tr("Off by default. SOS always includes location.", "डिफ़ॉल्ट बंद। SOS में जगह हमेशा जाती है।", "डिफॉल्ट बंद. SOS मध्ये ठिकाण नेहमी जाते."),
            end = switch(data.share) { on -> data.share = on; mesh.location(fix, on) }))
    })

    put(section(tr("Evidence & practice", "सबूत और अभ्यास", "पुरावा व सराव")))
    put(group().apply {
        put(item(R.string.ic_photo_library, tr("Saved incidents", "सेव घटनाएँ", "सेव्ह घटना"),
            tr("Photos and audio from past SOS", "पिछले SOS के फ़ोटो और ऑडियो", "मागील SOS चे फोटो व ऑडिओ")) { evidencePage() })
        rule(56)
        put(item(R.string.ic_play_arrow, tr("Practice SOS", "SOS अभ्यास", "SOS सराव"),
            tr("Run the full flow without sending anything", "बिना कुछ भेजे पूरा अभ्यास", "काहीही न पाठवता पूर्ण सराव")) { practiceSetup() })
    })

    put(section(tr("Language", "भाषा", "भाषा")))
    put(group().apply {
        listOf("en" to "English", "hi" to "हिन्दी", "mr" to "मराठी").forEachIndexed { i, (code, name) ->
            if (i > 0) rule(56)
            put(item(R.string.ic_language, name, end = icon(if (data.locale == code) R.string.ic_radio_button_checked else R.string.ic_radio_button_unchecked,
                if (data.locale == code) ocean else muted, 22)) { if (data.locale != code) changeLanguage(code) })
        }
    })

    put(section(tr("By the numbers", "आँकड़े", "आकडे")))
    put(metrics())

    put(section(tr("Data sources", "डेटा स्रोत", "डेटा स्रोत")))
    put(label("Map: © OpenStreetMap contributors (ODbL), OpenFreeMap, OpenMapTiles.\n" +
        "Places: © OpenStreetMap contributors (ODbL); © Overture Maps Foundation, overturemaps.org (CDLA-Permissive-2.0), " +
        "including Foursquare (Apache-2.0) and AllThePlaces (CC0).\n" +
        "Listed phone numbers come from these sources and are not verified by SOS Road.", 13, dim).apply { pad(5, 0, 5, 0) })
    put(label("SOS Road ${runCatching { packageManager.getPackageInfo(packageName, 0).versionName }.getOrNull() ?: ""}", 13, muted).apply { pad(5, 14, 5, 0) })
}

/** Measured on this phone right now, nothing hard-coded. */
private fun MainActivity.metrics() = group().apply {
    fun stat(k: String, v: String) = put(row().apply {
        pad(16, 12)
        put(label(k, 15, dim), 0, WRAP, 1f, right = 8)
        put(label(v, 15, ink, 600), WRAP)
    })
    val apk = File(applicationInfo.sourceDir).length()
    val s = mesh.stats
    stat(tr("App opened in", "ऐप खुला", "अ‍ॅप उघडले"), "$startMillis ms")
    stat(tr("App size", "ऐप का आकार", "अ‍ॅपचा आकार"), "%.1f MB".format(apk / 1_048_576.0))
    stat(tr("Places on offline map", "ऑफ़लाइन नक्शे पर जगहें", "ऑफलाइन नकाशावर ठिकाणे"),
        if (directory.loaded) "%,d".format(directory.places.size) + " · " + "%,d".format(directory.places.count { it.phone.isNotBlank() }) + tr(" with phone", " फ़ोन सहित", " फोनसह") else "…")
    stat(tr("Nearby phones connected", "जुड़े फ़ोन", "जोडलेले फोन"), "${mesh.peers.size}" +
        (mesh.peers.mapNotNull { it.latencyMs }.minOrNull()?.let { " · ${it} ms" } ?: ""))
    stat(tr("Radio data sent / received", "भेजा / मिला डेटा", "पाठवलेला / मिळालेला डेटा"), "${kb(mesh.sent)} / ${kb(mesh.received)}")
    stat(tr("Messages relayed for others", "दूसरों के लिए रिले", "इतरांसाठी रिले"), "${s.relayed}")
    stat(tr("Duplicates dropped", "डुप्लिकेट हटाए", "डुप्लिकेट काढले"), "${s.duplicates}")
}

private fun kb(bytes: Long) = if (bytes < 1024) "$bytes B" else "%.1f KB".format(bytes / 1024.0)

private fun MainActivity.editName() = panel(tr("Your name", "आपका नाम", "तुमचे नाव")) { d ->
    val f = field(tr("Name", "नाम", "नाव"), data.name, InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_WORDS)
    put(f)
    put(button(tr("Save", "सेव करें", "सेव्ह करा")) {
        data.name = f.text.toString()
        if (mesh.running) { mesh.stop(); syncRadio() }
        d.dismiss(); openTab(3)
    }, top = 16)
}

private fun MainActivity.editEmergency() = panel(tr("Emergency number", "आपातकालीन नंबर", "आपत्कालीन नंबर")) { d ->
    put(label(tr("112 works across India for police, fire and ambulance.", "112 पूरे भारत में पुलिस, फायर और एम्बुलेंस के लिए।",
        "112 संपूर्ण भारतात पोलीस, अग्निशमन व रुग्णवाहिकेसाठी."), 15, dim), bottom = 12)
    listOf("112", "100", "108", "101").forEach { n ->
        put(item(R.string.ic_call, n, when (n) {
            "112" -> tr("All emergencies", "सभी आपात स्थिति", "सर्व आपत्काल")
            "100" -> tr("Police", "पुलिस", "पोलीस")
            "108" -> tr("Ambulance", "एम्बुलेंस", "रुग्णवाहिका")
            else -> tr("Fire", "फायर", "अग्निशमन")
        }, end = icon(if (data.emergency == n) R.string.ic_radio_button_checked else R.string.ic_radio_button_unchecked,
            if (data.emergency == n) ocean else muted, 22)) { data.emergency = n; d.dismiss(); openTab(3) })
    }
}

// ---- Evidence ----------------------------------------------------------------------------------

/** A row of small previews, decoded at thumbnail size so a long list stays light. */
private fun MainActivity.photoStrip(files: List<File>): View = HorizontalScrollView(this).apply {
    isHorizontalScrollBarEnabled = false
    val row = row()
    files.forEach { f ->
        val img = ImageView(this@photoStrip).apply {
            scaleType = ImageView.ScaleType.CENTER_CROP
            clipToOutline = true
            background = round(mist, 12)
            contentDescription = f.name
            setOnClickListener { shareFiles(listOf(f)) }
        }
        row.put(img, dp(84), dp(84), right = 8)
        thread {
            val o = android.graphics.BitmapFactory.Options().apply { inSampleSize = 8 }
            val bmp = runCatching { android.graphics.BitmapFactory.decodeFile(f.path, o) }.getOrNull()
            if (bmp != null) runOnUiThread { img.setImageBitmap(bmp) }
        }
    }
    addView(row)
    setPadding(dp(16), 0, dp(16), dp(12))
}

private fun MainActivity.evidencePage() {
    val holder = FrameLayout(this)
    val render: (List<Incident>, List<Received.Folder>) -> Unit = { incidents, others ->
        holder.removeAllViews()
        holder.layer(page(tr("Saved incidents", "सेव घटनाएँ", "सेव्ह घटना"), goBack = { openTab(3) }) {
            put(label(tr("Stored only on this phone, never uploaded. Each file has a SHA-256 fingerprint in its manifest so investigators can check it wasn't changed.",
                "सिर्फ़ इस फ़ोन में। हर फ़ाइल का SHA-256 फिंगरप्रिंट रखा है।", "फक्त या फोनवर. प्रत्येक फाइलचा SHA-256 ठसा ठेवला आहे."), 15, dim), bottom = 10)
            if (others.isNotEmpty()) {
                put(section(tr("Received from nearby phones", "आसपास के फ़ोन से मिले", "जवळच्या फोनकडून मिळालेले")))
                others.forEach { r ->
                    val m = r.manifest
                    val files = m.optJSONArray("files")
                    var verified = 0; var total = 0
                    if (files != null) for (i in 0 until files.length()) { total++; if (files.getJSONObject(i).optBoolean("verified")) verified++ }
                    val date = java.text.DateFormat.getDateTimeInstance(java.text.DateFormat.MEDIUM, java.text.DateFormat.SHORT).format(java.util.Date(m.optLong("startedAt", m.optLong("receivedAt"))))
                    put(group().apply {
                        put(item(R.string.ic_emergency, "SOS · " + m.optString("from") + " · " + date,
                            tr("$total files · $verified verified", "$total फ़ाइलें · $verified सत्यापित", "$total फाइल · $verified पडताळल्या") +
                                (if (m.has("lat")) " · %.5f, %.5f".format(m.optDouble("lat"), m.optDouble("lng")) else ""), tint = alert))
                        if (r.photos.isNotEmpty()) put(photoStrip(r.photos))
                        put(row().apply {
                            pad(12, 0, 12, 12)
                            if (m.has("lat")) put(button(tr("Map", "नक्शा", "नकाशा"), R.string.ic_map, mist, ink) { mapAt(m.optDouble("lat"), m.optDouble("lng"), m.optString("from")) }, 0, dp(46), 1f, right = 8)
                            put(button(tr("Export", "निर्यात", "निर्यात"), R.string.ic_share, mist, ink) { shareFiles(r.files + File(r.dir, Received.MANIFEST)) }, 0, dp(46), 1f, right = 8)
                            put(button(tr("Delete", "हटाएँ", "हटवा"), R.string.ic_delete, rose, alert) {
                                confirm(tr("Delete this evidence?", "यह सबूत हटाएँ?", "हा पुरावा हटवायचा?"), tr("Someone may need it for an investigation.",
                                    "जाँच के लिए इसकी ज़रूरत हो सकती है।", "तपासासाठी याची गरज असू शकते."), tr("Delete", "हटाएँ", "हटवा"), true) {
                                    thread { received.delete(r); runOnUiThread { evidencePage() } }
                                }
                            }, 0, dp(46), 1f)
                        })
                    }, bottom = 10)
                }
                put(section(tr("From this phone", "इस फ़ोन से", "या फोनवरून")))
            }
            if (incidents.isEmpty()) put(label(tr("Nothing saved yet.", "अभी कुछ सेव नहीं।", "अजून काही सेव्ह नाही."), 16, ink).apply { pad(5, 12) })
            incidents.forEach { inc ->
                val practice = inc.metadata.optBoolean("practice")
                val date = java.text.DateFormat.getDateTimeInstance(java.text.DateFormat.MEDIUM, java.text.DateFormat.SHORT).format(java.util.Date(inc.createdAt))
                put(group().apply {
                    put(item(if (practice) R.string.ic_play_arrow else R.string.ic_emergency,
                        (if (practice) tr("Practice · ", "अभ्यास · ", "सराव · ") else "SOS · ") + date,
                        listOfNotNull(inc.photos.takeIf { it.isNotEmpty() }?.let { tr("${it.size} photos", "${it.size} फ़ोटो", "${it.size} फोटो") },
                            inc.audio?.let { tr("audio", "ऑडियो", "ऑडिओ") }).joinToString(" + ").ifEmpty { inc.note }, tint = if (practice) ink else alert))
                    if (inc.photos.isNotEmpty()) put(photoStrip(inc.photos))
                    put(row().apply {
                        pad(12, 0, 12, 12)
                        val files = inc.photos + listOfNotNull(inc.audio)
                        if (files.isNotEmpty()) put(button(tr("Export", "निर्यात", "निर्यात"), R.string.ic_share, mist, ink) {
                            shareFiles(files + listOfNotNull(inc.dir?.let { File(it, "meta.json") }?.takeIf { it.isFile }))
                        }, 0, dp(46), 1f, right = 8)
                        put(button(tr("Delete", "हटाएँ", "हटवा"), R.string.ic_delete, rose, alert) {
                            confirm(tr("Delete this incident?", "यह घटना हटाएँ?", "ही घटना हटवायची?"), tr("Its photos and audio are removed from this phone.",
                                "फ़ोटो और ऑडियो हट जाएँगे।", "फोटो व ऑडिओ काढले जातील."), tr("Delete", "हटाएँ", "हटवा"), true) {
                                thread { evidence.delete(inc.id); runOnUiThread { evidencePage() } }
                            }
                        }, 0, dp(46), 1f)
                    })
                }, bottom = 10)
            }
        })
    }
    render(emptyList(), emptyList())
    push(holder) { openTab(3) }
    thread { val list = evidence.list(); val others = received.list(); runOnUiThread { if (!isDestroyed) render(list, others) } }
}

private fun MainActivity.shareFiles(files: List<File>) {
    // Evidence lives in no-backup storage; the share provider only exposes cache/shared, so copy.
    thread {
        val out = File(cacheDir, "shared").apply { deleteRecursively(); mkdirs() }
        val uris = ArrayList(files.filter { it.isFile }.map { f ->
            val copy = File(out, f.parentFile?.name.orEmpty().take(40) + "-" + f.name)
            f.copyTo(copy, overwrite = true)
            FileProvider.getUriForFile(this, "$packageName.incidents", copy)
        })
        runOnUiThread {
            if (uris.isEmpty()) return@runOnUiThread
            val send = Intent(Intent.ACTION_SEND_MULTIPLE).setType("*/*").putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            launch(Intent.createChooser(send, tr("Export evidence", "सबूत निर्यात करें", "पुरावा निर्यात करा")))
        }
    }
}

// ---- First run ---------------------------------------------------------------------------------

/** One screen, three steps. Everything here can be changed later in Settings. */
internal fun MainActivity.setupPage() {
    afterContactSave = { setupPage() }
    val ready = data.nearby && hasLocation()
    push(page(tr("Set up SOS Road", "SOS Road सेट करें", "SOS Road सेट करा")) {
        put(label(tr("Takes 30 seconds. When you hold SOS, this phone alerts nearby phones, texts your contacts your location, and records photos and audio as evidence.",
            "30 सेकंड लगेंगे। SOS दबाने पर आसपास के फ़ोन को सूचना, संपर्कों को जगह का SMS, और फ़ोटो-ऑडियो सबूत।",
            "30 सेकंद लागतील. SOS दाबल्यावर जवळच्या फोनला सूचना, संपर्कांना ठिकाणाचा SMS आणि फोटो-ऑडिओ पुरावा."), 15, dim), bottom = 8)

        put(section(tr("1 · Your name", "1 · आपका नाम", "1 · तुमचे नाव")))
        val name = field(tr("Name shown in your SOS", "SOS में दिखने वाला नाम", "SOS मध्ये दिसणारे नाव"),
            if (data.name.startsWith("Driver ")) "" else data.name, InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_WORDS)
        put(name)
        val saveName = { name.text.toString().trim().takeIf { it.isNotEmpty() }?.let { data.name = it } }

        put(section(tr("2 · Who gets your SOS text", "2 · SOS SMS किसे जाए", "2 · SOS SMS कोणाला जावा")))
        if (data.people.isNotEmpty()) put(label(data.people.joinToString(", ") { it.name }, 16, good, 550).apply { pad(5, 0, 5, 8) })
        put(row().apply {
            put(button(tr("From phone", "फ़ोन से", "फोनमधून"), R.string.ic_contacts, WHITE, ink) { saveName(); pickContact() }, 0, dp(52), 1f, right = 8)
            put(button(tr("Type number", "नंबर लिखें", "नंबर टाका"), R.string.ic_add, WHITE, ink) { saveName(); editContact(null) }, 0, dp(52), 1f)
        })

        put(section(tr("3 · Allow what SOS needs", "3 · SOS के लिए अनुमति", "3 · SOS साठी परवानगी")))
        put(label(tr("Location, nearby phones (Bluetooth/Wi-Fi), camera and microphone, and sending texts.",
            "जगह, आसपास के फ़ोन, कैमरा-माइक, और SMS।", "ठिकाण, जवळचे फोन, कॅमेरा-माइक आणि SMS."), 14, dim).apply { pad(5, 0, 5, 8) })
        put(button(if (ready) tr("Allowed", "अनुमति मिली", "परवानगी मिळाली") else tr("Allow", "अनुमति दें", "परवानगी द्या"),
            if (ready) R.string.ic_check else R.string.ic_shield, if (ready) mint else ocean, if (ready) good else WHITE) {
            saveName()
            val radio = radioPermissions()
            ask(listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION) + radio) {
                data.nearby = radio.all { granted(it) }
                syncRadio()
                ask(listOf(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO)) {
                    data.record = granted(Manifest.permission.CAMERA) || granted(Manifest.permission.RECORD_AUDIO)
                    val telephony = packageManager.hasSystemFeature("android.hardware.telephony")
                    if (!telephony) { setupPage(); return@ask }
                    ask(listOf(Manifest.permission.SEND_SMS)) {
                        data.sms = granted(Manifest.permission.SEND_SMS) && data.recipients.isNotEmpty()
                        setupPage()
                    }
                }
            }
        })

        put(button(tr("Done", "हो गया", "झाले"), R.string.ic_arrow_forward, ink) {
            saveName()
            if (data.recipients.isNotEmpty() && granted(Manifest.permission.SEND_SMS)) data.sms = true
            data.onboarded = true
            afterContactSave = null
            openTab(0)
        }, top = 22)
        put(label(tr("Skip for now", "अभी छोड़ें", "आत्ता वगळा"), 15, dim, 550).apply {
            gravity = Gravity.CENTER; pad(0, 14)
            tap(radius = 12) { data.onboarded = true; afterContactSave = null; openTab(0) }
        }, top = 4)
    }, noTabs = true) { data.onboarded = true; afterContactSave = null; openTab(0) }
}

// ---- Practice + incoming alerts ----------------------------------------------------------------

internal fun MainActivity.practiceSetup() = panel(tr("Practice SOS", "SOS अभ्यास", "SOS सराव")) { d ->
    put(label(tr("Hold the blue button to walk through a real SOS. No texts, no calls, no alerts to other phones. " +
        "A 3-phone relay is simulated so you can see timing and data use.",
        "नीला बटन दबाकर असली SOS जैसा अभ्यास करें। कोई SMS, कॉल या सूचना नहीं जाएगी।",
        "निळे बटण दाबून खऱ्या SOS सारखा सराव करा. SMS, कॉल किंवा सूचना जाणार नाहीत."), 15, dim), bottom = 12)
    var record = false
    put(item(R.string.ic_camera_alt, tr("Also test photo and audio", "फ़ोटो और ऑडियो भी जाँचें", "फोटो व ऑडिओ पण तपासा"),
        tr("Saved on this phone, marked as practice", "इस फ़ोन में अभ्यास के रूप में सेव", "या फोनवर सराव म्हणून सेव्ह"),
        end = Switch(this@practiceSetup).apply {
            setOnCheckedChangeListener { b, on ->
                record = on
                if (on) ask(listOf(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO)) {
                    if (!granted(Manifest.permission.CAMERA) && !granted(Manifest.permission.RECORD_AUDIO)) { b.isChecked = false; permissionHelp() }
                }
            }
        }))
    put(button(tr("Start practice", "अभ्यास शुरू करें", "सराव सुरू करा"), R.string.ic_play_arrow, ocean) { d.dismiss(); rehearsal(true, record) }, top = 14)
}

internal fun MainActivity.showIncoming(a: MeshAlert) {
    val v = getSystemService(android.os.Vibrator::class.java)
    if (a.kind == "sos" && v != null && Build.VERSION.SDK_INT >= 26)
        v.vibrate(android.os.VibrationEffect.createWaveform(longArrayOf(0, 400, 200, 400, 200, 600), -1))
    val f = fix
    val away = if (f != null && a.lat != null && a.lng != null) meters(f.latitude, f.longitude, a.lat, a.lng) else null
    alertSheet?.dismiss()
    alertSheet = panel(when (a.kind) {
        "sos" -> tr("SOS from ${a.name}", "${a.name} से SOS", "${a.name} कडून SOS")
        "call-request" -> tr("${a.name} asks for a call", "${a.name} कॉल चाहते हैं", "${a.name} कॉल मागत आहेत")
        else -> a.name
    }) { d ->
        put(label(listOfNotNull(
            away?.let { distanceText(it) + tr(" from you", " दूर", " दूर") },
            if (a.hops > 0) tr("via ${a.hops} relay phone${if (a.hops == 1) "" else "s"}", "${a.hops} फ़ोन से होकर", "${a.hops} फोनमार्गे") else tr("direct", "सीधे", "थेट"),
            a.battery?.takeIf { it >= 0 }?.let { tr("battery $it%", "बैटरी $it%", "बॅटरी $it%") },
            a.accuracyM?.let { "±$it m" },
        ).joinToString(" · "), 15, dim), bottom = 14)
        if (a.lat != null && a.lng != null) {
            put(button(tr("Show on map", "नक्शे पर देखें", "नकाशावर पहा"), R.string.ic_map, ink) { d.dismiss(); mapAt(a.lat, a.lng, a.name) })
            put(button(tr("Directions", "रास्ता", "मार्ग"), R.string.ic_directions, mist, ink) {
                launch(Intent(Intent.ACTION_VIEW, Uri.parse("https://www.google.com/maps/dir/?api=1&destination=${a.lat},${a.lng}")))
            }, top = 8)
        } else put(label(tr("Their phone had no location yet.", "उनके फ़ोन में जगह नहीं थी।", "त्यांच्या फोनवर ठिकाण नव्हते."), 15, amber), bottom = 8)
        put(button(tr("Call ${data.emergency}", "${data.emergency} पर कॉल", "${data.emergency} ला कॉल"), R.string.ic_call, alert) { dial(data.emergency) }, top = 8)
    }
}
