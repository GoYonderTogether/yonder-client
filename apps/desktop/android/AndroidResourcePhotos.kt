package net.yonderbot.app

import android.Manifest.permission.ACCESS_MEDIA_LOCATION
import android.app.Activity
import android.content.ContentUris
import android.content.pm.PackageManager
import android.database.Cursor
import android.media.ExifInterface
import android.os.Build
import android.provider.MediaStore
import org.json.JSONObject

private val SCREENSHOT_BUCKET_RE = Regex("screenshot|screen\\s*shot|截屏|截图", RegexOption.IGNORE_CASE)
private val DOWNLOADED_BUCKET_RE = Regex("download|下载|wechat|weixin|微信|qq|telegram|browser|浏览器|小红书|抖音|微博", RegexOption.IGNORE_CASE)
private val CAMERA_BUCKET_RE = Regex("camera|dcim|相机", RegexOption.IGNORE_CASE)

private fun photoColumns(): Array<String> = buildList {
  add(MediaStore.Images.Media._ID)
  add(MediaStore.Images.Media.DISPLAY_NAME)
  add(MediaStore.Images.Media.DATE_TAKEN)
  add(MediaStore.Images.Media.DATE_ADDED)
  add(MediaStore.Images.Media.WIDTH)
  add(MediaStore.Images.Media.HEIGHT)
  add(MediaStore.Images.Media.MIME_TYPE)
  add(MediaStore.Images.Media.BUCKET_DISPLAY_NAME)
  if (Build.VERSION.SDK_INT >= 29) add(MediaStore.Images.Media.RELATIVE_PATH)
  if (Build.VERSION.SDK_INT >= 30) add(MediaStore.Images.Media.IS_FAVORITE)
}.toTypedArray()

private fun photoCapturedMs(cursor: Cursor): Long {
  val taken = if (cursor.isNull(2)) 0L else cursor.getLong(2)
  if (taken > 0L) return taken
  val addedSec = if (cursor.isNull(3)) 0L else cursor.getLong(3)
  return if (addedSec > 0L) addedSec * 1000L else 0L
}

private fun classifyTraits(bucket: String?, relativePath: String?): String {
  val probe = listOfNotNull(bucket, relativePath).joinToString("/")
  val traits = mutableListOf<String>()
  if (SCREENSHOT_BUCKET_RE.containsMatchIn(probe)) traits += "screenshot"
  else if (DOWNLOADED_BUCKET_RE.containsMatchIn(probe)) traits += "downloaded"
  else if (CAMERA_BUCKET_RE.containsMatchIn(probe)) traits += "camera"
  return traits.joinToString(",")
}

private fun readExifLocation(host: Activity, id: Long): Pair<Double, Double>? {
  if (Build.VERSION.SDK_INT >= 29 &&
      host.checkSelfPermission(ACCESS_MEDIA_LOCATION) != PackageManager.PERMISSION_GRANTED) {
    return null
  }
  val baseUri = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id)
  val uri = if (Build.VERSION.SDK_INT >= 29) MediaStore.setRequireOriginal(baseUri) else baseUri
  return try {
    host.contentResolver.openInputStream(uri)?.use { stream ->
      val exif = ExifInterface(stream)
      val latLong = FloatArray(2)
      if (exif.getLatLong(latLong)) latLong[0].toDouble() to latLong[1].toDouble() else null
    }
  } catch (_: Exception) {
    null
  }
}

private fun photoRow(host: Activity, cursor: Cursor, includeExif: Boolean): JSONObject {
  val id = cursor.getLong(0)
  val bucket = cursor.string(7, 120)
  val relativePath = if (Build.VERSION.SDK_INT >= 29) cursor.string(8, 240) else null
  val favoriteIndex = if (Build.VERSION.SDK_INT >= 30) 9 else -1
  val favorite = favoriteIndex >= 0 && !cursor.isNull(favoriteIndex) && cursor.getInt(favoriteIndex) == 1
  val latLong = if (includeExif) readExifLocation(host, id) else null
  return record(
    "id" to id.toString(),
    "name" to cursor.string(1, 200),
    "capturedMs" to photoCapturedMs(cursor),
    "width" to if (cursor.isNull(4)) 0 else cursor.getInt(4),
    "height" to if (cursor.isNull(5)) 0 else cursor.getInt(5),
    "mimeType" to cursor.string(6, 80),
    "albumName" to bucket,
    "traits" to classifyTraits(bucket, relativePath),
    "favorite" to favorite,
    "latitude" to latLong?.first,
    "longitude" to latLong?.second,
  )
}

internal fun androidPhotos(host: Activity, operation: String, args: JSONObject): JSONObject = when (operation) {
  "android_photos_list" -> {
    val hasRange = args.has("fromMs") || args.has("toMs")
    val (selection, selectionArgs) = if (hasRange) {
      val (from, to) = args.interval()
      val fromSec = from / 1000L
      val toSec = to / 1000L
      "((${MediaStore.Images.Media.DATE_TAKEN} >= ? AND ${MediaStore.Images.Media.DATE_TAKEN} < ?) OR " +
        "((${MediaStore.Images.Media.DATE_TAKEN} IS NULL OR ${MediaStore.Images.Media.DATE_TAKEN} = 0) " +
        "AND ${MediaStore.Images.Media.DATE_ADDED} >= ? AND ${MediaStore.Images.Media.DATE_ADDED} < ?))" to
        arrayOf(from.toString(), to.toString(), fromSec.toString(), toSec.toString())
    } else null to null
    val order = "${MediaStore.Images.Media.DATE_TAKEN} DESC, ${MediaStore.Images.Media.DATE_ADDED} DESC, ${MediaStore.Images.Media._ID} DESC"
    host.contentResolver.page(
      operation,
      args,
      MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
      photoColumns(),
      selection,
      selectionArgs,
      order,
    ) { photoRow(host, it, includeExif = args.has("photoOffset")) }.also { page ->
      if (args.has("photoOffset")) {
        page.put("photoOffset", args.getInt("photoOffset"))
        page.put("limited", Build.VERSION.SDK_INT >= 34 &&
          host.checkSelfPermission("android.permission.READ_MEDIA_IMAGES") != PackageManager.PERMISSION_GRANTED)
      }
    }
  }
  "android_photos_read" -> {
    val id = args.providerId()
    val uri = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id)
    host.contentResolver.query(uri, photoColumns(), null, null, null)?.use { cursor ->
      if (!cursor.moveToFirst()) missing()
      result(operation, listOf(photoRow(host, cursor, includeExif = true)))
    } ?: missing()
  }
  else -> unavailable()
}
