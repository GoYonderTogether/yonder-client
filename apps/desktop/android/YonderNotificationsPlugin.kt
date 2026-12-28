package net.yonderbot.app

import android.Manifest
import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Shader
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.webkit.WebView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.content.ContextCompat
import androidx.core.graphics.drawable.IconCompat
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
import java.io.ByteArrayOutputStream
import java.lang.ref.WeakReference
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale

// A channel's sound is fixed when the channel is created, so the old `messages` channel that existing
// installs already have can never learn the custom sound. A new id gives every install the new one.
// The server's FCM `channel_id` (apps/cloud/src/push-transport.ts) must name the same channel.
private const val CHANNEL = "messages-v2"
private const val SOUND_RESOURCE = "message"
private const val READ_TYPE = "read"
// High-priority data-only alert push handled directly by YonderFirebaseMessagingService.
private const val ALERT_TYPE = "alert"
private const val MAX_AVATAR_BYTES = 512 * 1024
private const val MAX_AVATAR_DIMENSION = 2048
private const val AVATAR_OUTPUT_SIZE = 192
private const val AVATAR_TIMEOUT_MS = 2500
private val AVATAR_URL_REGEX = Regex(
  """^https://(?:(?:preview\.)?yonderbot\.net|(?:cdn\.)?yonder\.zethai\.cn)/files/avatars/[a-zA-Z0-9_-]{1,128}/[a-f0-9]{16}\.(?:png|jpg|webp)(?:\?v=[a-f0-9]{12})?$"""
)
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
    ensureNotificationChannel(host)
    readTap(host.intent)
  }

  override fun onResume(activity: AppCompatActivity) {
    isForeground = true
  }

  override fun onPause(activity: AppCompatActivity) {
    isForeground = false
  }

  override fun onNewIntent(intent: Intent) {
    readTap(intent)
  }

  @Command
  fun setActiveConversation(invoke: Invoke) {
    val args = invoke.getArgs()
    val value = if (args.isNull("conversationId")) {
      null
    } else {
      args.optString("conversationId").takeIf(String::isNotBlank)
    }
    activeConversationId = value
    invoke.resolve()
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

    @Volatile
    var activeConversationId: String? = null

    @Volatile
    var isForeground: Boolean = false

    fun ensureNotificationChannel(context: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
      val manager = context.getSystemService(NotificationManager::class.java) ?: return
      val name = if (Locale.getDefault().language == "zh") "消息" else "Messages"
      val channel = NotificationChannel(CHANNEL, name, NotificationManager.IMPORTANCE_HIGH)
      // res/raw/message.wav is copied from apps/web/public/sounds by prepare-notifications.mjs. Without
      // it the channel keeps the system default sound.
      val sound = context.resources.getIdentifier(SOUND_RESOURCE, "raw", context.packageName)
      if (sound != 0) {
        channel.setSound(
          Uri.parse("${ContentResolver.SCHEME_ANDROID_RESOURCE}://${context.packageName}/$sound"),
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()
        )
      }
      manager.createNotificationChannel(channel)
    }

    private fun registration(token: String) = JSObject().put("provider", "fcm").put("token", token)

    fun tokenChanged(token: String) {
      active.get()?.let { plugin ->
        if (plugin.status() == "granted") plugin.trigger("token", registration(token))
      }
    }
  }
}

private fun readCoversNotification(read: Map<String, String>, recipient: String?, messageId: String?, at: String?): Boolean {
  if (recipient.isNullOrBlank() || recipient != read["recipientMemberId"] || messageId.isNullOrBlank()) return false
  val throughId = read["throughMessageId"]?.takeIf(String::isNotBlank) ?: return false
  fun timestamp(value: String?) = value?.takeIf { it.length in 1..18 && it.all { c -> c in '0'..'9' } }?.toLongOrNull()
  val messageAt = timestamp(at) ?: return false
  val throughAt = timestamp(read["throughAt"]) ?: return false
  return messageAt < throughAt || (messageAt == throughAt && messageId <= throughId)
}

class YonderFirebaseMessagingService : FirebaseMessagingService() {
  override fun onNewToken(token: String) {
    YonderNotificationsPlugin.tokenChanged(token)
  }

  override fun onMessageReceived(message: RemoteMessage) {
    val data = message.data
    when (data["type"]) {
      READ_TYPE -> handleRead(data)
      ALERT_TYPE -> handleAlert(data)
    }
  }

  private fun handleRead(data: Map<String, String>) {
    val conversationId = data["conversationId"]?.takeIf(String::isNotBlank) ?: return
    val manager = getSystemService(NotificationManager::class.java) ?: return
    manager.activeNotifications
      .filter { it.tag == conversationId }
      .filter {
        val extras = it.notification.extras
        readCoversNotification(data, extras.getString("recipientMemberId"), extras.getString("messageId"), extras.getString("messageAt"))
      }
      .forEach { manager.cancel(it.tag, it.id) }
  }

  private fun handleAlert(data: Map<String, String>) {
    val notificationId = data["notificationId"].orEmpty()
    val conversationId = data["conversationId"].orEmpty()
    val tag = conversationId.ifBlank { notificationId }
    if (tag.isBlank()) return

    val foreground = YonderNotificationsPlugin.isForeground
    if (foreground && conversationId.isNotBlank() && conversationId == YonderNotificationsPlugin.activeConversationId) {
      return
    }

    if (!NotificationManagerCompat.from(this).areNotificationsEnabled()) return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
      ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
    ) return

