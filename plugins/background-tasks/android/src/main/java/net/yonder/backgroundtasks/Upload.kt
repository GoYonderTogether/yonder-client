package net.yonder.backgroundtasks

import java.io.ByteArrayOutputStream
import java.io.File
import java.net.CookieHandler
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicBoolean

internal class TransferResult(val status: String, val code: Int? = null, val body: String? = null)
internal class Request(val url: URL, val files: List<File>, val relayHeaders: Map<String, String>? = null)

internal class Upload(
    val id: String,
    private val requests: List<Request>,
    val chinese: Boolean,
    private val reply: (TransferResult) -> Unit
) {
    val recording = RecordingPayload.entries.any {
        requests.singleOrNull()?.relayHeaders?.get("content-type").equals(it.mime, ignoreCase = true)
    }
    val total = requests.sumOf { request -> request.files.sumOf { it.length() } }
    @Volatile var sent = 0L
        private set
    @Volatile private var cancelled = false
    @Volatile private var current: HttpURLConnection? = null
    private val done = AtomicBoolean()

    fun cancel() {
        cancelled = true
        current?.let { runCatching { it.disconnect() } }
    }

    fun finish(result: TransferResult) {
        if (done.compareAndSet(false, true)) reply(if (cancelled) TransferResult("cancelled") else result)
    }

    fun transfer(): TransferResult {
        try {
            if (CookieHandler.getDefault() != null) return TransferResult("unsupported")
            for (request in requests) {
                if (cancelled) return TransferResult("cancelled")
                val connection = request.url.openConnection() as HttpURLConnection
                current = connection
                try {
                    if (cancelled) return TransferResult("cancelled")
                    connection.apply {
                        requestMethod = if (request.relayHeaders == null) "PUT" else "POST"
                        doOutput = true
                        instanceFollowRedirects = false
                        useCaches = false
                        connectTimeout = 15_000
                        readTimeout = 60_000
                        request.relayHeaders?.forEach { (name, value) -> setRequestProperty(name, value) }
                        setFixedLengthStreamingMode(request.files.sumOf { it.length() })
                    }
                    val buffer = ByteArray(64 * 1024)
                    connection.outputStream.use { output ->
                        for (file in request.files) {
                            file.inputStream().use { input ->
                                while (true) {
                                    if (cancelled) return TransferResult("cancelled")
                                    val count = input.read(buffer)
                                    if (count < 0) break
                                    output.write(buffer, 0, count)
                                    sent += count
                                }
                            }
                        }
                    }
                    val code = connection.responseCode
                    if (request.relayHeaders != null) {
                        require(code in 200..599 && code !in 300..399)
                        val body = ByteArrayOutputStream()
                        (if (code >= 400) connection.errorStream else connection.inputStream)?.use { input ->
                            while (true) {
                                val count = input.read(buffer)
                                if (count < 0) break
                                require(body.size() + count <= 512 * 1024)
                                body.write(buffer, 0, count)
                            }
                        }
                        return TransferResult("ok", code, body.toString("UTF-8"))
                    }
                    when (code) {
                        in 200..299 -> Unit
                        403 -> return TransferResult("expired")
                        else -> return TransferResult("failed")
                    }
                } finally {
                    current = null
                    connection.disconnect()
                }
            }
            return TransferResult("ok")
        } catch (_: Exception) {
            // Network exceptions can contain a signed URL. Do not log or forward them.
            return TransferResult("failed")
        }
    }
}
