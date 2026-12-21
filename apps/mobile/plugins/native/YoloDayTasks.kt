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
 * time:'HH:mm'|null, tags:[...], createdAt, source?, externalId?}; a
 * missing/invalid time is all-day, so legacy payloads without time parse
 * unchanged. The lock surfaces show one flat list — today's tasks (open
 * AND done; ticked tasks stay visible, dimmed with a tick), timed tasks
 * first ascending then all-day, a time chip (e.g. "6:00 PM") and coloured
 * tag chips after the title — with no box/tag headings.
 *
 * Payloads accepted:
 *   Primary (src/native.ts, and buildPayloadJson below):
 *     {"dateLabel":"Monday, 21 December","date":"2026-12-21",
 *      "tasks":[{"title":"Review PRs","done":false,"time":"18:00",
 *                "tags":[{"name":"work","color":"blue"}]}, ...],
 *      "countdownLabel":"Exam · 12 days left", // optional lock extras;
 *      "pinnedNote":"Call the bank"}           // absent = no extra lines
 *     Today's tasks, done included; entries inherit the payload `date` stamp.
 *     Bare title strings (older JS) are still accepted the same way.
 *   Server shape (YoloDaySyncWorker pull):
 *     {"tasks":[{"id":"1","title":"Review PRs","done":false,
 *                "date":"2026-12-21","tags":["work"],"createdAt":...}, ...],
 *      "updatedAt": ...}
 *     or a bare array of the same objects.
 *   Legacy stored payload (older builds):
 *     {"dateLabel":..., "boxes":[{"name":"Now","tasks":[...]}, ...]}
 *     Flattened in box order (headings dropped) ONLY when the payload
 *     carries a `date` stamp of today; see parseDay for why an undated
 *     boxes payload reads as stale/empty instead.
 * Extra fields are ignored. `title` may also be sent as `text`;
 * `done` may also be sent as `completed`.
 *
 * Today-only rule (the "+33 lifetime tasks" bug): a task counts as
 * today's only when its date is exactly today (local). Undated or
 * invalid-dated tasks NEVER count as today. That is safe because both
 * current writers always date their tasks: the API migrates legacy
 * {box, no date} tasks on read (box -> tag, missing date -> today in
 * the user's timezone) and JS does the same on read, so a genuinely
 * legacy task arrives here already dated today. An undated task
 * reaching native code is therefore stale/malformed data, and the old
 * "undated = today" rule turned a stored lifetime list into today's
 * list (and its overflow into "+33 more").
 */
object YoloDayTasks {

    /** A tag on a task: name + palette colour key (see TAG_PALETTE). */
    data class Tag(val name: String, val color: String)

    data class Task(
        val id: String,
        val title: String,
        val done: Boolean,
        /**
         * 'YYYY-MM-DD', or null when the task carried no usable date.
         * Null is NOT today: undated tasks are excluded from every lock
         * surface (see the today-only rule above).
         */
        val date: String?,
        /** Epoch ms; payload index when unknown. Sort key for the day list. */
        val createdAt: Long,
        /** Tags with resolved colour keys, in payload order. */
        val tags: List<Tag> = emptyList(),
        /**
         * Local time of day 'HH:mm' (24h), or null = all-day. Legacy
         * payloads carry no time and read as all-day.
         */
        val time: String? = null,
    )

    const val PREFS_NAME = "yoloday_native"
    const val KEY_TASKS_JSON = "tasks_json"
    private const val KEY_UPDATED_AT = "tasks_updated_at"
    private const val KEY_REMOTE_UPDATED_AT = "remote_updated_at_ms"
    private const val KEY_SYNC_CONFIG = "sync_config_json"

    /**
     * Parsed payload: tasks, the optional localized date label, and how
     * many of today's tasks are already done (summary counts; done tasks
     * themselves are in [tasks] and stay visible on every surface).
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
            // Primary payload stamps the day its tasks belong to.
            val payloadDate = obj.optString("date").trim().ifBlank { null }
            val boxes = obj.optJSONArray("boxes")
            if (boxes != null) {
                // Legacy boxes were lifetime buckets (Now/Important/
                // Later/Someday), not a day list, and no current writer
                // emits them: a boxes payload in prefs is a leftover
                // from an older build. Flattening it as "today" showed
                // the whole lifetime list (the "+33" bug) and, with no
                // date stamp, it never expired. Only a boxes payload
                // explicitly stamped today is flattened (dated today);
                // anything else reads as stale/empty until the next
                // JS/worker sync overwrites it. A pinned note does not
                // expire, so it survives; the countdown would be wrong.
                return if (payloadDate != null && payloadDate == todayKey()) {
                    Day(
                        parseLegacyBoxes(boxes, payloadDate),
                        dateLabel, 0, countdownLabel, pinnedNote,
                    )
                } else {
                    Day(emptyList(), dateLabel, 0, null, pinnedNote)
                }
            }
            val tasksArray = obj.optJSONArray("tasks")
                ?: throw IllegalArgumentException(
                    "tasksJson object must contain a \"tasks\" array"
                )
            // A stale stored primary payload (yesterday's, read after
            // midnight before the worker runs) reads as an empty today
            // instead of posing as today or as "all done". An invalid
            // stamp is just as unprovable, so it is stale too. The
            // server shape carries no top-level `date` at all; its
            // tasks are judged by their own dates in parseTaskArray.
            if (payloadDate != null && payloadDate != todayKey()) {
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
                // Undated done tasks are not today's (today-only rule).
                tasks.count { it.done && it.date == todayKey() }
            }
            return Day(tasks, dateLabel, doneToday, countdownLabel, pinnedNote)
        }
        val array = try {
            JSONArray(trimmed)
        } catch (e: Exception) {
            throw IllegalArgumentException("tasksJson is not valid JSON: ${e.message}", e)
        }
        val tasks = parseTaskArray(array, null)
        return Day(tasks, null, tasks.count { it.done && it.date == todayKey() })
    }

    /**
     * Legacy {"boxes":[{"name":...,"tasks":["...", ...]}, ...]} -> flat
     * list dated [payloadDate]. Only called for a payload stamped today
     * (see parseDay); box headings are dropped, not turned into tags.
     */
    private fun parseLegacyBoxes(boxes: JSONArray, payloadDate: String): List<Task> {
        val tasks = ArrayList<Task>()
        var order = 0L
        for (i in 0 until boxes.length()) {
            val box = boxes.optJSONObject(i) ?: continue
            val boxTasks = box.optJSONArray("tasks") ?: continue
            for (j in 0 until boxTasks.length()) {
                val entry = boxTasks.opt(j)
                val title = when (entry) {
                    is String -> entry.trim()
                    is JSONObject ->
                        entry.optString("title").ifBlank { entry.optString("text") }.trim()
                    else -> ""
                }
                if (title.isEmpty()) continue
                // The boxes payload contained open tasks only.
                tasks.add(
                    Task(
                        id = "legacy-$order", title = title, done = false,
                        date = payloadDate, createdAt = order,
                        tags = if (entry is JSONObject) parseTags(entry) else emptyList(),
                    )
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
                    // Older primary payload: today's open titles, in
                    // display order. Without a payload date stamp the
                    // title is undated and openToday excludes it, so a
                    // stale stored list cannot pose as today forever.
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
                    val createdAt = parseStampMs(entry.opt("createdAt"))
                    tasks.add(
                        Task(
                            id = entry.optString("id").ifBlank { i.toString() },
                            title = title,
                            done = readBoolean(entry, "done")
                                ?: readBoolean(entry, "completed") ?: false,
                            date = when {
                                // Own valid date always wins (server shape).
                                isDateKey(rawDate) -> rawDate
                                // A date is present but unusable (e.g. an
                                // ISO datetime): the task claims some
                                // other day we cannot prove is today, so
                                // it must not count as today.
                                rawDate.isNotEmpty() -> null
                                // No date of its own: inherit the payload
                                // stamp. Primary {title,tags} entries are
                                // today's list by construction, and the
                                // stamp was already checked against
                                // today in parseDay. The server shape has
                                // no stamp, so a server task missing its
                                // date stays undated and is excluded —
                                // current API/JS writers always date
                                // tasks (legacy box tasks included), so
                                // missing here means stale/malformed.
                                else -> payloadDate
                            },
                            // Primary entries carry no createdAt; the
                            // payload index preserves JS display order
                            // instead of falling back to title sort.
                            createdAt = if (createdAt != 0L) createdAt else i.toLong(),
                            tags = parseTags(entry),
                            // 'HH:mm' or null (all-day); JSON null and
                            // legacy payloads without time land here too.
                            time = entry.optString("time").trim()
                                .takeIf { isTimeKey(it) },
                        )
                    )
                }
                else -> continue
            }
        }
        return tasks
    }

    /**
     * Tags from a task object. Accepted entries: "work" (server shape /
     * older payloads; colour = deterministic default) and
     * {"name":"work","color":"blue"} (primary payload; colour is a
     * palette key from the user's registry). A legacy `box`/`category`
     * with no tags migrates to that one tag, matching JS/backend. Names
     * are trimmed, a leading '#' is stripped, duplicates
     * (case-insensitive) dropped; display truncation is at render time.
     */
    private fun parseTags(entry: JSONObject): List<Tag> {
        val tags = ArrayList<Tag>()
        fun add(rawName: String, rawColor: String?) {
            val name = rawName.trim().trimStart('#').trim()
            if (name.isEmpty()) return
            if (tags.any { it.name.equals(name, ignoreCase = true) }) return
            if (tags.size < MAX_TAGS) {
                val color = rawColor?.trim()?.lowercase()
                    ?.takeIf { it in TAG_PALETTE } ?: defaultTagColorKey(name)
                tags.add(Tag(name, color))
            }
        }
        val array = entry.optJSONArray("tags")
        if (array != null) {
            for (i in 0 until array.length()) {
                when (val value = array.opt(i)) {
                    is String -> add(value, null)
                    is JSONObject -> add(
                        value.optString("name"),
                        value.optString("color").ifBlank { null },
                    )
                    else -> Unit
                }
            }
        } else {
            // Tolerate a single string tag from older/foreign writers.
            val single = entry.optString("tags").trim()
            if (single.isNotEmpty()) add(single, null)
        }
        if (tags.isEmpty()) {
            val legacyBox = entry.optString("box").trim()
                .ifBlank { entry.optString("category").trim() }
            if (legacyBox.isNotEmpty()) add(legacyBox.lowercase(), null)
        }
        return tags
    }

    /** Shared tag palette (key -> hex), identical to JS TAG_COLORS. */
    val TAG_PALETTE: Map<String, String> = linkedMapOf(
        "yellow" to "#F7D774",
        "green" to "#8FCB9B",
        "blue" to "#7FB3D5",
        "purple" to "#B39DDB",
        "pink" to "#F2A7C3",
        "orange" to "#F2B880",
        "red" to "#F28B82",
        "teal" to "#7FC8BC",
        "gray" to "#B8B8B8",
    )

    private val SOURCE_TAG_COLORS = mapOf(
        "jira" to "blue",
        "slack" to "purple",
        "notion" to "gray",
        "calendar" to "green",
        "webhook" to "orange",
    )

    /**
     * Deterministic colour key for a tag with no registry colour: fixed
     * source colours, else the same name hash JS uses into the palette,
     * so native chips match the app before/without a registry sync.
     */
    fun defaultTagColorKey(name: String): String {
        SOURCE_TAG_COLORS[name.lowercase()]?.let { return it }
        var hash = 0L
        for (ch in name) hash = (hash * 31 + ch.code) and 0xFFFFFFFFL
        val keys = TAG_PALETTE.keys.toList()
        return keys[(hash % keys.size).toInt()]
    }

    /** Hex for a tag's colour key (gray fallback for unknown keys). */
    fun tagColorHex(tag: Tag): String =
        TAG_PALETTE[tag.color] ?: TAG_PALETTE.getValue("gray")

    private const val MAX_TAGS = 8

    /** 'YYYY-MM-DD' naming a real calendar day (2026-13-45 is not one). */
    private fun isDateKey(value: String): Boolean {
        if (!Regex("""\d{4}-\d{2}-\d{2}""").matches(value)) return false
        return try {
            LocalDate.parse(value)
            true
        } catch (e: Exception) {
            false
        }
    }

    /** 'HH:mm' 24h naming a real time of day (24:00 / 6:60 are not). */
    private fun isTimeKey(value: String): Boolean =
        Regex("([01]\\d|2[0-3]):[0-5]\\d").matches(value)

    /** '18:00' -> "6:00 PM", '00:05' -> "12:05 AM"; null when all-day. */
    fun formatTimeLabel(time: String?): String? {
        if (time == null || !isTimeKey(time)) return null
        val hour = time.substring(0, 2).toInt()
        val minute = time.substring(3, 5)
        val period = if (hour >= 12) "PM" else "AM"
        val hour12 = if (hour % 12 == 0) 12 else hour % 12
        return "$hour12:$minute $period"
    }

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
     * Day-list order: timed tasks first, ascending, then all-day tasks;
     * creation time (then title) breaks ties. Done tasks keep their
     * place in this order on the lock surfaces (ticked, not sunk).
     */
    private val dayOrder: Comparator<Task> =
        compareBy<Task> { if (it.time == null) 1 else 0 }
            .thenBy { it.time ?: "" }
            .thenBy { it.createdAt }
            .thenBy { it.title.lowercase() }

    /**
     * Today's open tasks in day-list order — and the only list any
     * "+N more" may count hidden items from. Strictly date == today
     * (local): undated tasks and tasks dated any other day are
     * excluded, never treated as today.
     */
    fun openToday(tasks: List<Task>, today: String = todayKey()): List<Task> =
        tasks.filter { !it.done && it.date == today }.sortedWith(dayOrder)

    fun openCount(tasks: List<Task>): Int = openToday(tasks).size

    /**
     * Today's tasks, open and done, in day-list order (timed first
     * ascending, then all-day) — the list every lock surface renders.
     * Ticked tasks stay in place (dimmed, ticked) instead of
     * disappearing; "+N more" counts hidden items from this list.
     * Same strict date == today rule as [openToday].
     */
    fun todayTasks(tasks: List<Task>, today: String = todayKey()): List<Task> =
        tasks.filter { it.date == today }.sortedWith(dayOrder)

    /**
     * True when today has (or had) any task in [day], so surfaces can
     * tell "Nothing here yet" from "All done" even when the payload
     * also carries other days' tasks (server shape) — a non-empty task
     * list alone no longer implies today had anything.
     */
    fun hasTasksToday(day: Day, today: String = todayKey()): Boolean =
        day.doneToday > 0 || day.tasks.any { it.date == today }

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
     * Builds the same payload JS sends (today's tasks — done included —
     * as {title, done, time, tags:[{name,color}]} objects, flat, dated)
     * from a server task list, so worker-written prefs are indistinguishable
     * from JS-written ones. Only tasks dated today (local) are emitted
     * or counted; undated server tasks are dropped, never promoted to
     * today. [tagColorKeys] is the user's registry (name -> colour key,
     * from GET /api/tags); tags missing from it keep their parsed /
     * deterministic default colour.
     */
    fun buildPayloadJson(
        tasks: List<Task>,
        config: SyncConfig,
        dateLabel: String,
        countdownLabel: String? = null,
        pinnedNote: String? = null,
        tagColorKeys: Map<String, String> = emptyMap(),
    ): String {
        val today = todayKey()
        val entries = JSONArray()
        for (task in todayTasks(tasks, today)) {
            if (task.title.isBlank()) continue
            val tags = JSONArray()
            for (tag in task.tags) {
                val color = tagColorKeys[tag.name.lowercase()]
                    ?.takeIf { it in TAG_PALETTE } ?: tag.color
                tags.put(JSONObject().put("name", tag.name).put("color", color))
            }
            entries.put(
                JSONObject()
                    .put("title", task.title.trim())
                    .put("done", task.done)
                    // 'HH:mm' or JSON null (all-day), matching the JS
                    // payload. JSONObject.NULL, not Kotlin null: put()
                    // with a null value would drop the key instead.
                    .put("time", task.time ?: JSONObject.NULL)
                    .put("tags", tags)
            )
        }
        val payload = JSONObject()
            .put("dateLabel", dateLabel)
            .put("date", today)
            .put("doneToday", tasks.count { it.done && it.date == today })
            .put("tasks", entries)
        // Only present when non-blank, matching the JS payload exactly.
        if (!countdownLabel.isNullOrBlank()) {
            payload.put("countdownLabel", countdownLabel.trim())
        }
        if (!pinnedNote.isNullOrBlank()) {
            payload.put("pinnedNote", pinnedNote.trim())
        }
        return payload.toString()
    }

    /**
     * Registry colours from GET /api/tags ({"tags":[{name,color,...}]}):
     * lowercase name -> palette key. Malformed input yields an empty map
     * (defaults apply), never a throw.
     */
    fun tagColorKeysFromJson(json: String?): Map<String, String> {
        val colors = HashMap<String, String>()
        for (item in collectionItems(json, "tags")) {
            val name = item.optString("name").trim().lowercase()
            val color = item.optString("color").trim().lowercase()
            if (name.isNotEmpty() && color in TAG_PALETTE) colors[name] = color
        }
        return colors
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
