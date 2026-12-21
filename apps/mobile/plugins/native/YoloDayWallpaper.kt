package com.yoloday.app

import android.app.WallpaperManager
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.os.Build
import android.text.TextPaint
import android.text.TextUtils

/**
 * Lock/home wallpaper rendering + applying, shared by the RN module
 * (foreground JS calls) and YoloDaySyncWorker (background WorkManager
 * pull), so both paths draw exactly the same image.
 */
object YoloDayWallpaper {

    data class Applied(val target: String, val width: Int, val height: Int)

    /**
     * Renders [day] at display size and sets it as wallpaper.
     * Throws SecurityException if policy refuses, IllegalStateException if
     * wallpaper is unsupported on this device.
     */
    fun apply(context: Context, day: YoloDayTasks.Day, target: String): Applied {
        val normalizedTarget = target.trim().lowercase()
        require(normalizedTarget in listOf("lock", "home", "both")) {
            "wallpaper target must be 'lock', 'home' or 'both', got '$target'"
        }
        val wallpaperManager = WallpaperManager.getInstance(context)
        check(wallpaperManager.isWallpaperSupported) {
            "This device does not support setting wallpaper"
        }
        val metrics = context.resources.displayMetrics
        val width = if (metrics.widthPixels > 0) metrics.widthPixels else 1080
        val height = if (metrics.heightPixels > 0) metrics.heightPixels else 2400
        val bitmap = render(context, day, width, height)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                val flags = when (normalizedTarget) {
                    "lock" -> WallpaperManager.FLAG_LOCK
                    "home" -> WallpaperManager.FLAG_SYSTEM
                    else -> WallpaperManager.FLAG_LOCK or WallpaperManager.FLAG_SYSTEM
                }
                wallpaperManager.setBitmap(bitmap, null, true, flags)
            } else {
                @Suppress("DEPRECATION")
                wallpaperManager.setBitmap(bitmap)
            }
        } finally {
            bitmap.recycle()
        }
        return Applied(normalizedTarget, width, height)
    }

// ---------------------------------------------------------------------
// Wallpaper rendering: black background, top ~35% left empty for the
// lock-screen clock, then date + today's tasks (done included, ticked
// and dimmed) as one flat list, timed first, with a time chip and
// coloured tag chips after the title.
// ---------------------------------------------------------------------

