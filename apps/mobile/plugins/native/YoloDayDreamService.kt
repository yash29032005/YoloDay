package com.yoloday.app

import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.graphics.Color
import android.graphics.Typeface
import android.os.Handler
import android.text.TextUtils
import android.os.Looper
import android.service.dreams.DreamService
import android.view.Gravity
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * Screensaver (Android Daydream): shows today's open tasks full-screen while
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

        // The payload is shared with the widget; if the screensaver
        // toggle is off, show no tasks even though some are stored.
        val config = YoloDayTasks.loadSyncConfig(this)
        val screensaverOff = config != null && !config.screensaver
        // Optional lock extras under the date; absent = unchanged layout.
        if (!screensaverOff) {
            day.countdownLabel?.trim()?.takeIf { it.isNotEmpty() }?.let {
                addText(it, 16f, yellow, bold = true, topMarginDp = 14, maxLines = 1)
            }
            day.pinnedNote?.trim()?.takeIf { it.isNotEmpty() }?.let {
                addText(it, 15f, Color.WHITE, topMarginDp = 8, maxLines = 1)
            }
        }
        // Today's open tasks only; the "+N more" below counts hidden
        // items from this list and nothing else.
        val open = if (config != null && !config.screensaver) {
            emptyList()
        } else {
            YoloDayTasks.openToday(tasks)
        }
        if (open.isEmpty()) {
            addText(
                when {
                    config != null && !config.screensaver ->
                        "Screensaver is off in YoloDay Settings."
                    !YoloDayTasks.hasTasksToday(day) -> "Nothing here yet."
                    else -> "All done. Enjoy your day."
                },
                19f, Color.WHITE, topMarginDp = 28,
            )
        } else {
            // Cap the list like the other lock surfaces instead of
            // rendering an unbounded scroll of tasks.
            val shown = open.take(MAX_TASK_LINES)
            var first = true
            for (task in shown) {
                addText(
                    "□  " + YoloDayTasks.titleWithTags(
                        task, maxTags = 2, maxTitleChars = MAX_TITLE_CHARS,
                    ),
                    19f, Color.WHITE,
                    topMarginDp = if (first) 28 else 12, maxLines = 2,
                )
                first = false
            }
            val omitted = open.size - shown.size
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
        const val MAX_TITLE_CHARS = 64
    }
}
