package net.yonderbot.app

import android.Manifest.permission.ACCESS_MEDIA_LOCATION
import android.Manifest.permission.READ_EXTERNAL_STORAGE
import android.Manifest.permission.READ_MEDIA_IMAGES
import android.Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED
import android.content.ContentUris
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.os.Build
import android.provider.MediaStore
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.DataOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID
import java.util.concurrent.TimeUnit

private const val PHOTO_SYNC_PREFS = "yonder_photo_copy_sync"
private const val PHOTO_SYNC_UNIQUE_ONCE = "yonder_photo_copy_sync_once"
private const val PHOTO_SYNC_UNIQUE_PERIODIC = "yonder_photo_copy_sync_periodic"
private const val PHOTO_SYNC_MAX_EDGE = 1280
private const val PHOTO_SYNC_MAX_BYTES = 512 * 1024
private const val PHOTO_SYNC_BATCH_SIZE = 100
private const val PHOTO_SYNC_MAX_SCAN = 500
private const val PHOTO_SYNC_WINDOW_MS = 90L * 24L * 60L * 60L * 1000L

private val PHOTO_COPY_SCREENSHOT_RE = Regex("screenshot|screen\\s*shot|截屏|截图", RegexOption.IGNORE_CASE)
private val PHOTO_COPY_DOWNLOADED_RE = Regex("download|下载|wechat|weixin|微信|qq|telegram|browser|浏览器|小红书|抖音|微博", RegexOption.IGNORE_CASE)
private val PHOTO_COPY_CAMERA_RE = Regex("camera|dcim|相机", RegexOption.IGNORE_CASE)

// Photo-library read permission is not consent to upload copies. Fail closed until
// a separate, revocable grant exists, including in workers started before app launch.
private fun hasCopyConsent(): Boolean = false

internal object AndroidPhotoCopySync {
  private fun prefs(context: Context) = context.getSharedPreferences(PHOTO_SYNC_PREFS, Context.MODE_PRIVATE)

  fun configure(context: Context, config: JSONObject, startNow: Boolean) {
    check(hasCopyConsent()) { "permission_denied" }
    val apiBase = config.optString("apiBase").trim().trimEnd('/')
    val token = config.optString("token").trim()
    val connectionId = config.optString("connectionId").trim()
    val deviceId = config.optString("deviceId").trim()
    require(apiBase.startsWith("https://") || apiBase.startsWith("http://")) { "invalid_api_base" }
    require(token.isNotEmpty()) { "invalid_token" }
    require(Regex("con_[A-Z0-9]{26}").matches(connectionId)) { "invalid_connection_id" }
    require(Regex("dev_[A-Z0-9]{26}").matches(deviceId)) { "invalid_device_id" }

    prefs(context).edit()
      .putString("apiBase", apiBase)
      .putString("token", token)
      .putString("connectionId", connectionId)
      .putString("deviceId", deviceId)
      .putString("state", "configured")
      .apply()

    val constraints = Constraints.Builder()
      .setRequiredNetworkType(NetworkType.CONNECTED)
      .setRequiresBatteryNotLow(true)
      .build()
    val periodic = PeriodicWorkRequestBuilder<PhotoCopyUploadWorker>(6, TimeUnit.HOURS)
      .setConstraints(constraints)
      .build()
    WorkManager.getInstance(context).enqueueUniquePeriodicWork(
      PHOTO_SYNC_UNIQUE_PERIODIC,
      ExistingPeriodicWorkPolicy.UPDATE,
      periodic,
    )
    if (startNow) enqueueNow(context)
  }

  fun enqueueNow(context: Context) {
    check(hasCopyConsent()) { "permission_denied" }
    val constraints = Constraints.Builder()
      .setRequiredNetworkType(NetworkType.CONNECTED)
      .build()
    val request = OneTimeWorkRequestBuilder<PhotoCopyUploadWorker>()
      .setConstraints(constraints)
      .build()
    WorkManager.getInstance(context).enqueueUniqueWork(
      PHOTO_SYNC_UNIQUE_ONCE,
      ExistingWorkPolicy.KEEP,
      request,
    )
  }

  fun clear(context: Context) {
    val wm = WorkManager.getInstance(context)
    wm.cancelUniqueWork(PHOTO_SYNC_UNIQUE_ONCE)
    wm.cancelUniqueWork(PHOTO_SYNC_UNIQUE_PERIODIC)
    prefs(context).edit().clear().apply()
  }

