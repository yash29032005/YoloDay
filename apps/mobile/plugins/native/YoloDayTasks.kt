package com.yoloday.app

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.temporal.ChronoUnit
import java.util.Date
import java.util.Locale

/**
 * Shared task parsing / storage for the wallpaper renderer, the home-screen
 * widget and the screensaver (DreamService).
 *
 * Task model (shared with JS/backend): {id, title, done, date:'YYYY-MM-DD',
 * tags:[...], createdAt, source?, externalId?}. The lock surfaces show one
 * flat list — today's open tasks, oldest first — with no box/tag headings.
 *
 * Payloads accepted:
 *   Primary (src/native.ts):
 *     {"dateLabel":"Monday, 21 December","date":"2026-12-21",
 *      "tasks":["Review PRs", ...],            // today's open titles only
 *      "countdownLabel":"Exam · 12 days left", // optional lock extras;
 *      "pinnedNote":"Call the bank"}           // absent = no extra lines
 *   Server shape (YoloDaySyncWorker pull):
 *     {"tasks":[{"id":"1","title":"Review PRs","done":false,
 *                "date":"2026-12-21","tags":["work"],"createdAt":...}, ...],
 *      "updatedAt": ...}
 *     or a bare array of the same objects. Legacy objects with a `box`
 *     (now/important/later/someday) and no `date` migrate to today.
 *   Legacy stored payload (older builds):
 *     {"dateLabel":..., "boxes":[{"name":"Now","tasks":[...]}, ...]}
 *     Flattened in box order; headings are dropped.
 * Extra fields are ignored. `title` may also be sent as `text`;
 * `done` may also be sent as `completed`.
 */
object YoloDayTasks {

    data class Task(
        val id: String,
        val title: String,
        val done: Boolean,
        /** 'YYYY-MM-DD', or null when a legacy task carried no date (= today). */
        val date: String?,
        /** Epoch ms; 0 when unknown. Sort key for the day list. */
        val createdAt: Long,
    )

    const val PREFS_NAME = "yoloday_native"
    const val KEY_TASKS_JSON = "tasks_json"
    private const val KEY_UPDATED_AT = "tasks_updated_at"
    private const val KEY_REMOTE_UPDATED_AT = "remote_updated_at_ms"
    private const val KEY_SYNC_CONFIG = "sync_config_json"

    /**
     * Parsed payload: tasks, the optional localized date label, and how
     * many of today's tasks are already done (the JS payload carries open
     * titles only, so this is what separates "all done" from "nothing").
     */
    data class Day(
        val tasks: List<Task>,
        val dateLabel: String?,
        val doneToday: Int = 0,
        /** Nearest upcoming/today countdown, e.g. "Exam · 12 days left". */
        val countdownLabel: String? = null,
        /** Pinned note title/body, one truncated line. */
        val pinnedNote: String? = null,
    )

    /** Parses [json]; throws IllegalArgumentException on malformed input. */
    fun parse(json: String?): List<Task> = parseDay(json).tasks

    /** Parses [json] keeping the dateLabel. */
    fun parseDay(json: String?): Day {
        if (json.isNullOrBlank()) return Day(emptyList(), null)
        val trimmed = json.trim()
        if (!trimmed.startsWith("[")) {
            val obj = try {
                JSONObject(trimmed)
            } catch (e: Exception) {
                throw IllegalArgumentException("tasksJson is not valid JSON: ${e.message}", e)
            }
            val dateLabel = obj.optString("dateLabel").trim().ifBlank { null }
            val countdownLabel = obj.optString("countdownLabel").trim().ifBlank { null }
            val pinnedNote = obj.optString("pinnedNote").trim().ifBlank { null }
            val boxes = obj.optJSONArray("boxes")
            if (boxes != null) {
                return Day(parseLegacyBoxes(boxes), dateLabel, 0, countdownLabel, pinnedNote)
            }
            val tasksArray = obj.optJSONArray("tasks")
                ?: throw IllegalArgumentException(
                    "tasksJson object must contain a \"tasks\" array"
                )
            // Primary payload stamps the day its titles belong to. A stale
            // stored payload (yesterday's, read after midnight before the
            // worker runs) reads as an empty today instead of posing as
            // today or as "all done".
            val payloadDate = obj.optString("date").trim().ifBlank { null }
            if (payloadDate != null && isDateKey(payloadDate) && payloadDate != todayKey()) {
                // Stale payload: tasks read as empty and the countdown's
                // day count would be wrong, but a pinned note does not
                // expire at midnight, so it survives until the next sync.
                return Day(emptyList(), dateLabel, 0, null, pinnedNote)
            }
            val tasks = parseTaskArray(tasksArray, payloadDate)
            val doneToday = if (obj.has("doneToday")) {
                obj.optInt("doneToday", 0).coerceAtLeast(0)
            } else {
                // Server shape: count today's done tasks directly.
                tasks.count { it.done && (it.date == null || it.date == todayKey()) }
            }
            return Day(tasks, dateLabel, doneToday, countdownLabel, pinnedNote)
        }
        val array = try {
            JSONArray(trimmed)
        } catch (e: Exception) {
            throw IllegalArgumentException("tasksJson is not valid JSON: ${e.message}", e)
        }
        return Day(parseTaskArray(array, null), null)
    }

