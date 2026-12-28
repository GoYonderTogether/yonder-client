package net.yonderbot.app

import android.Manifest.permission.*
import android.app.Activity
import android.app.AlertDialog
import android.app.AppOpsManager
import android.app.NotificationManager
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.content.OperationApplicationException
import android.net.Uri
import android.os.Build
import android.provider.Settings
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import androidx.activity.result.ActivityResult
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicReference
import java.util.concurrent.atomic.AtomicBoolean

@TauriPlugin(permissions = [
  Permission(strings = [READ_CALENDAR], alias = "calendar"),
  Permission(strings = [WRITE_CALENDAR], alias = "calendarWrite"),
  Permission(strings = [READ_CONTACTS], alias = "contacts"),
  Permission(strings = [WRITE_CONTACTS], alias = "contactsWrite"),
  Permission(strings = [ACCESS_COARSE_LOCATION, ACCESS_FINE_LOCATION], alias = "location"),
  Permission(strings = [READ_MEDIA_IMAGES], alias = "photos"),
  Permission(strings = [READ_EXTERNAL_STORAGE], alias = "photosLegacy"),
  Permission(strings = [READ_SMS], alias = "sms"),
])
class YonderAndroidResourcesPlugin(private val host: Activity) : Plugin(host) {
  init {
    // Retire schedules from builds that treated photo access as copy consent.
    AndroidPhotoCopySync.clear(host)
  }

  private val samples by lazy { AndroidLocationSamples(host) }

  @Command
  fun locationSamples(invoke: Invoke) {
    host.runOnUiThread {
      onTool(invoke) {
        val args = invoke.getArgs()
        val batch = samples.exchange(args.getString("lease"), args.getString("mode"))
        invoke.resolve(JSObject(batch.toString()))
      }
    }
  }

  private val prefs = host.getSharedPreferences("yonder_android_resources", Activity.MODE_PRIVATE)
  private val worker = Executors.newSingleThreadExecutor()
  private val prepared = mutableMapOf<String, Pair<Uri?, Long>>()
  private val pending = ConcurrentHashMap<String, AtomicBoolean>()
  private val writeAnswers = ConcurrentHashMap<String, CompletableFuture<Boolean>>()
  private val ids = setOf("clock", "usage", "calendar", "contacts", "files", "location", "notifications", "photos", "sms")
  private val treeFlags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION

  private fun context(args: JSONObject): String {
    val value = args.getJSONObject("context")
    val owner = value.getString("ownerId")
    val device = value.getString("deviceId")
    require(Regex("[a-z]+_[A-Z0-9]{26}").matches(owner) && Regex("dev_[A-Z0-9]{26}").matches(device))
    return "$owner:$device:"
  }

  private fun connection(value: String): String {
    require(Regex("con_[A-Z0-9]{26}").matches(value))
    return value
  }

  private fun connector(value: String): String {
    require(value.startsWith("android-") && value.removePrefix("android-") in ids)
    return value.removePrefix("android-")
  }

  private fun permission(permission: String): Boolean =
    host.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

  private fun smsSupported(): Boolean =
    host.packageManager.getPackageInfo(host.packageName, PackageManager.GET_PERMISSIONS)
      .requestedPermissions?.contains(READ_SMS) == true

  private fun hasTree(uri: Uri?) = uri != null && host.contentResolver.persistedUriPermissions.any {
    it.uri == uri && it.isReadPermission && it.isWritePermission
  }

  private fun photosAccessMode(): String? = when {
    Build.VERSION.SDK_INT >= 33 && permission(READ_MEDIA_IMAGES) -> "full"
    Build.VERSION.SDK_INT >= 34 && permission(READ_MEDIA_VISUAL_USER_SELECTED) -> "limited"
    Build.VERSION.SDK_INT < 33 && permission(READ_EXTERNAL_STORAGE) -> "full"
    else -> null
  }

