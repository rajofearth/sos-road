package com.sosroad.app

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.RectF
import android.net.Uri
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.*
import android.view.animation.PathInterpolator
import android.view.inputmethod.EditorInfo
import android.widget.*
import org.json.JSONObject
import org.maplibre.android.MapLibre
import org.maplibre.android.camera.CameraUpdateFactory
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.maps.MapLibreMap
import org.maplibre.android.maps.MapView
import org.maplibre.android.maps.Style
import org.maplibre.android.style.sources.GeoJsonSource
import kotlin.concurrent.thread
import kotlin.math.*

/**
 * Nearby: full-screen offline map with a draggable sheet. The location button lives inside the
 * sheet's moving container, so it follows the sheet in the same frame instead of catching up later.
 */
@SuppressLint("ClickableViewAccessibility")
internal class NearbyMap(private val host: MainActivity) {
    private val directory = host.directory
    private var map: MapLibreMap? = null
    private var style: Style? = null
    private var kind: Kind? = null
    private var query = ""
    private var selected: Place? = null
    private var results = listOf<Pair<Place, Double>>()
    private var started = false
    private var destroyed = false
    private var centered = false
    private var pendingFocus: Triple<Double, Double, String>? = null

    private val mapView: MapView
    private val search: EditText
    private val clear: View
    private val chips = host.row()
    private val mover = host.box()          // fab row + sheet, translated as one view
    private val sheet = host.box()
    private val header = host.box()
    private val title = host.label("", 20, ink, 700, 1)
    private val subtitle = host.label("", 13, dim, 400, 2)
    private val list = ListView(host)
    private val detail = host.box()
    private val adapter = Rows()
    private val easing = PathInterpolator(.2f, 0f, 0f, 1f)
    private var anim: ValueAnimator? = null
    private var peek = 0f
    private var half = 0f
    private var full = 0f
    private var shown = 0f                   // visible sheet height in px

    val root: FrameLayout = FrameLayout(host)
    private fun dp(n: Number) = host.dp(n)

