package net.yonder.meetingrecorder

import android.Manifest
import android.app.Instrumentation
import android.app.NotificationManager
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import androidx.appcompat.app.AppCompatActivity
import app.tauri.plugin.Invoke
import app.tauri.plugin.PluginManager
import org.json.JSONObject
import java.io.File
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

// A real visible Activity is required for Android's while-in-use microphone grant.
class CaptureProbeActivity : AppCompatActivity() {
    val stopped = CountDownLatch(1)
    val plugin by lazy { MeetingRecorderPlugin(this).also { PluginManager.load(null, "meeting-recorder", it, "{}") } }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        PluginManager.onCreate(this)
    }

    override fun startService(service: Intent): ComponentName? {
        if (intent.getBooleanExtra("blockService", false) && service.component?.className == MeetingRecorderService::class.java.name)
            throw IllegalStateException("Emulator probe rejected service start")
        return super.startService(service)
    }

    override fun onStop() {
        super.onStop()
        PluginManager.onStop(this)
        stopped.countDown()
    }

    override fun onDestroy() {
        PluginManager.onDestroy(this)
        super.onDestroy()
    }
}

// Test the real plugin entry point. Any unexpected system prompt blocks the response and fails the probe.
private fun Instrumentation.invokeProbe(activity: CaptureProbeActivity, command: String, args: JSONObject): String {
    val done = CountDownLatch(1)
    var response = ""
    val reply: (Long, String) -> Unit = { _, data -> response = data; done.countDown() }
    runOnMainSync {
        val plugin = activity.plugin
        checkNotNull(plugin.handle).invoke(Invoke(1L, command, 0L, 1L, reply, args.toString(), plugin.jsonMapper()))
    }
    check(done.await(30, TimeUnit.SECONDS)) { "No response from $command" }
    return response
}

// Run only on a dedicated -noaudio -read-only AVD. Set device grants before instrumentation.
internal fun Instrumentation.verifyRecorderPermissions(mode: String, report: Bundle, probeOwner: String?) {
    val context = targetContext
    check(context.packageName == "net.yonder.meetingrecorder.test")
    check(Build.HARDWARE in listOf("ranchu", "goldfish") && Build.PRODUCT.startsWith("sdk_"))
    val scenario = mode.removeSuffix("-no-audio-emulator")
    check(mode.endsWith("-no-audio-emulator") && scenario in setOf(
        "notification-denied", "notification-allowed", "notification-recovery", "microphone-denied", "microphone-request", "service-denied"
    ))
    report.putString("scenario", scenario)
    val micDenied = scenario == "microphone-denied"
    val request = scenario == "microphone-request"
    val blocked = scenario == "service-denied"
    check((context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) == !(micDenied || request))
    val notifications = context.getSystemService(NotificationManager::class.java)
    check(notifications.areNotificationsEnabled() == (scenario == "notification-allowed")) { "Incorrect notification grant" }
    val recovery = scenario == "notification-recovery"
    val owner = if (recovery) {
        requireNotNull(probeOwner).also {
            require(it == "probe-" + UUID.fromString(it.removePrefix("probe-")).toString())
        }
    } else "probe-" + UUID.randomUUID()
    val recorder = MeetingRecorderRuntime
    fun state() = recorder.state(context, owner)
    fun saved() = state().getJSONArray("recordings").getJSONObject(0)
    fun await(label: String, matches: () -> Boolean) {
        val end = SystemClock.elapsedRealtime() + 15000
        while (!matches()) {
            check(SystemClock.elapsedRealtime() < end) { "Timeout: $label" }
            Thread.sleep(100)
        }
    }
    val activity = startActivitySync(Intent(context, CaptureProbeActivity::class.java)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK).putExtra("blockService", blocked)) as CaptureProbeActivity
    try {
        await("activity visible") { activity.hasWindowFocus() }
        recorder.setOwner(context, owner)
        if (recovery) {
            check(state().isNull("activeId") && state().getJSONArray("recordings").length() == 1)
            val previous = saved()
            check(previous.getString("state") == "interrupted")
            val id = previous.getString("id")
            val count = previous.getJSONArray("segments").length()
            check(count > 0)
            val original = recorder.read(context, owner, id, count - 1)
            check(original.size > 44 && state().isNull("activeId"))
            report.putInt("recoveredSegments", count)
            report.putBoolean("interruptedAndIdle", true)
            val args = JSONObject().put("ownerId", owner).put("recordingId", id)
            val resumed = JSONObject(invokeProbe(activity, "resume", args))
            check(resumed.optString("activeId") == id) { resumed.toString() }
            await("resumed segment") { saved().getJSONArray("segments").length() > count }
            invokeProbe(activity, "stop", args)
            check(state().isNull("activeId") && saved().getString("id") == id && saved().getString("state") == "ended")
            check(original.contentEquals(recorder.read(context, owner, id, count - 1)))
            check(recorder.read(context, owner, id, count).size > 44)
            report.putBoolean("resumedSameRecording", true)
            report.putInt("segments", saved().getJSONArray("segments").length())
            report.putString("state", saved().getString("state"))
            return
        }
        if (request || scenario == "notification-allowed") {
            check(invokeProbe(activity, "requestMicrophone", JSONObject()) == "true")
            check(state().isNull("activeId") && state().getJSONArray("recordings").length() == 0)
            report.putBoolean("permissionOnly", true)
            await("return from permission dialog") { activity.hasWindowFocus() }
        }
        val args = JSONObject().put("ownerId", owner).put("title", "Probe")
        val response = JSONObject(invokeProbe(activity, "start", args))
        if (micDenied) {
            check(response.optString("message") == "microphone_denied") { response.toString() }
            check(state().isNull("activeId") && state().getJSONArray("recordings").length() == 0)
            report.putBoolean("micRejected", true)
            return
        }
        check(!response.isNull("activeId")) { response.toString() }
        val id = response.getString("activeId")
        check(response.optBoolean("foregroundOnly") == blocked)
        await("foreground segment") { saved().getInt("savedDurationMs") > 0 }
        runOnMainSync { check(activity.moveTaskToBack(true)) }
        check(activity.stopped.await(5, TimeUnit.SECONDS)) { "Activity did not enter background" }
        if (blocked) {
            await("safe interruption") { state().isNull("activeId") }
            check(saved().getString("state") == "interrupted")
            check(saved().getString("error") == "foreground_only_backgrounded")
        } else {
            val before = saved().getInt("durationMs")
            await("background segment") { saved().getInt("savedDurationMs") >= before + 4000 }
            check(state().getString("activeId") == id)
            recorder.stop(null, owner, id)
            check(state().isNull("activeId") && saved().getString("state") == "ended")
        }
        val count = saved().getJSONArray("segments").length()
        check(count > 0 && recorder.read(context, owner, id, count - 1).size > 44)
        report.putString("state", saved().getString("state"))
        report.putInt("segments", count)
        report.putInt("savedMs", saved().getInt("savedDurationMs"))
    } finally {
        recorder.setOwner(context, null)
        runOnMainSync { activity.finish() }
        if (!recovery) File(context.filesDir, "meeting-recorder/$owner").deleteRecursively()
    }
}
