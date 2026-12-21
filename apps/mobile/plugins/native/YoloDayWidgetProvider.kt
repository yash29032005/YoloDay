package com.yoloday.app

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.text.SpannableString
import android.text.Spanned
import android.text.style.StrikethroughSpan
import android.view.View
import android.widget.RemoteViews

/**
 * Home-screen widget: YoloDay title, open count and today's tasks as one
 * flat list of rows, timed tasks first. Done tasks stay visible — filled
 * checkbox with a tick, dimmed struck-through title — instead of
 * disappearing. A light-yellow time chip (e.g. "6:00 PM") shows when
 * timed; tags show as coloured chips (tinted pill + dot + name) like
 * the app, never as
 * "#tag" text. Tapping anywhere opens the app. Tasks are read from the
 * SharedPreferences copy stored by YoloDayNative.updateWidget /
 * setWallpaper.
 *
 * Note: tasks cannot be ticked from the widget — a tick here could not be
 * written back into the app's own state, so the widget is display + tap.
 */
class YoloDayWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray,
    ) {
        for (appWidgetId in appWidgetIds) {
            appWidgetManager.updateAppWidget(appWidgetId, buildViews(context))
        }
    }

    companion object {
        private const val MAX_TASK_LINES = 6

        /** Refreshes every placed widget; safe to call when none are placed. */
        fun updateAll(context: Context) {
            val manager = AppWidgetManager.getInstance(context)
            val ids = manager.getAppWidgetIds(
                ComponentName(context, YoloDayWidgetProvider::class.java)
            )
            if (ids.isEmpty()) return
            val views = buildViews(context)
            for (id in ids) {
                manager.updateAppWidget(id, views)
            }
        }

        private fun buildViews(context: Context): RemoteViews {
            // The payload is shared with the screensaver; if the widget
            // toggle is off, show nothing even though tasks are stored.
            val config = YoloDayTasks.loadSyncConfig(context)
            val widgetOff = config != null && !config.widget
            val day = if (widgetOff) {
                YoloDayTasks.Day(emptyList(), null)
            } else {
                YoloDayTasks.loadDay(context)
            }
            val open = YoloDayTasks.openCount(day.tasks)
            val views = RemoteViews(context.packageName, R.layout.yoloday_widget)

            views.setTextViewText(R.id.yoloday_widget_title, "YoloDay")
            views.setTextViewText(
                R.id.yoloday_widget_count,
                when {
                    widgetOff -> "Widget is off"
                    // open counts today's open tasks only (openToday);
                    // other days / undated tasks never inflate it.
                    !YoloDayTasks.hasTasksToday(day) -> "No tasks yet"
                    open == 0 -> "All done"
                    open == 1 -> "1 open"
                    else -> "$open open"
                },
            )
            // Optional lock extras; gone (no space taken) when absent or
            // when the widget toggle is off (day is blanked above).
            val countdownLabel = day.countdownLabel?.trim().orEmpty()
            views.setTextViewText(R.id.yoloday_widget_countdown, countdownLabel)
            views.setViewVisibility(
                R.id.yoloday_widget_countdown,
                if (countdownLabel.isEmpty()) View.GONE else View.VISIBLE,
            )
            val pinnedNote = day.pinnedNote?.trim().orEmpty()
            views.setTextViewText(R.id.yoloday_widget_note, pinnedNote)
            views.setViewVisibility(
                R.id.yoloday_widget_note,
                if (pinnedNote.isEmpty()) View.GONE else View.VISIBLE,
            )

            // Today's tasks, done included; "+N more" counts hidden
            // items from this list and nothing else.
            val todays = if (widgetOff) emptyList() else YoloDayTasks.todayTasks(day.tasks)
            val message = when {
                widgetOff -> "Turn the widget on in YoloDay Settings."
                todays.isEmpty() -> "Open YoloDay to add your first task."
                else -> ""
            }
            views.setTextViewText(R.id.yoloday_widget_message, message)
            views.setViewVisibility(
                R.id.yoloday_widget_message,
                if (message.isEmpty()) View.GONE else View.VISIBLE,
            )
            views.removeAllViews(R.id.yoloday_widget_tasks)
            for (task in todays.take(MAX_TASK_LINES)) {
                views.addView(R.id.yoloday_widget_tasks, taskRow(context, task))
            }
            val omitted = todays.size - minOf(todays.size, MAX_TASK_LINES)
            views.setTextViewText(
                R.id.yoloday_widget_more,
                if (omitted > 0) "+$omitted more" else "",
            )
            views.setViewVisibility(
                R.id.yoloday_widget_more,
                if (omitted > 0) View.VISIBLE else View.GONE,
            )

            val launchIntent = context.packageManager
                .getLaunchIntentForPackage(context.packageName)
                ?.apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                }
            if (launchIntent != null) {
                val pendingIntent = PendingIntent.getActivity(
                    context,
                    0,
                    launchIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                )
                views.setOnClickPendingIntent(R.id.yoloday_widget_root, pendingIntent)
            }
            return views
        }

        /** One task row RemoteViews (see yoloday_widget_task_row.xml). */
        private fun taskRow(context: Context, task: YoloDayTasks.Task): RemoteViews {
            val row = RemoteViews(context.packageName, R.layout.yoloday_widget_task_row)
            row.setTextViewText(R.id.yoloday_row_check, if (task.done) "✓" else "")
            row.setInt(
                R.id.yoloday_row_check,
                "setBackgroundResource",
                if (task.done) R.drawable.yoloday_check_done
                else R.drawable.yoloday_check_open,
            )
            if (task.done) {
                val struck = SpannableString(task.title).apply {
                    setSpan(
                        StrikethroughSpan(), 0, length,
                        Spanned.SPAN_EXCLUSIVE_EXCLUSIVE,
                    )
                }
                row.setTextViewText(R.id.yoloday_row_title, struck)
                row.setTextColor(R.id.yoloday_row_title, Color.parseColor("#8A8A8A"))
            } else {
                row.setTextViewText(R.id.yoloday_row_title, task.title)
                row.setTextColor(R.id.yoloday_row_title, Color.WHITE)
            }
            val timeLabel = YoloDayTasks.formatTimeLabel(task.time)
            row.setTextViewText(R.id.yoloday_row_time, timeLabel ?: "")
            row.setViewVisibility(
                R.id.yoloday_row_time,
                if (timeLabel == null) View.GONE else View.VISIBLE,
            )
            row.setTextColor(
                R.id.yoloday_row_time,
                if (task.done) Color.parseColor("#B8B8B8")
                else Color.parseColor("#F7D774"),
            )
            val chipIds = listOf(
                Triple(
                    R.id.yoloday_row_chip1,
                    R.id.yoloday_row_chip1_dot,
                    R.id.yoloday_row_chip1_text,
                ),
                Triple(
                    R.id.yoloday_row_chip2,
                    R.id.yoloday_row_chip2_dot,
                    R.id.yoloday_row_chip2_text,
                ),
            )
            for ((index, ids) in chipIds.withIndex()) {
                val tag = task.tags.getOrNull(index)
                if (tag == null) {
                    row.setViewVisibility(ids.first, View.GONE)
                    continue
                }
                row.setViewVisibility(ids.first, View.VISIBLE)
                row.setInt(
                    ids.first, "setBackgroundResource", chipDrawable(tag.color),
                )
                row.setInt(ids.second, "setBackgroundResource", dotDrawable(tag.color))
                row.setTextViewText(ids.third, tag.name)
                row.setTextColor(
                    ids.third,
                    if (task.done) Color.parseColor("#B8B8B8") else Color.WHITE,
                )
            }
            val extraTags = task.tags.size - chipIds.size
            row.setTextViewText(
                R.id.yoloday_row_more_tags,
                if (extraTags > 0) "+$extraTags" else "",
            )
            row.setViewVisibility(
                R.id.yoloday_row_more_tags,
                if (extraTags > 0) View.VISIBLE else View.GONE,
            )
            return row
        }

        private fun chipDrawable(colorKey: String): Int = when (colorKey) {
            "yellow" -> R.drawable.yoloday_chip_yellow
            "green" -> R.drawable.yoloday_chip_green
            "blue" -> R.drawable.yoloday_chip_blue
            "purple" -> R.drawable.yoloday_chip_purple
            "pink" -> R.drawable.yoloday_chip_pink
            "orange" -> R.drawable.yoloday_chip_orange
            "red" -> R.drawable.yoloday_chip_red
            "teal" -> R.drawable.yoloday_chip_teal
            else -> R.drawable.yoloday_chip_gray
        }

        private fun dotDrawable(colorKey: String): Int = when (colorKey) {
            "yellow" -> R.drawable.yoloday_dot_yellow
            "green" -> R.drawable.yoloday_dot_green
            "blue" -> R.drawable.yoloday_dot_blue
            "purple" -> R.drawable.yoloday_dot_purple
            "pink" -> R.drawable.yoloday_dot_pink
            "orange" -> R.drawable.yoloday_dot_orange
            "red" -> R.drawable.yoloday_dot_red
            "teal" -> R.drawable.yoloday_dot_teal
            else -> R.drawable.yoloday_dot_gray
        }
    }
}
