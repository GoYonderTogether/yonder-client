package net.yonder.backgroundtasks

import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Base64
import org.json.JSONObject
import java.io.File
import java.net.URI
import java.net.URL
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

internal const val MAX_PART_SIZE = 2 * 1024 * 1024

internal fun signedDestination(raw: String): URL {
    val uri = URI(raw)
    require(uri.scheme == "https" && uri.rawUserInfo == null && uri.rawFragment == null)
    require(uri.port == -1 || uri.port == 443)
    val host = requireNotNull(uri.host).lowercase()
    require(host == "media.yonder.zethai.cn" || host.matches(Regex("""[a-z0-9-]+[.]oss(-[a-z0-9-]+)?[.]aliyuncs[.]com""")))
    return uri.toURL()
}

// Only the application owns these transient byte copies. The outbox owns recovery
// and obtains a fresh server plan after process death. Never persist a signed URL.
internal class UploadQueue private constructor(private val context: Context) {
    companion object {
        private var instance: UploadQueue? = null
        @Synchronized fun get(context: Context): UploadQueue =
            instance ?: UploadQueue(context.applicationContext).also { instance = it }
    }

    private val files = Executors.newSingleThreadExecutor()
    private val root = File(context.noBackupFilesDir, "outgoing-parts")
    private val active = ConcurrentHashMap<String, Upload>()

    init {
        files.execute { root.deleteRecursively() }
    }

    fun find(id: String): Upload? = active[id]

    fun submit(command: String, read: () -> JSONObject, reply: (TransferResult) -> Unit) {
        files.execute {
            val args = runCatching { read() }.getOrNull()
            val id = args?.optString("id").orEmpty()
            if (args == null || runCatching { UUID.fromString(id).toString() }.getOrNull() != id) {
                reply(TransferResult("failed"))
                return@execute
            }
            val folder = File(root, id)
            if (command == "cancel") {
                val upload = active[id]
                if (upload == null) folder.deleteRecursively() else upload.cancel()
                reply(TransferResult("ok"))
                return@execute
            }
            if (active.containsKey(id)) {
                reply(TransferResult("failed"))
                return@execute
            }
            try {
                when (command) {
                    "stage" -> {
                        val number = args.getInt("number")
                        require(number in 1..512)
                        val encoded = args.getString("data")
                        require(encoded.length <= (MAX_PART_SIZE + 2) / 3 * 4)
                        val bytes = Base64.decode(encoded, Base64.NO_WRAP)
                        require(bytes.size in 1..MAX_PART_SIZE)
                        check(folder.isDirectory || folder.mkdirs())
                        val file = File(folder, number.toString())
                        check(file.createNewFile())
                        file.writeBytes(bytes)
                        reply(TransferResult("ok"))
                    }
                    "run" -> {
                        val relay = args.optJSONObject("relay")
                        val requests = if (relay != null) {
                            val count = relay.getInt("count")
                            require(count in 1..512)
                            val endpoint = relay.getString("url")
                            if (endpoint != "https://yonderbot.net/v1/attachments" &&
                                endpoint != "https://yonder.zethai.cn/v1/attachments") {
                                folder.deleteRecursively()
                                reply(TransferResult("unsupported"))
                                return@execute
                            }
                            val headers = relayHeaders(relay.getJSONObject("headers"))
                            listOf(Request(URL(endpoint), (1..count).map { part(folder, it) }, headers))
                        } else {
                            val parts = args.getJSONArray("parts")
                            require(parts.length() in 1..512)
                            val seen = mutableSetOf<Int>()
                            (0 until parts.length()).map {
                                val item = parts.getJSONObject(it)
                                val number = item.getInt("number")
                                require(seen.add(number))
                                Request(signedDestination(item.getString("url")), listOf(part(folder, number)))
                            }
                        }
                        start(id, requests, args.getBoolean("chinese"), reply)
                    }
                    else -> error("unknown command")
                }
            } catch (_: Exception) {
                folder.deleteRecursively()
                reply(TransferResult("failed"))
            }
        }
    }

    private fun part(folder: File, number: Int): File {
        val file = File(folder, number.toString())
        require(number in 1..512 && file.length() in 1L..MAX_PART_SIZE.toLong())
        return file
    }

    // Called on the staging queue after the bridge has validated every destination.
    internal fun start(id: String, requests: List<Request>, chinese: Boolean, reply: (TransferResult) -> Unit) {
        val folder = File(root, id)
        val upload = Upload(id, requests, chinese) { status ->
            files.execute {
                folder.deleteRecursively()
                active.remove(id)
                reply(status)
            }
        }
        check(active.putIfAbsent(id, upload) == null)
        try {
            // Only an opaque task ID crosses the system service boundary.
            val intent = Intent(context, UploadService::class.java).putExtra("id", id)
            val service = if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent)
                          else context.startService(intent)
            checkNotNull(service)
        } catch (_: RuntimeException) {
            // For example, Android refused a new foreground service after the UI went away.
            upload.finish(TransferResult("unsupported"))
        }
    }
}

internal fun relayHeaders(input: JSONObject): Map<String, String> {
    val allowed = setOf("authorization", "content-type", "accept", "idempotency-key", "x-request-id",
        "x-client-version", "x-client-platform", "x-yonder-client")
    val headers = mutableMapOf<String, String>()
    for (key in input.keys()) {
        val name = key.lowercase()
        val value = input.getString(key)
        require(name in allowed && value.length in 1..8192 && value.all { it in ' '..'~' })
        require(headers.put(name, value) == null)
    }
    require(headers["authorization"]?.let { it.startsWith("Bearer ") && it.length > 7 } == true)
    require(headers["content-type"]?.startsWith("multipart/form-data; boundary=", ignoreCase = true) == true)
    return headers
}
