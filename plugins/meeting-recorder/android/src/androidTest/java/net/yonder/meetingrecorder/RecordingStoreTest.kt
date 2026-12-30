package net.yonder.meetingrecorder

import android.app.Activity
import android.app.Instrumentation
import android.graphics.Bitmap
import java.io.ByteArrayOutputStream
import android.os.Bundle
import java.io.File
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

class RecordingStoreTest : Instrumentation() {
    private var probeOwner: String? = null
    private var capture: String? = null
    override fun onCreate(arguments: Bundle?) {
        super.onCreate(arguments)
        capture = arguments?.getString("capture")
        probeOwner = arguments?.getString("probeOwner")
        start()
    }

    override fun onStart() {
        if (capture != null) {
            val report = Bundle()
            val result = runCatching {
                val mode = requireNotNull(capture)
                if (mode == "isolated-no-audio-emulator") verifyEmulatorCapture(targetContext, report)
                else verifyRecorderPermissions(mode, report, probeOwner)
            }
            result.exceptionOrNull()?.let { report.putString("failure", it.toString()) }
            finish(if (result.isSuccess) Activity.RESULT_OK else Activity.RESULT_CANCELED, report)
            return
        }
        var passed = 0
        val errors = mutableListOf<String>()
        val tests = listOf(::recoverDurableAudioAfterManifestFailureAndBadTail, ::recoverOnlyRequestedRecording,
            ::serviceDoesNotRestartRecordingWithoutExplicitStart, ::routingAndStalls, ::silencePreservesRecording,
            ::thumbnailScopeAndValidation, ::sixHourRecordingLimit)
        for (test in tests) {
            try { test(); passed++ } catch (error: Throwable) { errors.add(error.toString()) }
        }
        finish(if (passed == tests.size) Activity.RESULT_OK else Activity.RESULT_CANCELED, Bundle().apply {
            putInt("tests", tests.size); putInt("passed", passed); putInt("failed", errors.size); putString("errors", errors.joinToString("\n"))
        })
    }

    private fun sixHourRecordingLimit() {
        val segments = JSONArray()
        repeat(1801) { segments.put(it) }
        val record = JSONObject().put("segments", segments).put("savedDurationMs", 7_200_001L)
        check(RecordingStore.remainingMs(record) == 14_399_999L)
        repeat(5400 - 1801) { segments.put(it) }
        record.put("savedDurationMs", 21_599_999L)
        check(RecordingStore.remainingMs(record) == 1L)
        record.put("savedDurationMs", 21_600_000L)
        check(RecordingStore.remainingMs(record) == 0L)
        record.put("savedDurationMs", 21_599_999L)
        segments.put(5400)
        check(RecordingStore.remainingMs(record) == 0L)
    }

    private fun thumbnailScopeAndValidation() {
        val portrait = RecordingPortrait()
        val record = JSONObject().put("ownerId", "owner").put("id", "first")
            .put("conversationId", "bot").put("state", "recording")
        val valid = sampleAvatar()
        fun apply(bytes: IntArray, owner: String = "owner", id: String = "first", bot: String = "bot") =
            portrait.update(record, owner, id, bot, bytes)
        check(apply(valid))
        val first = checkNotNull(portrait.bitmap)
        check(first.width == 56 && first.height == 56)
        check(!apply(intArrayOf(), owner = "other"))
        check(!apply(intArrayOf(), id = "old"))
        check(!apply(intArrayOf(), bot = "wrong"))
        check(!apply(sampleAvatar(width = 65, height = 65)))
        check(!apply(sampleAvatar(width = 48)))
        check(!apply(sampleAvatar(format = Bitmap.CompressFormat.PNG)))
        check(!apply(intArrayOf(255, 216, 255, 217)))
        check(!apply(valid + IntArray(1901)))
        check(portrait.bitmap === first && !record.has("avatar"))
        check(apply(intArrayOf()) && portrait.bitmap == null)
        record.put("state", "ended")
        check(!apply(valid))
        check(!portrait.update(null, "owner", "first", "bot", valid))
    }