    val title = data["title"].orEmpty()
    val body = data["body"].orEmpty()
    if (title.isBlank() && body.isBlank()) return

    YonderNotificationsPlugin.ensureNotificationChannel(this)

    val launchIntent = Intent(this, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
      targetKeys.forEach { key ->
        data[key]?.takeIf(String::isNotBlank)?.let { putExtra(key, it) }
      }
      data["itemId"]?.takeIf(String::isNotBlank)?.let { putExtra("itemId", it) }
    }
    val id = tag.hashCode()
    val pendingIntent = PendingIntent.getActivity(
      this,
      id,
      launchIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    val smallIcon = applicationInfo.icon.takeIf { it != 0 } ?: android.R.drawable.sym_def_app_icon
    val builder = NotificationCompat.Builder(this, CHANNEL)
      .addExtras(Bundle().apply {
        for (key in listOf("recipientMemberId", "messageId", "messageAt")) putString(key, data[key])
      })
      .setSmallIcon(smallIcon)
      .setContentTitle(title)
      .setContentText(body)
      .setAutoCancel(true)
      .setSilent(foreground)
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setContentIntent(pendingIntent)

    val senderKind = data["senderKind"]
    val senderAvatarUrl = data["senderAvatarUrl"]?.takeIf(String::isNotBlank)
    if (senderKind == "bot" || senderAvatarUrl != null) {
      val avatar = senderAvatarUrl?.let { fetchCircularAvatar(it, senderKind == "bot") } ?: loadFallbackCircularIcon()
      val personBuilder = Person.Builder().setName(title)
      if (avatar != null) {
        personBuilder.setIcon(IconCompat.createWithBitmap(avatar))
        builder.setLargeIcon(avatar)
      }
      val person = personBuilder.build()
      builder.setStyle(
        NotificationCompat.MessagingStyle(person)
          .addMessage(body, System.currentTimeMillis(), person)
      )
    }

    runCatching {
      NotificationManagerCompat.from(this).notify(tag, id, builder.build())
    }
  }

  private fun fetchCircularAvatar(rawUrl: String, bot: Boolean): Bitmap? {
    if (!AVATAR_URL_REGEX.matches(rawUrl)) return null
    val url = runCatching { URL(rawUrl) }.getOrNull() ?: return null
    if (url.protocol != "https" || url.userInfo != null || url.port != -1) return null
    if (bot && (url.path.endsWith("/9cc9461519bfa928.png") || url.path.endsWith("/83b642d9c7a14146.png"))) return null

    var connection: HttpURLConnection? = null
    return try {
      connection = (url.openConnection() as? HttpURLConnection) ?: return null
      connection.instanceFollowRedirects = false
      connection.connectTimeout = AVATAR_TIMEOUT_MS
      connection.readTimeout = AVATAR_TIMEOUT_MS
      connection.useCaches = false
      connection.connect()

      val code = connection.responseCode
      if (code !in 200..299) return null
      if (connection.contentLengthLong > MAX_AVATAR_BYTES) return null

      val output = ByteArrayOutputStream()
      val chunk = ByteArray(8192)
      connection.inputStream.use { input ->
        while (true) {
          val read = input.read(chunk)
          if (read <= 0) break
          if (output.size() + read > MAX_AVATAR_BYTES) return null
          output.write(chunk, 0, read)
        }
      }
      val bytes = output.toByteArray()
      if (bytes.isEmpty()) return null

      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
      if (bounds.outWidth <= 0 || bounds.outHeight <= 0 ||
        bounds.outWidth > MAX_AVATAR_DIMENSION || bounds.outHeight > MAX_AVATAR_DIMENSION
      ) return null

      val decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return null
      val circular = makeCircularBitmap(decoded, bitmapOrientation { bytes.inputStream() })
      if (circular !== decoded) decoded.recycle()
      circular
    } catch (_: Exception) {
      null
    } finally {
      connection?.disconnect()
    }
  }

  private fun loadFallbackCircularIcon(): Bitmap? = runCatching {
    val iconRes = applicationInfo.icon.takeIf { it != 0 } ?: return null
    val drawable = ContextCompat.getDrawable(this, iconRes) ?: return null
    val raw = Bitmap.createBitmap(AVATAR_OUTPUT_SIZE, AVATAR_OUTPUT_SIZE, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(raw)
    drawable.setBounds(0, 0, AVATAR_OUTPUT_SIZE, AVATAR_OUTPUT_SIZE)
    drawable.draw(canvas)
    val circular = makeCircularBitmap(raw)
    if (circular !== raw) raw.recycle()
    circular
  }.getOrNull()

  private fun makeCircularBitmap(source: Bitmap, matrix: Matrix = Matrix()): Bitmap {
    val minSide = minOf(source.width, source.height).coerceAtLeast(1)
    val size = minOf(minSide, AVATAR_OUTPUT_SIZE)
    val output = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(output)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    val shader = BitmapShader(source, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP)
    val scale = size.toFloat() / minSide.toFloat()
    matrix.preTranslate(-source.width / 2f, -source.height / 2f)
    matrix.postScale(scale, scale)
    matrix.postTranslate(size / 2f, size / 2f)
    shader.setLocalMatrix(matrix)
    paint.shader = shader
    val radius = size / 2f
    canvas.drawCircle(radius, radius, radius, paint)
    return output
  }
}
