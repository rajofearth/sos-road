package com.sosroad.app

import android.graphics.*
import android.os.Build
import android.os.SystemClock
import android.view.*
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.*
import kotlin.math.*

/** A single canvas advances from monotonic time. No timer can fire after cancellation. */
internal class HoldControl(private val host: MainActivity, private val trigger: () -> Unit) : View(host) {
    var practice = false
        set(value) { if (field != value) { cancel(); field = value; invalidate() } }
    var seconds = 3
        set(value) { if (field != value) { cancel(); field = value; invalidate() } }
    var status: (String) -> Unit = {}
    private val art = Paint(Paint.ANTI_ALIAS_FLAG).apply { textAlign = Paint.Align.CENTER }
    private val bold = Typeface.create("sans-serif",Typeface.BOLD)
    private val medium = Typeface.create("sans-serif-medium",Typeface.NORMAL)
    private val ring = RectF()
    private var start = 0L
    private var lastTick = 0
    private var pointer = -1
    private val slop = ViewConfiguration.get(context).scaledTouchSlop + dp(12)
    private val fire = Runnable {
        if (start == 0L || !hasWindowFocus() || !isShown) { cancel(); return@Runnable }
        cancel()
        performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
        trigger()
    }
    init {
        isClickable = true
        isFocusable = true
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
    }
    private fun inside(x: Float, y: Float, allowance: Int) =
        hypot(x-width/2f,y-height/2f) <= (min(width,height)*.47f + allowance)
    private fun cancel() {
        if (start == 0L) return
        start = 0
        pointer = -1
        parent?.requestDisallowInterceptTouchEvent(false)
        removeCallbacks(fire)
        status("")
        invalidate()
    }
    override fun onDetachedFromWindow() { cancel(); super.onDetachedFromWindow() }
    override fun onWindowFocusChanged(focus: Boolean) { if (!focus) cancel(); super.onWindowFocusChanged(focus) }
    override fun onTouchEvent(event: MotionEvent): Boolean {
        when(event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                if (!inside(event.x,event.y,0) || !host.ready) return false
                pointer = event.getPointerId(0)
                parent?.requestDisallowInterceptTouchEvent(true)
                start = SystemClock.uptimeMillis()
                lastTick = seconds
                performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                status(tr("Let go to cancel","रद्द करने के लिए छोड़ें","रद्द करण्यासाठी सोडा"))
                postDelayed(fire, seconds*1000L)
                invalidate()
            }
            MotionEvent.ACTION_MOVE -> {
                val i = event.findPointerIndex(pointer)
                if (i < 0 || !inside(event.getX(i),event.getY(i),slop)) cancel()
            }
            MotionEvent.ACTION_CANCEL, MotionEvent.ACTION_UP, MotionEvent.ACTION_POINTER_DOWN -> cancel()
        }
        return true
    }
    override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
        super.onInitializeAccessibilityNodeInfo(info)
        info.className = "android.widget.Button"
    }
    // TalkBack, keyboard and Switch Access can confirm without a sustained press.
    override fun performClick(): Boolean {
        super.performClick()
        if (host.ready) {
            val title = if (practice) tr("Practice SOS","SOS अभ्यास","SOS सराव") else tr("Send SOS?","SOS भेजें?","SOS पाठवायचा?")
            host.confirm(title, if (practice) tr("Nobody will be contacted.","किसी को संदेश नहीं जाएगा।","कुणालाही संदेश जाणार नाही.")
                else tr("Alert nearby phones and your selected contacts.","आसपास के फ़ोन और संपर्कों को सूचना दें।","जवळच्या फोन आणि संपर्कांना सूचना द्या."),
                if (practice) tr("Practice","अभ्यास","सराव") else tr("Send SOS","SOS भेजें","SOS पाठवा"),!practice,trigger)
        }
        return true
    }
    override fun onDraw(c: Canvas) {
        val x = width/2f
        val y = height/2f
        val r = min(x,y).coerceAtMost(dp(151).toFloat())
        val holding = start != 0L
        val elapsed = if (holding) SystemClock.uptimeMillis()-start else 0L
        val f = (elapsed/(seconds*1000f)).coerceIn(0f,1f)
        val count = (seconds-(elapsed/1000L).toInt()).coerceAtLeast(1)
        if (holding && lastTick != count) {
            lastTick = count
            performHapticFeedback(if (Build.VERSION.SDK_INT >= 27) HapticFeedbackConstants.CLOCK_TICK else HapticFeedbackConstants.VIRTUAL_KEY)
        }
        val fill = if (practice) 0xff215db8.toInt() else alert
        art.style = Paint.Style.FILL
        art.color = if (practice) ice else 0xfffee8e6.toInt()
        c.drawCircle(x,y,r*.995f,art)
        art.color = if (practice) 0xffc0d8fd.toInt() else 0xfff9bdb7.toInt()
        c.drawCircle(x,y,r*.895f,art)
        art.color = if (practice) 0xff123d85.toInt() else 0xffa91f28.toInt()
        c.drawCircle(x,y+r*.028f,r*.823f,art)
        art.color = fill
        c.drawCircle(x,y+if (holding) r*.018f else -r*.012f,r*.825f,art)
        if (holding) {
            art.color = if(practice) 0xff19498e.toInt() else 0xffb82029.toInt()
            c.drawCircle(x,y,r*.82f*f,art)
            art.color = fill
            art.style = Paint.Style.STROKE
            art.strokeWidth = dp(7).toFloat()
            art.strokeCap = Paint.Cap.ROUND
            val radius = r*.945f
            ring.set(x-radius,y-radius,x+radius,y+radius)
            c.drawArc(ring,-90f,360f*f,false,art)
            postInvalidateOnAnimation()
        }
        art.style = Paint.Style.FILL
        art.color = WHITE
        art.typeface = bold
        art.textSize = r * if (holding) .57f else if(practice) .40f else .476f
        art.letterSpacing = -.025f
        c.drawText(if (holding) count.toString() else if (practice) "TEST" else "SOS",x,y+r*.065f,art)
        val copy = if (holding) tr("Keep holding","दबाए रखें","दाबून ठेवा")
            else tr("Hold for $seconds seconds","$seconds सेकंड दबाएँ","$seconds सेकंद दाबा")
        art.typeface = medium
        art.textSize = r*.126f
        art.letterSpacing = 0f
        c.drawText(copy,x,y+r*.325f,art)
    }
}

