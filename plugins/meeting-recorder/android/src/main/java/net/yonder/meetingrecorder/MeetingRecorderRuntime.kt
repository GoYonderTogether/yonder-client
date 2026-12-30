package net.yonder.meetingrecorder

import android.content.Context
import android.Manifest
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.media.AudioDeviceInfo
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioManager
import android.media.AudioRecordingConfiguration
import android.media.MediaRecorder
import android.os.Build
import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

internal object MeetingRecorderRuntime {
    private const val ROUTE_TIMEOUT_MS = 2000L
    private val lock = Any()
    private var store: RecordingStore? = null
    private var owner: String? = null
    // While recording, only the active row can change. Ending or replacing it drops the list.
    private var cachedRecordings: JSONArray? = null
    // The Activity owns capture only when Android could not run the microphone service.
    private var captureOwner: Context? = null
    private var active: JSONObject? = null
        set(value) {
            field = value
            if (value == null) captureOwner = null
            cachedRecordings = null
        }
    private var preview: PreviewPcm? = null
    private var previewTail: Pair<String, PreviewPcm>? = null
    private var audio: AudioRecord? = null
    private var worker: Thread? = null
    private var inputId: Int? = null
    private var switchingInputId: Int? = null
    private var inputFallback = false
    private var recovering = false
    private var audioSilent = false
    private val running = AtomicBoolean(false)
    @Volatile private var pendingBytes = 0
    @Volatile private var audioLevel = 0.0
    @Volatile private var stopReason: String? = null
    @Volatile private var paused = false
    @Volatile private var pausing = false
    var didStop: (() -> Unit)? = null
    private val portrait = RecordingPortrait()
    var didChangeClock: ((Long, Boolean, InputStatus, Bitmap?) -> Unit)? = null

    fun setAvatar(requested: String, id: String, conversation: String, bytes: IntArray): Boolean = synchronized(lock) {
        val record = active ?: return false
        if (owner != requested || (!paused && !running.get())) return false
        if (!portrait.update(record, requested, id, conversation, bytes)) return false
        publishClock(record)
        true
    }

    private fun inputStatus(): InputStatus = when {
        recovering -> InputStatus.RECOVERING
        audioSilent -> InputStatus.SILENT
        inputFallback -> InputStatus.FALLBACK
        else -> InputStatus.NORMAL
    }

    private fun publishClock(record: JSONObject) {
        val elapsed = record.optLong("savedDurationMs") + pendingBytes * 500L / record.getInt("sampleRate")
        didChangeClock?.invoke(elapsed, paused, inputStatus(), portrait.bitmap)
    }

    private fun storage(context: Context): RecordingStore {
        return store ?: RecordingStore(File(context.filesDir, "meeting-recorder")).also { store = it }
    }

    private fun requireIdle() {
        check(active == null && worker == null) { "recording_busy" }
    }

    fun setOwner(context: Context, next: String?): JSONObject {
        if (synchronized(lock) { owner != next }) {
            stop(null)
            synchronized(lock) {
                // stop releases the lock to join the writer. A new capture may have won the race.
                requireIdle()
                val records = if (next == null) JSONArray() else storage(context).list(next, true)
                previewTail = null
                owner = next
                return stateLocked(next, records)
            }
        }
        return state(context, next)
    }

    fun state(context: Context, requested: String?): JSONObject = synchronized(lock) {
        require(owner == requested) { "wrong_owner" }
        val records = if (requested == null) JSONArray() else cachedRecordings
            ?: storage(context).list(requested, true, active?.getString("id")).also {
                if (active != null) cachedRecordings = it
            }
        stateLocked(requested, records)
    }

    private fun stateLocked(requested: String?, saved: JSONArray): JSONObject {
        val current = active
        val records = if (current == null) saved else JSONArray().apply {
            // The bridge serializes after releasing the lock. Detach the mutable segment array.
            val live = JSONObject(current.toString())
            live.put("durationMs", live.getLong("savedDurationMs") + pendingBytes * 500L / live.getInt("sampleRate"))
            for (index in 0 until saved.length()) {
                val record = saved.getJSONObject(index)
                put(if (record.getString("id") == current.getString("id")) live else record)
            }
        }
        return JSONObject().put("supported", true).put("activeId", current?.getString("id") ?: JSONObject.NULL)
            .put("foregroundOnly", captureOwner is android.app.Activity)
            .put("audioLevel", if (current == null) 0.0 else audioLevel).put("paused", paused).put("pauseSupported", true)
            .put("inputFallback", current != null && inputFallback && !recovering)
            .put("inputRecovering", current != null && !paused && (recovering || switchingInputId != null))
            .put("audioSilent", current != null && !paused && audioSilent)
            .put("inputSelectionSupported", requested != null && (current == null || paused || inputId != null)).put("recordings", records)
    }

