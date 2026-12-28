package net.yonder.backgroundtasks

internal data class UploadNotice(val title: String, val detail: String, val percent: Int?)

// Once two files overlap, changing the denominator would make a percentage jump backwards.
// Keep showing the count until this batch drains. Audio chunks are a single logical activity.
internal class UploadNotices {
    private var grouped = false

    fun current(running: Collection<Upload>): UploadNotice? {
        val files = running.filterNot { it.recording }
        if (files.isEmpty()) grouped = false
        if (files.size > 1) grouped = true
        val zh = running.firstOrNull()?.chinese ?: return null
        val audio = if (zh) "正在同步录音" else "Syncing recording"
        if (files.isEmpty()) return UploadNotice(audio, "", null)

        val mixed = files.size != running.size
        if (grouped) {
            val title = when {
                zh -> "正在上传 ${files.size} 个文件"
                files.size == 1 -> "Uploading 1 file"
                else -> "Uploading ${files.size} files"
            }
            return UploadNotice(title, if (mixed) audio else "", null)
        }
        val title = if (zh) "正在上传文件" else "Uploading files"
        val percent = files.single().let {
            (it.sent * 100L / it.total.coerceAtLeast(1)).toInt().coerceAtMost(99)
        }
        return UploadNotice(title, if (mixed) "$percent% · $audio" else "$percent%", percent)
    }
}
