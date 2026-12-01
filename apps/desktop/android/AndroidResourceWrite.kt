package net.yonderbot.app

import android.content.ContentUris
import android.content.Context
import android.provider.CalendarContract.Events
import android.provider.ContactsContract.CommonDataKinds.Phone
import android.provider.ContactsContract.Data
import org.json.JSONObject
import java.text.DateFormat
import java.util.Date
import java.util.Locale

internal data class AndroidWritePreview(val title: String, val details: String)

internal fun androidWritePreview(host: Context, operation: String, args: JSONObject): AndroidWritePreview? {
  val chinese = Locale.getDefault().language == "zh"
  return when (operation) {
    "android_calendar_create", "android_calendar_update" -> {
      val update = operation.endsWith("_update")
      val title = if (update) {
        if (chinese) "修改日程" else "Update calendar event"
      } else if (chinese) "创建日程" else "Create calendar event"
      val original = if (update) {
        val uri = ContentUris.withAppendedId(Events.CONTENT_URI, args.providerId())
        host.contentResolver.query(uri, arrayOf(Events.TITLE), null, null, null)?.use {
          if (!it.moveToFirst()) missing()
          it.string(0)
        }
      } else null
      val label = args.string("title", 200)
      val from = args.long("startMs")
      val to = args.long("endMs")
      require(to > from)
      val dates = DateFormat.getDateTimeInstance()
      AndroidWritePreview(title, listOfNotNull(
        if (original != null && original != label) "$original → $label" else label,
        "${dates.format(Date(from))} – ${dates.format(Date(to))}",
        args.optional("location", 256),
        args.optional("description", 4000),
      ).filter { it.isNotBlank() }.joinToString("\n"))
    }
    "android_contacts_create" -> AndroidWritePreview(
      if (chinese) "新增联系人" else "Create contact",
      listOfNotNull(args.string("name", 200), args.optional("phone", 64), args.optional("phoneLabel", 80),
        args.optional("email", 254)).filter { it.isNotBlank() }.joinToString("\n"),
    )
    "android_contacts_update" -> {
      val uri = ContentUris.withAppendedId(Data.CONTENT_URI, args.providerId())
      val original = host.contentResolver.query(uri, arrayOf(Phone.NUMBER, Phone.TYPE, Phone.LABEL),
        "${Data.MIMETYPE} = ?", arrayOf(Phone.CONTENT_ITEM_TYPE), null)?.use {
        if (!it.moveToFirst()) missing()
        it.string(0, 64) to Phone.getTypeLabel(host.resources, it.getInt(1), it.string(2, 80)).toString()
      } ?: unavailable()
      val label = args.string("phoneLabel", 80, true).ifBlank { if (chinese) "其他" else "Other" }
      AndroidWritePreview(
        if (chinese) "修改号码标签" else "Change phone label",
        listOfNotNull(original.first, "${original.second} → $label").joinToString("\n"),
      )
    }
    else -> null
  }
}
