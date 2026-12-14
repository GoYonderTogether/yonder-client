package net.yonder.meetingrecorder

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import org.json.JSONObject

/** Kept only under the recorder lock and never serialized into a recording. */
internal class RecordingPortrait {
    var bitmap: Bitmap? = null
        private set

    fun clear() { bitmap = null }

    fun update(record: JSONObject?, owner: String, id: String, conversation: String, avatar: IntArray): Boolean {
        if (record == null || record.optString("state") != "recording" || !record.isNull("backup") ||
            record.optString("ownerId") != owner || record.optString("id") != id ||
            conversation.isBlank() || record.optString("conversationId") != conversation) return false
        if (avatar.isEmpty()) {
            clear()
            return true
        }
        if (avatar.size !in 5..1900 || avatar.any { it !in 0..255 } ||
            avatar[0] != 255 || avatar[1] != 216 || avatar[2] != 255 ||
            avatar[avatar.size - 2] != 255 || avatar.last() != 217) return false
        val jpeg = ByteArray(avatar.size) { avatar[it].toByte() }
        val info = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size, info)
        if (info.outMimeType != "image/jpeg" || info.outWidth !in 1..64 || info.outHeight != info.outWidth) return false
        bitmap = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size) ?: return false
        return true
    }
}
