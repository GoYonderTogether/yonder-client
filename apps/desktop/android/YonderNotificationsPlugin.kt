package net.yonderbot.app

import android.Manifest
import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.ContentResolver
import android.content.Intent
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build
import android.webkit.WebView
import androidx.core.app.NotificationManagerCompat
import app.tauri.annotation.Command
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailabilityLight
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import java.lang.ref.WeakReference
import java.util.Locale

// A channel's sound is fixed when the channel is created, so the old `messages` channel that existing
// installs already have can never learn the custom sound. A new id gives every install the new one.
// The server's FCM `channel_id` (apps/cloud/src/push-transport.ts) must name the same channel.
private const val CHANNEL = "messages-v2"
private const val SOUND_RESOURCE = "message"
// The silent push after a read: { type: "read", conversationId }. Kept in one place.
private const val READ_TYPE = "read"
private val targetKeys = listOf("notificationId", "conversationId", "messageId", "recipientMemberId")

@TauriPlugin(permissions = [
  Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = "messages")
])
class YonderNotificationsPlugin(private val host: Activity) : Plugin(host) {
  private val manager get() = host.getSystemService(NotificationManager::class.java)
  private val permissionHistory get() = host.getSharedPreferences("message-notifications", 0)
  private var pendingOpen: JSObject? = null

  override fun load(webView: WebView) {
    active = WeakReference(this)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val name = if (Locale.getDefault().language == "zh") "消息" else "Messages"
      val channel = NotificationChannel(CHANNEL, name, NotificationManager.IMPORTANCE_HIGH)
      // res/raw/message.wav is copied from apps/web/public/sounds by prepare-notifications.mjs. Without
      // it the channel keeps the system default sound.
      val sound = host.resources.getIdentifier(SOUND_RESOURCE, "raw", host.packageName)
      if (sound != 0) {
        channel.setSound(
          Uri.parse("${ContentResolver.SCHEME_ANDROID_RESOURCE}://${host.packageName}/$sound"),
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()
        )
      }
      manager.createNotificationChannel(channel)
    }
    readTap(host.intent)
  }

  override fun onNewIntent(intent: Intent) {
    readTap(intent)
  }

  private fun readTap(intent: Intent?) {
    if (intent == null) return
    val values = targetKeys.map { intent.getStringExtra(it)?.takeIf(String::isNotBlank) ?: return }
    val itemId = intent.getStringExtra("itemId")?.takeIf(String::isNotBlank)
    targetKeys.forEach { intent.removeExtra(it) }
    intent.removeExtra("itemId")
    pendingOpen = JSObject().apply {
      targetKeys.zip(values).forEach { (key, value) -> put(key, value) }
      if (itemId != null) put("itemId", itemId)
    }
    trigger("open", JSObject())
  }

  @Command
  fun takeOpen(invoke: Invoke) {
    host.runOnUiThread {
      val target = pendingOpen
      pendingOpen = null
      if (target == null) invoke.resolve() else invoke.resolve(target)
    }
  }

  private fun channelBlocked() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
    manager.getNotificationChannel(CHANNEL)?.importance == NotificationManager.IMPORTANCE_NONE

  private fun pushSupported(): Boolean {
    if (FirebaseApp.getApps(host).none { it.name == FirebaseApp.DEFAULT_APP_NAME }) return false
    // The app still receives live messages over its socket. Don't solicit a system
    // permission for a channel this build or this device cannot register.
    return when (GoogleApiAvailabilityLight.getInstance().isGooglePlayServicesAvailable(host)) {
      ConnectionResult.SERVICE_MISSING, ConnectionResult.SERVICE_INVALID, ConnectionResult.SERVICE_DISABLED -> false
      else -> true // During updates, keep the current registration and allow the normal retry.
    }
  }

  private fun status(): String {
    if (!pushSupported()) return "unsupported"
    if (NotificationManagerCompat.from(host).areNotificationsEnabled()) {
      if (channelBlocked()) return "denied"
      permissionHistory.edit().putBoolean("requested", true).apply()
      return "granted"
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
      !permissionHistory.getBoolean("requested", false) &&
      !host.shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS)
    ) return "default"
    return "denied"
  }

  @Command
  fun openSettings(invoke: Invoke) {
    val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      if (NotificationManagerCompat.from(host).areNotificationsEnabled() && channelBlocked()) {
        Intent(android.provider.Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
          .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, host.packageName)
          .putExtra(android.provider.Settings.EXTRA_CHANNEL_ID, CHANNEL)
      } else Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
        .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, host.packageName)
    } else {
      Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${host.packageName}"))
    }
    host.runOnUiThread {
      invoke.resolveObject(runCatching { host.startActivity(intent) }.isSuccess)
    }
  }

  @Command
  fun permissionStatus(invoke: Invoke) {
    invoke.resolveObject(status())
  }

  @Command
  fun requestPermission(invoke: Invoke) {
    val current = status()
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || current != "default") {
      invoke.resolveObject(current == "granted")
      return
    }
    permissionHistory.edit().putBoolean("requested", true).apply()
    requestPermissionForAlias("messages", invoke, "permissionResult")
  }

  @PermissionCallback
  fun permissionResult(invoke: Invoke) {
    invoke.resolveObject(status() == "granted")
  }

  @Command
  fun pushRegistration(invoke: Invoke) {
    if (!pushSupported()) {
      invoke.resolve()
      return
    }
    val messaging = FirebaseMessaging.getInstance()
    val granted = status() == "granted"
    messaging.isAutoInitEnabled = granted
    if (!granted) {
      invoke.resolve()
      return
    }
    messaging.token.addOnCompleteListener { result ->
      if (result.isSuccessful && status() == "granted") invoke.resolve(registration(result.result))
      else invoke.resolve()
    }
  }

  companion object {
    @Volatile
    private var active = WeakReference<YonderNotificationsPlugin>(null)

    private fun registration(token: String) = JSObject().put("provider", "fcm").put("token", token)

    fun tokenChanged(token: String) {
      active.get()?.let { plugin ->
        if (plugin.status() == "granted") plugin.trigger("token", registration(token))
      }
    }
  }
}

// The SDK displays notification+data pushes in the background. In the foreground the realtime
// connection updates messages and unread counts without showing a reminder.
class YonderFirebaseMessagingService : FirebaseMessagingService() {
  override fun onNewToken(token: String) {
    YonderNotificationsPlugin.tokenChanged(token)
  }

  // The background alert is displayed by the SDK, so this class never sees it and cannot keep a map
  // from notification to conversation. The server therefore tags each alert with its conversationId
  // (`android.notification.tag`), and the data-only read push takes that conversation's banner down
  // by the same tag. An alert tagged with a notification id is simply left in place.
  override fun onMessageReceived(message: RemoteMessage) {
    val data = message.data
    if (data["type"] != READ_TYPE) return
    val conversationId = data["conversationId"]?.takeIf(String::isNotBlank) ?: return
    val manager = getSystemService(NotificationManager::class.java) ?: return
    manager.activeNotifications
      .filter { it.tag == conversationId }
      .forEach { manager.cancel(it.tag, it.id) }
  }
}
