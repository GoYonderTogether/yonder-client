package net.yonderbot.app

import android.content.ContentProviderOperation
import android.content.ContentResolver
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.provider.ContactsContract
import android.provider.ContactsContract.CommonDataKinds.Email
import android.provider.ContactsContract.CommonDataKinds.Phone
import android.provider.ContactsContract.CommonDataKinds.StructuredName
import android.provider.ContactsContract.Contacts
import android.provider.ContactsContract.Data
import android.provider.ContactsContract.RawContacts
import org.json.JSONObject

internal fun androidContacts(host: Context, operation: String, args: JSONObject): JSONObject {
  val resolver = host.contentResolver
  return when (operation) {
    "android_contacts_list" -> {
      val query = args.optional("query", 200)
      val uri = if (query.isNullOrBlank()) Contacts.CONTENT_URI else Contacts.CONTENT_FILTER_URI.buildUpon().appendPath(query).build()
      resolver.page(operation, args, uri, arrayOf(Contacts._ID, Contacts.DISPLAY_NAME),
        null, null, "${Contacts.DISPLAY_NAME} ASC, ${Contacts._ID} ASC") {
        val contact = it.getString(0)
        val phone = resolver.query(Data.CONTENT_URI, phoneColumns,
          "${Data.CONTACT_ID} = ? AND ${Data.MIMETYPE} = ?", arrayOf(contact, Phone.CONTENT_ITEM_TYPE),
          phoneOrder)?.use { rows -> if (rows.moveToFirst()) phoneRecord(host, rows) else JSONObject() } ?: JSONObject()
        phone.put("id", contact).put("name", it.string(1) ?: JSONObject.NULL)
          .put("email", contactField(resolver, contact, Email.CONTENT_ITEM_TYPE) ?: JSONObject.NULL)
      }
    }
    "android_contacts_numbers" -> resolver.page(operation, args, Data.CONTENT_URI, phoneColumns,
      "${Data.CONTACT_ID} = ? AND ${Data.MIMETYPE} = ?",
      arrayOf(args.providerId().toString(), Phone.CONTENT_ITEM_TYPE), phoneOrder) { phoneRecord(host, it) }
    "android_contacts_create" -> {
      val batch = arrayListOf(ContentProviderOperation.newInsert(RawContacts.CONTENT_URI)
        .withValue(RawContacts.ACCOUNT_NAME, null).withValue(RawContacts.ACCOUNT_TYPE, null).build())
      batch += dataInsert(null, StructuredName.CONTENT_ITEM_TYPE, args.string("name", 200))
      args.optional("phone", 64)?.takeIf { it.isNotBlank() }?.let { batch += dataInsert(null, Phone.CONTENT_ITEM_TYPE, it, args.optional("phoneLabel", 80)) }
      args.optional("email", 254)?.takeIf { it.isNotBlank() }?.let { batch += dataInsert(null, Email.CONTENT_ITEM_TYPE, it) }
      val created = resolver.applyBatch(ContactsContract.AUTHORITY, batch)[0].uri ?: unavailable()
      single(operation, "rawId" to ContentUris.parseId(created).toString())
    }
    "android_contacts_update" -> {
      val id = args.providerId()
      val label = args.string("phoneLabel", 80, true)
      val uri = ContentUris.withAppendedId(Data.CONTENT_URI, id)
      val selection = "${Data.MIMETYPE} = ?"
      val phone = arrayOf(Phone.CONTENT_ITEM_TYPE)
      val rawId = resolver.query(uri, arrayOf(Data.RAW_CONTACT_ID, Data.IS_READ_ONLY), selection, phone, null)?.use {
        if (!it.moveToFirst()) missing()
        if (it.getInt(1) != 0) denied()
        it.getLong(0)
      } ?: unavailable()
      val rawUri = ContentUris.withAppendedId(RawContacts.CONTENT_URI, rawId)
      resolver.query(rawUri, arrayOf(RawContacts.RAW_CONTACT_IS_READ_ONLY), null, null, null)?.use {
        if (!it.moveToFirst()) missing()
        if (it.getInt(0) != 0) denied()
      } ?: unavailable()
      val values = ContentValues().apply {
        put(Phone.TYPE, if (label.isBlank()) Phone.TYPE_OTHER else Phone.TYPE_CUSTOM)
        if (label.isBlank()) putNull(Phone.LABEL) else put(Phone.LABEL, label)
      }
      if (resolver.update(uri, values, "$selection AND ${Data.IS_READ_ONLY} = 0", phone) != 1) denied()
      single(operation, "phoneId" to id.toString(), "phoneLabel" to label)
    }
    else -> unavailable()
  }
}

private fun contactField(resolver: ContentResolver, id: String, mime: String, column: String = Data.DATA1): String? =
  resolver.query(Data.CONTENT_URI, arrayOf(column),
    "${Data.CONTACT_ID} = ? AND ${Data.MIMETYPE} = ?", arrayOf(id, mime),
    "${Data.IS_PRIMARY} DESC, ${Data._ID} ASC")?.use { if (it.moveToFirst()) it.string(0, 254) else null }

private val phoneColumns = arrayOf(Data._ID, Phone.NUMBER, Phone.TYPE, Phone.LABEL, Data.IS_READ_ONLY)
private const val phoneOrder = "${Data.IS_PRIMARY} DESC, ${Data._ID} ASC"

private fun phoneRecord(host: Context, row: android.database.Cursor): JSONObject = record(
  "phoneId" to row.getString(0),
  "phone" to row.string(1, 64),
  "phoneLabel" to Phone.getTypeLabel(host.resources, row.getInt(2), row.string(3, 80)).toString(),
  "phoneReadOnly" to (row.getInt(4) != 0),
)

private fun dataInsert(id: Long?, mime: String, value: String? = null, phoneLabel: String? = null): ContentProviderOperation =
  ContentProviderOperation.newInsert(Data.CONTENT_URI).apply {
    if (id == null) withValueBackReference(Data.RAW_CONTACT_ID, 0) else withValue(Data.RAW_CONTACT_ID, id)
    withValue(Data.MIMETYPE, mime)
    if (value != null) withValue(Data.DATA1, value)
    if (mime == Phone.CONTENT_ITEM_TYPE) {
      withValue(Phone.TYPE, if (phoneLabel.isNullOrBlank()) Phone.TYPE_OTHER else Phone.TYPE_CUSTOM)
      if (!phoneLabel.isNullOrBlank()) withValue(Phone.LABEL, phoneLabel)
    }
  }.build()
