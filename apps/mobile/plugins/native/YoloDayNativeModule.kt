package com.yoloday.app

import android.app.WallpaperManager
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Intent
import android.content.ActivityNotFoundException
import android.os.Build
import android.provider.Settings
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
 *   setSyncConfig(configJson: string) -> Promise<{ scheduled }>
 *   clearSyncConfig() -> Promise<boolean>
 *   requestBackgroundSync() -> Promise<boolean>
 *   requestPinWidget() -> Promise<boolean>
 *     // Asks the launcher to pin the widget (API 26+); false if unsupported.
 *
 * tasksJson is a JSON string, as built by src/native.ts:
 *   { dateLabel: string, date: 'YYYY-MM-DD',
 *     tasks: [{ title: string, done: boolean,
 *               tags: [{ name: string, color: string }] }],
 *     countdownLabel?: string, pinnedNote?: string }
 * with today's tasks (done included, ticked and dimmed on the surfaces),
 * one flat list (no box headings), plus the
 * optional countdown/pinned-note lock lines when present. Bare title
 * strings are still accepted. A plain array of
 * { id, title, done, date, tags, createdAt } task objects is also
 * accepted; undated tasks never count as today, and a legacy boxes
 * payload only renders when stamped with today's date (see
 * YoloDayTasks.parseDay).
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
            val applied = YoloDayWallpaper.apply(reactContext, day, normalizedTarget)
            promise.resolve(
                Arguments.createMap().apply {
                    putString("target", applied.target)
                    putInt("width", applied.width)
                    putInt("height", applied.height)
                    putInt("openCount", YoloDayTasks.openCount(tasks))
                }
            )
        } catch (e: IllegalStateException) {
            promise.reject("E_WALLPAPER_NOT_SUPPORTED", e.message, e)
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


    /**
     * Stores background-sync credentials/toggles in native prefs and
     * (re)arms WorkManager. JS calls this on login, entitlement grant,
     * every relevant toggle/language change, and every app start/
     * foreground while signed in (so a config the worker cleared after a
     * 401, or one lost to a reinstall, self-heals; an identical rewrite
     * only re-arms periodic work, no redundant pull), so the worker can
     * pull tasks and refresh wallpaper/widget/screensaver while the JS
     * process is suspended or killed. configJson:
     *   { token, apiUrl, deviceId, wallpaper, widget, screensaver, lang }
     */
    @ReactMethod
    fun setSyncConfig(configJson: String, promise: Promise) {
        try {
            val (config, changed) = YoloDayTasks.storeSyncConfig(reactContext, configJson)
            if (config == null || config.token.isBlank()) {
                YoloDaySyncScheduler.cancel(reactContext)
                promise.resolve(Arguments.createMap().apply { putBoolean("scheduled", false) })
                return
            }
            YoloDaySyncScheduler.schedulePeriodic(reactContext)
            // One immediate pull so enabling a toggle / logging in does not
            // wait for the first periodic window. Skipped for an identical
            // rewrite (app start/foreground re-arm).
            if (changed) YoloDaySyncScheduler.enqueueOneTime(reactContext)
            promise.resolve(Arguments.createMap().apply { putBoolean("scheduled", true) })
        } catch (e: Exception) {
            promise.reject("E_SYNC_CONFIG_FAILED", "Could not store sync config: ${e.message}", e)
        }
    }

    /**
     * Logout: drop credentials + stored tasks, cancel background work, and
     * blank the widget/screensaver payload. If wallpaper auto-update was
     * on, the lock wallpaper is ours and still shows the previous
     * account's tasks, so it is re-rendered empty; a wallpaper the user
     * set themselves (auto-update off) is left alone.
     */
    @ReactMethod
    fun clearSyncConfig(promise: Promise) {
        try {
            val previous = YoloDayTasks.clearSyncConfig(reactContext)
            YoloDaySyncScheduler.cancel(reactContext)
            try {
                YoloDayWidgetProvider.updateAll(reactContext)
            } catch (e: Exception) {
                // Widget refresh is best-effort; prefs are already cleared.
            }
            if (previous?.wallpaper == true) {
                try {
                    YoloDayWallpaper.apply(
                        reactContext,
                        YoloDayTasks.Day(emptyList(), null),
                        "lock",
                    )
                } catch (e: Exception) {
                    // Policy refusal: nothing more we can do from here.
                }
            }
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("E_SYNC_CONFIG_FAILED", "Could not clear sync config: ${e.message}", e)
        }
    }

    /** Enqueue a one-time background pull (JS calls this on backgrounding). */
    @ReactMethod
    fun requestBackgroundSync(promise: Promise) {
        try {
            val config = YoloDayTasks.loadSyncConfig(reactContext)
            if (config == null || config.token.isBlank()) {
                promise.resolve(false)
                return
            }
            YoloDaySyncScheduler.enqueueOneTime(reactContext)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("E_SYNC_REQUEST_FAILED", "Could not request sync: ${e.message}", e)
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
}
