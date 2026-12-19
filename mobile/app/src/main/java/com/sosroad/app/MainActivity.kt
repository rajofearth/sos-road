package com.sosroad.app

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.location.Location
import android.net.Uri
import android.os.*
import android.util.Log
import android.view.*
import android.widget.*
import android.window.OnBackInvokedDispatcher
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import kotlinx.coroutines.*
import kotlin.concurrent.thread

internal class MainActivity : Activity() {
    lateinit var data: RoadData
    var ready = false
        private set
    val scope by lazy { CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate) }
    val mesh get() = Hub.mesh
    val received get() = Hub.received
    val evidence by lazy { Evidence(applicationContext) }
    val sos by lazy { Emergency(this) }
    val directory by lazy { Directory(applicationContext) }
    private val location by lazy { RoadLocation(applicationContext, ::onLocation) }
    private var lastFix: Location? = null
    val fix: Location? get() = lastFix?.takeIf { hasLocation() && it.current() }
    val incoming get() = Hub.incoming
    private lateinit var shell: LinearLayout
    private lateinit var frame: FrameLayout
    private lateinit var nav: LinearLayout
    private lateinit var home: Home
    private var nearbyMap: NearbyMap? = null
    var visible = false
        private set
    private var pendingPermission: (() -> Unit)? = null
    private var activeTab = 0
    private var subpage = false
    private var screenBack: (() -> Unit)? = null
    var onRefresh: (() -> Unit)? = null
    var onLeave: (() -> Unit)? = null
    var onResult: ((Int, Intent?) -> Unit)? = null
    /** Where to go after a contact is saved; the setup screen points this back at itself. */
    var afterContactSave: (() -> Unit)? = null
    /** The open incoming-alert sheet, replaced when the same phone sends an update. */
    var alertSheet: android.app.Dialog? = null
    var startMillis = 0L
        private set
    private val ui = Handler(Looper.getMainLooper())
    private val stopRadio = Runnable { if (!visible && ready && !data.nearby && mesh.running) mesh.stop() }
    private val pollFix = object : Runnable {
        override fun run() {
            if (ready && visible) {
                if (lastFix != null && fix == null) {
                    lastFix = null
                    mesh.location(null, data.share)
                    update()
                }
                ui.postDelayed(this, 15_000)
            }
        }
    }

    override fun onCreate(state: Bundle?) {
        val entry = SystemClock.elapsedRealtime()
        super.onCreate(state)
        Hub.init(this)
        Hub.activity = this
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowCompat.getInsetsController(window,window.decorView).run {
            isAppearanceLightStatusBars = true
            isAppearanceLightNavigationBars = true
        }
        shell = box().apply { setBackgroundColor(paper) }
        frame = FrameLayout(this)
        nav = row().apply { setBackgroundColor(WHITE); pad(6,5,6,6) }
        shell.put(frame,MATCH,0,1f)
        shell.rule()
        shell.put(nav)
        ViewCompat.setOnApplyWindowInsetsListener(shell) { v, win ->
            val bars = win.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            v.setPadding(bars.left,bars.top,bars.right,bars.bottom)
            win
        }
        thread(name="RoadData") {
            val loaded = Hub.data ?: RoadData(applicationContext).apply { read() }
            directory.load()   // ~4k rows, off the main thread; the map and lists are instant after this
            ui.post {
                if (isDestroyed) return@post
                if (Hub.data == null) Hub.data = loaded
                data = Hub.data!!
                ready = true
                if (language != data.locale) {
                    language = data.locale
                    home = Home(this)
                    openTab(0)
                }
                update()
                if (!data.onboarded) setupPage()
                if (visible) startSensors()
            }
        }
        home = Home(this)
        frame.layer(home.root)
        renderNav()
        setContentView(shell)
        if (Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, ::back)
        }
        shell.viewTreeObserver.addOnPreDrawListener(object : ViewTreeObserver.OnPreDrawListener {
            override fun onPreDraw(): Boolean {
                shell.viewTreeObserver.removeOnPreDrawListener(this)
                val now = SystemClock.elapsedRealtime()
                startMillis = now - Process.getStartElapsedRealtime()
                Log.i("RoadStart","preDraw=$startMillis activity=${now-entry}")
                shell.post { if (!isDestroyed) reportFullyDrawn() }
                return true
            }
        })
    }

    private fun renderNav() {
        nav.removeAllViews()
        val labels = arrayOf(tr("Home","होम","होम"), tr("Nearby","आसपास","जवळपास"),
            tr("Contacts","संपर्क","संपर्क"), tr("Settings","सेटिंग","सेटिंग"))
        val filled = intArrayOf(R.string.ic_home,R.string.ic_map,R.string.ic_people,R.string.ic_settings)
        val line = intArrayOf(R.string.ic_home_line,R.string.ic_map_line,R.string.ic_people_line,R.string.ic_settings_line)
        labels.forEachIndexed { index, title ->
            val selected = index == activeTab
            val tab = box(align=Gravity.CENTER).apply {
                put(icon(if (selected) filled[index] else line[index],if(selected) ink else dim,24).apply {
                    if (selected) background = round(0xffe2e9e5.toInt(),24)
                },dp(64),dp(33))
                put(label(title,12,if (selected) ink else dim,if (selected) 650 else 500,1).apply {
                    gravity = Gravity.CENTER
                }, top=3)
                tap(radius=24) { if (ready) openTab(index) }
                isSelected = selected
                contentDescription = title
            }
            nav.put(tab,0,dp(58),1f)
        }
    }

    private fun clearPage() {
        currentFocus?.let { if (it is EditText) hideKeyboard(it) }
        onLeave?.invoke()
        onLeave = null
        onRefresh = null
        screenBack = null
        if (activeTab == 1 && !subpage) nearbyMap?.hide()
        frame.removeAllViews()
    }

    fun openTab(index: Int) {
        if (!ready) return
        clearPage()
        activeTab = index
        subpage = false
        nav.visibility = View.VISIBLE
        renderNav()
        val view = when (index) {
            1 -> (nearbyMap ?: NearbyMap(this).also { nearbyMap = it }).apply { show() }.root
            2 -> contactsPage()
            3 -> settingsPage()
            else -> home.root
        }
        frame.layer(view)
        update()
        watchLocation()
    }

    fun changeLanguage(locale: String) {
        data.locale = locale
        home = Home(this)
        nearbyMap?.destroy()
        nearbyMap = null
        openTab(3)
    }

    fun push(view: View, noTabs: Boolean = false, goBack: () -> Unit = { openTab(activeTab) }) {
        clearPage()
        subpage = true
        screenBack = goBack
        nav.visibility = if (noTabs) View.GONE else View.VISIBLE
        frame.layer(view)
        watchLocation()
    }

    fun page(title: String, goBack: (() -> Unit)? = null, accessory: View? = null, body: LinearLayout.() -> Unit): View {
        val scroll = ScrollView(this).apply { isVerticalScrollBarEnabled = false; isFillViewport = true }
        val content = box().apply {
            pad(18,16,18,28)
            put(row().apply {
                if (goBack != null) put(iconButton(R.string.ic_arrow_back,tr("Back","पीछे","मागे"),WHITE,action=goBack),dp(46),dp(46),right=12)
                put(label(title,if(goBack==null) 31 else 25,ink,700),0,WRAP,1f)
                if (accessory != null) put(accessory,WRAP,WRAP,left=8)
            },bottom=14)
            body()
        }
        scroll.addView(content,FrameLayout.LayoutParams(MATCH,WRAP))
        return scroll
    }

    fun back() {
        if (sos.active) { sos.askEnd(); return }
        screenBack?.let { it(); return }
        if (activeTab == 1 && nearbyMap?.back() == true) return
        if (activeTab != 0 || home.practice) { home.practice=false; openTab(0); return }
        moveTaskToBack(true)
    }

    @Deprecated("Android 12 and earlier")
    override fun onBackPressed() = back()

    fun rehearsal(enabled: Boolean, record: Boolean = false) {
        home.practice = enabled
        home.practiceRecord = enabled && record
        openTab(0)
    }
    fun practiceActive() = home.practice
    fun mapAt(lat: Double, lng: Double, name: String) {
        openTab(1)
        nearbyMap?.focus(lat,lng,name)
    }
    fun update() {
        if (isDestroyed || !ready) return
        if (!subpage && activeTab == 0) home.refresh()
        if (!subpage && activeTab == 1) nearbyMap?.refresh()
        onRefresh?.invoke()
    }
    private fun onLocation(newFix: Location) {
        val prev = fix
        if (prev != null && newFix.elapsedRealtimeNanos < prev.elapsedRealtimeNanos) return
        lastFix = newFix
        mesh.location(fix, data.share)
        update()
    }
    fun onMeshChange() { if (ready && !isDestroyed) update() }
    /** Hub has already recorded the alert; the screen only shows it. */
    fun onMeshAlert(alert: MeshAlert) {
        if (isDestroyed) return
        update()
        if (visible && !sos.active && alert.kind != "hazard" && !isFinishing) showIncoming(alert)
    }
    fun watchLocation() {
        if (ready && visible) location.watch((activeTab == 1 && !subpage) || sos.active)
    }
    private fun startSensors() {
        watchLocation()
        ui.removeCallbacks(pollFix)
        ui.postDelayed(pollFix,15_000)
        if (data.nearby) ui.postDelayed({ if (ready && visible && !isDestroyed) syncRadio() },350)
    }
    fun radioPermissions(): List<String> = Hub.radioPermissions() +
        (if (Build.VERSION.SDK_INT >= 33) listOf(Manifest.permission.POST_NOTIFICATIONS) else emptyList())
    fun syncRadio() {
        if (data.nearby && Hub.radioAllowed()) {
            if (!mesh.running) mesh.start(data.id,data.name)
            mesh.location(fix, data.share)
            Hub.listen(true)
        } else {
            Hub.listen(false)
            if (mesh.running) mesh.stop()
        }
        update()
    }
    fun ask(permissions: List<String>, done: () -> Unit) {
        if (pendingPermission != null) return
        if (permissions.all { granted(it) }) { done(); return }
        pendingPermission = done
        requestPermissions(permissions.toTypedArray(),21)
    }
    fun locate(done: () -> Unit = {}) {
        if (hasLocation()) { watchLocation(); done(); return }
        ask(listOf(Manifest.permission.ACCESS_COARSE_LOCATION,Manifest.permission.ACCESS_FINE_LOCATION)) {
            if (hasLocation()) { watchLocation(); update(); done() }
            else permissionHelp()
        }
    }
    override fun onRequestPermissionsResult(code:Int, permissions: Array<out String>, grants:IntArray) {
        super.onRequestPermissionsResult(code, permissions, grants)
        val callback = pendingPermission
        pendingPermission = null
        callback?.invoke()
    }
    fun permissionHelp() {
        confirm(tr("Permission needed","अनुमति चाहिए","परवानगी हवी"),
            tr("You can allow this in Android app permissions.","Android की सेटिंग में अनुमति दें।","Android सेटिंगमध्ये परवानगी द्या."),
            tr("App permissions","ऐप की अनुमति","अ‍ॅप परवानग्या")) {
            launch(Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:$packageName")))
        }
    }
    fun launch(intent: Intent): Boolean = try {
        startActivity(intent)
        true
    } catch (_: Exception) { toast(tr("No app can open this.","कोई ऐप नहीं मिला।","अ‍ॅप सापडले नाही.")); false }
    fun launchForResult(intent: Intent): Boolean = try {
        @Suppress("DEPRECATION") startActivityForResult(intent, 31)
        true
    } catch (_: Exception) { toast(tr("No app can open this.","कोई ऐप नहीं मिला।","अ‍ॅप सापडले नाही.")); false }
    @Deprecated("Activity results")
    override fun onActivityResult(requestCode: Int, resultCode: Int, result: Intent?) {
        @Suppress("DEPRECATION") super.onActivityResult(requestCode, resultCode, result)
        if (requestCode != 31) return
        val callback = onResult
        onResult = null
        callback?.invoke(resultCode, result)
    }
    fun dial(number: String) {
        if (home.practice || sos.testing) { toast(tr("Calls are off in practice","अभ्यास में कॉल बंद हैं","सरावात कॉल बंद आहेत")); return }
        val clean = number.trim().filter { it.isDigit() || it == '+' }
        if (clean.length >= 3) launch(Intent(Intent.ACTION_DIAL,Uri.fromParts("tel",clean,null)))
    }
    fun shareText(text: String) = launch(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain")
        .putExtra(Intent.EXTRA_TEXT,text),tr("Share","शेयर करें","शेअर करा")))
    fun battery() = getSystemService(BatteryManager::class.java)?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
        ?.takeIf { it in 0..100 } ?: -1
    fun shareHere() {
        val where = fix
        if (where != null) shareText(tr("My location","मेरी जगह","माझे ठिकाण") + "\n" + where.url())
        else if (!hasLocation()) locate()
        else { location.watch(true); toast(tr("Finding your location…","आपकी जगह खोज रहे हैं…","तुमचे ठिकाण शोधत आहोत…")) }
    }

    override fun onStart() {
        super.onStart()
        visible = true
        ui.removeCallbacks(stopRadio)
        if (ready) {
            startSensors()
            if (activeTab == 1 && !subpage) nearbyMap?.show()
            update()
        }
        openAlert(intent)
    }
    override fun onNewIntent(next: Intent) {
        super.onNewIntent(next)
        setIntent(next)
        if (visible) openAlert(next)
    }
    /** Opened from an SOS notification: show that phone's alert. */
    private fun openAlert(from: Intent?) {
        val id = from?.getStringExtra("alert") ?: return
        from.removeExtra("alert")
        val alert = incoming.firstOrNull { it.deviceId == id && it.kind == "sos" } ?: return
        ui.post { if (!isDestroyed && !sos.active) showIncoming(alert) }
    }
    override fun onStop() {
        visible = false
        if (ready) {
            location.stop()
            if (sos.active) sos.background()
            nearbyMap?.hide()
            ui.removeCallbacks(pollFix)
            ui.postDelayed(stopRadio, if (sos.active) 60_000L else 4000L)
        }
        super.onStop()
    }
    override fun onLowMemory() {
        super.onLowMemory()
        nearbyMap?.memory()
    }
    override fun onDestroy() {
        super.onDestroy()
        ui.removeCallbacksAndMessages(null)
        onLeave?.invoke()
        nearbyMap?.destroy()
        if (ready) {
            location.stop()
            if (!data.nearby && mesh.running) mesh.stop()
            sos.release()
        }
        scope.cancel()
        if (Hub.activity === this) Hub.activity = null
    }
}
