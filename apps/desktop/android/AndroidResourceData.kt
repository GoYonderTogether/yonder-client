package net.yonderbot.app

import android.content.ContentResolver
import android.database.Cursor
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

internal class AndroidResourceFailure(code: String) : Exception(code)
internal fun unavailable(): Nothing = throw AndroidResourceFailure("unavailable")
internal fun denied(): Nothing = throw AndroidResourceFailure("permission_denied")
internal fun missing(): Nothing = throw AndroidResourceFailure("not_found")

internal fun record(vararg fields: Pair<String, Any?>) = JSONObject().also { item ->
  for ((name, value) in fields) item.put(name, value ?: JSONObject.NULL)
}

internal fun result(operation: String, items: List<JSONObject> = emptyList(), more: Boolean = false) =
  record("kind" to operation, "items" to JSONArray(items), "more" to more)

internal fun single(operation: String, vararg fields: Pair<String, Any?>) =
  result(operation, listOf(record(*fields)))

internal fun Cursor.string(index: Int, max: Int = 1000): String? = if (isNull(index)) null else getString(index).take(max)

internal fun JSONObject.string(name: String, maxBytes: Int, empty: Boolean = false): String {
  val value = get(name) as? String ?: throw IllegalArgumentException(name)
  require((empty || value.isNotBlank()) && value.toByteArray().size <= maxBytes && '\u0000' !in value)
  return value
}

internal fun JSONObject.optional(name: String, max: Int): String? =
  if (has(name)) string(name, max, true) else null

internal fun JSONObject.long(name: String, min: Long = 0, max: Long = 4_102_444_800_000): Long {
  val value = get(name)
  require(value is Int || value is Long)
  return (value as Number).toLong().also { require(it in min..max) }
}

internal fun JSONObject.providerId(name: String = "id"): Long =
  string(name, 19).toLong().also { require(it > 0) }

internal fun JSONObject.interval(): Pair<Long, Long> {
  val from = long("fromMs")
  val to = long("toMs")
  require(to > from && to - from <= 31L * 86_400_000L)
  return from to to
}

internal fun JSONObject.pageLimit(): Int = if (has("limit")) long("limit", 1, 25).toInt() else 20
internal fun JSONObject.pageOffset(): Int = if (has("offset")) long("offset", 0, 5000).toInt() else 0

internal fun ContentResolver.page(
  operation: String, args: JSONObject, uri: Uri, columns: Array<String>,
  selection: String? = null, selectionArgs: Array<String>? = null, order: String? = null,
  read: (Cursor) -> JSONObject,
): JSONObject = query(uri, columns, selection, selectionArgs, order)?.use { cursor ->
  val items = mutableListOf<JSONObject>()
  val offset = if (operation == "android_photos_list" && args.has("photoOffset"))
    args.long("photoOffset", 0, 10_000_000).toInt() else args.pageOffset()
  val limit = args.pageLimit()
  if (offset > 0 && !cursor.moveToPosition(offset - 1)) return@use result(operation)
  while (items.size < limit && cursor.moveToNext()) items += read(cursor)
  result(operation, items, items.size == limit && cursor.moveToNext())
} ?: unavailable()