    /** Legacy {"boxes":[{"name":...,"tasks":["...", ...]}, ...]} -> flat list. */
    private fun parseLegacyBoxes(boxes: JSONArray): List<Task> {
        val tasks = ArrayList<Task>()
        var order = 0L
        for (i in 0 until boxes.length()) {
            val box = boxes.optJSONObject(i) ?: continue
            val boxTasks = box.optJSONArray("tasks") ?: continue
            for (j in 0 until boxTasks.length()) {
                val title = when (val entry = boxTasks.opt(j)) {
                    is String -> entry.trim()
                    is JSONObject ->
                        entry.optString("title").ifBlank { entry.optString("text") }.trim()
                    else -> ""
                }
                if (title.isEmpty()) continue
                // The boxes payload contained open tasks only, undated.
                tasks.add(
                    Task(id = "legacy-$order", title = title, done = false,
                        date = null, createdAt = order)
                )
                order += 1
            }
        }
        return tasks
    }

    private fun parseTaskArray(array: JSONArray, payloadDate: String?): List<Task> {
        val tasks = ArrayList<Task>(array.length())
        for (i in 0 until array.length()) {
            when (val entry = array.opt(i)) {
                is String -> {
                    // Primary payload: today's open titles, in display order.
                    val title = entry.trim()
                    if (title.isEmpty()) continue
                    tasks.add(
                        Task(id = "title-$i", title = title, done = false,
                            date = payloadDate, createdAt = i.toLong())
                    )
                }
                is JSONObject -> {
                    val title = entry.optString("title")
                        .ifBlank { entry.optString("text") }.trim()
                    if (title.isEmpty()) continue
                    val rawDate = entry.optString("date").trim()
                    tasks.add(
                        Task(
                            id = entry.optString("id").ifBlank { i.toString() },
                            title = title,
                            done = readBoolean(entry, "done")
                                ?: readBoolean(entry, "completed") ?: false,
                            // Legacy box tasks have no date: they belong to
                            // today (same migration as JS/backend).
                            date = if (isDateKey(rawDate)) rawDate else null,
                            createdAt = parseStampMs(entry.opt("createdAt")),
                        )
                    )
                }
                else -> continue
            }
        }
        return tasks
    }

    private fun isDateKey(value: String): Boolean =
        Regex("""\d{4}-\d{2}-\d{2}""").matches(value)

    /** Epoch ms from a number or ISO-8601 string; 0 when absent/unparseable. */
    fun parseStampMs(raw: Any?): Long = when (raw) {
        is Number -> raw.toLong()
        is String -> {
            val value = raw.trim()
            value.toLongOrNull() ?: try {
                Instant.parse(value).toEpochMilli()
            } catch (e: Exception) {
                try {
                    OffsetDateTime.parse(value).toInstant().toEpochMilli()
                } catch (e2: Exception) {
                    0L
                }
            }
        }
        else -> 0L
    }

    private fun readBoolean(item: JSONObject, key: String): Boolean? {
        if (!item.has(key) || item.isNull(key)) return null
        return when (val value = item.opt(key)) {
            is Boolean -> value
            is Number -> value.toInt() != 0
            is String -> value.equals("true", ignoreCase = true) || value == "1"
            else -> null
        }
    }

