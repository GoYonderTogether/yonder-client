package net.yonder.meetingrecorder

import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder

internal class PreviewPcm(var readerId: String) {
    private val pcm = ByteArrayOutputStream()
    private var startMs = 0

    fun append(bytes: ByteArray, offset: Int, count: Int, atMs: Int) {
        if (count == 0) return
        val limit = 960_000
        if (pcm.size() + count > limit) pcm.reset()
        val skip = maxOf(0, count - limit)
        if (pcm.size() == 0) startMs = atMs + skip / 32
        pcm.write(bytes, offset + skip, count - skip)
    }

    fun take(): ByteArray {
        if (pcm.size() == 0) return ByteArray(0)
        val bytes = pcm.toByteArray()
        val count = minOf(bytes.size, 16_000)
        val packet = ByteBuffer.allocate(4 + count).order(ByteOrder.LITTLE_ENDIAN)
            .putInt(startMs).put(bytes, 0, count).array()
        pcm.reset()
        pcm.write(bytes, count, bytes.size - count)
        startMs += count / 32
        return packet
    }
}
