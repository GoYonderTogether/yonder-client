package net.yonder.backgroundtasks

import org.json.JSONObject
import java.io.File
import java.net.URI
import java.net.URL

internal fun signedDestination(raw: String): URL {
    val uri = URI(raw)
    require(uri.scheme == "https" && uri.rawUserInfo == null && uri.rawFragment == null)
    require(uri.port == -1 && uri.rawAuthority == uri.host)
    val host = requireNotNull(uri.host).lowercase()
    require(host == "media.yonder.zethai.cn" || host.matches(Regex("""[a-z0-9-]+[.]oss(-[a-z0-9-]+)?[.]aliyuncs[.]com""")))
    return uri.toURL()
}

private const val MEETING = "/v1/meetings/mtg_[0-9A-HJKMNP-TV-Z]{26}"
private val segment = Regex("$MEETING/(?:live/)?segments/[0-9]{1,4}")
private val photo = Regex("$MEETING/live/photos/[-a-zA-Z0-9_]{1,128}")
private val elapsed = Regex("elapsedMs=[0-9]{1,8}")

internal enum class RecordingPayload(val mime: String, val maxBytes: Long) {
    AUDIO("audio/wav", 4L * 1024 * 1024),
    PHOTO("image/jpeg", 8L * 1024 * 1024)
}

// Match the exact raw path, host and content type before any credential can leave the app.
internal fun uploadRequests(folder: File, args: JSONObject): List<Request>? {
    fun part(number: Int): File {
        val file = File(folder, number.toString())
        require(number in 1..512 && file.length() in 1L..MAX_PART_SIZE.toLong())
        return file
    }

    val parts = args.getJSONArray("parts")
    if (!args.has("relay")) {
        require(parts.length() in 1..512)
        val seen = mutableSetOf<Int>()
        return (0 until parts.length()).map {
            val item = parts.getJSONObject(it)
            val number = item.getInt("number")
            require(seen.add(number))
            Request(signedDestination(item.getString("url")), listOf(part(number)))
        }
    }

    require(parts.length() == 0)
    val relay = args.getJSONObject("relay")
    val endpoint = URI(relay.getString("url"))
    require(endpoint.scheme == "https" && endpoint.rawAuthority == endpoint.host && endpoint.port == -1)
    require(endpoint.rawFragment == null)
    if (endpoint.host != "yonderbot.net" && endpoint.host != "yonder.zethai.cn") return null
    val payload = when {
        endpoint.rawPath == "/v1/attachments" && endpoint.rawQuery == null -> null
        segment.matches(endpoint.rawPath) && endpoint.rawQuery == null -> RecordingPayload.AUDIO
        photo.matches(endpoint.rawPath) && elapsed.matches(endpoint.rawQuery.orEmpty()) -> RecordingPayload.PHOTO
        else -> error("unsupported relay route")
    }
    val headers = relayHeaders(relay.getJSONObject("headers"), payload)
    val count = relay.getInt("count")
    require(count in 1..512)
    val files = (1..count).map(::part)
    if (payload != null) require(files.sumOf { it.length() } <= payload.maxBytes)
    return listOf(Request(endpoint.toURL(), files, headers))
}

private fun relayHeaders(input: JSONObject, payload: RecordingPayload?): Map<String, String> {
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
    val contentType = requireNotNull(headers["content-type"])
    if (payload != null) require(contentType.equals(payload.mime, ignoreCase = true))
    else require(contentType.matches(Regex("multipart/form-data; boundary=[^; ]+", RegexOption.IGNORE_CASE)))
    return headers
}
