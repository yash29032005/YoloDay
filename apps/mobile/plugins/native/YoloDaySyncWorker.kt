package com.yoloday.app

import android.content.Context
import android.util.Log
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.TimeUnit

/**
 * Background task pull for wallpaper / widget / screensaver.
 *
 * JS SSE + polling only run while the React Native process is alive; once
 * Android suspends or kills it, a tick on the laptop never reached the
 * lock screen. This worker closes that gap with WorkManager: it pulls
 * GET /api/tasks with the credentials JS stored in native prefs, and on
 * change rewrites the SharedPreferences payload (widget + DreamService
 * read it), refreshes the widget, and regenerates the lock wallpaper.
 * It also pulls GET /api/notes + GET /api/countdowns for the lock extras
 * (nearest countdown label, pinned note) and GET /api/tags for tag chip
 * colours; those fetches are non-fatal — tasks still update, and a
 * failed extras fetch keeps the stored lines/colours.
 *
 * Honest limits (Play-policy safe, no foreground service):
 *  - Periodic work has a 15-minute floor and is further batched by Doze /
 *    app standby, so background latency is minutes, not seconds.
 *  - True instant updates while killed need FCM push; that is the next
 *    step (server sends a data message on PUT /api/tasks, app enqueues
 *    this same one-time worker). Not implemented yet.
 */
class YoloDaySyncWorker(
    appContext: Context,
    params: WorkerParameters,
) : Worker(appContext, params) {

    override fun doWork(): Result {
        val context = applicationContext
        val config = YoloDayTasks.loadSyncConfig(context)
        if (config == null || config.token.isBlank()) {
            // Logged out / never configured: nothing to do, do not retry.
            return Result.success()
        }
        if (!config.wallpaper && !config.widget && !config.screensaver) {
            return Result.success()
        }

        val response = try {
            fetch(config, "/api/tasks")
        } catch (e: Exception) {
            Log.w(TAG, "Background sync fetch failed, will retry: ${e.message}")
            return Result.retry()
        }

        when {
            response.status == 401 || response.status == 403 -> {
                // Token rejected: stop hammering with dead credentials.
                // clearSyncConfig also drops the stored tasks; JS rewrites
                // the config on next app start/foreground while signed in.
                Log.w(TAG, "Background sync unauthorized (${response.status}); clearing config")
                YoloDayTasks.clearSyncConfig(context)
                YoloDaySyncScheduler.cancel(context)
                // Stored tasks are gone; make the widget/screensaver show
                // it now, and blank our wallpaper if auto-update was on.
                try {
                    YoloDayWidgetProvider.updateAll(context)
                } catch (e: Exception) {
                    Log.w(TAG, "Widget refresh failed: ${e.message}")
                }
                if (config.wallpaper) {
                    try {
                        YoloDayWallpaper.apply(
                            context,
                            YoloDayTasks.Day(emptyList(), null),
                            "lock",
                        )
                    } catch (e: Exception) {
                        Log.w(TAG, "Wallpaper blank failed: ${e.message}")
                    }
                }
                return Result.success()
            }
            response.status !in 200..299 -> {
                Log.w(TAG, "Background sync HTTP ${response.status}, will retry")
                return Result.retry()
            }
        }

        val body = response.body ?: return Result.retry()
        val day = try {
            // Server shape {"tasks":[...],"updatedAt":"ISO"} is one of the
            // payloads YoloDayTasks.parseDay already accepts.
            YoloDayTasks.parseDay(body)
        } catch (e: Exception) {
            Log.w(TAG, "Background sync bad payload: ${e.message}")
            return Result.success()
        }
        val stampMs = parseStampMs(body)
        val previousStampMs = YoloDayTasks.remoteUpdatedAt(context)

        // Lock extras, non-fatal: a failed notes/countdowns fetch keeps
        // the lines already stored instead of blanking them for a cycle;
        // a successful fetch with nothing to show clears them for real.
        val storedDay = YoloDayTasks.loadDay(context)
        val countdownExtra = fetchExtra(config, "/api/countdowns") { body ->
            YoloDayTasks.countdownLabelFromJson(body, config.lang)
        }
        val countdownLabel =
            if (countdownExtra.fetched) countdownExtra.value else storedDay.countdownLabel
        val pinnedExtra = fetchExtra(config, "/api/notes") { body ->
            YoloDayTasks.pinnedNoteFromJson(body)
        }
        val pinnedNote =
            if (pinnedExtra.fetched) pinnedExtra.value else storedDay.pinnedNote

        // Tag chip colours from the registry; a failed fetch keeps the
        // colours already stored in the payload instead of reverting
        // custom colours to defaults for a cycle.
        val storedTagColors = HashMap<String, String>()
        for (task in storedDay.tasks) {
            for (tag in task.tags) {
                storedTagColors.putIfAbsent(tag.name.lowercase(), tag.color)
            }
        }
        val tagsExtra = fetchExtra(config, "/api/tags") { body ->
            YoloDayTasks.tagColorKeysFromJson(body)
        }
        val tagColorKeys =
            if (tagsExtra.fetched) tagsExtra.value ?: emptyMap() else storedTagColors

        // Rebuild the exact payload JS would write (today's tasks, done
        // included, as {title, done, time, tags:[{name,color}]}, incl.
        // today's date label, so midnight rollover re-renders even with
        // no task change). Server tasks dated other days — or undated/malformed
        // ones — are excluded by buildPayloadJson/todayTasks, never
        // promoted to today.
        val payload = YoloDayTasks.buildPayloadJson(
            day.tasks,
            config,
            YoloDayTasks.dateLabel(config.lang),
            countdownLabel,
            pinnedNote,
            tagColorKeys,
        )
        val unchanged = payload == YoloDayTasks.storedJson(context) &&
            stampMs <= previousStampMs
        if (unchanged) {
            return Result.success()
        }

        YoloDayTasks.store(context, payload)
        YoloDayTasks.storeRemoteUpdatedAt(context, stampMs)

        // DreamService reads prefs directly (listener + 15s re-read); the
        // widget needs an explicit RemoteViews refresh. Always refresh:
        // with the widget toggle off the widget blanks itself from the
        // config, which only happens when it re-renders.
        try {
            YoloDayWidgetProvider.updateAll(context)
        } catch (e: Exception) {
            Log.w(TAG, "Widget refresh failed: ${e.message}")
        }
        if (config.wallpaper) {
            try {
                YoloDayWallpaper.apply(
                    context,
                    YoloDayTasks.parseDay(payload),
                    "lock",
                )
            } catch (e: Exception) {
                // OEM/policy refusal: tasks are stored, so widget and
                // screensaver are current; retrying would not fix policy.
                Log.w(TAG, "Background wallpaper update failed: ${e.message}")
            }
        }
        Log.i(
            TAG,
            "Background sync applied (stamp=$stampMs, " +
                "openToday=${YoloDayTasks.openCount(day.tasks)})",
        )
        return Result.success()
    }

    private data class FetchResult(val status: Int, val body: String?)

    /** [fetched] false = request failed; [value] null = fetched, nothing to show. */
    private data class ExtraResult<T>(val fetched: Boolean, val value: T?)

    /**
     * Best-effort extras fetch: any failure (network, non-2xx, bad body)
     * is logged and reported as not-fetched so the caller keeps the
     * stored line; it never fails the task sync.
     */
    private fun <T> fetchExtra(
        config: YoloDayTasks.SyncConfig,
        path: String,
        parse: (String?) -> T?,
    ): ExtraResult<T> {
        return try {
            val result = fetch(config, path)
            if (result.status in 200..299) {
                ExtraResult(fetched = true, value = parse(result.body))
            } else {
                Log.w(TAG, "Background sync $path HTTP ${result.status}; keeping stored line")
                ExtraResult(fetched = false, value = null)
            }
        } catch (e: Exception) {
            Log.w(TAG, "Background sync $path failed; keeping stored line: ${e.message}")
            ExtraResult(fetched = false, value = null)
        }
    }

    private fun fetch(config: YoloDayTasks.SyncConfig, path: String): FetchResult {
        val url = URL("${config.apiUrl}$path")
        val connection = (url.openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 15_000
            readTimeout = 15_000
            setRequestProperty("Authorization", "Bearer ${config.token}")
            setRequestProperty("Accept", "application/json")
            config.deviceId?.let { setRequestProperty("X-Device-Id", it) }
        }
        try {
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val body = stream?.use { input ->
                BufferedReader(InputStreamReader(input, Charsets.UTF_8)).readText()
            }
            return FetchResult(status, body)
        } finally {
            connection.disconnect()
        }
    }

    private fun parseStampMs(body: String): Long {
        val raw = try {
            JSONObject(body).opt("updatedAt")
        } catch (e: Exception) {
            null
        }
        return YoloDayTasks.parseStampMs(raw)
    }

    private companion object {
        const val TAG = "YoloDaySyncWorker"
    }
}

