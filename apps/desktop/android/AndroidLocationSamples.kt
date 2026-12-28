package net.yonderbot.app

import android.Manifest.permission.ACCESS_COARSE_LOCATION
import android.Manifest.permission.ACCESS_FINE_LOCATION
import android.app.Activity
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject

/** Main thread only. No permission request, disk storage, or service start. */
internal class AndroidLocationSamples(private val host: Activity) {
  private val handler = Handler(Looper.getMainLooper())
  private val manager = host.getSystemService(LocationManager::class.java)
  private var active: Session? = null

  private fun permission(name: String) = host.checkSelfPermission(name) == PackageManager.PERMISSION_GRANTED

  private inner class Session(val lease: String, val recording: Boolean) : LocationListener {
    val samples = mutableListOf<JSONObject>()
    val precise = permission(ACCESS_FINE_LOCATION)
    val started = SystemClock.elapsedRealtimeNanos()
    var expires = 0L
    var last = 0L
    val expiry = Runnable { stop() }

    fun allowed() = !host.isDestroyed && !host.isFinishing && permission(ACCESS_COARSE_LOCATION) &&
      precise == permission(ACCESS_FINE_LOCATION) && manager.isLocationEnabled

    fun renew() {
      expires = SystemClock.elapsedRealtime() + 120_000
      handler.removeCallbacks(expiry)
      handler.postDelayed(expiry, 120_000)
    }

    fun stop() {
      if (active !== this) return
      active = null
      handler.removeCallbacks(expiry)
      try { manager.removeUpdates(this) } catch (_: SecurityException) {}
    }

    override fun onLocationChanged(point: Location) {
      if (active !== this || !allowed() || SystemClock.elapsedRealtime() >= expires) return stop()
      if (point.elapsedRealtimeNanos < started || !point.hasAccuracy() || point.accuracy < 0 ||
          point.time - last < (if (recording) 5000L else 30000L)) return
      last = point.time
      samples.add(JSONObject().put("acquiredAtMs", point.time).put("latitude", point.latitude)
        .put("longitude", point.longitude).put("horizontalAccuracyMeters", point.accuracy.toDouble()))
      if (samples.size > 100) samples.removeAt(0)
    }
    override fun onProviderDisabled(provider: String) = stop()
    override fun onProviderEnabled(provider: String) {}
    @Deprecated("No longer called")
    override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
  }

  fun exchange(lease: String, mode: String): JSONObject {
    if (android.os.Build.VERSION.SDK_INT < 30) unavailable()
    require(lease.length == 36 && mode in setOf("history", "recording", "stop"))
    val old = active
    if (old != null && (!old.allowed() || SystemClock.elapsedRealtime() >= old.expires)) old.stop()
    if (mode != "stop" && active?.lease != lease) {
      active?.stop()
      val next = Session(lease, mode == "recording")
      if (!host.hasWindowFocus() || !next.allowed()) denied()
      val provider = if (next.precise && next.recording && manager.isProviderEnabled(LocationManager.GPS_PROVIDER))
        LocationManager.GPS_PROVIDER else LocationManager.NETWORK_PROVIDER
      if (!manager.isProviderEnabled(provider)) unavailable()
      manager.requestLocationUpdates(provider, if (next.recording) 10_000L else 900_000L, 0f, next, Looper.getMainLooper())
      active = next
    }
    val target = active?.takeIf { it.lease == lease } ?: unavailable()
    if (mode == "stop") target.stop() else target.renew()
    val reply = JSONObject().put("samples", JSONArray(target.samples))
    target.samples.clear()
    return reply
  }
}