  fun status(context: Context): JSONObject {
    val p = prefs(context)
    return JSONObject()
      .put("configured", !p.getString("token", null).isNullOrEmpty() && !p.getString("connectionId", null).isNullOrEmpty())
      .put("state", p.getString("state", "idle"))
      .put("scanned", p.getInt("scanned", 0))
      .put("uploaded", p.getInt("uploaded", 0))
      .put("skipped", p.getInt("skipped", 0))
      .put("failed", p.getInt("failed", 0))
      .put("lastSyncAtMs", p.getLong("lastSyncAtMs", 0L))
      .put("lastError", p.getString("lastError", ""))
  }
}

class PhotoCopyUploadWorker(
  context: Context,
  params: WorkerParameters,
) : Worker(context, params) {

  private fun hasPermission(permission: String): Boolean =
    applicationContext.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

  private fun canReadPhotos(): Boolean = when {
    Build.VERSION.SDK_INT >= 33 && hasPermission(READ_MEDIA_IMAGES) -> true
    Build.VERSION.SDK_INT >= 34 && hasPermission(READ_MEDIA_VISUAL_USER_SELECTED) -> true
    Build.VERSION.SDK_INT < 33 && hasPermission(READ_EXTERNAL_STORAGE) -> true
    else -> false
  }

  private fun isoUtc(ms: Long): String {
    val formatter = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
    formatter.timeZone = TimeZone.getTimeZone("UTC")
    return formatter.format(Date(ms))
  }

  private fun classifyTraits(bucket: String?, relativePath: String?): List<String> {
    val probe = listOfNotNull(bucket, relativePath).joinToString("/")
    return when {
      PHOTO_COPY_SCREENSHOT_RE.containsMatchIn(probe) -> listOf("screenshot")
      PHOTO_COPY_DOWNLOADED_RE.containsMatchIn(probe) -> listOf("downloaded")
      PHOTO_COPY_CAMERA_RE.containsMatchIn(probe) -> listOf("camera")
      else -> emptyList()
    }
  }

  private fun readExifLocation(id: Long): Pair<Double, Double>? {
    if (Build.VERSION.SDK_INT >= 29 && !hasPermission(ACCESS_MEDIA_LOCATION)) return null
    val baseUri = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id)
    val uri = if (Build.VERSION.SDK_INT >= 29) MediaStore.setRequireOriginal(baseUri) else baseUri
    return try {
      applicationContext.contentResolver.openInputStream(uri)?.use { stream ->
        val exif = ExifInterface(stream)
        val latLong = FloatArray(2)
        if (exif.getLatLong(latLong)) latLong[0].toDouble() to latLong[1].toDouble() else null
      }
    } catch (_: Exception) {
      null
    }
  }

  private fun readExifOrientation(id: Long): Int {
    val uri = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id)
    return try {
      applicationContext.contentResolver.openInputStream(uri)?.use { stream ->
        ExifInterface(stream).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
      } ?: ExifInterface.ORIENTATION_NORMAL
    } catch (_: Exception) {
      ExifInterface.ORIENTATION_NORMAL
    }
  }

  private fun compressPhoto(id: Long): Pair<ByteArray, String>? {
    val resolver = applicationContext.contentResolver
    val uri = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id)
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null

    val maxDim = maxOf(bounds.outWidth, bounds.outHeight)
    var sample = 1
    while (maxDim / (sample * 2) >= PHOTO_SYNC_MAX_EDGE) sample *= 2
    val decodeOpts = BitmapFactory.Options().apply { inSampleSize = sample }
    var bitmap = resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, decodeOpts) } ?: return null

    val orientation = readExifOrientation(id)
    val matrix = Matrix()
    when (orientation) {
      ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
      ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
      ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
    }
    val longEdge = maxOf(bitmap.width, bitmap.height)
    if (longEdge > PHOTO_SYNC_MAX_EDGE) {
      val scale = PHOTO_SYNC_MAX_EDGE.toFloat() / longEdge.toFloat()
      matrix.postScale(scale, scale)
    }
    if (!matrix.isIdentity) {
      val transformed = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
      if (transformed !== bitmap) bitmap.recycle()
      bitmap = transformed
    }

    val format = if (Build.VERSION.SDK_INT >= 30) Bitmap.CompressFormat.WEBP_LOSSY else Bitmap.CompressFormat.JPEG
    val mimeType = if (Build.VERSION.SDK_INT >= 30) "image/webp" else "image/jpeg"
    val qualities = intArrayOf(78, 68, 56, 44, 34)
    val out = ByteArrayOutputStream()
    try {
      for (q in qualities) {
        out.reset()
        bitmap.compress(format, q, out)
        if (out.size() in 1..PHOTO_SYNC_MAX_BYTES) return out.toByteArray() to mimeType
      }
      // Final fallback to JPEG at lower quality if WebP still exceeded ceiling.
      out.reset()
      bitmap.compress(Bitmap.CompressFormat.JPEG, 40, out)
      return if (out.size() in 1..PHOTO_SYNC_MAX_BYTES) out.toByteArray() to "image/jpeg" else null
    } finally {
      bitmap.recycle()
    }
  }

  private fun postJson(urlStr: String, token: String, payload: JSONObject): JSONObject? {
    val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
      requestMethod = "POST"
      connectTimeout = 15_000
      readTimeout = 30_000
      doOutput = true
      setRequestProperty("Authorization", "Bearer $token")
      setRequestProperty("Content-Type", "application/json; charset=utf-8")
    }
    return try {
      conn.outputStream.use { it.write(payload.toString().toByteArray(Charsets.UTF_8)) }
      if (conn.responseCode !in 200..299) null
      else conn.inputStream.bufferedReader(Charsets.UTF_8).use { JSONObject(it.readText()) }
    } finally {
      conn.disconnect()
    }
  }

  private fun uploadMultipart(
    urlStr: String,
    token: String,
    id: String,
    bytes: ByteArray,
    mimeType: String,
    metadata: JSONObject,
  ): Boolean {
    val boundary = "----YonderPhotoBoundary${UUID.randomUUID().toString().replace("-", "")}"
    val ext = if (mimeType == "image/webp") "webp" else "jpg"
    val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
      requestMethod = "POST"
      connectTimeout = 15_000
      readTimeout = 60_000
      doOutput = true
      setRequestProperty("Authorization", "Bearer $token")
      setRequestProperty("Content-Type", "multipart/form-data; boundary=$boundary")
    }
    return try {
      DataOutputStream(conn.outputStream).use { out ->
        out.writeBytes("--$boundary\r\n")
        out.writeBytes("Content-Disposition: form-data; name=\"metadata\"\r\n")
        out.writeBytes("Content-Type: application/json; charset=utf-8\r\n\r\n")
        out.write(metadata.toString().toByteArray(Charsets.UTF_8))
        out.writeBytes("\r\n--$boundary\r\n")
        out.writeBytes("Content-Disposition: form-data; name=\"file\"; filename=\"photo-$id.$ext\"\r\n")
        out.writeBytes("Content-Type: $mimeType\r\n\r\n")
        out.write(bytes)
        out.writeBytes("\r\n--$boundary--\r\n")
        out.flush()
      }
      conn.responseCode in 200..299
    } finally {
      conn.disconnect()
    }
  }

  override fun doWork(): Result {
    if (!hasCopyConsent()) {
      AndroidPhotoCopySync.clear(applicationContext)
      return Result.success()
    }
    val prefs = applicationContext.getSharedPreferences(PHOTO_SYNC_PREFS, Context.MODE_PRIVATE)
    val apiBase = prefs.getString("apiBase", null) ?: return Result.success()
    val token = prefs.getString("token", null) ?: return Result.success()
    val connectionId = prefs.getString("connectionId", null) ?: return Result.success()
    if (!canReadPhotos()) {
      prefs.edit().putString("state", "permission_denied").putString("lastError", "permission_denied").apply()
      return Result.success()
    }

    prefs.edit().putString("state", "running").putString("lastError", "").apply()
    val nowMs = System.currentTimeMillis()
    val cutoffMs = nowMs - PHOTO_SYNC_WINDOW_MS
    val cutoffSec = cutoffMs / 1000L

    val columns = buildList {
      add(MediaStore.Images.Media._ID)
      add(MediaStore.Images.Media.DATE_TAKEN)
      add(MediaStore.Images.Media.DATE_ADDED)
      add(MediaStore.Images.Media.BUCKET_DISPLAY_NAME)
      if (Build.VERSION.SDK_INT >= 29) add(MediaStore.Images.Media.RELATIVE_PATH)
      if (Build.VERSION.SDK_INT >= 30) add(MediaStore.Images.Media.IS_FAVORITE)
    }.toTypedArray()

    val selection = "(${MediaStore.Images.Media.DATE_TAKEN} >= ? OR ((${MediaStore.Images.Media.DATE_TAKEN} IS NULL OR ${MediaStore.Images.Media.DATE_TAKEN} = 0) AND ${MediaStore.Images.Media.DATE_ADDED} >= ?))"
    val selectionArgs = arrayOf(cutoffMs.toString(), cutoffSec.toString())
    val order = "${MediaStore.Images.Media.DATE_TAKEN} DESC, ${MediaStore.Images.Media.DATE_ADDED} DESC, ${MediaStore.Images.Media._ID} DESC"

    val candidates = mutableListOf<Pair<Long, JSONObject>>()
    try {
      applicationContext.contentResolver.query(
        MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
        columns,
        selection,
        selectionArgs,
        order,
      )?.use { cursor ->
        while (cursor.moveToNext() && candidates.size < PHOTO_SYNC_MAX_SCAN) {
          val id = cursor.getLong(0)
          val taken = if (cursor.isNull(1)) 0L else cursor.getLong(1)
          val added = if (cursor.isNull(2)) 0L else cursor.getLong(2) * 1000L
          val capturedMs = if (taken > 0L) taken else added
          if (capturedMs <= 0L) continue
          val bucket = if (cursor.isNull(3)) null else cursor.getString(3)
          val relativePath = if (Build.VERSION.SDK_INT >= 29 && !cursor.isNull(4)) cursor.getString(4) else null
          val favIdx = if (Build.VERSION.SDK_INT >= 30) 5 else -1
          val favorite = favIdx >= 0 && !cursor.isNull(favIdx) && cursor.getInt(favIdx) == 1
          val traits = classifyTraits(bucket, relativePath)
          if ("screenshot" in traits || "downloaded" in traits) continue

          val latLong = readExifLocation(id)
          val obj = JSONObject()
            .put("id", id.toString())
            .put("capturedAt", isoUtc(capturedMs))
            .put("mediaType", "photo")
            .put("albumName", bucket ?: JSONObject.NULL)
            .put("traits", JSONArray(traits))
            .put("favorite", favorite)
            .put("hasLocation", latLong != null)
          if (latLong != null) {
            obj.put("location", JSONObject().put("latitude", latLong.first).put("longitude", latLong.second))
          }
          candidates += id to obj
        }
      }
    } catch (error: Exception) {
      prefs.edit().putString("state", "error").putString("lastError", error.message ?: "scan_failed").apply()
      return Result.retry()
    }

    var uploaded = 0
    var skipped = 0
    var failed = 0
    val evaluateUrl = "$apiBase/v1/connectors/$connectionId/photo-copies/evaluate"
    val uploadUrl = "$apiBase/v1/connectors/$connectionId/photo-copies"

    for (batch in candidates.chunked(PHOTO_SYNC_BATCH_SIZE)) {
      if (isStopped) break
      val byId = batch.associate { it.first.toString() to it }
      val payload = JSONObject().put("candidates", JSONArray(batch.map { it.second }))
      val evaluated = try {
        postJson(evaluateUrl, token, payload)
      } catch (_: Exception) {
        null
      } ?: run {
        failed += batch.size
        continue
      }
      skipped += evaluated.optJSONArray("skipped")?.length() ?: 0
      val toUpload = evaluated.optJSONArray("upload") ?: continue
      for (i in 0 until toUpload.length()) {
        if (isStopped) break
        val itemId = toUpload.optJSONObject(i)?.optString("id") ?: continue
        val pair = byId[itemId] ?: continue
        try {
          val compressed = compressPhoto(pair.first)
          if (compressed == null) {
            failed += 1
            continue
          }
          val ok = uploadMultipart(uploadUrl, token, itemId, compressed.first, compressed.second, pair.second)
          if (ok) uploaded += 1 else failed += 1
        } catch (_: Exception) {
          failed += 1
        }
      }
    }

    prefs.edit()
      .putString("state", "idle")
      .putInt("scanned", candidates.size)
      .putInt("uploaded", uploaded)
      .putInt("skipped", skipped)
      .putInt("failed", failed)
      .putLong("lastSyncAtMs", System.currentTimeMillis())
      .putString("lastError", "")
      .apply()
    return Result.success()
  }
}
