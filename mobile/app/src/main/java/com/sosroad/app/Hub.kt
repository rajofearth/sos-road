package com.sosroad.app

import android.Manifest
import android.app.*
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import kotlin.concurrent.thread

/**
 * One radio per process, shared by the screen and the background service, so a phone keeps
 * hearing SOS alerts and evidence with the app closed or the screen off.
 */
internal object Hub {
    lateinit var app: Context
        private set
    var activity: MainActivity? = null
    var data: RoadData? = null
    val incoming = ArrayDeque<MeshAlert>()
    val mesh by lazy { Mesh(app, { activity?.onMeshChange() }, ::alert).also { it.onEvidence = ::evidence } }
    val received by lazy { Received(app) }
    private val noticed = HashSet<String>()
    private val main = Handler(Looper.getMainLooper())

    fun init(context: Context) {
        if (!::app.isInitialized) app = context.applicationContext
    }

    fun radioPermissions(): List<String> = buildList {
        if (Build.VERSION.SDK_INT <= 31) add(Manifest.permission.ACCESS_FINE_LOCATION)
        if (Build.VERSION.SDK_INT >= 31) {
            add(Manifest.permission.BLUETOOTH_SCAN)
            add(Manifest.permission.BLUETOOTH_CONNECT)
            add(Manifest.permission.BLUETOOTH_ADVERTISE)
        }
        if (Build.VERSION.SDK_INT >= 33) add(Manifest.permission.NEARBY_WIFI_DEVICES)
    }

    fun radioAllowed() = radioPermissions().all { app.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }

    private fun alert(a: MeshAlert) {
        if (a.practice) return
        if (a.kind == "hazard" && a.lat != null && a.lng != null)
            data?.warn(RoadWarning(a.lat, a.lng, a.hazard ?: "other", a.note.orEmpty(), a.receivedAt))
        incoming.removeAll { it.deviceId == a.deviceId && it.kind == a.kind }  // an update replaces the older alert
        incoming.addFirst(a)
        while (incoming.size > 50) incoming.removeLast()
        val screen = activity
        if (screen != null && screen.visible) screen.onMeshAlert(a)
        else {
            screen?.update()
            if (a.kind == "sos") notifySos(a)
        }
    }

    private fun evidence(event: Map<String, Any?>) {
        val meta = event["meta"] as? org.json.JSONObject ?: return
        val done: (String?) -> Unit = { from ->
            if (from != null) main.post {
                val key = meta.optString("from_id") + meta.optString("incident")
                val text = tr("Evidence received from $from. Saved in Settings → Saved incidents.",
                    "$from से सबूत मिला। सेटिंग → सेव घटनाएँ में।", "$from कडून पुरावा मिळाला. सेटिंग → सेव्ह घटना मध्ये.")
                if (noticed.add(key)) {
                    val screen = activity
                    if (screen != null && screen.visible) screen.toast(text)
                    else notify(key.hashCode(), tr("Evidence received", "सबूत मिला", "पुरावा मिळाला"), text, ALERTS, null)
                }
                activity?.update()
            }
        }
        when (event["type"]) {
            "evidenceHeader" -> received.header(meta, done)
            "evidenceFile" -> (event["payload"] as? com.google.android.gms.nearby.connection.Payload)?.let { received.file(meta, it, done) }
        }
    }

    private fun notifySos(a: MeshAlert) {
        val where = if (a.lat != null && a.lng != null) "%.5f, %.5f".format(a.lat, a.lng)
            else tr("location not shared yet", "जगह अभी नहीं मिली", "ठिकाण अजून मिळाले नाही")
        notify(a.deviceId.hashCode(), tr("${a.name} needs help", "${a.name} को मदद चाहिए", "${a.name} ला मदत हवी"),
            listOfNotNull(a.note?.takeIf { it.isNotBlank() }, where).joinToString(" · "), ALERTS, a.deviceId)
    }

    const val ALERTS = "sos_alerts"
    const val LISTEN = "listening"

    fun channels() {
        if (Build.VERSION.SDK_INT < 26) return
        val nm = app.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(ALERTS, tr("SOS from nearby phones", "आसपास से SOS", "जवळच्या फोनचे SOS"),
            NotificationManager.IMPORTANCE_HIGH).apply { enableVibration(true) })
        nm.createNotificationChannel(NotificationChannel(LISTEN, tr("Listening for SOS", "SOS सुन रहा है", "SOS ऐकत आहे"),
            NotificationManager.IMPORTANCE_MIN).apply { setShowBadge(false) })
    }

    fun openApp(alertFrom: String?): PendingIntent = PendingIntent.getActivity(app, alertFrom?.hashCode() ?: 0,
        Intent(app, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .apply { if (alertFrom != null) putExtra("alert", alertFrom) },
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

    @Suppress("DEPRECATION")
    fun builder(channel: String): Notification.Builder =
        if (Build.VERSION.SDK_INT >= 26) Notification.Builder(app, channel) else Notification.Builder(app)

    private fun notify(id: Int, title: String, text: String, channel: String, alertFrom: String?) {
        if (Build.VERSION.SDK_INT >= 33 && app.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        channels()
        @Suppress("DEPRECATION")
        val n = builder(channel).setSmallIcon(R.drawable.brand).setContentTitle(title).setContentText(text)
            .setStyle(Notification.BigTextStyle().bigText(text))
            .setContentIntent(openApp(alertFrom)).setAutoCancel(true)
            .setCategory(Notification.CATEGORY_ALARM).setPriority(Notification.PRIORITY_MAX)
            .setDefaults(Notification.DEFAULT_ALL).build()
        app.getSystemService(NotificationManager::class.java).notify(id, n)
    }

    /** Keep listening in the background while "Alert nearby phones" is on. */
    fun listen(on: Boolean) {
        val intent = Intent(app, SosService::class.java)
        if (!on) { app.stopService(intent); return }
        try {
            if (Build.VERSION.SDK_INT >= 26) app.startForegroundService(intent) else app.startService(intent)
        } catch (_: Exception) { }  // not allowed from the background; the screen starts it next time
    }
}

/** A quiet ongoing notification that keeps the nearby radio alive. */
class SosService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        Hub.init(this)
        Hub.channels()
        val n = Hub.builder(Hub.LISTEN).setSmallIcon(R.drawable.brand)
            .setContentTitle(tr("Listening for SOS nearby", "आसपास SOS सुन रहा है", "जवळपास SOS ऐकत आहे"))
            .setContentText(tr("Turn off in Settings → Alert nearby phones", "सेटिंग में बंद करें", "सेटिंगमध्ये बंद करा"))
            .setContentIntent(Hub.openApp(null)).setOngoing(true).build()
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(7, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
            else startForeground(7, n)
        } catch (_: Exception) { stopSelf(); return START_NOT_STICKY }
        val loaded = Hub.data
        if (loaded != null) begin(loaded)
        else thread(name = "RoadData") {
            val d = RoadData(applicationContext).apply { read() }
            Handler(Looper.getMainLooper()).post { if (Hub.data == null) Hub.data = d; begin(Hub.data!!) }
        }
        return START_STICKY
    }

    private fun begin(data: RoadData) {
        if (Hub.activity == null) language = data.locale
        if (!data.nearby || !Hub.radioAllowed()) { stopSelf(); return }
        if (!Hub.mesh.running) Hub.mesh.start(data.id, data.name)
    }

    override fun onDestroy() {
        if (Hub.activity?.visible != true && Hub.mesh.running) Hub.mesh.stop()
        super.onDestroy()
    }
}
