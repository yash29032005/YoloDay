package com.yoloday.app

import android.app.WallpaperManager
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.content.ActivityNotFoundException
import android.os.Build
import android.provider.Settings
import android.text.TextPaint
import android.text.TextUtils
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

/**
 * JS contract (NativeModules.YoloDayNative):
 *
 *   setWallpaper(tasksJson: string, target: 'lock' | 'home' | 'both')
 *     -> Promise<{ target, width, height, openCount }>
 *   updateWidget(tasksJson: string)
 *     -> Promise<{ openCount, widgetCount }>
 *   syncTasks(tasksJson: string)          // alias of updateWidget
 *     -> Promise<{ openCount, widgetCount }>
 *   getCapabilities()
 *     -> Promise<{ platform, sdkInt, wallpaper, lockWallpaper, widget, dream }>
 *   isAvailable() -> Promise<boolean>
 *   openScreensaverSettings() -> Promise<boolean>
 *     // Android has no API to enable a screensaver for the user; this opens
 *     // Settings > Screen saver so they can pick YoloDay themselves.
 *   requestPinWidget() -> Promise<boolean>
 *     // Asks the launcher to pin the widget (API 26+); false if unsupported.
 *
 * tasksJson is a JSON string, as built by src/native.ts:
 *   { dateLabel: string, boxes: [{ name: string, tasks: string[] }] }
 * with the four boxes in Now/Important/Later/Someday order, open tasks only.
 * A plain array of { id, title, box, done } task objects is also accepted.
 * Every call also stores the tasks so the widget and screensaver stay in sync.
 */