    private fun inputs(context: Context): Array<AudioDeviceInfo> =
        context.getSystemService(AudioManager::class.java).getDevices(AudioManager.GET_DEVICES_INPUTS)

    private fun requireRecording(requested: String, id: String) {
        require(owner == requested) { "wrong_owner" }
        require(active?.optString("id") == id) { "wrong_recording" }
    }

    fun readPreview(requested: String, id: String, reader: String, release: Boolean): ByteArray = synchronized(lock) {
        require(owner == requested) { "wrong_owner" }
        val tail = previewTail
        if (tail?.first == id && tail.second.readerId == reader) {
            if (!release) return@synchronized tail.second.take()
            previewTail = null
            return@synchronized ByteArray(0)
        }
        if (release) {
            if (preview?.readerId == reader) preview = null
            return@synchronized ByteArray(0)
        }
        val record = active
        if (record?.optString("id") != id || record.optString("transportMode") != "live") {
            return@synchronized ByteArray(0)
        }
        if (preview?.readerId == reader) return@synchronized preview!!.take()
        if (!running.get()) return@synchronized ByteArray(0)
        if (preview?.readerId == "") preview?.readerId = reader
        else preview = PreviewPcm(reader)
        preview!!.take()
    }

    fun listInputs(context: Context, requested: String, id: String): JSONObject = synchronized(lock) {
        require(owner == requested) { "wrong_owner" }
        if (active == null) storage(context).resumable(requested, id) else requireRecording(requested, id)
        val devices = inputs(context)
        val current = if (paused) inputId else audio?.routedDevice?.id
        JSONObject().put("currentId", devices.firstOrNull { it.id == current }?.id?.toString() ?: JSONObject.NULL).put("inputs", JSONArray().apply {
            for (device in devices) put(JSONObject().put("id", device.id.toString()).put("label", device.productName.toString()))
        })
    }

    fun setInput(context: Context, requested: String, id: String, selectedId: String): JSONObject {
        var selected: AudioDeviceInfo
        val recorder = synchronized(lock) {
            requireRecording(requested, id)
            selected = inputs(context).firstOrNull { it.id.toString() == selectedId } ?: error("input_unavailable")
            if (paused) {
                inputId = selected.id
                inputFallback = false
                return state(context, requested)
            }
            check(running.get() && switchingInputId == null) { "recording_busy" }
            val capture = checkNotNull(audio) { "input_unavailable" }
            if (inputId == selected.id && capture.routedDevice?.id == selected.id) {
                inputFallback = false
                publishClock(active!!)
                return state(context, requested)
            }
            check(inputId != null && capture.setPreferredDevice(selected)) { "input_unavailable" }
            switchingInputId = selected.id
            capture
        }
        try {
            val deadline = SystemClock.elapsedRealtime() + ROUTE_TIMEOUT_MS
            do {
                synchronized(lock) {
                    requireRecording(requested, id)
                    check(audio === recorder && running.get()) { "input_unavailable" }
                    if (recorder.routedDevice?.id == selected.id) {
                        inputId = selected.id
                        inputFallback = false
                        switchingInputId = null
                        publishClock(active!!)
                        return state(context, requested)
                    }
                }
                Thread.sleep(25)
            } while (SystemClock.elapsedRealtime() < deadline)
            error("input_unavailable")
        } finally {
            synchronized(lock) {
                if (audio === recorder) {
                    if (inputId != selected.id) {
                        val previous = inputs(context).firstOrNull { it.id == inputId }
                        if (previous != null) recorder.setPreferredDevice(previous)
                    }
                    switchingInputId = null
                }
            }
        }
    }

    fun removeEnded(context: Context, requested: String, id: String): Boolean = synchronized(lock) {
        require(owner == requested) { "wrong_owner" }
        active == null && storage(context).removeEnded(requested, id)
    }

    fun read(context: Context, requested: String, id: String, index: Int): ByteArray = synchronized(lock) {
        require(owner == requested) { "wrong_owner" }
        storage(context).read(requested, id, index)
    }