    init {
        MapLibre.getInstance(host)
        mapView = MapView(host)
        mapView.onCreate(null)
        root.layer(mapView)

        // Search pill and category chips float over the map.
        search = EditText(host).apply {
            hint = tr("Search hospitals, fuel, garages…", "अस्पताल, पेट्रोल, गैराज खोजें…", "रुग्णालय, पेट्रोल, गॅरेज शोधा…")
            contentDescription = tr("Search nearby", "आसपास खोजें", "जवळपास शोधा")
            textSize = 16f; setTextColor(ink); setHintTextColor(dim)
            background = null; isSingleLine = true
            inputType = InputType.TYPE_CLASS_TEXT
            imeOptions = EditorInfo.IME_ACTION_SEARCH
            setPadding(0, 0, 0, 0)
        }
        clear = host.iconButton(R.string.ic_close, tr("Clear", "साफ़ करें", "साफ करा"), WHITE, dim, 20) {
            search.setText(""); host.hideKeyboard(search); search.clearFocus()
        }.apply { visibility = View.GONE }
        val pill = host.row().apply {
            background = host.round(WHITE, 28)
            elevation = dp(3).toFloat()
            pad(16, 0, 4, 0)
            put(host.icon(R.string.ic_search, dim, 22), dp(24), dp(24), right = 12)
            put(search, 0, dp(54), 1f)
            put(clear, dp(46), dp(46))
        }
        val chipScroll = HorizontalScrollView(host).apply {
            isHorizontalScrollBarEnabled = false
            clipToPadding = false
            setPadding(dp(14), 0, dp(14), 0)
            addView(chips)
        }
        val top = host.box().apply {
            put(pill, MATCH, WRAP, left = 14, top = 10, right = 14)
            put(chipScroll, MATCH, WRAP, top = 10)
        }
        root.layer(top, MATCH, WRAP)
        renderChips()

        // Sheet: handle + header (drag area), then list or place detail.
        header.apply {
            pad(20, 8, 20, 10)
            put(View(host).apply { background = host.round(0xffd5d9d6.toInt(), 3) }, dp(36), dp(4), bottom = 12)
            (getChildAt(0).layoutParams as LinearLayout.LayoutParams).gravity = Gravity.CENTER_HORIZONTAL
            put(title)
            put(subtitle, top = 4)
        }
        list.apply {
            divider = null
            selector = android.graphics.drawable.ColorDrawable(0)
            isVerticalScrollBarEnabled = false
            adapter = this@NearbyMap.adapter
        }
        sheet.apply {
            background = host.round(WHITE, 26)
            elevation = dp(10).toFloat()
            put(header)
            put(detail.apply { visibility = View.GONE })
            put(list, MATCH, 0, 1f)
        }
        val locate = host.iconButton(R.string.ic_my_location, tr("My location", "मेरी जगह", "माझे ठिकाण"), WHITE, ocean, 24) {
            host.locate { recenter(true) }
        }.apply { elevation = dp(4).toFloat() }
        mover.apply {
            put(host.row(Gravity.END).apply { put(locate, dp(52), dp(52), right = 14, bottom = 12) })
            put(sheet, MATCH, 0, 1f)
        }
        root.layer(mover, MATCH, MATCH)
        mover.isClickable = false
        mover.isFocusable = false
        mover.setOnTouchListener { _, _ -> false }

        dragHandle(header)
        root.addOnLayoutChangeListener { _, _, t, _, b, _, ot, _, ob -> if (b - t != ob - ot) layoutSheet(top.height) }

        search.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun afterTextChanged(s: Editable?) {
                query = s?.toString().orEmpty()
                clear.visibility = if (query.isEmpty()) View.GONE else View.VISIBLE
                if (selected != null) closeDetail(false)
                refreshList()
                if (query.isNotEmpty() && shown < half) snap(half)
            }
        })
        search.setOnFocusChangeListener { _, focus -> if (focus && shown < half) snap(half) }
        search.setOnEditorActionListener { v, _, _ -> host.hideKeyboard(v); v.clearFocus(); snap(half); true }

        mapView.getMapAsync { m ->
            map = m
            m.uiSettings.apply {
                isTiltGesturesEnabled = false
                isLogoEnabled = false
                isCompassEnabled = true
                setCompassMargins(0, dp(130), dp(16), 0)
                setAttributionMargins(dp(10), 0, 0, dp(8))
                attributionGravity = Gravity.BOTTOM or Gravity.START
            }
            m.setMinZoomPreference(9.0)
            m.setMaxZoomPreference(19.0)
            m.moveCamera(CameraUpdateFactory.newLatLngZoom(LatLng(directory.cityLat, directory.cityLng), 12.5))
            thread(name = "MapTiles") {
                val tiles = cityTiles(host)
                host.runOnUiThread { if (!destroyed) loadStyle(m, tiles) }
            }
            m.addOnMapClickListener { point ->
                val p = m.projection.toScreenLocation(point)
                val r = dp(18).toFloat()
                val hit = m.queryRenderedFeatures(RectF(p.x - r, p.y - r, p.x + r, p.y + r), "place-dot", "place-icon")
                    .minByOrNull { f ->
                        val ll = (f.geometry() as? org.maplibre.geojson.Point)
                        if (ll == null) Double.MAX_VALUE else {
                            val s = m.projection.toScreenLocation(LatLng(ll.latitude(), ll.longitude()))
                            hypot((s.x - p.x).toDouble(), (s.y - p.y).toDouble())
                        }
                    }
                val index = hit?.getNumberProperty("i")?.toInt()
                val place = index?.let { directory.places.getOrNull(it) }
                if (place != null) select(place, false)
                else if (selected != null) closeDetail(true)
                else if (shown > peek + 1) snap(peek)
                true
            }
            pendingFocus?.let { (lat, lng, _) -> m.moveCamera(CameraUpdateFactory.newLatLngZoom(LatLng(lat, lng), 16.0)); centered = true }
        }

        if (!directory.loaded) thread(name = "Directory") {
            directory.load()
            host.runOnUiThread { if (!destroyed) { pushPlaces(); refreshList() } }
        }
        refreshList()
    }

    private fun loadStyle(m: MapLibreMap, tiles: String) {
        m.setStyle(Style.Builder().fromJson(mapStyle(tiles))) { s ->
            if (destroyed) return@setStyle
            style = s
            Kind.entries.forEach { s.addImage("k-" + it.name, marker(it)) }
            pushPlaces()
            pushMe()
            pushAlerts()
            pushPeers()
            selected?.let { pushSelected(it) }
        }
    }

    /** Round badge in the kind's colour with its white icon, the same symbol as the filter chip. */
    private fun marker(k: Kind): android.graphics.Bitmap {
        val size = dp(30)
        val bmp = android.graphics.Bitmap.createBitmap(size, size, android.graphics.Bitmap.Config.ARGB_8888)
        val c = android.graphics.Canvas(bmp)
        val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG)
        val r = size / 2f
        paint.color = 0x33000000
        c.drawCircle(r, r + dp(1), r - dp(1), paint)
        paint.color = WHITE
        c.drawCircle(r, r, r - dp(1), paint)
        paint.color = k.color
        c.drawCircle(r, r, r - dp(3), paint)
        val icon = dp(17).toFloat()
        c.translate(r - icon / 2, r - icon / 2)
        c.scale(icon / 24f, icon / 24f)
        paint.color = WHITE
        c.drawPath(host.symbol(k.icon), paint)
        return bmp
    }

    // ---- lifecycle -----------------------------------------------------------------------------

    fun show() {
        if (destroyed) return
        if (!started) { mapView.onStart(); started = true }
        mapView.onResume()
        refresh()
    }

    fun hide() {
        if (!started || destroyed) return
        mapView.onPause()
        mapView.onStop()
        started = false
    }

    fun memory() { if (!destroyed) mapView.onLowMemory() }

    fun destroy() {
        if (destroyed) return
        hide()
        anim?.cancel()
        destroyed = true
        mapView.onDestroy()
    }

    /** Back closes the detail first, then the expanded sheet. False means nothing to close. */
    fun back(): Boolean {
        if (selected != null) { closeDetail(true); return true }
        if (search.hasFocus() || query.isNotEmpty()) { search.setText(""); search.clearFocus(); host.hideKeyboard(search); return true }
        if (shown > peek + 1) { snap(peek); return true }
        return false
    }

    fun refresh() {
        if (destroyed) return
        pushMe()
        pushAlerts()
        pushPeers()
        if (!centered && host.fix != null) recenter(false)
        if (selected == null) refreshList() else renderDetail()
    }

    fun focus(lat: Double, lng: Double, name: String) {
        pendingFocus = Triple(lat, lng, name)
        val place = directory.places.firstOrNull { it.name == name && abs(it.lat - lat) < 1e-4 && abs(it.lng - lng) < 1e-4 }
        if (place != null) select(place, true)
        else map?.animateCamera(CameraUpdateFactory.newLatLngZoom(LatLng(lat, lng), 16.0), 450)
        centered = true
    }

    // ---- data ----------------------------------------------------------------------------------

    private fun origin(): Pair<Double, Double> = host.fix?.let { it.latitude to it.longitude } ?: (directory.cityLat to directory.cityLng)

    private fun refreshList() {
        if (!directory.loaded) {
            title.text = tr("Loading places…", "जगहें लोड हो रही हैं…", "ठिकाणे लोड होत आहेत…")
            subtitle.text = ""
            return
        }
        val (lat, lng) = origin()
        results = directory.search(lat, lng, kind, query, 120)
        val total = if (query.isBlank()) directory.count(kind) else results.size
        val what = kind?.title() ?: tr("Places", "जगहें", "ठिकाणे")
        title.text = when {
            query.isNotBlank() && results.isEmpty() -> tr("No matches", "कुछ नहीं मिला", "काही सापडले नाही")
            query.isNotBlank() -> tr("${results.size} results", "${results.size} परिणाम", "${results.size} निकाल")
            else -> "$what · ${"%,d".format(total)}"
        }
        val nearest = results.firstOrNull()
        subtitle.text = when {
            nearest == null -> tr("Try another word or category", "कोई और शब्द या श्रेणी आज़माएँ", "दुसरा शब्द किंवा प्रकार वापरा")
            host.fix == null -> tr("Distances from city centre · Works offline", "दूरी शहर केंद्र से · ऑफ़लाइन चलता है", "अंतर शहर केंद्रापासून · ऑफलाइन चालते")
            else -> tr("Nearest ${distanceText(nearest.second)} away · Works offline",
                "सबसे पास ${distanceText(nearest.second)} · ऑफ़लाइन", "सर्वात जवळ ${distanceText(nearest.second)} · ऑफलाइन")
        }
        adapter.notifyDataSetChanged()
    }

    private fun renderChips() {
        chips.removeAllViews()
        val all = listOf<Kind?>(null) + Kind.entries
        all.forEach { k ->
            val on = k == kind
            val chip = host.row(Gravity.CENTER).apply {
                pad(12, 0, 14, 0)
                elevation = dp(2).toFloat()
                if (k != null) put(host.icon(k.icon, if (on) WHITE else k.color, 18), dp(19), dp(19), right = 6)
                put(host.label(k?.title() ?: tr("All", "सभी", "सर्व"), 14, if (on) WHITE else ink, 550, 1), WRAP)
                tap(if (on) ink else WHITE, 20) {
                    kind = if (kind == k) null else k
                    renderChips()
                    if (selected != null) closeDetail(false)
                    pushPlaces()
                    refreshList()
                    list.setSelection(0)
                    if (shown < half) snap(half)
                }
            }
            chips.put(chip, WRAP, dp(38), right = 8, bottom = 6)
        }
    }

    private fun pushPlaces() {
        val s = style ?: return
        if (!directory.loaded) return
        val json = directory.geoJson(kind)
        s.getSourceAs<GeoJsonSource>("places")?.setGeoJson(json)
    }

    private fun pushMe() {
        val s = style ?: return
        val f = host.fix
        val data = if (f == null) EMPTY else {
            val m = map
            val acc = if (f.hasAccuracy() && m != null) {
                val mpp = m.projection.getMetersPerPixelAtLatitude(f.latitude)
                (f.accuracy / mpp / host.resources.displayMetrics.density).coerceIn(10.0, 160.0)
            } else 0.0
            """{"type":"FeatureCollection","features":[
              {"type":"Feature","geometry":{"type":"Point","coordinates":[${f.longitude},${f.latitude}]},"properties":{"k":"acc","r":$acc}},
              {"type":"Feature","geometry":{"type":"Point","coordinates":[${f.longitude},${f.latitude}]},"properties":{"k":"me"}}]}"""
        }
        s.getSourceAs<GeoJsonSource>("me")?.setGeoJson(data)
    }

    /** SOS Road phones nearby that chose to share where they are. */
    private fun pushPeers() {
        val s = style ?: return
        val features = host.mesh.peers.filter { it.lat != null && it.lng != null }.joinToString(",") {
            """{"type":"Feature","geometry":{"type":"Point","coordinates":[${it.lng},${it.lat}]},"properties":{"n":${JSONObject.quote(it.name)}}}"""
        }
        s.getSourceAs<GeoJsonSource>("peers")?.setGeoJson("""{"type":"FeatureCollection","features":[$features]}""")
    }

    private fun pushAlerts() {
        val s = style ?: return
        val now = System.currentTimeMillis()
        val features = host.incoming.filter { it.kind == "sos" && it.lat != null && it.lng != null && now - it.receivedAt < 3600_000 }
            .joinToString(",") { """{"type":"Feature","geometry":{"type":"Point","coordinates":[${it.lng},${it.lat}]},"properties":{}}""" }
        s.getSourceAs<GeoJsonSource>("alerts")?.setGeoJson("""{"type":"FeatureCollection","features":[$features]}""")
    }

    private fun pushSelected(p: Place?) {
        val s = style ?: return
        val data = if (p == null) EMPTY else
            """{"type":"FeatureCollection","features":[{"type":"Feature","geometry":{"type":"Point","coordinates":[${p.lng},${p.lat}]},
               "properties":{"g":"${p.group.name}","c":"${String.format("#%06X", p.group.color and 0xffffff)}"}}]}"""
        s.getSourceAs<GeoJsonSource>("selected")?.setGeoJson(data)
    }

    private fun recenter(animate: Boolean) {
        val m = map ?: return
        val f = host.fix ?: return
        centered = true
        val update = CameraUpdateFactory.newLatLngZoom(LatLng(f.latitude, f.longitude), max(m.cameraPosition.zoom, 15.0))
        if (animate) m.animateCamera(update, 450) else m.moveCamera(update)
    }

    // ---- detail --------------------------------------------------------------------------------

    private fun select(place: Place, fromList: Boolean) {
        selected = place
        host.hideKeyboard(search); search.clearFocus()
        pushSelected(place)
        renderDetail()
        header.visibility = View.GONE
        list.visibility = View.GONE
        detail.visibility = View.VISIBLE
        detail.post {
            val h = detail.height.toFloat() + dp(64)
            snap(min(h + dp(4), half))
            val m = map ?: return@post
            m.setPadding(0, 0, 0, min(h, half).toInt())
            m.animateCamera(CameraUpdateFactory.newLatLngZoom(LatLng(place.lat, place.lng),
                if (fromList) max(m.cameraPosition.zoom, 15.5) else m.cameraPosition.zoom), 420)
        }
    }

    private fun closeDetail(animate: Boolean) {
        selected = null
        pushSelected(null)
        detail.visibility = View.GONE
        header.visibility = View.VISIBLE
        list.visibility = View.VISIBLE
        map?.setPadding(0, 0, 0, 0)
        refreshList()
        if (animate) snap(half)
    }

    private fun renderDetail() {
        val p = selected ?: return
        val (lat, lng) = origin()
        val away = meters(lat, lng, p.lat, p.lng)
        detail.removeAllViews()
        detail.pad(20, 8, 20, 18)
        detail.put(View(host).apply { background = host.round(0xffd5d9d6.toInt(), 3) }, dp(36), dp(4), bottom = 14)
        (detail.getChildAt(0).layoutParams as LinearLayout.LayoutParams).gravity = Gravity.CENTER_HORIZONTAL
        detail.put(host.row().apply {
            put(host.box().apply {
                put(host.label(p.name, 22, ink, 700, 2))
                put(host.label(kindLabel(p.kind) + " · " + distanceText(away) +
                    if (host.fix == null) tr(" from centre", " केंद्र से", " केंद्रापासून") else "", 14, dim, 400, 1), top = 5)
            }, 0, WRAP, 1f, right = 8)
            put(host.iconButton(R.string.ic_close, tr("Close", "बंद करें", "बंद करा"), mist, ink, 19) { closeDetail(true) }, dp(40), dp(40))
        })
        val actions = host.row()
        actions.put(host.button(tr("Directions", "रास्ता", "मार्ग"), R.string.ic_directions, ocean, radius = 24) { directions(p) },
            0, dp(50), 1f, right = 8)
        if (p.phone.isNotBlank()) actions.put(host.button(tr("Call", "कॉल", "कॉल"), R.string.ic_call, mist, ink, 24) { host.dial(p.phone) },
            0, dp(50), 1f, right = 8)
        actions.put(host.iconButton(R.string.ic_share, tr("Share", "शेयर", "शेअर"), mist, ink, 21) {
            host.shareText(p.name + "\n" + "https://maps.google.com/?q=${p.lat},${p.lng}")
        }, dp(50), dp(50))
        detail.put(actions, top = 16)
        val facts = host.box().apply { background = host.round(paper, 18) }
        if (p.address.isNotBlank()) facts.put(host.item(R.string.ic_place, p.address))
        if (p.phone.isNotBlank()) facts.put(host.item(R.string.ic_call, Person("", "", p.phone, false).displayNumber(),
            tr("Listed number, not verified by SOS Road", "सूचीबद्ध नंबर, जाँचा नहीं गया", "सूचीतील नंबर, तपासलेला नाही")))
        if (p.hours.isNotBlank()) facts.put(host.item(R.string.ic_access_time, p.hours))
        if (facts.childCount > 0) detail.put(facts, top = 14)
    }

    private fun directions(p: Place) {
        val nav = Intent(Intent.ACTION_VIEW, Uri.parse("google.navigation:q=${p.lat},${p.lng}"))
        val ok = runCatching { host.startActivity(nav) }.isSuccess
        if (!ok) host.launch(Intent(Intent.ACTION_VIEW, Uri.parse("https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}")))
    }

    // ---- sheet ---------------------------------------------------------------------------------

    private fun layoutSheet(topHeight: Int) {
        val h = root.height.toFloat()
        if (h <= 0) return
        val fab = dp(64).toFloat()
        full = h - topHeight - dp(8) - fab
        half = (h * .44f).coerceAtMost(full)
        peek = dp(92).toFloat()
        mover.layoutParams = (mover.layoutParams as FrameLayout.LayoutParams).apply {
            height = (full + fab).toInt(); gravity = Gravity.BOTTOM
        }
        mover.requestLayout()
        apply(if (shown == 0f) half else shown.coerceIn(peek, full))
    }

    private fun apply(visible: Float) {
        shown = visible
        mover.translationY = full - visible
    }

    private fun snap(target: Float) {
        if (full <= 0) return
        anim?.cancel()
        val from = shown
        anim = ValueAnimator.ofFloat(from, target).apply {
            duration = (180 + abs(target - from) / root.height.coerceAtLeast(1) * 220).toLong()
            interpolator = easing
            addUpdateListener { apply(it.animatedValue as Float) }
            start()
        }
    }

    private fun dragHandle(view: View) {
        var startY = 0f
        var startShown = 0f
        var lastY = 0f
        var lastT = 0L
        var velocity = 0f
        var dragging = false
        val slop = ViewConfiguration.get(host).scaledTouchSlop
        val listener = View.OnTouchListener { _, e ->
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    anim?.cancel()
                    startY = e.rawY; startShown = shown; lastY = e.rawY; lastT = e.eventTime; velocity = 0f; dragging = false
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    if (!dragging && abs(e.rawY - startY) > slop) dragging = true
                    if (dragging) {
                        val dt = (e.eventTime - lastT).coerceAtLeast(1)
                        velocity = (lastY - e.rawY) / dt   // px per ms, positive = up
                        lastY = e.rawY; lastT = e.eventTime
                        apply((startShown + startY - e.rawY).coerceIn(peek, full))
                    }
                    true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    if (!dragging) { snap(if (shown < half - 1) half else if (shown < full - 1) full else peek); return@OnTouchListener true }
                    val stops = listOf(peek, half, full)
                    val target = when {
                        velocity > 0.8f -> stops.firstOrNull { it > shown + 1 } ?: full
                        velocity < -0.8f -> stops.lastOrNull { it < shown - 1 } ?: peek
                        else -> stops.minBy { abs(it - shown) }
                    }
                    snap(target)
                    true
                }
                else -> false
            }
        }
        view.setOnTouchListener(listener)
        detail.setOnTouchListener(listener)
    }

    // ---- list rows -----------------------------------------------------------------------------

    private inner class Rows : BaseAdapter() {
        override fun getCount() = results.size
        override fun getItem(position: Int) = results[position]
        override fun getItemId(position: Int) = position.toLong()
        override fun getView(position: Int, convert: View?, parent: ViewGroup?): View {
            val (p, d) = results[position]
            val holder = (convert?.tag as? Holder) ?: Holder()
            holder.bind(p, d)
            return holder.view
        }
    }

    private inner class Holder {
        val badge = host.icon(R.string.ic_place, WHITE, 18)
        val name = host.label("", 16, ink, 550, 1)
        val meta = host.label("", 13, dim, 400, 1)
        val call = host.iconButton(R.string.ic_call, tr("Call", "कॉल", "कॉल"), mist, ink, 19) {}
        var place: Place? = null
        val view = host.row().apply {
            tap(radius = 0) { place?.let { select(it, true) } }
            pad(20, 10, 14, 10)
            minimumHeight = dp(64)
            put(badge, dp(36), dp(36), right = 14)
            put(host.box().apply { put(name); put(meta, top = 4) }, 0, WRAP, 1f, right = 8)
            put(call, dp(42), dp(42))
            tag = this@Holder
        }
        fun bind(p: Place, d: Double) {
            place = p
            view.contentDescription = p.name + ", " + kindLabel(p.kind) + ", " + distanceText(d)
            badge.set(p.group.icon, WHITE)
            badge.background = host.round(p.group.color, 18)
            name.text = p.name
            meta.text = distanceText(d) + " · " + kindLabel(p.kind) + if (p.address.isNotBlank()) " · " + p.address else ""
            call.visibility = if (p.phone.isBlank()) View.INVISIBLE else View.VISIBLE
            call.setOnClickListener { host.dial(p.phone) }
            call.contentDescription = tr("Call", "कॉल", "कॉल") + " " + p.name
        }
    }

    companion object {
        /**
         * PMTiles needs byte-range reads, which MapLibre's asset:// loader doesn't do, so the
         * bundled archive is copied to app storage once (2.7 MB, about 30 ms) and read as a file.
         */
        fun cityTiles(context: android.content.Context): String {
            val out = java.io.File(context.noBackupFilesDir, "city.pmtiles")
            val size = runCatching { context.assets.openFd("city.pmtiles").use { it.length } }.getOrDefault(-1L)
            if (out.length() != size) runCatching {
                val part = java.io.File(out.path + ".part")
                context.assets.open("city.pmtiles").use { input -> part.outputStream().use { input.copyTo(it, 64 * 1024) } }
                part.renameTo(out)
            }
            return "file://" + out.absolutePath
        }
        private const val EMPTY = """{"type":"FeatureCollection","features":[]}""" }
}
