package com.sosroad.app

import android.app.Activity
import android.app.Dialog
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.os.Build
import android.text.InputType
import android.text.TextUtils
import android.view.*
import android.view.inputmethod.InputMethodManager
import android.widget.*
import androidx.core.graphics.PathParser
import kotlin.math.min
import kotlin.math.roundToInt

internal const val MATCH = ViewGroup.LayoutParams.MATCH_PARENT
internal const val WRAP = ViewGroup.LayoutParams.WRAP_CONTENT
internal const val WHITE = Color.WHITE
internal val paper = 0xfff8f9f7.toInt()
internal val ink = 0xff182321.toInt()
internal val dim = 0xff596562.toInt()
internal val muted = 0xff79817e.toInt()
internal val mist = 0xffedf0ed.toInt()
internal val edge = 0xffe0e5e1.toInt()
internal val alert = 0xffcc2931.toInt()
internal val rose = 0xffffe9e7.toInt()
internal val good = 0xff13664e.toInt()
internal val mint = 0xffe2f3eb.toInt()
internal val ocean = 0xff2165ce.toInt()
internal val ice = 0xffe5efff.toInt()
internal val amber = 0xff8d5105.toInt()
internal val honey = 0xfffff0d8.toInt()

internal var language = "en"
internal fun tr(en: String, hi: String, mr: String): String = when (language) {
    "mr" -> mr
    "hi" -> hi
    else -> en
}
internal fun Context.dp(n: Number): Int = (n.toFloat() * resources.displayMetrics.density).roundToInt()
internal fun View.dp(n: Number) = context.dp(n)
internal fun View.pad(x: Int, y: Int = x, right: Int = x, bottom: Int = y) =
    setPadding(dp(x), dp(y), dp(right), dp(bottom))
internal fun Context.round(color: Int, radius: Int, stroke: Int = 0) = GradientDrawable().also {
    it.setColor(color)
    it.cornerRadius = dp(radius).toFloat()
    if (stroke != 0) it.setStroke(dp(1), stroke)
}

internal fun View.tap(fill: Int = Color.TRANSPARENT, radius: Int = 16, border: Int = 0, action: () -> Unit) {
    val press = if (fill == ink || fill == alert) 0x33ffffff else 0x160e211c
    background = RippleDrawable(ColorStateList.valueOf(press), context.round(fill, radius, border), context.round(WHITE, radius))
    isFocusable = true
    setOnClickListener { action() }
}

private val bodyFace by lazy { Typeface.create("sans-serif", Typeface.NORMAL) }
private val mediumFace by lazy { Typeface.create("sans-serif-medium", Typeface.NORMAL) }
private val boldFace by lazy { Typeface.create("sans-serif", Typeface.BOLD) }

internal fun Context.label(value: CharSequence, size: Int = 16, color: Int = ink, weight: Int = 400, maxLines: Int = 0) =
    TextView(this).apply {
        text = value
        textSize = size.toFloat()
        setTextColor(color)
        includeFontPadding = false
        typeface = when {
            weight >= 650 -> boldFace
            weight >= 500 -> mediumFace
            else -> bodyFace
        }
        if (size > 22) letterSpacing = -0.024f
        if (maxLines > 0) {
            this.maxLines = maxLines
            ellipsize = TextUtils.TruncateAt.END
        }
        setLineSpacing(dp(2).toFloat(), 1f)
        gravity = Gravity.CENTER_VERTICAL
    }

internal fun Context.box(horizontal: Boolean = false, align: Int = if (horizontal) Gravity.CENTER_VERTICAL else Gravity.START) =
    LinearLayout(this).apply {
        orientation = if (horizontal) LinearLayout.HORIZONTAL else LinearLayout.VERTICAL
        gravity = align
        isBaselineAligned = false
    }
internal fun Context.row(align: Int = Gravity.CENTER_VERTICAL) = box(true, align)
internal fun LinearLayout.put(view: View, w: Int = MATCH, h: Int = WRAP, weight: Float = 0f,
                              left: Int = 0, top: Int = 0, right: Int = 0, bottom: Int = 0) {
    addView(view, LinearLayout.LayoutParams(w, h, weight).apply {
        setMargins(dp(left),dp(top),dp(right),dp(bottom))
    })
}
internal fun LinearLayout.gap(size: Int) {
    if (orientation == LinearLayout.HORIZONTAL) put(Space(context), dp(size), 1) else put(Space(context), 1, dp(size))
}
internal fun LinearLayout.rule(left: Int = 0, right: Int = 0) =
    put(View(context).apply { setBackgroundColor(edge) }, MATCH, dp(0.65).coerceAtLeast(1), left = left, right = right)
internal fun FrameLayout.layer(view: View, w: Int = MATCH, h: Int = MATCH, align: Int = Gravity.TOP or Gravity.START,
                               left: Int = 0, top: Int = 0, right: Int = 0, bottom: Int = 0) {
    addView(view, FrameLayout.LayoutParams(w, h, align).apply { setMargins(dp(left),dp(top),dp(right),dp(bottom)) })
}

private val paths = android.util.SparseArray<Path>()
internal fun Context.symbol(id: Int): Path {
    return paths[id] ?: PathParser.createPathFromPathData(getString(id)).also { paths.put(id, it) }
}