    /** Persists the raw JSON so the widget and screensaver can read it later. */
    fun store(context: Context, json: String) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_TASKS_JSON, json)
            .putLong(KEY_UPDATED_AT, System.currentTimeMillis())
            .apply()
    }

    /** Tasks last stored by the app; empty if the app has never synced. */
    fun load(context: Context): List<Task> = loadDay(context).tasks

    /** Full payload last stored by the app. */
    fun loadDay(context: Context): Day {
        val json = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_TASKS_JSON, null)
        return try {
            parseDay(json)
        } catch (e: Exception) {
            Day(emptyList(), null)
        }
    }

    /** Local 'YYYY-MM-DD' for today (the user's day, never UTC). */
    fun todayKey(date: Date = Date()): String =
        SimpleDateFormat("yyyy-MM-dd", Locale.US).format(date)

    /**
     * Today's open tasks, oldest first — the one flat list every lock
     * surface renders. Undated legacy tasks count as today's; tasks dated
     * any other day (including a stale stored payload) are excluded.
     */
    fun openToday(tasks: List<Task>, today: String = todayKey()): List<Task> =
        tasks.filter { !it.done && (it.date == null || it.date == today) }
            .sortedWith(compareBy<Task> { it.createdAt }.thenBy { it.title.lowercase() })

    fun openCount(tasks: List<Task>): Int = openToday(tasks).size

    /** e.g. "Monday, 21 December" in the device locale. */
    fun todayLabel(date: Date = Date()): String =
        SimpleDateFormat("EEEE, d MMMM", Locale.getDefault()).format(date)

    // ---------------------------------------------------------------------
    // Background sync config (written by JS on login / toggle change / app
    // start, read by YoloDaySyncWorker when the JS process is suspended or
    // killed). The token lives in app-private SharedPreferences, same trust
    // level as the AsyncStorage copy JS already keeps; cleared on logout.
    // ---------------------------------------------------------------------

    data class SyncConfig(
        val token: String,
        val apiUrl: String,
        val deviceId: String?,
        val wallpaper: Boolean,
        val widget: Boolean,
        val screensaver: Boolean,
        val lang: String,
    )

    /**
     * Parses + persists [json]; returns the config (null when token/apiUrl
     * are absent) and whether the stored JSON actually changed. JS rewrites
     * the config on every app start/foreground so a worker-cleared or
     * reinstall-lost config self-heals; the changed flag lets the caller
     * skip enqueueing a redundant immediate pull for an identical rewrite.
     */
    fun storeSyncConfig(context: Context, json: String): Pair<SyncConfig?, Boolean> {
        val config = parseSyncConfig(json)
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        if (config == null) {
            val had = prefs.contains(KEY_SYNC_CONFIG)
            prefs.edit().remove(KEY_SYNC_CONFIG).apply()
            return null to had
        }
        val changed = prefs.getString(KEY_SYNC_CONFIG, null) != json
        if (changed) prefs.edit().putString(KEY_SYNC_CONFIG, json).apply()
        return config to changed
    }

    fun loadSyncConfig(context: Context): SyncConfig? {
        val json = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_SYNC_CONFIG, null) ?: return null
        return parseSyncConfig(json)
    }

    /**
     * Drops credentials, the remote stamp AND the stored task payload, so
     * logout / a rejected token never leaves the previous account's tasks
     * on the widget or screensaver. Returns the config that was cleared
     * (the caller blanks the wallpaper too if auto-update was on).
     */
    fun clearSyncConfig(context: Context): SyncConfig? {
        val previous = loadSyncConfig(context)
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .remove(KEY_SYNC_CONFIG)
            .remove(KEY_REMOTE_UPDATED_AT)
            .remove(KEY_TASKS_JSON)
            .remove(KEY_UPDATED_AT)
            .apply()
        return previous
    }

    private fun parseSyncConfig(json: String): SyncConfig? {
        val obj = try {
            JSONObject(json)
        } catch (e: Exception) {
            return null
        }
        val token = obj.optString("token").trim()
        val apiUrl = obj.optString("apiUrl").trim().trimEnd('/')
        if (token.isEmpty() || apiUrl.isEmpty()) return null
        // Legacy configs carried localized boxNames; ignored now.
        return SyncConfig(
            token = token,
            apiUrl = apiUrl,
            deviceId = obj.optString("deviceId").trim().ifBlank { null },
            wallpaper = obj.optBoolean("wallpaper", true),
            widget = obj.optBoolean("widget", true),
            screensaver = obj.optBoolean("screensaver", false),
            lang = obj.optString("lang").trim().ifBlank { "en" },
        )
    }

    /** Newest server collection stamp (epoch ms) the worker has applied. */
    fun remoteUpdatedAt(context: Context): Long =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getLong(KEY_REMOTE_UPDATED_AT, 0L)

    fun storeRemoteUpdatedAt(context: Context, stampMs: Long) {
        if (stampMs <= 0) return
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putLong(KEY_REMOTE_UPDATED_AT, stampMs)
            .apply()
    }

    /** Raw stored payload, for change detection in the worker. */
    fun storedJson(context: Context): String? =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_TASKS_JSON, null)

    /**
     * Builds the same payload JS sends (today's open titles, flat, dated)
     * from a server task list, so worker-written prefs are
     * indistinguishable from JS-written ones.
     */
    fun buildPayloadJson(
        tasks: List<Task>,
        config: SyncConfig,
        dateLabel: String,
        countdownLabel: String? = null,
        pinnedNote: String? = null,
    ): String {
        val titles = JSONArray()
        for (task in openToday(tasks)) {
            if (task.title.isNotBlank()) titles.put(task.title.trim())
        }
        val payload = JSONObject()
            .put("dateLabel", dateLabel)
            .put("date", todayKey())
            .put("doneToday", tasks.count {
                it.done && (it.date == null || it.date == todayKey())
            })
            .put("tasks", titles)
        // Only present when non-blank, matching the JS payload exactly.
        if (!countdownLabel.isNullOrBlank()) {
            payload.put("countdownLabel", countdownLabel.trim())
        }
        if (!pinnedNote.isNullOrBlank()) {
            payload.put("pinnedNote", pinnedNote.trim())
        }
        return payload.toString()
    }

    // ---------------------------------------------------------------------
    // Lock-surface extras from the server collections (worker pull):
    //   GET /api/countdowns -> {"countdowns":[{id,title,targetDate,...}]}
    //   GET /api/notes      -> {"notes":[{id,title,body,date,pinned,...}]}
    // Bare arrays are accepted too. Malformed input yields null, never a
    // throw: these lines are decoration next to the day list.
    // ---------------------------------------------------------------------

    /** Items of a {"<key>":[...]} object or a bare array; empty otherwise. */
    private fun collectionItems(json: String?, key: String): List<JSONObject> {
        if (json.isNullOrBlank()) return emptyList()
        val array = try {
            val trimmed = json.trim()
            if (trimmed.startsWith("[")) JSONArray(trimmed)
            else JSONObject(trimmed).optJSONArray(key) ?: return emptyList()
        } catch (e: Exception) {
            return emptyList()
        }
        val items = ArrayList<JSONObject>(array.length())
        for (i in 0 until array.length()) {
            array.optJSONObject(i)?.let { items.add(it) }
        }
        return items
    }

    /**
     * Nearest upcoming/today countdown as "Exam · 12 days left"
     * (Hindi when [lang] is "hi", matching the JS strings), or null when
     * every countdown is past / there are none.
     */
    fun countdownLabelFromJson(json: String?, lang: String): String? {
        val today = try {
            LocalDate.parse(todayKey())
        } catch (e: Exception) {
            return null
        }
        var bestTitle: String? = null
        var bestDays = Long.MAX_VALUE
        var bestCreatedAt = Long.MAX_VALUE
        for (item in collectionItems(json, "countdowns")) {
            val title = item.optString("title").trim()
            val target = item.optString("targetDate").trim()
            if (title.isEmpty() || !isDateKey(target)) continue
            val days = try {
                ChronoUnit.DAYS.between(today, LocalDate.parse(target))
            } catch (e: Exception) {
                continue
            }
            if (days < 0) continue
            val createdAt = parseStampMs(item.opt("createdAt"))
            if (days < bestDays || (days == bestDays && createdAt < bestCreatedAt)) {
                bestTitle = title
                bestDays = days
                bestCreatedAt = createdAt
            }
        }
        val title = bestTitle ?: return null
        val whenText = when {
            lang == "hi" && bestDays == 0L -> "आज"
            lang == "hi" -> "$bestDays दिन बाकी"
            bestDays == 0L -> "Today"
            bestDays == 1L -> "1 day left"
            else -> "$bestDays days left"
        }
        return "$title · $whenText"
    }

    /**
     * Top pinned note (most recently edited pinned note; title, else
     * body) as one whitespace-collapsed, truncated line, or null.
     */
    fun pinnedNoteFromJson(json: String?): String? {
        var bestText: String? = null
        var bestUpdatedAt = Long.MIN_VALUE
        for (item in collectionItems(json, "notes")) {
            if (readBoolean(item, "pinned") != true) continue
            val text = item.optString("title").trim()
                .ifBlank { item.optString("body").trim() }
                .replace(Regex("\\s+"), " ")
            if (text.isEmpty()) continue
            val updatedAt = parseStampMs(item.opt("updatedAt"))
            if (updatedAt >= bestUpdatedAt) {
                bestText = text
                bestUpdatedAt = updatedAt
            }
        }
        val text = bestText ?: return null
        return if (text.length > 80) text.take(79).trimEnd() + "…" else text
    }

    /** Date label matching JS formatDateLabel: en-IN / hi-IN. */
    fun dateLabel(lang: String, date: Date = Date()): String {
        val locale = if (lang == "hi") Locale("hi", "IN") else Locale("en", "IN")
        return SimpleDateFormat("EEEE, d MMMM", locale).format(date)
    }
}
