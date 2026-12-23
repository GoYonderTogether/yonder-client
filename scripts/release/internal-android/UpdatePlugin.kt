// Build template for the isolated, release-signed Android channel only.
package net.yonderbot.app

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.system.Os
import android.system.OsConstants
import android.webkit.WebView
import androidx.activity.result.ActivityResult
import androidx.core.content.FileProvider
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.io.FileInputStream
import java.net.Proxy
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean
import javax.net.ssl.HttpsURLConnection
import kotlin.concurrent.thread
import org.json.JSONObject

private const val ORIGIN = "__INTERNAL_ORIGIN__"
private const val APP = "__INTERNAL_APP__"
private const val PIN = "__INTERNAL_CERT__"
private const val FEED = "$ORIGIN/__test/updates/android-aarch64/"
private val digestPattern = Regex("[0-9a-f]{64}")
private fun ByteArray.hex() = joinToString("") { "%02x".format(it.toInt() and 255) }
private fun sha(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes).hex()

class InternalUpdateProvider : FileProvider()

@InvokeArg
class InternalDownloadArgs {
  lateinit var sha256: String
  lateinit var onProgress: Channel
}

internal data class Offer(val version: String, val code: Long, val digest: String, val size: Long) {
  init {
    require(version.matches(Regex("""0\.(0|[1-9]\d{0,4})\.[1-9]\d{7}""")))
    require(code == version.substringAfterLast('.').toLong())
    require(digestPattern.matches(digest) && size in 1L..536870912L)
  }
  val name get() = "$digest.apk"
  fun publicInfo() = JSObject().apply {
    put("version", version)
    put("versionCode", code)
    put("sha256", digest)
    put("size", size)
  }
}

private data class Stage(val offer: Offer, val sessionHash: String)

@TauriPlugin
class UpdatePlugin(private val activity: Activity) : Plugin(activity) {
  private lateinit var view: WebView
  private val pm get() = activity.packageManager
  private val busy = AtomicBoolean(false)
  @Volatile private var stage: Stage? = null
  private var waiting = false
  private val directory get() = File(activity.cacheDir, "internal-updates").also {
    check((it.isDirectory || it.mkdir()) && it.canonicalFile == it)
  }

  override fun load(webView: WebView) { view = webView }

  private fun local(): Boolean {
    if (!::view.isInitialized || activity.isFinishing || activity.isDestroyed || activity.packageName != APP) return false
    val url = Uri.parse(view.url ?: return false)
    return (url.scheme == "https" || url.scheme == "http") && url.encodedAuthority == "tauri.localhost"
  }

  @Suppress("DEPRECATION")
  private fun packageVersion(apk: File? = null, offer: Offer? = null): Long {
    val modern = Build.VERSION.SDK_INT >= 28
    val flags = if (modern) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
    val info: PackageInfo = if (apk == null) pm.getPackageInfo(APP, flags)
      else requireNotNull(pm.getPackageArchiveInfo(apk.path, flags))
    check(info.packageName == APP)
    val signatures = if (modern) info.signingInfo?.apkContentsSigners else info.signatures
    check(sha(requireNotNull(signatures).single().toByteArray()) == PIN)
    val code = if (modern) info.longVersionCode else info.versionCode.toLong()
    if (offer != null) check(code == offer.code && info.versionName == offer.version)
    return code
  }

  // Same private no_backup file as internal_admin.rs. No WebView cookies, grants or caller headers.
  private fun session(): String {
    val root = activity.noBackupFilesDir
    check(root.canonicalFile == root && root.name == "no_backup" && root.parentFile?.name == APP)
    val path = File(root, "internal-admin-session")
    val fd = Os.open(path.path, OsConstants.O_RDONLY or OsConstants.O_CLOEXEC or OsConstants.O_NOFOLLOW or OsConstants.O_NONBLOCK, 0)
    try {
      val st = Os.fstat(fd)
      check(OsConstants.S_ISREG(st.st_mode) && st.st_uid == android.os.Process.myUid() &&
        st.st_mode and 63 == 0 && st.st_nlink == 1L && st.st_size == 64L)
      val bytes = ByteArray(64)
      check(Os.read(fd, bytes, 0, bytes.size) == bytes.size)
      return String(bytes, Charsets.US_ASCII).also { check(digestPattern.matches(it)) }
    } finally { Os.close(fd) }
  }

  private fun <T> request(token: String, file: String, receive: (HttpsURLConnection) -> T): T {
    val conn = URL(FEED + file).openConnection(Proxy.NO_PROXY) as HttpsURLConnection
    try {
      conn.instanceFollowRedirects = false
      conn.connectTimeout = 15000
      conn.readTimeout = 30000
      conn.useCaches = false
      conn.setRequestProperty("Origin", ORIGIN)
      conn.setRequestProperty("X-Yonder-Native", APP)
      conn.setRequestProperty("Cookie", "__Host-yonder_test=$token")
      conn.setRequestProperty("Accept-Encoding", "identity")
      return receive(conn)
    } finally { conn.disconnect() }
  }