  private fun granted(id: String, tree: Uri? = null): Boolean = when (id) {
    "clock" -> true
    "usage" -> host.getSystemService(AppOpsManager::class.java)
      .checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, host.applicationInfo.uid, host.packageName) == AppOpsManager.MODE_ALLOWED
    "calendar" -> permission(READ_CALENDAR)
    "contacts" -> permission(READ_CONTACTS)
    "files" -> hasTree(tree)
    "location" -> permission(ACCESS_COARSE_LOCATION)
    "notifications" -> Build.VERSION.SDK_INT >= 27 && host.getSystemService(NotificationManager::class.java)
      .isNotificationListenerAccessGranted(ComponentName(host, YonderResourceNotificationListener::class.java))
    "photos" -> photosAccessMode() != null
    "sms" -> smsSupported() && permission(READ_SMS)
    else -> false
  }

  private fun tree(grant: JSONObject) = grant.optString("tree").takeIf { it.isNotEmpty() }?.let(Uri::parse)

  private fun onTool(invoke: Invoke, call: () -> Unit) {
    try { call() }
    catch (error: AndroidResourceFailure) { invoke.reject(error.message ?: "read_failed") }
    catch (_: SecurityException) { invoke.reject("permission_denied") }
    catch (_: OperationApplicationException) { invoke.reject("operation_failed") }
    catch (_: IllegalArgumentException) { invoke.reject("path_invalid") }
    catch (_: java.io.FileNotFoundException) { invoke.reject("not_found") }
    catch (error: Exception) {
      android.util.Log.e("YonderAndroidResources", "tool failed", error)
      invoke.reject("read_failed")
    }
  }

  @Command
  fun statuses(invoke: Invoke) = onTool(invoke) {
    val out = JSONObject()
    for (id in ids) out.put("android-$id", when {
      (id == "sms" && !smsSupported()) || (id == "location" && Build.VERSION.SDK_INT < 30) ||
        (id == "notifications" && Build.VERSION.SDK_INT < 27) -> "unsupported"
      id == "photos" && photosAccessMode() == "limited" -> "limited"
      id == "files" && host.contentResolver.persistedUriPermissions.any { it.isReadPermission && it.isWritePermission } -> "granted"
      granted(id) -> "granted"
      else -> "undetermined"
    })
    invoke.resolve(JSObject(out.toString()))
  }

  private fun prepared(invoke: Invoke, tree: Uri? = null) {
    val args = invoke.getArgs()
    val id = connector(args.getString("connectorId"))
    if (id != "files" && !granted(id, tree)) denied()
    synchronized(prepared) {
      val now = android.os.SystemClock.elapsedRealtime()
      prepared.values.removeAll { it.second <= now }
      prepared[context(args) + id] = tree to (now + 60_000)
    }
    invoke.resolveObject(true)
  }

  private fun permissionSettings(id: String): Intent = when (id) {
    "usage" -> Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS)
    "notifications" -> Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
    "calendar", "contacts", "location", "photos", "sms" ->
      Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${host.packageName}"))
    else -> throw AndroidResourceFailure("unavailable")
  }

  @Command
  fun openSettings(invoke: Invoke) {
    host.runOnUiThread {
      onTool(invoke) {
        if (!host.hasWindowFocus()) denied()
        val id = connector(invoke.getArgs().getString("connectorId"))
        host.startActivity(permissionSettings(id))
        invoke.resolve()
      }
    }
  }

  @Command
  fun prepare(invoke: Invoke) {
    host.runOnUiThread {
      onTool(invoke) {
        val id = connector(invoke.getArgs().getString("connectorId"))
        if (!host.hasWindowFocus()) throw AndroidResourceFailure("permission_denied")
        if (granted(id)) prepared(invoke)
        else when (id) {
          "calendar", "contacts", "location", "sms" -> {
            if (id == "sms" && !smsSupported()) throw AndroidResourceFailure("unavailable")
            requestPermissionForAlias(id, invoke, "permissionResult")
          }
          "photos" -> requestPermissionForAlias(
            if (Build.VERSION.SDK_INT >= 33) "photos" else "photosLegacy",
            invoke,
            "permissionResult",
          )
          "usage", "notifications" -> startActivityForResult(invoke, permissionSettings(id), "settingsResult")
          "files" -> startActivityForResult(invoke, Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(
            treeFlags or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION), "treeResult")
          else -> throw AndroidResourceFailure("unavailable")
        }
      }
    }
  }

  @PermissionCallback
  fun permissionResult(invoke: Invoke) = onTool(invoke) { prepared(invoke) }

  @ActivityCallback
  fun settingsResult(invoke: Invoke, result: ActivityResult) = onTool(invoke) { prepared(invoke) }

  @ActivityCallback
  fun treeResult(invoke: Invoke, result: ActivityResult) = onTool(invoke) {
    val data = result.data
    val uri = data?.data
    if (result.resultCode == Activity.RESULT_CANCELED) throw AndroidResourceFailure("cancelled")
    if (result.resultCode != Activity.RESULT_OK || data == null || uri == null || data.flags and treeFlags != treeFlags)
      throw AndroidResourceFailure("permission_denied")
    prepared(invoke, uri)
  }

  @Command
  fun authorize(invoke: Invoke) = onTool(invoke) {
    val args = invoke.getArgs()
    val key = context(args)
    val id = connector(args.getString("connectorId"))
    val ref = connection(args.getString("id"))
    require(args.getInt("revision") > 0)
    val tree = if (args.optBoolean("restoreLocation", false)) {
      // Only an existing location permission may be rebound without a foreground permission request.
      if (id != "location" || Build.VERSION.SDK_INT < 30 || !host.hasWindowFocus() || !granted(id)) denied()
      null
    } else {
      val (selected, expires) = synchronized(prepared) { prepared.remove(key + id) } ?: denied()
      if (expires <= android.os.SystemClock.elapsedRealtime()) denied()
      selected
    }
    if (tree != null) host.contentResolver.takePersistableUriPermission(tree, treeFlags)
    if (!granted(id, tree)) denied()
    val entry = JSONObject().put("connector", id).put("revision", args.getInt("revision")).put("tree", tree?.toString())
    if (!prefs.edit().putString(key + ref, entry.toString()).commit()) {
      if (tree != null && prefs.all.values.none { it is String && this.tree(JSONObject(it)) == tree })
        host.contentResolver.releasePersistableUriPermission(tree, treeFlags)
      throw AndroidResourceFailure("operation_failed")
    }
    invoke.resolveObject(true)
  }

  @Command
  fun revoke(invoke: Invoke) = onTool(invoke) {
    val args = invoke.getArgs()
    val key = context(args) + connection(args.getString("connectionId"))
    revoke(key)
    invoke.resolveObject(true)
  }

  private fun revoke(key: String) {
    val entry = prefs.getString(key, null)?.let(::JSONObject)
    if (!prefs.edit().remove(key).commit()) throw AndroidResourceFailure("operation_failed")
    if (entry?.optString("connector") == "photos") AndroidPhotoCopySync.clear(host)
    val uri = entry?.let(::tree) ?: return
    if (prefs.all.values.none { it is String && tree(JSONObject(it)) == uri } && hasTree(uri))
      host.contentResolver.releasePersistableUriPermission(uri, treeFlags)
  }

  @Command
  fun configurePhotoCopySync(invoke: Invoke) = onTool(invoke) {
    val args = invoke.getArgs()
    val startNow = args.optBoolean("startNow", true)
    AndroidPhotoCopySync.configure(host, args.getJSONObject("config"), startNow)
    invoke.resolve(JSObject(AndroidPhotoCopySync.status(host).toString()))
  }

  @Command
  fun syncPhotoCopies(invoke: Invoke) = onTool(invoke) {
    AndroidPhotoCopySync.enqueueNow(host)
    invoke.resolve(JSObject(AndroidPhotoCopySync.status(host).toString()))
  }

  @Command
  fun photoCopySyncStatus(invoke: Invoke) = onTool(invoke) {
    invoke.resolve(JSObject(AndroidPhotoCopySync.status(host).toString()))
  }

  @Command
  fun clearPhotoCopySync(invoke: Invoke) = onTool(invoke) {
    AndroidPhotoCopySync.clear(host)
    invoke.resolveObject(true)
  }

  @Command
  fun ready(invoke: Invoke) = onTool(invoke) {
    val args = invoke.getArgs()
    val prefix = context(args)
    val listed = args.getJSONArray("connections")
    val out = JSONArray()
    for (index in 0 until listed.length()) {
      val row = listed.getJSONObject(index)
      val ref = connection(row.getString("id"))
      val grant = prefs.getString(prefix + ref, null)?.let(::JSONObject) ?: continue
      val id = connector(row.getString("connectorId"))
      if (id == grant.optString("connector") && row.getInt("revision") == grant.optInt("revision") &&
          granted(id, tree(grant)) && (id != "notifications" || YonderResourceNotificationListener.current != null)) {
        val entry = JSONObject().put("id", ref).put("revision", grant.getInt("revision"))
          .put("toolsVersion", if (id == "location") 16 else 12)
        if (id == "photos" && photosAccessMode() == "limited") entry.put("accessMode", "limited")
        out.put(entry)
      }
    }
    invoke.resolve(JSObject(record("connections" to out).toString()))
  }

  @Command
  fun cancel(invoke: Invoke) = onTool(invoke) {
    val id = invoke.getArgs().getString("id")
    pending[id]?.set(true)
    writeAnswers[id]?.complete(false)
    invoke.resolveObject(true)
  }

  @PermissionCallback
  fun writePermissionResult(invoke: Invoke) {
    val command = invoke.getArgs().getJSONObject("command")
    val id = connector(command.getString("connectorId"))
    writeAnswers[command.getString("id")]?.complete(permission(if (id == "calendar") WRITE_CALENDAR else WRITE_CONTACTS))
  }

  private fun confirmWrite(invoke: Invoke, commandId: String, id: String, preview: AndroidWritePreview, remainingMs: Long) {
    if (remainingMs <= 0) throw AndroidResourceFailure("cancelled")
    val answer = CompletableFuture<Boolean>()
    writeAnswers[commandId] = answer
    val dialog = AtomicReference<AlertDialog?>()
    val requiredPermission = if (id == "calendar") WRITE_CALENDAR else WRITE_CONTACTS
    host.runOnUiThread {
      if (!host.hasWindowFocus() || answer.isDone || pending[commandId]?.get() != false) {
        answer.complete(false)
        return@runOnUiThread
      }
      try {
        dialog.set(AlertDialog.Builder(host)
          .setTitle(preview.title)
          .setMessage(preview.details)
          .setNegativeButton(android.R.string.cancel) { _, _ -> answer.complete(false) }
          .setPositiveButton(if (Locale.getDefault().language == "zh") "允许这次" else "Allow once") { _, _ ->
            if (answer.isDone || pending[commandId]?.get() != false) return@setPositiveButton
            if (permission(requiredPermission)) answer.complete(true)
            else try {
              requestPermissionForAlias("${id}Write", invoke, "writePermissionResult")
            } catch (_: Exception) {
              answer.complete(false)
            }
          }
          .setOnCancelListener { answer.complete(false) }
          .show())
      } catch (_: Exception) {
        answer.complete(false)
      }
    }
    try {
      if (!answer.get(remainingMs, TimeUnit.MILLISECONDS) || !permission(requiredPermission)) denied()
    } catch (_: TimeoutException) {
      throw AndroidResourceFailure("timeout")
    } finally {
      answer.complete(false)
      writeAnswers.remove(commandId, answer)
      host.runOnUiThread { dialog.getAndSet(null)?.dismiss() }
    }
  }

  @Command
  fun execute(invoke: Invoke) = onTool(invoke) {
    val args = invoke.getArgs()
    val command = args.getJSONObject("command")
    val commandId = command.getString("id")
    require(Regex("cmd_[A-Z0-9]{26}").matches(commandId))
    val cancelled = AtomicBoolean()
    if (pending.putIfAbsent(commandId, cancelled) != null) throw AndroidResourceFailure("cancelled")
    worker.execute {
      try {
        onTool(invoke) {
          val id = connector(command.getString("connectorId"))
          val operation = command.getString("operation")
          if (command.getString("deviceId") != args.getJSONObject("context").getString("deviceId") ||
              command.getString("scope") != "device" || command.getString("path") != "" ||
              !operation.startsWith("android_${id}_")) denied()
          if (cancelled.get() || command.getLong("expiresAtMs") <= System.currentTimeMillis())
            throw AndroidResourceFailure("cancelled")
          val key = context(args) + connection(command.getString("connectionId"))
          val grant = prefs.getString(key, null)?.let(::JSONObject) ?: denied()
          val tree = tree(grant)
          if (grant.optString("connector") != id || command.getInt("revision") != grant.optInt("revision") ||
              !granted(id, tree) || !host.hasWindowFocus()) denied()
          val data = command.optJSONObject("args")?.optJSONObject("android") ?: JSONObject()
          androidWritePreview(host, operation, data)?.let {
            confirmWrite(invoke, commandId, id, it, command.getLong("expiresAtMs") - System.currentTimeMillis())
            if (cancelled.get() || command.getLong("expiresAtMs") <= System.currentTimeMillis())
              throw AndroidResourceFailure("cancelled")
            if (host.isFinishing || host.isDestroyed || prefs.getString(key, null) != grant.toString() || !granted(id, tree)) denied()
          }
          val result = when (id) {
            "calendar" -> androidCalendar(host, operation, data)
            "contacts" -> androidContacts(host, operation, data)
            "files" -> androidFiles(host, tree!!, operation, data)
            "photos" -> androidPhotos(host, operation, data)
            "location" -> {
              if (operation != "android_location_current") denied()
              val address = command.optJSONObject("args")?.opt("includeAddress") == true
              currentLocation(host, operation, command.getLong("expiresAtMs"), address) {
                !cancelled.get() && prefs.getString(key, null) == grant.toString() && granted(id, tree)
              }
            }
            else -> androidDeviceResources(host, operation, data)
          }
          if (cancelled.get() || command.getLong("expiresAtMs") <= System.currentTimeMillis())
            throw AndroidResourceFailure("cancelled")
          if (prefs.getString(key, null) != grant.toString() || !granted(id, tree)) denied()
          invoke.resolve(JSObject(result.toString()))
        }
      } finally {
        pending.remove(commandId, cancelled)
      }
    }
  }
}