fun render(context: Context, day: YoloDayTasks.Day, width: Int, height: Int): Bitmap {
    val tasks = day.tasks
    val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    val w = width.toFloat()
    val h = height.toFloat()

    canvas.drawColor(Color.parseColor("#0A0A0A"))

    val margin = w * 0.09f
    val contentWidth = w - margin * 2
    val density = context.resources.displayMetrics.density.coerceAtLeast(1f)

    val eyebrowPaint = textPaint(13f * density, Color.parseColor("#F7D774"), bold = true)
    val datePaint = textPaint(30f * density, Color.WHITE, bold = true)
    val taskPaint = textPaint(19f * density, Color.WHITE, bold = false)
    val tagPaint = textPaint(12f * density, Color.WHITE, bold = false)
    val doneTaskPaint = textPaint(19f * density, Color.parseColor("#8A8A8A"), bold = false)
        .apply { flags = flags or Paint.STRIKE_THRU_TEXT_FLAG }
    val tickPaint = textPaint(12f * density, Color.parseColor("#0A0A0A"), bold = true)
    val checkboxFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = Color.parseColor("#F7D774")
    }
    val countdownPaint = textPaint(16f * density, Color.parseColor("#F7D774"), bold = true)
    val pinnedPaint = textPaint(15f * density, Color.WHITE, bold = false)
    val mutedPaint = textPaint(15f * density, Color.parseColor("#9A9A9A"), bold = false)
    val footerPaint = textPaint(14f * density, Color.parseColor("#9A9A9A"), bold = true)
    val checkboxPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 2f * density
        color = Color.parseColor("#F7D774")
    }

    // Empty top ~35% keeps the clock / notifications clear.
    var y = h * 0.35f

    y += lineHeight(eyebrowPaint)
    canvas.drawText("TODAY", margin, y, eyebrowPaint)
    y += lineHeight(datePaint) + 6f * density
    canvas.drawText(
        ellipsize(day.dateLabel ?: YoloDayTasks.todayLabel(), datePaint, contentWidth),
        margin, y, datePaint,
    )
    y += 22f * density

    // Optional lock extras under the date: nearest countdown (yellow),
    // then the pinned note (white). Absent = layout exactly as before.
    val countdownLabel = day.countdownLabel?.trim().orEmpty()
    if (countdownLabel.isNotEmpty()) {
        y += lineHeight(countdownPaint)
        canvas.drawText(
            ellipsize(countdownLabel, countdownPaint, contentWidth),
            margin, y, countdownPaint,
        )
        y += 10f * density
    }
    val pinnedNote = day.pinnedNote?.trim().orEmpty()
    if (pinnedNote.isNotEmpty()) {
        y += lineHeight(pinnedPaint)
        canvas.drawText(
            ellipsize(pinnedNote, pinnedPaint, contentWidth),
            margin, y, pinnedPaint,
        )
        y += 10f * density
    }

    val footerBaseline = h - h * 0.045f
    val contentBottom = footerBaseline - 34f * density

    // Today's tasks, done included: ticked tasks stay visible (filled
    // checkbox + tick, dimmed struck-through title). "+N more" counts
    // hidden items from this list and nothing else (never lifetime /
    // other days).
    val todays = YoloDayTasks.todayTasks(tasks)
    if (todays.isEmpty()) {
        y += lineHeight(taskPaint)
        canvas.drawText("Nothing here yet.", margin, y, taskPaint)
    } else {
        val taskStep = lineHeight(taskPaint) + 10f * density
        val overflowStep = lineHeight(mutedPaint) + 10f * density
        val checkboxSize = 17f * density
        val taskTextX = margin + checkboxSize + 14f * density
        val taskTextWidth = contentWidth - (taskTextX - margin)
        val chipGap = 6f * density
        val chipPadX = 8f * density
        val chipHeight = 20f * density
        val dotRadius = 3f * density
        val dotGap = 5f * density

        var shown = 0
        for ((index, task) in todays.withIndex()) {
            // Reserve room for the "+N more" line only when tasks
            // would actually remain hidden after this one.
            val reserve = if (index < todays.lastIndex) overflowStep else 0f
            if (y + taskStep + reserve > contentBottom) break
            y += taskStep
            shown++
            val boxTop = y - checkboxSize + 3f * density
            val box = RectF(margin, boxTop, margin + checkboxSize, boxTop + checkboxSize)
            if (task.done) {
                canvas.drawRoundRect(box, 4f * density, 4f * density, checkboxFillPaint)
                val tick = "✓"
                canvas.drawText(
                    tick,
                    margin + (checkboxSize - tickPaint.measureText(tick)) / 2f,
                    boxTop + checkboxSize - 4f * density,
                    tickPaint,
                )
            } else {
                canvas.drawRoundRect(box, 4f * density, 4f * density, checkboxPaint)
            }
            // Time chip (light-yellow, e.g. "6:00 PM") then coloured tag
            // chips like the app: tinted pill, colour dot, name (no '#').
            // Measure chips first so the title truncates around them; the
            // time chip always stays, tag chips drop to one, then none,
            // rather than squeezing the title away. Done tasks' chips
            // render dimmed with the title.
            val timeLabel = YoloDayTasks.formatTimeLabel(task.time)
            fun chipLabel(tag: YoloDayTasks.Tag): String =
                ellipsize(tag.name, tagPaint, 72f * density)
            fun chipsFor(maxTags: Int): List<Pair<YoloDayTasks.Tag, String>> =
                task.tags.take(maxTags).map { it to chipLabel(it) }
            fun pillWidth(label: String, withDot: Boolean): Float =
                chipPadX * 2 + tagPaint.measureText(label) +
                    if (withDot) dotRadius * 2 + dotGap else 0f
            fun chipsWidth(chips: List<Pair<YoloDayTasks.Tag, String>>): Float =
                chips.sumOf { pillWidth(it.second, withDot = true).toDouble() }
                    .toFloat() +
                    if (chips.isEmpty()) 0f else chipGap * chips.size
            val timeChipWidth =
                if (timeLabel == null) 0f else pillWidth(timeLabel, withDot = false) + chipGap
            var chips = chipsFor(2)
            if (timeChipWidth + chipsWidth(chips) > taskTextWidth * 0.45f) chips = chipsFor(1)
            if (timeChipWidth + chipsWidth(chips) > taskTextWidth * 0.45f) chips = emptyList()
            val titlePaint = if (task.done) doneTaskPaint else taskPaint
            val titleWidth = taskTextWidth - timeChipWidth - chipsWidth(chips)
            val titleText = ellipsize(task.title, titlePaint, titleWidth)
            canvas.drawText(titleText, taskTextX, y, titlePaint)
            var chipX = taskTextX + titlePaint.measureText(titleText) + chipGap
            val chipTop = y - chipHeight + 4f * density
            val alphaScale = if (task.done) 0.55f else 1f
            // One tinted pill; returns its width. Text is white for tag
            // chips, the chip colour itself for the time chip.
            fun drawPill(label: String, base: Int, withDot: Boolean, coloredText: Boolean): Float {
                val pillW = pillWidth(label, withDot)
                val pill = RectF(chipX, chipTop, chipX + pillW, chipTop + chipHeight)
                fun tint(alpha: Int): Int = Color.argb(
                    (alpha * alphaScale).toInt(),
                    Color.red(base), Color.green(base), Color.blue(base),
                )
                canvas.drawRoundRect(pill, chipHeight / 2f, chipHeight / 2f,
                    Paint(Paint.ANTI_ALIAS_FLAG).apply {
                        style = Paint.Style.FILL
                        color = tint(0x26)
                    })
                canvas.drawRoundRect(pill, chipHeight / 2f, chipHeight / 2f,
                    Paint(Paint.ANTI_ALIAS_FLAG).apply {
                        style = Paint.Style.STROKE
                        strokeWidth = 1f * density
                        color = tint(0x59)
                    })
                if (withDot) {
                    canvas.drawCircle(
                        chipX + chipPadX + dotRadius, chipTop + chipHeight / 2f,
                        dotRadius,
                        Paint(Paint.ANTI_ALIAS_FLAG).apply {
                            style = Paint.Style.FILL
                            color = tint(255)
                        },
                    )
                }
                tagPaint.color = if (coloredText) {
                    tint(255)
                } else {
                    Color.argb((255 * alphaScale).toInt(), 255, 255, 255)
                }
                canvas.drawText(
                    label,
                    chipX + chipPadX + if (withDot) dotRadius * 2 + dotGap else 0f,
                    chipTop + chipHeight - 6f * density,
                    tagPaint,
                )
                return pillW
            }
            if (timeLabel != null) {
                chipX += drawPill(
                    timeLabel, Color.parseColor("#F7D774"),
                    withDot = false, coloredText = true,
                ) + chipGap
            }
            for ((tag, label) in chips) {
                chipX += drawPill(
                    label, Color.parseColor(YoloDayTasks.tagColorHex(tag)),
                    withDot = true, coloredText = false,
                ) + chipGap
            }
            tagPaint.color = Color.WHITE
        }
        val omitted = todays.size - shown
        if (omitted > 0) {
            y += overflowStep
            canvas.drawText("+$omitted more in YoloDay", margin, y, mutedPaint)
        }
    }

    val footer = "YoloDay"
    val footerWidth = footerPaint.measureText(footer)
    canvas.drawText(footer, (w - footerWidth) / 2f, footerBaseline, footerPaint)

    return bitmap
}

private fun textPaint(sizePx: Float, color: Int, bold: Boolean): TextPaint =
    TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
        textSize = sizePx
        this.color = color
        typeface = if (bold) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
    }

private fun lineHeight(paint: Paint): Float {
    val metrics = paint.fontMetrics
    return metrics.descent - metrics.ascent
}

private fun ellipsize(text: String, paint: TextPaint, maxWidth: Float): String =
    TextUtils.ellipsize(text, paint, maxWidth, TextUtils.TruncateAt.END).toString()
}