    private fun watchSilencing(context: Context, recorder: AudioRecord) {
        if (Build.VERSION.SDK_INT >= 29) {
            recorder.registerAudioRecordingCallback(context.mainExecutor, object : AudioManager.AudioRecordingCallback() {
                override fun onRecordingConfigChanged(configurations: MutableList<AudioRecordingConfiguration>) {
                    if (synchronized(lock) { audio === recorder && running.get() } &&
                        configurations.any { it.clientAudioSessionId == recorder.audioSessionId && it.isClientSilenced }) {
                        thread(name = "meeting-audio-interruption") { stop("audio_interrupted", expectedAudio = recorder) }
                    }
                }
            })
        }
    }

    private fun builtIn(context: Context) = inputs(context).firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_MIC }

    private fun openRecorder(context: Context, rate: Int, preferredId: Int? = null): AudioRecord {
        val preferred = preferredId?.let { id -> inputs(context).firstOrNull { it.id == id } ?: error("input_unavailable") }
        val minimum = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        check(minimum > 0) { "microphone_unavailable" }
        val recorder = AudioRecord(MediaRecorder.AudioSource.MIC, rate, AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT, maxOf(minimum * 2, 8192))
        try {
            check(recorder.state == AudioRecord.STATE_INITIALIZED) { "microphone_unavailable" }
            val local = if (preferred == null) builtIn(context) else null
            val pinned = when {
                preferred != null -> {
                    check(recorder.setPreferredDevice(preferred)) { "input_unavailable" }
                    preferred.id
                }
                local != null && recorder.setPreferredDevice(local) -> local.id
                else -> null
            }
            recorder.startRecording()
            check(recorder.recordingState == AudioRecord.RECORDSTATE_RECORDING) { "microphone_unavailable" }
            inputId = pinned
            if (pinned == null) pinInput(recorder)
            return recorder
        } catch (error: Exception) {
            recorder.release()
            throw error
        }
    }

    private fun pinInput(recorder: AudioRecord) {
        val current = recorder.routedDevice ?: return
        if (recorder.setPreferredDevice(current)) inputId = current.id
    }

    fun start(context: Context, requested: String, title: String, conversationId: String?, separateSpeakers: Boolean, transportMode: String?, backup: JSONObject? = null): JSONObject = synchronized(lock) {
        require(owner == requested) { "wrong_owner" }
        requireIdle()
        if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            throw SecurityException("microphone_denied")
        }
        val rate = 16000
        val recorder = openRecorder(context, rate)
        try {
            val record = storage(context).create(requested, title, rate, conversationId, separateSpeakers, transportMode, backup)
            portrait.clear()
            inputFallback = false; recovering = false; audioSilent = false
            captureOwner = context
            active = record; audio = recorder; pendingBytes = 0; stopReason = null; running.set(true)
            preview = if (transportMode == "live") PreviewPcm("") else null
            watchSilencing(context, recorder)
            worker = thread(name = "meeting-audio-writer") { capture(context, recorder, record) }
            publishClock(record)
        } catch (error: Exception) {
            running.set(false)
            active?.let { record ->
                record.put("state", "interrupted").put("endedAt", System.currentTimeMillis()).put("error", "capture_start_failed")
                try { storage(context).save(record) } catch (_: Exception) { }
            }
            active = null; audio = null; worker = null; inputId = null
            recorder.release()
            throw error
        }
        state(context, requested)
    }

    fun stop(reason: String?, requested: String? = null, id: String? = null, expectedAudio: AudioRecord? = null,
             expectedOwner: Context? = null) {
        val capture = synchronized(lock) {
            if (expectedOwner != null && captureOwner !== expectedOwner) return
            if (expectedAudio != null && (audio !== expectedAudio || !running.get())) return
            if (requested != null) require(owner == requested) { "wrong_owner" }
            if (id != null && active != null) require(active!!.getString("id") == id) { "wrong_recording" }
            if (paused) {
                val record = active
                if (record != null) {
                    record.put("state", if (reason == null) "ended" else "interrupted").put("endedAt", System.currentTimeMillis()).put("error", reason ?: JSONObject.NULL)
                    store!!.save(record)
                    preview?.takeIf { it.readerId.isNotEmpty() }?.let { previewTail = record.getString("id") to it }
                }
                preview = null
                portrait.clear()
                active = null; paused = false; inputId = null; switchingInputId = null
                didStop?.invoke()
                return
            }
            stopReason = reason
            running.set(false)
            try { audio?.stop() } catch (_: IllegalStateException) { }
            worker
        }
        if (capture != Thread.currentThread()) capture?.join()
    }

    fun pause(requested: String, id: String) {
        val capture = synchronized(lock) {
            require(owner == requested && active?.optString("id") == id && !paused) { "wrong_recording" }
            pausing = true
            running.set(false)
            try { audio?.stop() } catch (_: IllegalStateException) { }
            worker
        }
        capture?.join()
        check(paused) { "audio_capture_or_storage_failed" }
    }

    /** Continues an interrupted recording into the same record. Nothing is written until the microphone runs. */
    fun resumeInterrupted(context: Context, requested: String, id: String, selectedId: String? = null): JSONObject = synchronized(lock) {
        require(owner == requested) { "wrong_owner" }
        requireIdle()
        val record = storage(context).resumable(requested, id)
        if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) throw SecurityException("microphone_denied")
        val rate = record.getInt("sampleRate")
        val selected = selectedId?.toIntOrNull()
        check(selectedId == null || selected != null) { "input_unavailable" }
        val recorder = openRecorder(context, rate, selected)
        try {
            if (selected != null) {
                val deadline = SystemClock.elapsedRealtime() + ROUTE_TIMEOUT_MS
                while (recorder.routedDevice?.id != selected) {
                    check(SystemClock.elapsedRealtime() < deadline) { "input_unavailable" }
                    Thread.sleep(25)
                }
                inputId = selected
            }
            record.put("state", "recording").put("endedAt", JSONObject.NULL).put("error", JSONObject.NULL)
            storage(context).save(record)
            portrait.clear()
            inputFallback = false; recovering = false; audioSilent = false
            captureOwner = context
            active = record; audio = recorder; pendingBytes = 0; stopReason = null; running.set(true)
            preview = if (record.optString("transportMode") == "live") PreviewPcm("") else null
            watchSilencing(context, recorder)
            worker = thread(name = "meeting-audio-writer") { capture(context, recorder, record) }
            publishClock(record)
        } catch (error: Exception) {
            running.set(false); active = null; audio = null; worker = null; inputId = null
            preview = null
            recorder.release()
            throw error
        }
        state(context, requested)
    }

    /** Ends an interrupted recording that is not being captured. */
    fun concludeInterrupted(context: Context, requested: String, id: String) = synchronized(lock) {
        require(owner == requested) { "wrong_owner" }
        check(active == null) { "recording_busy" }
        storage(context).conclude(requested, id)
    }

    fun resume(context: Context, requested: String, id: String) = synchronized(lock) {
        require(owner == requested && active?.optString("id") == id && paused) { "wrong_recording" }
        if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) throw SecurityException("microphone_denied")
        val record = active!!
        val selected = inputId
        val absent = selected != null && inputs(context).none { it.id == selected }
        val target = if (absent) checkNotNull(builtIn(context)) { "input_unavailable" }.id else selected
        val recorder = openRecorder(context, record.getInt("sampleRate"), target)
        try {
            if (absent) inputFallback = true
            recovering = false; audioSilent = false
            audio = recorder; paused = false; pausing = false; stopReason = null; running.set(true)
            watchSilencing(context, recorder)
            worker = thread(name = "meeting-audio-writer") { capture(context, recorder, record) }
            publishClock(record)
        } catch (error: Exception) {
            running.set(false)
            paused = true
            audio = null
            recorder.release()
            throw error
        }
    }

    // Reopen only a live, still-authorized writer. The old writer retains its pending, unflushed PCM,
    // and the replacement is accepted only after the system reports the actual built-in route.
    private fun rebuild(context: Context, previous: AudioRecord, rate: Int, record: JSONObject): AudioRecord? = synchronized(lock) {
        if (audio !== previous || !running.get() || switchingInputId != null || pausing || paused) return null
        if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) return null
        val manager = context.getSystemService(AudioManager::class.java)
        if (manager.mode == AudioManager.MODE_IN_CALL || manager.mode == AudioManager.MODE_IN_COMMUNICATION) return null
        if (Build.VERSION.SDK_INT >= 29 && previous.activeRecordingConfiguration?.isClientSilenced == true) return null
        val local = builtIn(context) ?: return null
        val changed = local.id != inputId
        try { previous.stop() } catch (_: IllegalStateException) { }
        val next = openRecorder(context, rate, local.id)
        try { watchSilencing(context, next) } catch (error: Exception) { next.release(); throw error }
        previous.release()
        audio = next
        recovering = true
        if (changed) inputFallback = true
        audioLevel = 0.0
        publishClock(record)
        next
    }

    private fun capture(context: Context, initial: AudioRecord, record: JSONObject) {
        var recorder = initial
        val pending = ByteArrayOutputStream()
        val buffer = ByteArray(3200)
        val rate = record.getInt("sampleRate")
        fun bytesFor(ms: Long): Int = ((rate * ms + 999) / 1000).toInt() * 2
        fun savePending() = synchronized(lock) {
            storage(context).append(record, pending.toByteArray())
            pending.reset()
            pendingBytes = 0
        }
        val health = CaptureHealth(SystemClock.elapsedRealtime())
        try {
            captureLoop@ while (running.get() && RecordingStore.remainingMs(record) > 0) {
                // A blocking read can hang forever after a Bluetooth handoff.
                val count = recorder.read(buffer, 0, buffer.size, AudioRecord.READ_NON_BLOCKING)
                if (!running.get()) break
                val action = synchronized(lock) {
                    if (inputId == null && switchingInputId == null) pinInput(recorder)
                    val routed = recorder.routedDevice?.id
                    var matching = inputId == null || routed == inputId || (routed != null && routed == switchingInputId)
                    if (!matching && switchingInputId == null && !recovering) {
                        // A route may already have switched when a Bluetooth headset disconnects.
                        // Pin the built-in input immediately instead of dropping two seconds of PCM.
                        val devices = inputs(context)
                        val local = devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_MIC }
                        if (local != null && devices.none { it.id == inputId } && recorder.setPreferredDevice(local)) {
                            inputId = local.id
                            inputFallback = true
                            matching = routed == local.id
                        }
                        recovering = !matching
                        publishClock(record)
                    }
                    health.check(SystemClock.elapsedRealtime(), count, matching, switchingInputId != null)
                }
                when (action) {
                    CaptureHealth.Action.WAIT -> {
                        if (count == 0) Thread.sleep(20)
                        continue
                    }
                    CaptureHealth.Action.REBUILD -> {
                        val next = try { rebuild(context, recorder, rate, record) } catch (_: Exception) { null }
                        if (next == null) {
                            if (running.get()) stopReason = "input_disconnected"
                            break
                        }
                        recorder = next
                        continue
                    }
                    CaptureHealth.Action.INTERRUPT -> {
                        if (running.get()) stopReason = if (recovering) "input_disconnected" else "audio_interrupted"
                        break
                    }
                    CaptureHealth.Action.ACCEPT -> Unit
                }
                var peak = 0
                for (index in 0 until count step 2) {
                    val sample = (buffer[index + 1].toInt() shl 8) or (buffer[index].toInt() and 255)
                    peak = maxOf(peak, kotlin.math.abs(sample))
                }
                audioLevel = peak / 32768.0
                health.received(count / 2, rate, peak)
                synchronized(lock) {
                    if (audioSilent != health.silent || recovering) {
                        audioSilent = health.silent
                        recovering = false
                        publishClock(record)
                    }
                }
                var offset = 0
                while (offset < count) {
                    val remainingMs = RecordingStore.remainingMs(record)
                    if (remainingMs == 0L) break@captureLoop
                    val chunkSize = bytesFor(minOf(4000, remainingMs))
                    val available = minOf(count - offset, chunkSize - pending.size())
                    synchronized(lock) {
                        if (preview != null && rate == 16_000) {
                            val atMs = record.getInt("savedDurationMs") + pending.size() / 32
                            preview?.append(buffer, offset, available, atMs)
                        }
                    }
                    pending.write(buffer, offset, available); offset += available; pendingBytes = pending.size()
                    if (pending.size() == chunkSize) savePending()
                }
            }
            if (pending.size() >= bytesFor(1)) savePending()
        } catch (_: Exception) {
            stopReason = "audio_capture_or_storage_failed"
        } finally {
            running.set(false)
            try { recorder.stop() } catch (_: IllegalStateException) { }
            synchronized(lock) {
                recorder.release()
                switchingInputId = null
                if (pausing && stopReason == null && RecordingStore.remainingMs(record) > 0) {
                    try { storage(context).save(record); paused = true } catch (_: Exception) { stopReason = "audio_capture_or_storage_failed" }
                }
                if (paused) {
                    publishClock(record)
                    audio = null; worker = null; pendingBytes = 0; audioLevel = 0.0; pausing = false
                    return
                }
                preview?.takeIf { it.readerId.isNotEmpty() }?.let { previewTail = record.getString("id") to it }
                preview = null
                record.put("state", if (stopReason == null) "ended" else "interrupted")
                    .put("endedAt", System.currentTimeMillis()).put("error", stopReason ?: JSONObject.NULL)
                try { storage(context).save(record) } catch (_: Exception) { }
                portrait.clear()
                active = null; audio = null; worker = null; pendingBytes = 0; audioLevel = 0.0
                inputId = null
                pausing = false
            }
            didStop?.invoke()
        }
    }
}