  private fun current(token: String): Offer? = request(token, "latest.json") { conn ->
    if (conn.responseCode == 404) return@request null
    check(conn.responseCode == 200 && conn.contentLength in 1..32768)
    val bytes = ByteArray(conn.contentLength)
    java.io.DataInputStream(conn.inputStream).use { it.readFully(bytes) }
    val m = JSONObject(String(bytes, Charsets.UTF_8))
    val offer = Offer(m.getString("version"), m.getLong("versionCode"), m.getString("sha256"), m.getLong("size"))
    check(m.getString("url") == FEED + offer.name && token == session())
    offer
  }

  private fun runChecked(invoke: Invoke, work: (String, Long) -> Unit) {
    activity.runOnUiThread {
      if (!local() || waiting || !busy.compareAndSet(false, true)) {
        invoke.reject("internal update unavailable")
        return@runOnUiThread
      }
      thread {
        try { work(session(), packageVersion()) }
        catch (_: Exception) {
          stage = null
          invoke.reject("internal update unavailable")
        } finally { busy.set(false) }
      }
    }
  }

  @Command
  fun versionCode(invoke: Invoke) {
    activity.runOnUiThread {
      try {
        check(local())
        invoke.resolve(JSObject().apply { put("versionCode", packageVersion()) })
      } catch (_: Exception) { invoke.reject("internal update unavailable") }
    }
  }

  @Command
  fun latest(invoke: Invoke) = runChecked(invoke) { token, _ ->
    val offer = current(token)
    if (offer == null) invoke.resolve() else invoke.resolve(offer.publicInfo())
  }

  private fun validate(apk: File, offer: Offer) {
    val st = Os.lstat(apk.path)
    check(OsConstants.S_ISREG(st.st_mode) && st.st_uid == android.os.Process.myUid() &&
      st.st_mode and 63 == 0 && st.st_nlink == 1L && st.st_size == offer.size && apk.canonicalFile == apk)
    val hash = MessageDigest.getInstance("SHA-256")
    FileInputStream(apk).use { input ->
      val buf = ByteArray(65536)
      while (true) {
        val n = input.read(buf)
        if (n < 0) break
        hash.update(buf, 0, n)
      }
    }
    check(hash.digest().hex() == offer.digest)
    packageVersion(apk, offer)
  }

  @Command
  fun download(invoke: Invoke) = runChecked(invoke) { token, installed ->
    stage = null
    check(invoke.getArgs().length() == 2)
    val args = invoke.parseArgs(InternalDownloadArgs::class.java)
    val offer = requireNotNull(current(token))
    check(offer.digest == args.sha256 && offer.code > installed)
    val tmp = File.createTempFile("download-", ".apk", directory)
    try {
      Os.chmod(tmp.path, 384)
      request(token, offer.name) { conn ->
        check(conn.responseCode == 200 && conn.contentLength.toLong() == offer.size)
        conn.inputStream.use { input ->
          tmp.outputStream().use { output ->
            val buf = ByteArray(65536)
            var total = 0L
            var reported = 0L
            while (true) {
              val n = input.read(buf)
              if (n < 0) break
              total += n
              check(total <= offer.size)
              output.write(buf, 0, n)
              if (total - reported >= 262144 || total == offer.size) {
                check(session() == token)
                args.onProgress.sendObject(mapOf("downloaded" to total, "total" to offer.size))
                reported = total
              }
            }
            check(total == offer.size)
          }
        }
      }
      validate(tmp, offer)
      check(current(token) == offer)
      val target = File(directory, offer.name)
      if (target.exists()) {
        check(target.canonicalFile == target && target.isFile)
        if (runCatching { validate(target, offer) }.isFailure) check(target.delete())
      }
      if (!target.exists()) check(tmp.renameTo(target))
      directory.listFiles()?.filter { it != target && it.name.matches(Regex("[a-f0-9]{64}[.]apk")) }
        ?.forEach { if (it.isFile && it.canonicalFile == it) it.delete() }
      stage = Stage(offer, sha(token.toByteArray()))
      invoke.resolve()
    } finally { tmp.delete() }
  }

  @Command
  fun install(invoke: Invoke) = open(invoke, false)

  private fun open(invoke: Invoke, returning: Boolean) = runChecked(invoke) { token, installed ->
    val checked = requireNotNull(stage)
    val offer = checked.offer
    check(checked.sessionHash == sha(token.toByteArray()) && offer.code > installed)
    check(invoke.getArgs().length() == 1 && invoke.getArgs().getString("sha256") == offer.digest)
    val file = File(directory, offer.name)
    validate(file, offer)
    check(current(token) == offer)
    activity.runOnUiThread {
      try {
        check(local() && stage === checked && token == session())
        if (Build.VERSION.SDK_INT >= 26 && !pm.canRequestPackageInstalls()) {
          check(!returning)
          val settings = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.fromParts("package", APP, null))
          waiting = true
          startActivityForResult(invoke, settings, "installPermissionResult")
        } else {
          val uri = FileProvider.getUriForFile(activity, "$APP.internal.updates", file)
          activity.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
          invoke.resolve()
        }
      } catch (_: Exception) {
        waiting = false
        invoke.reject("internal update installer unavailable")
      }
    }
  }

  @ActivityCallback
  private fun installPermissionResult(invoke: Invoke, @Suppress("UNUSED_PARAMETER") result: ActivityResult) {
    if (!waiting) return
    waiting = false
    open(invoke, true)
  }
}
