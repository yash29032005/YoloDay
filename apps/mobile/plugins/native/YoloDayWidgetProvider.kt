package com.yoloday.app

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.view.View
import android.widget.RemoteViews

/**
 * Home-screen widget: YoloDay title, open count and today's top open
 * tasks as one flat list. Tapping anywhere opens the app. Tasks are read from the
 * SharedPreferences copy stored by YoloDayNative.updateWidget / setWallpaper.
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
        // Keeps one task (plus its inline tags) to about one widget
        // line, so wrapping cannot push the "+N more" line out of the
        // TextView's maxLines.
        private const val MAX_TITLE_CHARS = 42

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
            val day = if (config != null && !config.widget) {
                YoloDayTasks.Day(emptyList(), null)
            } else {
                YoloDayTasks.loadDay(context)
            }
            val tasks = day.tasks
            val open = YoloDayTasks.openCount(tasks)
            val views = RemoteViews(context.packageName, R.layout.yoloday_widget)

            views.setTextViewText(R.id.yoloday_widget_title, "YoloDay")
            views.setTextViewText(
                R.id.yoloday_widget_count,
                when {
                    config != null && !config.widget -> "Widget is off"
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
            views.setTextViewText(
                R.id.yoloday_widget_tasks,
                if (config != null && !config.widget) {
                    "Turn the widget on in YoloDay Settings."
                } else {
                    tasksText(day)
                },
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

        private fun tasksText(day: YoloDayTasks.Day): String {
            // Today's open tasks only; "+N more" counts hidden items
            // from this list and nothing else.
            val open = YoloDayTasks.openToday(day.tasks)
            if (open.isEmpty()) {
                return if (!YoloDayTasks.hasTasksToday(day)) {
                    "Open YoloDay to add your first task."
                } else {
                    "All done. Enjoy your day."
                }
            }
            val shown = open.take(MAX_TASK_LINES)
            val lines = ArrayList<String>()
            for (task in shown) {
                // RemoteViews is one TextView, so tags ride inline as
                // "#work" after the (truncated) title.
                lines.add(
                    "□  " + YoloDayTasks.titleWithTags(
                        task, maxTags = 2, maxTitleChars = MAX_TITLE_CHARS,
                    )
                )
            }
            val omitted = open.size - shown.size
            if (omitted > 0) lines.add("+$omitted more")
            return lines.joinToString("\n")
        }
    }
}
