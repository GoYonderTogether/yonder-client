package net.yonder.backgroundtasks

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.UUID

internal const val WAV_URL = "https://yonderbot.net/v1/meetings/mtg_0123456789ABCDEFGHJKMNPQRS/segments/9"
internal const val PHOTO_URL = "https://yonderbot.net/v1/meetings/mtg_0123456789ABCDEFGHJKMNPQRS/live/photos/A-b_1?elapsedMs=12345"
internal const val FILE_URL = "https://yonderbot.net/v1/attachments"
private const val MULTIPART = "multipart/form-data; boundary=test"

internal fun relay(url: String, count: Int, contentType: String = MULTIPART): JSONObject {
    val headers = JSONObject().put("authorization", "Bearer example").put("content-type", contentType)
    val relay = JSONObject().put("url", url).put("headers", headers).put("count", count)
    return JSONObject().put("parts", JSONArray()).put("relay", relay)
}

// Deterministic PCM, including a real WAV header and a split inside the audio payload.
internal fun wave(): ByteArray {
    val data = ByteArray(MAX_PART_SIZE + 128) { (it % 173).toByte() }
    ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN).apply {
        put("RIFF".toByteArray()).putInt(data.size - 8).put("WAVEfmt ".toByteArray()).putInt(16)
        putShort(1).putShort(1).putInt(16000).putInt(32000).putShort(2).putShort(16)
        put("data".toByteArray()).putInt(data.size - 44)
    }
    return data
}

internal fun verifyPlans(root: File) {
    val folder = File(root, UUID.randomUUID().toString())
    check(folder.mkdir())
    try {
        fun reject(args: JSONObject) = check(runCatching { uploadRequests(folder, args) }.isFailure)
        for (n in 1..3) RandomAccessFile(File(folder, n.toString()), "rw").use {
            it.setLength(if (n == 3) 1 else MAX_PART_SIZE.toLong())
        }
        fun audio(endpoint: String) = relay(endpoint, 2, "audio/wav")
        val wav = requireNotNull(uploadRequests(folder, audio(WAV_URL)))
        val live = WAV_URL.replace("/segments/", "/live/segments/").replace("yonderbot.net", "yonder.zethai.cn")
        check(uploadRequests(folder, audio(live))?.single()?.files?.size == 2)
        reject(audio(WAV_URL + "?source=x"))
        reject(audio(WAV_URL + "#fragment"))
        reject(audio(WAV_URL + "0000"))
        reject(audio(WAV_URL.replace("mtg_0", "mtg_I")))
        reject(audio(WAV_URL.replace(".net/", ".net:443/")))
        reject(audio(WAV_URL.replace("/segments", "/../segments")))
        reject(audio(FILE_URL))
        reject(relay(WAV_URL, 1))
        reject(relay(WAV_URL, 3, "audio/wav"))
        reject(relay(WAV_URL, 1, "audio/wav; codec=pcm"))
        reject(audio(WAV_URL).put("parts", JSONArray().put(JSONObject())))
        check(uploadRequests(folder, audio(WAV_URL.replace("yonderbot.net", "example.org"))) == null)
        check(runCatching { signedDestination("https://bucket.oss.aliyuncs.com:443/file") }.isFailure)

        fun jpeg(url: String) = relay(url, 1, "image/jpeg")
        val photo = requireNotNull(uploadRequests(folder, jpeg(PHOTO_URL)))
        check(Upload("photo", photo, true) {}.recording)
        reject(jpeg(FILE_URL))
        reject(jpeg(WAV_URL))
        reject(audio(PHOTO_URL))
        reject(jpeg(PHOTO_URL.substringBefore('?')))
        reject(jpeg(PHOTO_URL + "&source=x"))
        reject(jpeg(PHOTO_URL + "&elapsedMs=0"))
        reject(jpeg(PHOTO_URL + "1234"))
        reject(jpeg(PHOTO_URL.replace("A-b_1", "a".repeat(129))))
        reject(jpeg(PHOTO_URL.replace("A-b_1", "a%2Fb")))
        reject(jpeg(PHOTO_URL.replace("elapsedMs", "%65lapsedMs")))
        reject(jpeg(PHOTO_URL + "#test"))
        for (n in 3..5) RandomAccessFile(File(folder, n.toString()), "rw").use {
            it.setLength(if (n == 5) 1 else MAX_PART_SIZE.toLong())
        }
        check(uploadRequests(folder, relay(PHOTO_URL, 4, "image/jpeg")) != null)
        reject(relay(PHOTO_URL, 5, "image/jpeg"))

        val files = requireNotNull(uploadRequests(folder, relay(FILE_URL, 2)))
        val first = Upload("a", files, true) {}
        val second = Upload("b", files, true) {}
        val recording = Upload("audio", wav, true) {}
        val notices = UploadNotices()
        check(notices.current(listOf(first))?.percent == 0)
        check(notices.current(listOf(first, recording))?.detail == "0% · 正在同步录音")
        check(notices.current(listOf(first, second)) == UploadNotice("正在上传 2 个文件", "", null))
        check(notices.current(listOf(first, second, recording)) == UploadNotice("正在上传 2 个文件", "正在同步录音", null))
        check(notices.current(listOf(second)) == UploadNotice("正在上传 1 个文件", "", null))
        val english = Upload("english", files, false) {}
        check(notices.current(listOf(english, first)) == UploadNotice("Uploading 2 files", "", null))
        check(notices.current(listOf(english)) == UploadNotice("Uploading 1 file", "", null))
        check(notices.current(listOf(recording)) == UploadNotice("正在同步录音", "", null))
        check(notices.current(emptyList()) == null)
        check(notices.current(listOf(first))?.percent == 0)
    } finally {
        folder.deleteRecursively()
    }
}