class YoloDayNativeModule(
    private val reactContext: ReactApplicationContext,
) : ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = "YoloDayNative"

    @ReactMethod
    fun isAvailable(promise: Promise) {
        promise.resolve(true)
    }

    @ReactMethod
    fun getCapabilities(promise: Promise) {
        try {
            val wallpaperManager = WallpaperManager.getInstance(reactContext)
            val result = Arguments.createMap().apply {
                putString("platform", "android")
                putInt("sdkInt", Build.VERSION.SDK_INT)
                putBoolean("wallpaper", wallpaperManager.isWallpaperSupported)
                // FLAG_LOCK exists from API 24; Expo SDK 58 minSdk is >= 24.
                putBoolean("lockWallpaper", Build.VERSION.SDK_INT >= Build.VERSION_CODES.N)
                putBoolean("widget", true)
                putBoolean("dream", true)
            }
            promise.resolve(result)
        } catch (e: Exception) {
            promise.reject("E_CAPABILITIES_FAILED", "Could not read YoloDay capabilities: ${e.message}", e)
        }
    }

    @ReactMethod
    fun setWallpaper(tasksJson: String, target: String, promise: Promise) {
        val normalizedTarget = target.trim().lowercase()
        if (normalizedTarget !in listOf("lock", "home", "both")) {
            promise.reject(
                "E_INVALID_TARGET",
                "setWallpaper target must be 'lock', 'home' or 'both', got '$target'",
            )
            return
        }

        val day = try {
            YoloDayTasks.parseDay(tasksJson)
        } catch (e: IllegalArgumentException) {
            promise.reject("E_INVALID_TASKS_JSON", e.message, e)
            return
        }
        val tasks = day.tasks

        try {
            // Keep widget + screensaver in step with what the wallpaper shows.
            YoloDayTasks.store(reactContext, tasksJson)

            val wallpaperManager = WallpaperManager.getInstance(reactContext)
            if (!wallpaperManager.isWallpaperSupported) {
                promise.reject(
                    "E_WALLPAPER_NOT_SUPPORTED",
                    "This device does not support setting wallpaper",
                )
                return
            }

            val metrics = reactContext.resources.displayMetrics
            val width = if (metrics.widthPixels > 0) metrics.widthPixels else 1080
            val height = if (metrics.heightPixels > 0) metrics.heightPixels else 2400
            val bitmap = renderWallpaper(day, width, height)
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    val flags = when (normalizedTarget) {
                        "lock" -> WallpaperManager.FLAG_LOCK
                        "home" -> WallpaperManager.FLAG_SYSTEM
                        else -> WallpaperManager.FLAG_LOCK or WallpaperManager.FLAG_SYSTEM
                    }
                    wallpaperManager.setBitmap(bitmap, null, true, flags)
                } else {
                    // Pre-API 24 there is no separate lock wallpaper; set the
                    // system wallpaper regardless of the requested target.
                    @Suppress("DEPRECATION")
                    wallpaperManager.setBitmap(bitmap)
                }
            } finally {
                bitmap.recycle()
            }

            promise.resolve(
                Arguments.createMap().apply {
                    putString("target", normalizedTarget)
                    putInt("width", width)
                    putInt("height", height)
                    putInt("openCount", YoloDayTasks.openCount(tasks))
                }
            )
        } catch (e: SecurityException) {
            promise.reject(
                "E_WALLPAPER_NOT_ALLOWED",
                "Android refused the wallpaper change (it may be locked by device policy): ${e.message}",
                e,
            )
        } catch (e: Exception) {
            promise.reject("E_SET_WALLPAPER_FAILED", "Could not set wallpaper: ${e.message}", e)
        }
    }

    @ReactMethod
    fun updateWidget(tasksJson: String, promise: Promise) {
        syncTasksInternal(tasksJson, promise)
    }

    /** Alias: stores tasks for widget + screensaver and refreshes the widget. */
    @ReactMethod
    fun syncTasks(tasksJson: String, promise: Promise) {
        syncTasksInternal(tasksJson, promise)
    }

    @ReactMethod
    fun openScreensaverSettings(promise: Promise) {
        // Android does not let an app enable its own screensaver; the user
        // picks YoloDay in Settings > Display > Screen saver. Try the exact
        // dream settings first, then progressively more general screens:
        // some OEM builds lack the dream activity or refuse to open it.
        val actions = listOf(
            Settings.ACTION_DREAM_SETTINGS,
            Settings.ACTION_DISPLAY_SETTINGS,
            Settings.ACTION_SETTINGS,
        )
        var lastError: Exception? = null
        for (action in actions) {
            try {
                val intent = Intent(action).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
                reactContext.startActivity(intent)
                promise.resolve(true)
                return
            } catch (e: ActivityNotFoundException) {
                lastError = e
                // Try the next, more general settings screen.
            } catch (e: SecurityException) {
                lastError = e
                // OEM policy refused this screen; a broader one may open.
            } catch (e: Exception) {
                lastError = e
            }
        }
        promise.reject(
            "E_OPEN_SETTINGS_FAILED",
            "Could not open screensaver settings: ${lastError?.message ?: "no settings screen found"}",
            lastError,
        )
    }

    @ReactMethod
    fun requestPinWidget(promise: Promise) {
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                promise.resolve(false)
                return
            }
            val appWidgetManager = AppWidgetManager.getInstance(reactContext)
            if (!appWidgetManager.isRequestPinAppWidgetSupported) {
                promise.resolve(false)
                return
            }
            val provider = ComponentName(reactContext, YoloDayWidgetProvider::class.java)
            promise.resolve(appWidgetManager.requestPinAppWidget(provider, null, null))
        } catch (e: Exception) {
            promise.reject("E_PIN_WIDGET_FAILED", "Could not request widget pin: ${e.message}", e)
        }
    }

    private fun syncTasksInternal(tasksJson: String, promise: Promise) {
        val tasks = try {
            YoloDayTasks.parse(tasksJson)
        } catch (e: IllegalArgumentException) {
            promise.reject("E_INVALID_TASKS_JSON", e.message, e)
            return
        }
        try {
            YoloDayTasks.store(reactContext, tasksJson)

            val appWidgetManager = AppWidgetManager.getInstance(reactContext)
            val widgetIds = appWidgetManager.getAppWidgetIds(
                ComponentName(reactContext, YoloDayWidgetProvider::class.java)
            )
            if (widgetIds.isNotEmpty()) {
                val intent = Intent(reactContext, YoloDayWidgetProvider::class.java).apply {
                    action = AppWidgetManager.ACTION_APPWIDGET_UPDATE
                    putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, widgetIds)
                }
                reactContext.sendBroadcast(intent)
                // Also update directly so the widget refreshes even if the
                // broadcast is delayed by battery restrictions.
                YoloDayWidgetProvider.updateAll(reactContext)
            }

            promise.resolve(
                Arguments.createMap().apply {
                    putInt("openCount", YoloDayTasks.openCount(tasks))
                    putInt("widgetCount", widgetIds.size)
                }
            )
        } catch (e: Exception) {
            promise.reject("E_UPDATE_WIDGET_FAILED", "Could not update widget: ${e.message}", e)
        }
    }

    // ---------------------------------------------------------------------
    // Wallpaper rendering: black background, top ~35% left empty for the
    // lock-screen clock, then date + open tasks grouped by box.
    // ---------------------------------------------------------------------

    private fun renderWallpaper(day: YoloDayTasks.Day, width: Int, height: Int): Bitmap {
        val tasks = day.tasks
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val w = width.toFloat()
        val h = height.toFloat()

        canvas.drawColor(Color.parseColor("#0A0A0A"))

        val margin = w * 0.09f
        val contentWidth = w - margin * 2
        val density = reactContext.resources.displayMetrics.density.coerceAtLeast(1f)

        val eyebrowPaint = textPaint(13f * density, Color.parseColor("#F7D774"), bold = true)
        val datePaint = textPaint(30f * density, Color.WHITE, bold = true)
        val headingPaint = textPaint(14f * density, Color.parseColor("#F7D774"), bold = true)
        val taskPaint = textPaint(19f * density, Color.WHITE, bold = false)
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

        val footerBaseline = h - h * 0.045f
        val contentBottom = footerBaseline - 34f * density

        val groups = YoloDayTasks.openByBox(tasks, day.boxHeadings)
        if (groups.isEmpty()) {
            y += lineHeight(taskPaint)
            val message = if (tasks.isEmpty()) "Nothing here yet." else "All done. Enjoy your day."
            canvas.drawText(message, margin, y, taskPaint)
        } else {
            val headingStep = lineHeight(headingPaint) + 8f * density
            val taskStep = lineHeight(taskPaint) + 10f * density
            val overflowStep = lineHeight(mutedPaint) + 10f * density
            val checkboxSize = 17f * density
            val taskTextX = margin + checkboxSize + 14f * density
            val taskTextWidth = contentWidth - (taskTextX - margin)

            var omitted = 0
            for ((heading, boxTasks) in groups) {
                // Only draw a heading if at least one of its tasks fits below it
                // (reserving room for the "+N more" line).
                if (y + headingStep + taskStep + overflowStep > contentBottom) {
                    omitted += boxTasks.size
                    continue
                }
                y += headingStep
                canvas.drawText(heading.uppercase(), margin, y, headingPaint)
                for (task in boxTasks) {
                    if (y + taskStep + overflowStep > contentBottom) {
                        omitted++
                        continue
                    }
                    y += taskStep
                    val boxTop = y - checkboxSize + 3f * density
                    canvas.drawRoundRect(
                        RectF(margin, boxTop, margin + checkboxSize, boxTop + checkboxSize),
                        4f * density, 4f * density, checkboxPaint,
                    )
                    canvas.drawText(
                        ellipsize(task.title, taskPaint, taskTextWidth),
                        taskTextX, y, taskPaint,
                    )
                }
                y += 14f * density
            }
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
