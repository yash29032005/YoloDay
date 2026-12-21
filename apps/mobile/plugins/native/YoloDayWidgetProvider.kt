package com.yoloday.app

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews

/**
 * Home-screen widget: YoloDay title, open count and the top open tasks
 * (grouped by box). Tapping anywhere opens the app. Tasks are read from the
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
            val day = YoloDayTasks.loadDay(context)
            val tasks = day.tasks
            val open = YoloDayTasks.openCount(tasks)
            val views = RemoteViews(context.packageName, R.layout.yoloday_widget)

            views.setTextViewText(R.id.yoloday_widget_title, "YoloDay")
            views.setTextViewText(
                R.id.yoloday_widget_count,
                when {
                    tasks.isEmpty() -> "No tasks yet"
                    open == 0 -> "All done"
                    open == 1 -> "1 open"
                    else -> "$open open"
                },
            )
            views.setTextViewText(R.id.yoloday_widget_tasks, tasksText(day))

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
            val tasks = day.tasks
            val groups = YoloDayTasks.openByBox(tasks, day.boxHeadings)
            if (groups.isEmpty()) {
                return if (tasks.isEmpty()) {
                    "Open YoloDay to add your first task."
                } else {
                    "All done. Enjoy your day."
                }
            }
            val lines = ArrayList<String>()
            var shown = 0
            var omitted = 0
            for ((heading, boxTasks) in groups) {
                if (shown >= MAX_TASK_LINES) {
                    omitted += boxTasks.size
                    continue
                }
                lines.add(heading.uppercase())
                for (task in boxTasks) {
                    if (shown >= MAX_TASK_LINES) {
                        omitted++
                    } else {
                        lines.add("□  ${task.title}")
                        shown++
                    }
                }
            }
            if (omitted > 0) lines.add("+$omitted more")
            return lines.joinToString("\n")
        }
    }
}
