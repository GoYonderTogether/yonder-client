package net.yonderbot.app

import android.app.Activity
import android.app.AlarmManager
import android.app.Notification
import android.app.usage.UsageStatsManager
import android.content.Intent
import android.location.Geocoder
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.SystemClock
import android.provider.AlarmClock
import android.provider.Telephony.Sms
import android.service.notification.NotificationListenerService
import org.json.JSONObject
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit

internal class YonderResourceNotificationListener : NotificationListenerService() {
  override fun onListenerConnected() { current = this }
  override fun onListenerDisconnected() { if (current === this) current = null }
  override fun onDestroy() {
    if (current === this) current = null
    super.onDestroy()
  }

  companion object {
    @Volatile var current: YonderResourceNotificationListener? = null
      private set
  }
}

internal fun androidDeviceResources(host: Activity, operation: String, args: JSONObject): JSONObject = when (operation) {
  "android_clock_next" -> {
    val alarm = host.getSystemService(AlarmManager::class.java).nextAlarmClock
    if (alarm == null) result(operation) else single(operation, "triggerMs" to alarm.triggerTime)
  }
  "android_clock_alarm", "android_clock_timer" -> {
    val alarm = operation.endsWith("_alarm")
    val intent = Intent(if (alarm) AlarmClock.ACTION_SET_ALARM else AlarmClock.ACTION_SET_TIMER)
      .putExtra(AlarmClock.EXTRA_SKIP_UI, true)
    if (alarm) {
      intent.putExtra(AlarmClock.EXTRA_HOUR, args.long("hour", 0, 23).toInt())
      intent.putExtra(AlarmClock.EXTRA_MINUTES, args.long("minute", 0, 59).toInt())
    } else intent.putExtra(AlarmClock.EXTRA_LENGTH, args.long("seconds", 1, 86_400).toInt())
    args.optional("label", 200)?.let { intent.putExtra(AlarmClock.EXTRA_MESSAGE, it) }
    val open = FutureTask {
      if (!host.hasWindowFocus()) denied()
      try { host.startActivity(intent) } catch (_: android.content.ActivityNotFoundException) { unavailable() }
    }
    host.runOnUiThread(open)
    try { open.get(2, TimeUnit.SECONDS) }
    catch (error: java.util.concurrent.ExecutionException) { throw (error.cause as? Exception ?: error) }
    catch (error: java.util.concurrent.TimeoutException) {
      open.cancel(false)
      throw AndroidResourceFailure("timeout")
    }
    single(operation, "status" to "clock_request_dispatched")
  }
  "android_usage_list" -> {
    val (from, to) = args.interval()
    val stats = host.getSystemService(UsageStatsManager::class.java).queryAndAggregateUsageStats(from, to)
      .values.filter { it.totalTimeInForeground > 0 }
      .sortedWith(compareByDescending<android.app.usage.UsageStats> { it.totalTimeInForeground }.thenBy { it.packageName })
    val offset = args.pageOffset()
    val limit = args.pageLimit()
    result(operation, stats.drop(offset).take(limit).map {
      record("packageName" to it.packageName, "foregroundMs" to it.totalTimeInForeground,
        "firstBucketMs" to it.firstTimeStamp, "lastBucketMs" to it.lastTimeStamp)
    }, stats.size > offset + limit)
  }
  "android_notifications_list" -> {
    val listener = YonderResourceNotificationListener.current ?: unavailable()
    val notifications = listener.activeNotifications?.sortedWith(compareByDescending<android.service.notification.StatusBarNotification> {
      it.postTime
    }.thenBy { it.key }) ?: unavailable()
    val offset = args.pageOffset()
    val limit = args.pageLimit()
    result(operation, notifications.drop(offset).take(limit).map {
      val data = it.notification.extras
      record("packageName" to it.packageName, "postedMs" to it.postTime,
        "title" to data.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.take(200),
        "text" to (data.getCharSequence(Notification.EXTRA_BIG_TEXT) ?: data.getCharSequence(Notification.EXTRA_TEXT))?.toString()?.take(500))
    }, notifications.size > offset + limit)
  }
  "android_sms_list" -> {
    val (from, to) = args.interval()
    val address = args.optional("address", 100)
    val where = "${Sms.DATE} >= ? AND ${Sms.DATE} < ?" + if (address == null) "" else " AND ${Sms.ADDRESS} = ?"
    val input = listOfNotNull(from.toString(), to.toString(), address).toTypedArray()
    host.contentResolver.page(operation, args, Sms.CONTENT_URI,
      arrayOf(Sms._ID, Sms.ADDRESS, Sms.BODY, Sms.DATE, Sms.TYPE), where, input, "${Sms.DATE} DESC, ${Sms._ID} DESC") {
      record("id" to it.getString(0), "address" to it.string(1, 100), "text" to it.string(2, 500),
        "timeMs" to it.getLong(3), "type" to it.getInt(4))
    }
  }
  else -> unavailable()
}

