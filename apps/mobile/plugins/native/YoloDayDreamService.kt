package com.yoloday.app

import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.text.TextUtils
import android.os.Looper
import android.service.dreams.DreamService
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * Screensaver (Android Daydream): shows today's tasks (done included,
 * ticked and dimmed, timed first, with a time chip and coloured tag
 * chips) full-screen while
 * charging / docked, read from the SharedPreferences copy stored by
 * YoloDayNative.updateWidget / setWallpaper and by the background
 * YoloDaySyncWorker. A prefs-change listener re-renders immediately when
 * a sync lands mid-dream; a 15s re-read covers any missed callback and
 * the midnight date rollover. Tapping opens the app.
 *
 * Note: tasks cannot be ticked here — a tick in the screensaver could not be
 * written back into the app's own state, so this is display + tap to open.
 * The user enables it in Android Settings > Display > Screen saver > YoloDay.
 */
class YoloDayDreamService : DreamService() {

    private val handler = Handler(Looper.getMainLooper())
    private var refreshRunnable: Runnable? = null
    private var prefs: SharedPreferences? = null
    private var attached = false

    // Strong reference required: SharedPreferences holds listeners weakly.
    private val prefsListener =
        SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
            if (key == YoloDayTasks.KEY_TASKS_JSON) {
                handler.post { if (attached) render() }
            }
        }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        isInteractive = true // so a tap can open the app instead of just waking
        isFullscreen = true
        attached = true
        prefs = getSharedPreferences(YoloDayTasks.PREFS_NAME, Context.MODE_PRIVATE).also {
            it.registerOnSharedPreferenceChangeListener(prefsListener)
        }
        render()
    }

    override fun onDreamingStarted() {
        super.onDreamingStarted()
        render()
        // Re-read stored tasks every 15s as a backstop to the prefs
        // listener, and so the date rolls over at midnight.
        val runnable = object : Runnable {
            override fun run() {
                render()
                handler.postDelayed(this, REFRESH_MS)
            }
        }
        refreshRunnable = runnable
        handler.postDelayed(runnable, REFRESH_MS)
    }

    override fun onDreamingStopped() {
        refreshRunnable?.let { handler.removeCallbacks(it) }
        refreshRunnable = null
        super.onDreamingStopped()
    }

    override fun onDetachedFromWindow() {
        refreshRunnable?.let { handler.removeCallbacks(it) }
        refreshRunnable = null
        attached = false
        prefs?.unregisterOnSharedPreferenceChangeListener(prefsListener)
        prefs = null
        super.onDetachedFromWindow()
    }

    private fun render() {
        val day = YoloDayTasks.loadDay(this)
        val tasks = day.tasks
        val density = resources.displayMetrics.density
        fun dp(value: Int): Int = (value * density).toInt()

        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(36), dp(120), dp(36), dp(36))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            )
        }

        fun addText(
            text: String,
            sizeSp: Float,
            color: Int,
            bold: Boolean = false,
            topMarginDp: Int = 0,
            maxLines: Int = 0,
        ) {
            column.addView(TextView(this).apply {
                this.text = text
                textSize = sizeSp
                setTextColor(color)
                if (bold) typeface = Typeface.DEFAULT_BOLD
                if (maxLines > 0) {
                    this.maxLines = maxLines
                    ellipsize = TextUtils.TruncateAt.END
                }
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                ).apply { topMargin = dp(topMarginDp) }
            })
        }

        val yellow = Color.parseColor("#F7D774")
        val muted = Color.parseColor("#9A9A9A")

        addText("TODAY", 13f, yellow, bold = true)
        addText(YoloDayTasks.todayLabel(), 30f, Color.WHITE, bold = true, topMarginDp = 4)

        // No in-app on/off gate here: if Android has YoloDay selected as
        // the screensaver, it shows the day. Turning it off is done in
        // Android Settings (the app toggle navigates there and says so);
        // an "off in Settings" error screen helps nobody.
        day.countdownLabel?.trim()?.takeIf { it.isNotEmpty() }?.let {
            addText(it, 16f, yellow, bold = true, topMarginDp = 14, maxLines = 1)
        }
        day.pinnedNote?.trim()?.takeIf { it.isNotEmpty() }?.let {
            addText(it, 15f, Color.WHITE, topMarginDp = 8, maxLines = 1)
        }
        // Today's tasks, done included; "+N more" counts hidden items
        // from this list and nothing else.
        val todays = YoloDayTasks.todayTasks(tasks)
        if (todays.isEmpty()) {
            addText("Nothing here yet.", 19f, Color.WHITE, topMarginDp = 28)
        } else {
            // Cap the list like the other lock surfaces instead of
            // rendering an unbounded scroll of tasks.
            val shown = todays.take(MAX_TASK_LINES)
            var first = true
            for (task in shown) {
                column.addView(taskRow(task, dp(28).takeIf { first } ?: dp(12)))
                first = false
            }
            val omitted = todays.size - shown.size
            if (omitted > 0) {
                addText("+$omitted more in YoloDay", 15f, muted, topMarginDp = 12)
            }
        }

        addText("Tap to open YoloDay", 14f, muted, topMarginDp = 40).also {
            (column.getChildAt(column.childCount - 1) as TextView).gravity = Gravity.CENTER
        }

        val scroll = ScrollView(this).apply {
            setBackgroundColor(Color.parseColor("#0A0A0A"))
            isFillViewport = true
            addView(column)
            setOnClickListener { openApp() }
        }
        column.setOnClickListener { openApp() }
        setContentView(scroll)
    }

    /**
     * One task row: checkbox (filled + tick when done), title (dimmed +
     * struck through when done), a light-yellow time chip when timed,
     * then coloured tag chips like the app — tinted pill, colour dot,
     * name, no '#'. At most 2 tag chips + "+k".
     */
    private fun taskRow(task: YoloDayTasks.Task, topMarginPx: Int): View {
        val density = resources.displayMetrics.density
        fun dp(value: Int): Int = (value * density).toInt()
        val yellow = Color.parseColor("#F7D774")

        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply { topMargin = topMarginPx }
        }
        row.addView(TextView(this).apply {
            text = if (task.done) "✓" else ""
            textSize = 12f
            setTextColor(Color.parseColor("#0A0A0A"))
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dp(4).toFloat()
                if (task.done) {
                    setColor(yellow)
                } else {
                    setColor(Color.TRANSPARENT)
                    setStroke(dp(2).coerceAtLeast(1), yellow)
                }
            }
            layoutParams = LinearLayout.LayoutParams(dp(20), dp(20))
        })
        row.addView(TextView(this).apply {
            text = task.title
            textSize = 19f
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            if (task.done) {
                setTextColor(Color.parseColor("#8A8A8A"))
                paintFlags = paintFlags or Paint.STRIKE_THRU_TEXT_FLAG
            } else {
                setTextColor(Color.WHITE)
            }
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply {
                leftMargin = dp(12)
                // Title truncates before chips do.
                weight = 1f
                width = 0
            }
        })
        YoloDayTasks.formatTimeLabel(task.time)?.let { label ->
            row.addView(timeChip(label, task.done))
        }
        for (tag in task.tags.take(2)) {
            row.addView(tagChip(tag, task.done))
        }
        if (task.tags.size > 2) {
            row.addView(TextView(this).apply {
                text = "+${task.tags.size - 2}"
                textSize = 11f
                setTextColor(Color.parseColor("#9A9A9A"))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                ).apply { leftMargin = dp(4) }
            })
        }
        return row
    }

    /** Light-yellow time pill (e.g. "6:00 PM"), matching the in-app chip. */
    private fun timeChip(label: String, dimmed: Boolean): View {
        val density = resources.displayMetrics.density
        fun dp(value: Int): Int = (value * density).toInt()
        val base = Color.parseColor("#F7D774")
        val alphaScale = if (dimmed) 0.55f else 1f
        fun withAlpha(alpha: Int): Int = Color.argb(
            (alpha * alphaScale).toInt(),
            Color.red(base), Color.green(base), Color.blue(base),
        )
        return TextView(this).apply {
            text = label
            textSize = 11f
            typeface = Typeface.DEFAULT_BOLD
            maxLines = 1
            setTextColor(withAlpha(255))
            setPadding(dp(7), dp(2), dp(7), dp(2))
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dp(10).toFloat()
                setColor(withAlpha(0x26))
                setStroke(dp(1).coerceAtLeast(1), withAlpha(0x59))
            }
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply { leftMargin = dp(6) }
        }
    }

    /** Tinted pill with colour dot + name, matching the in-app chip. */
    private fun tagChip(tag: YoloDayTasks.Tag, dimmed: Boolean): View {
        val density = resources.displayMetrics.density
        fun dp(value: Int): Int = (value * density).toInt()
        val base = Color.parseColor(YoloDayTasks.tagColorHex(tag))
        val alphaScale = if (dimmed) 0.55f else 1f
        fun withAlpha(alpha: Int): Int = Color.argb(
            (alpha * alphaScale).toInt(),
            Color.red(base), Color.green(base), Color.blue(base),
        )
        val chip = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(7), dp(2), dp(7), dp(2))
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dp(10).toFloat()
                setColor(withAlpha(0x26))
                setStroke(dp(1).coerceAtLeast(1), withAlpha(0x59))
            }
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply { leftMargin = dp(6) }
        }
        chip.addView(View(this).apply {
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(withAlpha(255))
            }
            layoutParams = LinearLayout.LayoutParams(dp(6), dp(6))
        })
        chip.addView(TextView(this).apply {
            text = tag.name
            textSize = 11f
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            setTextColor(Color.argb((255 * alphaScale).toInt(), 255, 255, 255))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply { leftMargin = dp(5) }
        })
        return chip
    }

    private fun openApp() {
        val launchIntent = packageManager.getLaunchIntentForPackage(packageName)?.apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        if (launchIntent != null) {
            startActivity(launchIntent)
        }
        finish()
    }

    private companion object {
        const val REFRESH_MS = 15_000L
        const val MAX_TASK_LINES = 12
    }
}
