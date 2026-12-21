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
// lock-screen clock, then date + today's open tasks as one flat list.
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
    val tagPaint = textPaint(13f * density, Color.parseColor("#9A9A9A"), bold = false)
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

    // Today's open tasks only; "+N more" below counts hidden items
    // from this list and nothing else (never lifetime/other days).
    val open = YoloDayTasks.openToday(tasks)
    if (open.isEmpty()) {
        y += lineHeight(taskPaint)
        val message = if (!YoloDayTasks.hasTasksToday(day)) {
            "Nothing here yet."
        } else {
            "All done. Enjoy your day."
        }
        canvas.drawText(message, margin, y, taskPaint)
    } else {
        val taskStep = lineHeight(taskPaint) + 10f * density
        val overflowStep = lineHeight(mutedPaint) + 10f * density
        val checkboxSize = 17f * density
        val taskTextX = margin + checkboxSize + 14f * density
        val taskTextWidth = contentWidth - (taskTextX - margin)
        val tagGap = 10f * density

        var shown = 0
        for ((index, task) in open.withIndex()) {
            // Reserve room for the "+N more" line only when tasks
            // would actually remain hidden after this one.
            val reserve = if (index < open.lastIndex) overflowStep else 0f
            if (y + taskStep + reserve > contentBottom) break
            y += taskStep
            shown++
            val boxTop = y - checkboxSize + 3f * density
            canvas.drawRoundRect(
                RectF(margin, boxTop, margin + checkboxSize, boxTop + checkboxSize),
                4f * density, 4f * density, checkboxPaint,
            )
            // Small muted tags inline after the title. The title is
            // ellipsized into the width the tags leave behind; if the
            // tags would crowd out the title, drop to one tag, then
            // to none, rather than squeezing the title away.
            var tagText = YoloDayTasks.inlineTags(task, maxTags = 2)
            var tagWidth = if (tagText.isEmpty()) 0f else tagPaint.measureText(tagText)
            if (tagWidth + tagGap > taskTextWidth * 0.45f) {
                tagText = YoloDayTasks.inlineTags(task, maxTags = 1)
                tagWidth = if (tagText.isEmpty()) 0f else tagPaint.measureText(tagText)
            }
            if (tagWidth + tagGap > taskTextWidth * 0.45f) {
                tagText = ""
                tagWidth = 0f
            }
            val titleWidth = if (tagText.isEmpty()) {
                taskTextWidth
            } else {
                taskTextWidth - tagWidth - tagGap
            }
            val titleText = ellipsize(task.title, taskPaint, titleWidth)
            canvas.drawText(titleText, taskTextX, y, taskPaint)
            if (tagText.isNotEmpty()) {
                canvas.drawText(
                    tagText,
                    taskTextX + taskPaint.measureText(titleText) + tagGap,
                    y, tagPaint,
                )
            }
        }
        val omitted = open.size - shown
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