/**
 * WorkManager scheduling for [YoloDaySyncWorker]. Unique work names keep
 * exactly one periodic pull and at most one queued one-time pull.
 */
object YoloDaySyncScheduler {

    private const val PERIODIC_WORK = "yoloday-background-sync"
    private const val ONE_TIME_WORK = "yoloday-background-sync-once"

    private fun constraints(): Constraints =
        Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build()

    /**
     * 15 minutes is WorkManager's minimum period. KEEP policy: JS rewrites
     * the config on toggle/language changes, and re-arming must not reset
     * the period (the worker reads fresh config on every run anyway).
     */
    fun schedulePeriodic(context: Context) {
        val request = PeriodicWorkRequestBuilder<YoloDaySyncWorker>(
            15, TimeUnit.MINUTES,
            5, TimeUnit.MINUTES,
        )
            .setConstraints(constraints())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 1, TimeUnit.MINUTES)
            .build()
        WorkManager.getInstance(context).enqueueUniquePeriodicWork(
            PERIODIC_WORK,
            ExistingPeriodicWorkPolicy.KEEP,
            request,
        )
    }

    /**
     * Regular (non-expedited) one-time pull: runs as soon as constraints
     * allow without a foreground service. Expedited work pre-Android-12
     * needs a foreground service + notification, which we avoid.
     * APPEND_OR_REPLACE, not KEEP: a pull requested after a config/token
     * change must not be dropped just because an older pull is queued or
     * running with the previous config — the new one runs right after it.
     */
    fun enqueueOneTime(context: Context) {
        val request = OneTimeWorkRequestBuilder<YoloDaySyncWorker>()
            .setConstraints(constraints())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 1, TimeUnit.MINUTES)
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork(
            ONE_TIME_WORK,
            ExistingWorkPolicy.APPEND_OR_REPLACE,
            request,
        )
    }

    fun cancel(context: Context) {
        val workManager = WorkManager.getInstance(context)
        workManager.cancelUniqueWork(PERIODIC_WORK)
        workManager.cancelUniqueWork(ONE_TIME_WORK)
    }
}