internal class Home(private val host: MainActivity) {
    var practice = false
    var practiceRecord = false
    private val help = host.label("",15,dim,500).apply { gravity = Gravity.CENTER }
    private val action = HoldControl(host) { host.sos.start(practice,practiceRecord) }
    private val location = host.label("",16,ink,550,2)
    private val accuracy = host.label("",13,dim,400,2)
    private val where = host.icon(R.string.ic_my_location,ocean)
    private val shareChip = host.label("",14,ocean,600,1)
    private val people = host.label("",16,ink,550,1)
    private val phones = host.label("",13,dim,400,2)
    private val practiceButton = host.label("",14,ink,600,1)
    private val call = host.row(Gravity.CENTER)
    private val callTitle = host.label("",18,WHITE,600)
    private val practiceIcon = host.icon(R.string.ic_play_arrow,ink,20)
    private val small = host.resources.configuration.screenHeightDp < 730
    val root = with(host) {
        val main = box(align=Gravity.CENTER_HORIZONTAL).apply {
            pad(20,if(small) 10 else 16,20,if(small) 12 else 19)
            put(row().apply {
                put(ImageView(host).apply { setImageResource(R.drawable.brand) },dp(30),dp(32),right=8)
                put(label("SOS Road",24,ink,700,1),0,WRAP,1f)
                put(row(Gravity.CENTER).apply {
                    pad(13,0)
                    put(practiceIcon,dp(22),dp(22),right=5)
                    put(practiceButton,WRAP)
                    tap(WHITE,30,edge) { if (ready) { if (practice) rehearsal(false) else practiceSetup() } }
                },WRAP,dp(46))
            })
            put(Space(host),1,dp(14),1f)
            put(action,MATCH,dp(if(small) 225 else 282))
            put(help, top=if(small) 11 else 18)
            put(Space(host),1,dp(14),1f)
            put(call.apply {
                put(icon(R.string.ic_call,WHITE,23),dp(25),dp(25),right=11)
                put(callTitle,WRAP)
                tap(ink,22) { if (ready) dial(data.emergency) }
            },MATCH,dp(61))
            put(group().apply {
                put(row().apply {
                    pad(16,14,12,14)
                    put(where,dp(27),dp(27),right=12)
                    put(box().apply { put(location); put(accuracy,top=4) },0,WRAP,1f,right=6)
                    put(shareChip.apply { gravity = Gravity.CENTER; pad(10,0) },WRAP,dp(40))
                    tap(radius=0) { if (ready) shareHere() }
                })
                rule(54,15)
                put(row().apply {
                    pad(16,14)
                    put(icon(R.string.ic_people_line,ink,24),dp(27),dp(27),right=12)
                    put(box().apply { put(people);put(phones,top=4) },0,WRAP,1f)
                    put(icon(R.string.ic_chevron_right,dim,21),dp(23),dp(23))
                    tap(radius=0) { if (ready) openTab(2) }
                })
            },top=if(small) 12 else 16)
        }
        action.status = { if (it.isEmpty()) refresh() else help.text=it }
        refresh()
        ScrollView(host).apply {
            isFillViewport = true
            isVerticalScrollBarEnabled = false
            addView(main,FrameLayout.LayoutParams(MATCH,WRAP))
        }
    }
    fun refresh() = with(host) {
        action.practice = practice
        action.seconds = if (ready) data.hold else 3
        action.contentDescription = if(practice) tr("Practice SOS","SOS अभ्यास","SOS सराव") else tr("Emergency SOS","आपातकालीन SOS","आपत्कालीन SOS")
        practiceButton.text = if (practice) tr("Exit test","अभ्यास बंद","सराव बंद") else tr("Practice","अभ्यास","सराव")
        practiceIcon.set(if (practice) R.string.ic_close else R.string.ic_play_arrow,ink)
        val n = if (ready) data.recipients.size else 0
        val direct = ready && data.sms && granted(android.Manifest.permission.SEND_SMS)
        help.text = when {
            practice -> tr("Practice only · Nothing will be sent","अभ्यास · कोई संदेश नहीं जाएगा","सराव · संदेश जाणार नाही")
            !ready -> tr("Hold to ask for help","मदद के लिए दबाएँ","मदतीसाठी दाबा")
            n > 0 && direct && data.nearby -> tr("Alert your contacts and nearby phones","संपर्क और पास के फ़ोन को सूचना दें","संपर्क आणि जवळच्या फोनला सूचना द्या")
            n > 0 && direct -> tr("Text your SOS contacts","संपर्कों को SMS भेजें","संपर्कांना SMS पाठवा")
            n > 0 && data.nearby -> tr("Alert nearby phones, then text contacts","पास के फ़ोन को सूचना दें, फिर SMS करें","जवळच्या फोनला कळवा, मग SMS करा")
            n > 0 -> tr("Prepare a text for your SOS contacts","संपर्कों के लिए SMS बनाएँ","संपर्कांसाठी SMS बनवा")
            data.nearby -> tr("Alert nearby SOS Road phones","पास के SOS Road फ़ोन को सूचना दें","जवळच्या SOS Road फोनला कळवा")
            else -> tr("Add contacts below to send a text","SMS के लिए नीचे संपर्क जोड़ें","SMS साठी खाली संपर्क जोडा")
        }
        callTitle.text = if (practice) tr("Calls off in practice","अभ्यास में कॉल बंद","सरावात कॉल बंद") else {
            val number = if (ready) data.emergency else "112"
            tr("Call $number","$number पर कॉल करें","$number ला कॉल करा")
        }
        call.isEnabled = !practice
        call.alpha = if (practice) .55f else 1f
        val pos = if (ready) fix else null
        val acc = pos?.accuracy?.roundToInt()
        where.set(if (pos!=null) R.string.ic_my_location else R.string.ic_place,if(pos!=null) ocean else dim)
        location.text = tr("My location","मेरी जगह","माझे ठिकाण")
        accuracy.text = when {
            !ready -> tr("Checking…","जाँच जारी…","तपासत आहोत…")
            !hasLocation() -> tr("Allow access to include it in SOS","SOS में जोड़ने के लिए अनुमति दें","SOS मध्ये जोडण्यासाठी परवानगी द्या")
            acc == null && !locationOn() -> tr("Location is off in quick settings","क्विक सेटिंग में लोकेशन बंद है","क्विक सेटिंगमध्ये लोकेशन बंद आहे")
            acc == null -> tr("Looking for a GPS fix…","स्थान खोज रहे हैं…","ठिकाण शोधत आहोत…")
            else -> tr("Accurate to $acc m","सटीकता $acc मीटर","अचूकता $acc मीटर")
        }
        shareChip.text = if (pos!=null) tr("Share","शेयर","शेअर") else tr("Locate","खोजें","शोधा")
        shareChip.background = round(ice,24)
        people.text = when(n) {
            0 -> tr("Add an SOS contact","SOS संपर्क जोड़ें","SOS संपर्क जोडा")
            1 -> tr("1 SOS contact","1 SOS संपर्क","1 SOS संपर्क")
            else -> tr("$n SOS contacts","$n SOS संपर्क","$n SOS संपर्क")
        }
        phones.text = when {
            !ready -> ""
            n==0 -> tr("Choose who gets your text","किसे SMS मिले, चुनें","SMS कोणाला मिळेल ते निवडा")
            direct -> tr("Texts automatically when you hold SOS","SOS दबाने पर SMS जाएगा","SOS दाबल्यावर SMS जाईल")
            else -> tr("Review the text before sending","भेजने से पहले SMS देखें","पाठवण्यापूर्वी SMS पहा")
        }
    }
}
