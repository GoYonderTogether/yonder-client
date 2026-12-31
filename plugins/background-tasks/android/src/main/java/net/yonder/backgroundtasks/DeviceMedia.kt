package net.yonder.backgroundtasks

import android.app.Activity
import android.content.ContentValues
import android.graphics.Bitmap
import android.media.*
import android.os.Build
import android.provider.MediaStore
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import org.json.JSONObject
import java.io.File
import java.nio.ByteBuffer
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

internal class DeviceMedia(private val host: Activity) {
    private val app = host.applicationContext
    private val workers = Executors.newFixedThreadPool(2)
    private val leases = ConcurrentHashMap<String, Boolean>()
    private fun active(id: String) = leases[id]?.let { !it || MediaService.active(id) } ?: false
    private fun local(path: String): File {
        val root = File(app.cacheDir, "link-media-v1").canonicalPath + "/"
        return File(path).canonicalFile.also { require(it.path.startsWith(root)) }
    }

    fun run(invoke: Invoke) {
        fun finish(status: String, name: String? = null) {
            invoke.resolve(JSObject().apply { put("status", status); if (name != null) put("body", name) })
        }
        try {
            val args = JSONObject(invoke.getRawArgs())
            val id = args.getString("id")
            val action = args.getString("action")
            when (action) {
                "begin" -> {
                    if (args.optBoolean("foreground")) {
                        MediaService.begin(app, id)
                    }
                    leases[id] = args.optBoolean("foreground")
                    finish("ok")
                }
                "active" -> finish(if (active(id)) "ok" else "cancelled")
                "finish" -> {
                    if (leases.remove(id) == true) MediaService.finish(app, id)
                    finish("ok")
                }
                else -> workers.execute {
                    try {
                        val source = local(args.getString("source"))
                        if (action == "export") {
                            finish("ok", export(source, args))
                        } else {
                            require(active(id))
                            val output = local(args.getString("output"))
                            val start = (args.getDouble("start") * 1000000).toLong()
                            val end = (args.getDouble("end") * 1000000).toLong()
                            if (action == "frame") frame(source, output, start)
                            else if (action == "clip" || action == "audio") mux(source, output, start, end, action == "audio", id)
                            else error("unsupported")
                            finish(if (active(id)) "ok" else "cancelled")
                        }
                    } catch (_: Exception) { finish("failed") }
                }
            }
        } catch (_: Exception) { finish("unsupported") }
    }

    private fun export(source: File, args: JSONObject): String {
        require(Build.VERSION.SDK_INT >= 29)
        val name = args.getString("name")
        require((name.startsWith("小未-") || name.startsWith("Yonder-")) && !name.contains('/'))
        val id = args.getString("id")
        check(active(id))
        val resolver = app.contentResolver
        val uri = requireNotNull(resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, name)
            put(MediaStore.MediaColumns.MIME_TYPE, args.getString("type"))
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }))
        try {
            requireNotNull(resolver.openOutputStream(uri)).use { out -> source.inputStream().use { it.copyTo(out) } }
            val actual = resolver.query(uri, arrayOf(MediaStore.MediaColumns.DISPLAY_NAME), null, null, null)?.use {
                if (it.moveToFirst()) it.getString(0) else null
            }
            check(active(id))
            check(resolver.update(uri, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null) == 1)
            return actual ?: name
        } catch (e: Exception) { resolver.delete(uri, null, null); throw e }
    }

    private fun frame(source: File, output: File, start: Long) {
        val reader = MediaMetadataRetriever()
        try {
            reader.setDataSource(source.path)
            val bitmap = requireNotNull(reader.getFrameAtTime(start, MediaMetadataRetriever.OPTION_CLOSEST))
            try { output.outputStream().use { check(bitmap.compress(Bitmap.CompressFormat.JPEG, 92, it)) } }
            finally { bitmap.recycle() }
        } finally { reader.release() }
    }

    private fun mux(source: File, output: File, start: Long, end: Long, sound: Boolean, id: String) {
        val reader = MediaExtractor()
        val writer = MediaMuxer(output.path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
        try {
            reader.setDataSource(source.path)
            val tracks = mutableMapOf<Int, Int>()
            var video = -1
            var audio = -1
            for (i in 0 until reader.trackCount) {
                val format = reader.getTrackFormat(i)
                val mime = format.getString(MediaFormat.KEY_MIME) ?: continue
                if (!sound && video < 0 && mime.startsWith("video/")) {
                    video = i
                    if (format.containsKey(MediaFormat.KEY_ROTATION)) writer.setOrientationHint(format.getInteger(MediaFormat.KEY_ROTATION))
                } else if (audio < 0 && mime.startsWith("audio/")) audio = i
                else continue
                reader.selectTrack(i)
                tracks[i] = writer.addTrack(format)
            }
            check(if (sound) audio >= 0 else video >= 0)
            writer.start()
            // Android's native muxer needs a sync frame at the start of a playable clip.
            if (start > 0) reader.seekTo(start, MediaExtractor.SEEK_TO_NEXT_SYNC)
            val buffer = ByteBuffer.allocateDirect(8 * 1024 * 1024)
            val info = MediaCodec.BufferInfo()
            var base = -1L
            while (reader.sampleTrackIndex >= 0 && reader.sampleTime < end) {
                check(active(id))
                val index = reader.sampleTrackIndex
                if (reader.sampleTime >= start && (base >= 0 || sound ||
                    (index == video && reader.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC != 0))) {
                    if (base < 0) base = reader.sampleTime
                    buffer.clear()
                    val size = reader.readSampleData(buffer, 0)
                    check(size >= 0 && reader.sampleFlags and MediaExtractor.SAMPLE_FLAG_ENCRYPTED == 0)
                    val flags = if (reader.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC == 0) 0 else MediaCodec.BUFFER_FLAG_KEY_FRAME
                    info.set(0, size, reader.sampleTime - base, flags)
                    writer.writeSampleData(tracks.getValue(index), buffer, info)
                }
                if (!reader.advance()) break
            }
            check(base >= 0)
            writer.stop()
        } finally { reader.release(); writer.release() }
    }
}
