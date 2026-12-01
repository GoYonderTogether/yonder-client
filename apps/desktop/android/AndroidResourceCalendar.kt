package net.yonderbot.app

import android.content.ContentResolver
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.provider.CalendarContract.Calendars
import android.provider.CalendarContract.Events
import android.provider.CalendarContract.Instances
import org.json.JSONObject
import java.util.TimeZone

internal fun androidCalendar(host: Context, operation: String, args: JSONObject): JSONObject {
  val resolver = host.contentResolver
  return when (operation) {
    "android_calendar_list" -> {
      val (from, to) = args.interval()
      val uri = Instances.CONTENT_URI.buildUpon().apply {
        ContentUris.appendId(this, from)
        ContentUris.appendId(this, to)
      }.build()
      resolver.page(operation, args, uri,
        arrayOf(Instances.EVENT_ID, Instances.TITLE, Instances.BEGIN, Instances.END,
          Instances.CALENDAR_ID, Instances.ALL_DAY, Instances.EVENT_LOCATION, Instances.DESCRIPTION),
        "${Instances.VISIBLE} = 1", null, "${Instances.BEGIN} ASC, ${Instances.EVENT_ID} ASC") {
        record("eventId" to it.getString(0), "title" to it.string(1), "startMs" to it.getLong(2), "endMs" to it.getLong(3),
          "calendarId" to it.getString(4), "allDay" to (it.getInt(5) == 1), "location" to it.string(6),
          "description" to it.string(7))
      }
    }
    "android_calendar_accounts" -> resolver.page(operation, args, Calendars.CONTENT_URI,
      arrayOf(Calendars._ID, Calendars.CALENDAR_DISPLAY_NAME, Calendars.CALENDAR_ACCESS_LEVEL),
      "${Calendars.VISIBLE} = 1", null, "${Calendars._ID} ASC") {
      record("id" to it.getString(0), "name" to it.string(1), "writable" to (it.getInt(2) >= Calendars.CAL_ACCESS_CONTRIBUTOR))
    }
    "android_calendar_create" -> {
      val calendar = args.providerId("calendarId")
      editableCalendar(resolver, calendar)
      val values = eventValues(args).apply { put(Events.CALENDAR_ID, calendar) }
      val row = resolver.insert(Events.CONTENT_URI, values) ?: unavailable()
      single(operation, "id" to ContentUris.parseId(row).toString())
    }
    "android_calendar_update" -> {
      val id = args.providerId()
      val uri = ContentUris.withAppendedId(Events.CONTENT_URI, id)
      val calendar = resolver.query(uri, arrayOf(Events.CALENDAR_ID, Events.RRULE, Events.RDATE,
        Events.ORIGINAL_ID, Events.ORIGINAL_SYNC_ID, Events.ALL_DAY, Events.DELETED), null, null, null)?.use {
        if (!it.moveToFirst() || it.getInt(6) != 0) missing()
        if (!it.isNull(1) || !it.isNull(2) || !it.isNull(3) || !it.isNull(4) || it.getInt(5) != 0) unavailable()
        it.getLong(0)
      } ?: unavailable()
      editableCalendar(resolver, calendar)
      val count = resolver.update(uri, eventValues(args), null, null)
      if (count != 1) missing()
      single(operation, "id" to id.toString())
    }
    else -> unavailable()
  }
}

private fun editableCalendar(resolver: ContentResolver, id: Long) {
  val uri = ContentUris.withAppendedId(Calendars.CONTENT_URI, id)
  resolver.query(uri, arrayOf(Calendars.VISIBLE, Calendars.CALENDAR_ACCESS_LEVEL), null, null, null)?.use {
    if (!it.moveToFirst()) missing()
    if (it.getInt(0) == 0 || it.getInt(1) < Calendars.CAL_ACCESS_CONTRIBUTOR) denied()
  } ?: unavailable()
}

private fun eventValues(args: JSONObject): ContentValues {
  val start = args.long("startMs")
  val end = args.long("endMs")
  require(end > start)
  return ContentValues().apply {
    put(Events.TITLE, args.string("title", 200))
    put(Events.DTSTART, start)
    put(Events.DTEND, end)
    put(Events.EVENT_TIMEZONE, TimeZone.getDefault().id)
    args.optional("description", 4000)?.let { put(Events.DESCRIPTION, it) }
    args.optional("location", 256)?.let { put(Events.EVENT_LOCATION, it) }
  }
}