// getCurrentLocation may return a cached point. Wait for the first new fix only, never a route.
private fun freshLocation(
  host: Activity, manager: LocationManager, provider: String, deadline: Long, allowed: () -> Boolean,
): Location {
  val startMs = System.currentTimeMillis()
  val started = SystemClock.elapsedRealtimeNanos()
  val timeoutMs = minOf(12_000L, deadline - startMs - 500L)
  if (timeoutMs <= 0 || !allowed()) throw AndroidResourceFailure("cancelled")
  val response = java.util.concurrent.CompletableFuture<Location?>()
  val listener = object : LocationListener {
    override fun onLocationChanged(point: Location) {
      val now = System.currentTimeMillis()
      if (point.elapsedRealtimeNanos !in started..SystemClock.elapsedRealtimeNanos() ||
          point.time !in startMs..now || now - point.time > 10_000 ||
          !point.hasAccuracy() || !point.accuracy.isFinite() || point.accuracy < 0 ||
          point.latitude !in -90.0..90.0 || point.longitude !in -180.0..180.0) return
      response.complete(point)
    }
    override fun onProviderDisabled(provider: String) { response.complete(null) }
  }
  try {
    manager.requestLocationUpdates(provider, 0L, 0f, host.mainExecutor, listener)
    while (true) {
      if (!allowed()) throw AndroidResourceFailure("cancelled")
      val remaining = timeoutMs - (SystemClock.elapsedRealtimeNanos() - started) / 1_000_000
      if (remaining <= 0 || System.currentTimeMillis() >= deadline) throw AndroidResourceFailure("timeout")
      try {
        return response.get(minOf(remaining, 250L), TimeUnit.MILLISECONDS) ?: unavailable()
      } catch (_: java.util.concurrent.TimeoutException) {
        // A cancelled chat must stop GPS even when the provider never emits a point.
      }
    }
  } finally {
    response.cancel(false)
    manager.removeUpdates(listener)
  }
}

internal fun currentLocation(host: Activity, operation: String, deadline: Long, address: Boolean, active: () -> Boolean): JSONObject {
  if (Build.VERSION.SDK_INT < 30) unavailable()
  val manager = host.getSystemService(LocationManager::class.java)
  if (!manager.isLocationEnabled) unavailable()
  val precise = hasPreciseAccess(host)
  val provider = if (precise && manager.isProviderEnabled(LocationManager.GPS_PROVIDER))
    LocationManager.GPS_PROVIDER else LocationManager.NETWORK_PROVIDER
  if (!manager.isProviderEnabled(provider)) unavailable()
  fun allowed() = host.hasWindowFocus() && !host.isDestroyed && !host.isFinishing &&
    precise == hasPreciseAccess(host) && active()
  val location = freshLocation(host, manager, provider, deadline, ::allowed)
  if (!allowed()) denied()
  val receipt = single(operation, "latitude" to location.latitude, "longitude" to location.longitude,
    "accuracyMeters" to location.accuracy.toDouble(), "timeMs" to location.time, "precisePermission" to precise)
  val budget = minOf(2500L, deadline - System.currentTimeMillis() - 500L)
  if (address && precise && budget > 0) {
    lookupAddress(host, location, budget)?.let { receipt.getJSONArray("items").getJSONObject(0).put("address", it) }
  }
  if (!allowed()) denied()
  return receipt
}

private fun hasPreciseAccess(host: Activity) =
  host.checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) == android.content.pm.PackageManager.PERMISSION_GRANTED

// Some devices have no geocoder or no network. An address is optional even for a precise fix.
@Suppress("DEPRECATION")
private fun lookupAddress(host: Activity, fix: Location, budget: Long): String? = try {
  if (!Geocoder.isPresent()) null else {
    val geocoder = Geocoder(host.applicationContext)
    val response = java.util.concurrent.CompletableFuture<String?>()
    if (Build.VERSION.SDK_INT >= 33) {
      geocoder.getFromLocation(fix.latitude, fix.longitude, 1, object : Geocoder.GeocodeListener {
        override fun onGeocode(addresses: MutableList<android.location.Address>) {
          response.complete(addresses.firstOrNull()?.getAddressLine(0))
        }
        override fun onError(errorMessage: String?) { response.complete(null) }
      })
    } else {
      java.util.concurrent.CompletableFuture.runAsync {
        if (!response.isDone) response.complete(runCatching {
          geocoder.getFromLocation(fix.latitude, fix.longitude, 1)?.firstOrNull()?.getAddressLine(0)
        }.getOrNull())
      }
    }
    try {
      response.get(budget, TimeUnit.MILLISECONDS)?.trim()?.replace(Regex("\\s+"), " ")?.takeIf { it.length in 1..240 }
    } finally { response.cancel(false) }
  }
} catch (_: Exception) { null }
