package com.yoloday.app

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Shared task parsing / storage for the wallpaper renderer, the home-screen
 * widget and the screensaver (DreamService).
 *
 * The JS side passes tasks as a JSON string. Primary shape (src/native.ts):
 *   {"dateLabel":"Monday, 21 December",
 *    "boxes":[{"name":"Now","tasks":["Review PRs"]}, ... x4 in box order]}
 * with open (not done) tasks only; box names may be localized, so boxes are
 * matched to now/important/later/someday by position, not by name.
 * Also accepted:
 *   [{"id":"1","title":"Review PRs","box":"now","done":false}, ...]
 *   {"tasks":[ ...same objects... ]}
 * Extra fields are ignored. `title` may also be sent as `text`;
 * `done` may also be sent as `completed`.
 */
object YoloDayTasks {

    data class Task(
        val id: String,
        val title: String,
        val box: String,
        val done: Boolean,
    )

    /** Box id -> heading shown on wallpaper / widget / screensaver, in order. */
    val BOXES: List<Pair<String, String>> = listOf(
        "now" to "Now",
        "important" to "Important",
        "later" to "Later",
        "someday" to "Someday",
    )

    private const val PREFS_NAME = "yoloday_native"
    private const val KEY_TASKS_JSON = "tasks_json"
    private const val KEY_UPDATED_AT = "tasks_updated_at"

    /** Parsed payload: tasks plus the optional localized date / box headings. */
    data class Day(
        val tasks: List<Task>,
        val dateLabel: String?,
        /** Box id -> localized heading, when the payload provided one. */
        val boxHeadings: Map<String, String>,
    )

    /** Parses [json]; throws IllegalArgumentException on malformed input. */
    fun parse(json: String?): List<Task> = parseDay(json).tasks

    /** Parses [json] keeping dateLabel / localized box headings. */
    fun parseDay(json: String?): Day {
        if (json.isNullOrBlank()) return Day(emptyList(), null, emptyMap())
        val trimmed = json.trim()
        if (!trimmed.startsWith("[")) {
            val obj = try {
                JSONObject(trimmed)
            } catch (e: Exception) {
                throw IllegalArgumentException("tasksJson is not valid JSON: ${e.message}", e)
            }
            val boxes = obj.optJSONArray("boxes")
            if (boxes != null) return parseBoxesPayload(obj, boxes)
            val tasksArray = obj.optJSONArray("tasks")
                ?: throw IllegalArgumentException(
                    "tasksJson object must contain a \"boxes\" or \"tasks\" array"
                )
            return Day(
                tasks = parseTaskArray(tasksArray),
                dateLabel = obj.optString("dateLabel").trim().ifBlank { null },
                boxHeadings = emptyMap(),
            )
        }
        val array = try {
            JSONArray(trimmed)
        } catch (e: Exception) {
            throw IllegalArgumentException("tasksJson is not valid JSON: ${e.message}", e)
        }
        return Day(parseTaskArray(array), null, emptyMap())
    }

    /** {"dateLabel":..., "boxes":[{"name":..., "tasks":["...", ...]}, ...]} */
    private fun parseBoxesPayload(obj: JSONObject, boxes: JSONArray): Day {
        val tasks = ArrayList<Task>()
        val headings = HashMap<String, String>()
        for (i in 0 until boxes.length()) {
            val boxId = BOXES.getOrNull(i)?.first ?: break
            val box = boxes.optJSONObject(i) ?: continue
            box.optString("name").trim().ifBlank { null }?.let { headings[boxId] = it }
            val boxTasks = box.optJSONArray("tasks") ?: continue
            for (j in 0 until boxTasks.length()) {
                val title = when (val entry = boxTasks.opt(j)) {
                    is String -> entry.trim()
                    is JSONObject ->
                        entry.optString("title").ifBlank { entry.optString("text") }.trim()
                    else -> ""
                }
                if (title.isEmpty()) continue
                // The boxes payload contains open tasks only.
                tasks.add(Task(id = "$boxId-$j", title = title, box = boxId, done = false))
            }
        }
        return Day(
            tasks = tasks,
            dateLabel = obj.optString("dateLabel").trim().ifBlank { null },
            boxHeadings = headings,
        )
    }

    private fun parseTaskArray(array: JSONArray): List<Task> {
        val tasks = ArrayList<Task>(array.length())
        for (i in 0 until array.length()) {
            val item = array.optJSONObject(i) ?: continue
            val title = item.optString("title").ifBlank { item.optString("text") }.trim()
            if (title.isEmpty()) continue
            val rawBox = item.optString("box").ifBlank { item.optString("category") }
                .trim().lowercase(Locale.US)
            val box = if (BOXES.any { it.first == rawBox }) rawBox else "later"
            tasks.add(
                Task(
                    id = item.optString("id").ifBlank { i.toString() },
                    title = title,
                    box = box,
                    done = readBoolean(item, "done") ?: readBoolean(item, "completed") ?: false,
                )
            )
        }
        return tasks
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

    /** Full payload last stored by the app, incl. localized headings. */
    fun loadDay(context: Context): Day {
        val json = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_TASKS_JSON, null)
        return try {
            parseDay(json)
        } catch (e: Exception) {
            Day(emptyList(), null, emptyMap())
        }
    }

    /** Open (not done) tasks grouped by box, in box order, empty boxes omitted. */
    fun openByBox(
        tasks: List<Task>,
        boxHeadings: Map<String, String> = emptyMap(),
    ): List<Pair<String, List<Task>>> =
        BOXES.mapNotNull { (boxId, defaultHeading) ->
            val inBox = tasks.filter { it.box == boxId && !it.done }
            if (inBox.isEmpty()) null else (boxHeadings[boxId] ?: defaultHeading) to inBox
        }

    fun openCount(tasks: List<Task>): Int = tasks.count { !it.done }

    /** e.g. "Monday, 21 December" in the device locale. */
    fun todayLabel(date: Date = Date()): String =
        SimpleDateFormat("EEEE, d MMMM", Locale.getDefault()).format(date)
}