internal class Glyph(context: Context, id: Int, color: Int, private val size: Int) : View(context) {
    private var path = context.symbol(id)
    private val brush = Paint(Paint.ANTI_ALIAS_FLAG).apply { this.color = color }
    fun set(id: Int, tint: Int) {
        path = context.symbol(id)
        brush.color = tint
        invalidate()
    }
    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        setMeasuredDimension(resolveSize(dp(size), widthMeasureSpec), resolveSize(dp(size), heightMeasureSpec))
    }
    override fun onDraw(canvas: Canvas) {
        val side = min(dp(size), min(width, height)).toFloat()
        canvas.save()
        canvas.translate((width - side)/2f, (height - side)/2f)
        canvas.scale(side/24f, side/24f)
        canvas.drawPath(path, brush)
        canvas.restore()
    }
}
internal fun Context.icon(id: Int, color: Int = ink, size: Int = 23) = Glyph(this, id, color, size)
internal fun Context.iconButton(id: Int, description: String, fill: Int = mist, color: Int = ink,
                                size: Int = 22, action: () -> Unit) = icon(id,color,size).apply {
    contentDescription = description
    tap(fill, 40, action = action)
    minimumHeight = dp(46)
    minimumWidth = dp(46)
}
internal fun Context.button(title: String, id: Int = 0, fill: Int = ink, tint: Int = WHITE,
                            radius: Int = 18, action: () -> Unit) = row(Gravity.CENTER).apply {
    minimumHeight = dp(54)
    pad(16, 10)
    if (id != 0) put(icon(id, tint, 21), dp(22), dp(24), right=9)
    put(label(title, 16, tint, 600, 2).apply { gravity = Gravity.CENTER }, WRAP)
    tap(fill, radius, action=action)
}
internal fun Context.group() = box().apply {
    background = round(WHITE, 23)
    clipToOutline = true
}
internal fun Context.section(title: String) = label(title, 14, dim, 550).apply {
    pad(5, 21, 4, 9)
    if (Build.VERSION.SDK_INT >= 28) isAccessibilityHeading = true
}
internal fun Context.item(id: Int, title: String, subtitle: String? = null, end: View? = null,
                          tint: Int = ink, action: (() -> Unit)? = null) = row().apply {
    minimumHeight = dp(59)
    pad(17, 12, 14, 12)
    if (id != 0) put(icon(id, tint, 22), dp(25),dp(26),right = 14)
    put(box().apply {
        put(label(title,16,if (tint == alert) alert else ink,550))
        if (!subtitle.isNullOrBlank()) put(label(subtitle,13,dim),top=4)
    },0,WRAP,1f,right=9)
    if (end != null) put(end, WRAP,WRAP)
    else if (action != null) put(icon(R.string.ic_chevron_right, muted,20),dp(20),dp(22))
    if (action != null) tap(radius=6,action=action)
}
internal fun Context.field(hintText: String, initial: String = "", type: Int = InputType.TYPE_CLASS_TEXT) =
    EditText(this).apply {
        hint = hintText
        contentDescription = hintText
        setText(initial)
        inputType = type
        isSingleLine = true
        textSize = 17f
        setTextColor(ink)
        setHintTextColor(dim)
        minimumHeight = dp(54)
        pad(16, 12)
        background = round(mist, 16)
        setSelection(text.length)
    }
internal fun Context.hideKeyboard(view: View) {
    getSystemService(InputMethodManager::class.java).hideSoftInputFromWindow(view.windowToken, 0)
}
internal fun Activity.panel(title: String, content: LinearLayout.(Dialog) -> Unit): Dialog {
    val dialog = Dialog(this, android.R.style.Theme_Material_Light_Dialog_NoActionBar)
    val body = box().apply {
        background = round(WHITE, 28)
        pad(20, 16, 20, 26)
        put(row().apply {
            put(label(title,23,ink,700),0,WRAP,1f,right=12)
            put(iconButton(R.string.ic_close,tr("Close","बंद करें","बंद करा"),size=19){ dialog.dismiss() },dp(42),dp(42))
        }, bottom=15)
    }
    body.content(dialog)
    val scroll = ScrollView(this).apply {
        isVerticalScrollBarEnabled = false
        addView(body, FrameLayout.LayoutParams(MATCH,WRAP))
    }
    dialog.setContentView(scroll)
    dialog.setCanceledOnTouchOutside(true)
    dialog.window?.apply {
        setBackgroundDrawableResource(android.R.color.transparent)
        setGravity(Gravity.BOTTOM)
        setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
        setDimAmount(.36f)
        setWindowAnimations(android.R.style.Animation_Dialog)
    }
    dialog.show()
    dialog.window?.setLayout(min(resources.displayMetrics.widthPixels - dp(16), dp(540)), WRAP)
    return dialog
}
internal fun Activity.confirm(title: String, message: String, buttonTitle: String, destructive: Boolean = false,
                              action: () -> Unit) = panel(title) { dialog ->
    put(label(message, 16, dim),bottom=20)
    put(button(buttonTitle,fill=if(destructive) alert else ink){ dialog.dismiss(); action() })
    put(button(tr("Cancel","रद्द करें","रद्द करा"),fill=WHITE,tint=ink){ dialog.dismiss() }, top=4)
}
internal fun Context.toast(message: String) = Toast.makeText(this,message,Toast.LENGTH_SHORT).show()
