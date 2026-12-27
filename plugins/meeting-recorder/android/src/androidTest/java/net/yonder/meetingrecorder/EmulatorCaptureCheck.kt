package net.yonder.meetingrecorder

import android.content.Context
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import org.json.JSONObject
import java.io.File
import java.util.UUID

/** Opt-in only. Run with android/check-emulator-input.sh on an isolated, audio-disabled AVD.
 * No test-only switches or synthetic audio in the production recorder. The only injected fault
 * is a stale pinned route; AudioRecord, fallback, pause/resume, storage and WAV reads are real. */
internal fun verifyEmulatorCapture(context: Context, report: Bundle) {
    check(context.packageName == "net.yonder.meetingrecorder.test")
    check(Build.HARDWARE in listOf("ranchu", "goldfish") && Build.PRODUCT.startsWith("sdk_"))
    val recorder = MeetingRecorderRuntime
    val owner = "probe-" + UUID.randomUUID().toString()
    fun state() = recorder.state(context, owner)
    fun record(snapshot: JSONObject) = snapshot.getJSONArray("recordings").getJSONObject(0)
    fun awaitState(predicate: (JSONObject) -> Boolean): JSONObject {
        val deadline = SystemClock.elapsedRealtime() + 15000
        while (SystemClock.elapsedRealtime() < deadline) {
            val snapshot = state()
            check(!snapshot.isNull("activeId")) { "Capture ended early" }
            if (predicate(snapshot)) return snapshot
            Thread.sleep(100)
        }
        error("Timed out waiting for native capture")
    }

    recorder.setOwner(context, owner)
    try {
        val id = recorder.start(context, owner, "Capture probe", "bot", false, "live").getString("activeId")
        val avatar = sampleAvatar()
        check(!recorder.setAvatar(owner, id, "other", avatar))
        check(recorder.setAvatar(owner, id, "bot", avatar))
        val before = awaitState { record(it).getInt("durationMs") >= 1500 }
        check(!before.getBoolean("inputFallback") && !before.getBoolean("audioSilent"))
        val beforeMs = record(before).getInt("durationMs")
        val beforeParts = record(before).getJSONArray("segments").length()
        report.putInt("beforeMs", beforeMs)

        // Mimic disappearance of the selected input while the system routes to the phone.
        val lock = recorder.javaClass.getDeclaredField("lock").apply { isAccessible = true }.get(recorder)!!
        val pinned = recorder.javaClass.getDeclaredField("inputId").apply { isAccessible = true }
        synchronized(lock) { pinned.set(recorder, -888) }
        val switched = awaitState { it.getBoolean("inputFallback") && !it.getBoolean("inputRecovering") }
        check(switched.getString("activeId") == id)
        report.putBoolean("sameRecording", true)
        report.putBoolean("fallback", true)
        // Some emulators add very low-level dither even with -noaudio. Check the recorded
        // PCM below against the reported status rather than assuming a particular driver.
        val observed = awaitState { record(it).getInt("durationMs") >= 11000 }
        check(record(observed).getJSONArray("segments").length() > 0)
        check(record(before).getInt("durationMs") == beforeMs)
        check(record(before).getJSONArray("segments").length() == beforeParts)
        val elapsed = record(observed).getInt("durationMs")
        val silent = observed.getBoolean("audioSilent")
        report.putInt("observedMs", elapsed)
        report.putBoolean("silent", silent)
        recorder.pause(owner, id)
        val paused = state()
        check(paused.getBoolean("paused") && !paused.getBoolean("audioSilent"))
        report.putBoolean("paused", true)
        val pausedMs = record(paused).getInt("durationMs")
        check(pausedMs == record(paused).getInt("savedDurationMs"))
        recorder.resume(context, owner, id)
        awaitState { record(it).getInt("durationMs") >= pausedMs + 1200 }
        recorder.stop(null, owner, id)
        check(!recorder.setAvatar(owner, id, "bot", avatar))
        report.putBoolean("lateAvatarRejected", true)
        val last = state()
        val saved = record(last)
        check(last.isNull("activeId") && !last.getBoolean("inputFallback"))
        check(saved.getString("id") == id && saved.getString("state") == "ended")
        // Simulate a new active row appearing while the previous writer was joining.
        val active = recorder.javaClass.getDeclaredField("active").apply { isAccessible = true }
        synchronized(lock) {
            active.set(recorder, record(observed))
            try {
                val error = runCatching { recorder.setOwner(context, "$owner-other") }.exceptionOrNull()
                check(error?.message == "recording_busy")
            } finally { active.set(recorder, null) }
        }
        check(state().isNull("activeId"))
        val count = saved.getJSONArray("segments").length()
        check(count >= 4)
        var bytes = 0
        var tailZeros = 0
        var peak = 0
        val sampleRate = saved.getInt("sampleRate")
        // Only the prefix captured before the health snapshot contributes to this check.
        val snapshotBytes = elapsed * sampleRate / 500
        for (index in 0 until count) {
            val wav = recorder.read(context, owner, id, index)
            check(wav.size > 44 && wav.size % 2 == 0)
            for (i in 44 until wav.size step 2) {
                if (bytes < snapshotBytes) {
                    val sample = (wav[i + 1].toInt() shl 8) or (wav[i].toInt() and 255)
                    peak = maxOf(peak, kotlin.math.abs(sample))
                    tailZeros = if (sample == 0) tailZeros + 1 else 0
                }
                bytes += 2
            }
        }
        check(bytes >= snapshotBytes)
        report.putInt("peak", peak)
        report.putInt("trailingZeroMs", tailZeros * 1000 / sampleRate)
        // Health is computed per <=100ms read; the snapshot clock is rounded to milliseconds.
        if (silent) check(tailZeros >= sampleRate * 10 - sampleRate / 1000)
        else check(tailZeros <= sampleRate * 10 + sampleRate / 10)
        report.putBoolean("pcmChecked", true)
        report.putString("state", saved.getString("state"))
        report.putInt("savedMs", saved.getInt("savedDurationMs"))
        report.putInt("segments", count)
    } finally {
        recorder.setOwner(context, null)
        File(context.filesDir, "meeting-recorder/$owner").deleteRecursively()
    }
}