    private fun routingAndStalls() {
        repeat(100) {
            val health = CaptureHealth(0)
            check(health.check(100, 3200, false, false) == CaptureHealth.Action.WAIT)
            check(health.check(2100, 3200, false, false) == CaptureHealth.Action.REBUILD)
            check(health.check(2150, 3200, true, false) == CaptureHealth.Action.ACCEPT)
            check(health.check(7150, 0, true, false) == CaptureHealth.Action.REBUILD)
            check(health.check(12150, 0, true, false) == CaptureHealth.Action.INTERRUPT)
        }
        val switch = CaptureHealth(0)
        check(switch.check(100, -6, false, true) == CaptureHealth.Action.INTERRUPT)
        val lost = CaptureHealth(0)
        check(lost.check(100, -6, false, false) == CaptureHealth.Action.REBUILD)
        check(lost.check(200, -6, false, false) == CaptureHealth.Action.INTERRUPT)
    }

    private fun silencePreservesRecording() {
        val health = CaptureHealth(0)
        repeat(100) { frame ->
            check(health.check((frame + 1) * 100L, 3200, true, false) == CaptureHealth.Action.ACCEPT)
            health.received(1600, 16000, 0)
            check(health.silent == (frame == 99))
        }
        health.received(1600, 16000, 1)
        check(!health.silent)
    }

    private fun recoverDurableAudioAfterManifestFailureAndBadTail() {
        val context = targetContext
        val root = File(context.filesDir, "meeting-test-${UUID.randomUUID()}")
        try {
            val store = RecordingStore(root)
            val record = store.create("owner-one", "Storage regression", 16000, "bot-chat", separateSpeakers = true, transportMode = "live")
            val pcm = ByteArray(16000 * 2 * 4) { 7 }
            store.append(record, pcm)
            val initializing = File(root, "owner-one/${UUID.randomUUID()}")
            check(initializing.mkdir())
            val initialManifest = File(initializing, "recording.json.pending")
            initialManifest.writeText("unfinished initial manifest")
            val initialized = store.list("owner-one", false)
            check(initialized.length() == 1 && initialized.getJSONObject(0).getString("id") == record.getString("id"))
            check(initialized.getJSONObject(0).getString("conversationId") == "bot-chat")
            check(RecordingStore.wave(pcm, 16000).contentEquals(store.read("owner-one", record.getString("id"), 0)))
            check(initialManifest.isFile) { "unfinished initialization files must be preserved" }
            val folder = File(root, "owner-one/${record.getString("id")}")
            val blocker = File(folder, "recording.json.pending")
            check(blocker.mkdir())
            check(runCatching { store.append(record, pcm) }.isFailure) { "manifest failure was not reported" }
            check(record.getJSONArray("segments").length() == 2)
            val stopped = store.list("owner-one", true).getJSONObject(0)
            check(stopped.getString("state") == "interrupted")
            check(stopped.getString("error") == "audio_storage_failed")
            check(stopped.getInt("savedDurationMs") == 8000)
            check(RecordingStore.wave(pcm, 16000).contentEquals(store.read("owner-one", record.getString("id"), 1)))
            check(blocker.delete())
            File(folder, "000002.wav").writeBytes(RecordingStore.wave(pcm, 16000).dropLast(2).toByteArray())
            val recovered = RecordingStore(root).list("owner-one", true).getJSONObject(0)
            check(recovered.getString("state") == "interrupted")
            check(recovered.getString("conversationId") == "bot-chat")
            check(recovered.getBoolean("separateSpeakers"))
            check(recovered.getString("transportMode") == "live")
            check(recovered.getString("error") == "audio_segment_damaged")
            check(recovered.getJSONArray("segments").length() == 2)
            check(recovered.getInt("savedDurationMs") == 8000)
            check(RecordingStore.wave(pcm, 16000).contentEquals(store.read("owner-one", record.getString("id"), 0)))
            check(store.list("owner-two", true).length() == 0)
            check(runCatching { store.list("../escape", true) }.isFailure) { "owner traversal accepted" }
            val done = store.create("owner-one", "Confirmed", 16000)
            val doneId = done.getString("id")
            store.append(done, pcm)
            check(!store.removeEnded("owner-one", doneId))
            done.put("state", "ended").put("endedAt", System.currentTimeMillis())
            store.save(done)
            check(store.removeEnded("owner-one", doneId))
            check(runCatching { store.read("owner-one", doneId, 0) }.isFailure)
            val next = store.create("owner-one", "New recording", 16000)
            check(record.getString("id") != next.getString("id"))
            check(next.get("endedAt") == JSONObject.NULL)
            check(!next.has("conversationId"))
            check(!next.has("separateSpeakers"))
        } finally { root.deleteRecursively() }
    }

    private fun recoverOnlyRequestedRecording() {
        val root = File(targetContext.filesDir, "meeting-test-${UUID.randomUUID()}")
        try {
            val store = RecordingStore(root)
            val target = store.create("owner", "Interrupted", 16000)
            store.append(target, ByteArray(3200))
            val id = target.getString("id")
            val other = store.create("owner", "Other", 16000).getString("id")
            val manifest = File(root, "owner/$other/recording.json")
            val original = manifest.readText()
            val recovered = store.resumable("owner", id)
            check(recovered.getString("state") == "interrupted" && recovered.getLong("savedDurationMs") == 100L)
            check(runCatching { store.resumable("wrong", id) }.isFailure)
            check(runCatching { store.conclude("owner", "../$other") }.isFailure)
            recovered.put("error", "audio_storage_failed")
            RecordingStore(root).save(recovered)
            check(runCatching { store.resumable("owner", id) }.isFailure)
            recovered.put("error", "recording_interrupted")
            store.save(recovered)
            store.conclude("owner", id)
            check(manifest.readText() == original)
            check(store.removeEnded("owner", id))
            check(runCatching { store.resumable("owner", id) }.isFailure)
        } finally { root.deleteRecursively() }
    }

    private fun serviceDoesNotRestartRecordingWithoutExplicitStart() {
        check(MeetingRecorderService.startArguments(null) == null)
        check(MeetingRecorderService.startArguments(android.content.Intent().putExtra("ownerId", "owner-one")) == null)
        check(MeetingRecorderService.startArguments(android.content.Intent().setAction("start")) == null)
        val explicit = android.content.Intent().setAction("start").putExtra("ownerId", "owner-one").putExtra("title", "Meeting")
        check(MeetingRecorderService.startArguments(explicit) == MeetingRecorderService.StartArguments("owner-one", "Meeting", null))
        explicit.putExtra("conversationId", "bot-chat")
        check(MeetingRecorderService.startArguments(explicit) == MeetingRecorderService.StartArguments("owner-one", "Meeting", "bot-chat"))
        explicit.putExtra("separateSpeakers", true)
        check(MeetingRecorderService.startArguments(explicit) == MeetingRecorderService.StartArguments("owner-one", "Meeting", "bot-chat", true))
        explicit.putExtra("inputId", "7")
        check(MeetingRecorderService.startArguments(explicit)?.inputId == null)
        explicit.setAction("resume").putExtra("recordingId", "saved-note")
        val resumed = MeetingRecorderService.startArguments(explicit)
        check(resumed?.resumeId == "saved-note" && resumed.inputId == "7")
    }
}

internal fun sampleAvatar(width: Int = 56, height: Int = 56,
                          format: Bitmap.CompressFormat = Bitmap.CompressFormat.JPEG): IntArray {
    val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    bitmap.eraseColor(android.graphics.Color.BLUE)
    val output = ByteArrayOutputStream()
    check(bitmap.compress(format, 75, output))
    val bytes = output.toByteArray()
    return IntArray(bytes.size) { bytes[it].toInt() and 255 }
}
