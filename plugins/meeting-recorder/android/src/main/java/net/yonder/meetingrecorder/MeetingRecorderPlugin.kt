package net.yonder.meetingrecorder

import android.Manifest
import android.app.Activity
import android.app.ActivityManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.os.PowerManager
import android.content.pm.PackageManager
import android.content.Intent
import android.os.Build
import android.webkit.WebView
import android.view.View
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import kotlin.concurrent.thread

@InvokeArg
class BackupArgs {
    var meetingId: String = ""
    var sourceId: String = ""
    var clockOffsetMs: Long = 0
    var firstSegmentIndex: Int = 0
}

@InvokeArg
class MeetingArgs {
    var ownerId: String? = null
    var title: String = ""
    var conversationId: String? = null
    var separateSpeakers: Boolean = false
    var transportMode: String? = null
    var backup: BackupArgs? = null
    var recordingId: String = ""
    var inputId: String = ""
    var segmentIndex: Int = -1
    var avatar: IntArray? = null
    var readerId: String = ""
    var release: Boolean = false
}

@TauriPlugin(permissions = [
    Permission(strings = [Manifest.permission.RECORD_AUDIO], alias = "microphone")
])
class MeetingRecorderPlugin(private val activity: Activity) : Plugin(activity) {
    private var recordingView: WebView? = null
    @Volatile private var openRequested = false

    override fun load(webView: WebView) {
        recordingView = webView
        // A foreground service can outlive the activity. Wait until setOwner has
        // restored the recording in the new webview before opening its surface.
        openRequested = activity.intent?.action == MeetingRecorderService.OPEN_RECORDING
        if (openRequested) activity.intent.action = null
    }

    override fun onNewIntent(intent: Intent) {
        if (intent.action != MeetingRecorderService.OPEN_RECORDING) return
        intent.action = null
        openRequested = true
    }

    private fun respond(invoke: Invoke, work: (MeetingArgs) -> JSObject) {
        try { invoke.resolve(work(invoke.parseArgs(MeetingArgs::class.java))) }
        catch (error: Exception) { invoke.reject(error.message ?: "meeting_recorder_failed") }
    }

    @Command
    fun edgeCapacity(invoke: Invoke) {
        val flags = runCatching {
            val power = requireNotNull(activity.getSystemService(PowerManager::class.java))
            val battery = requireNotNull(activity.getSystemService(BatteryManager::class.java))
            val memory = ActivityManager.MemoryInfo()
            requireNotNull(activity.getSystemService(ActivityManager::class.java)).getMemoryInfo(memory)
            val thermal = Build.VERSION.SDK_INT >= 29 &&
                power.currentThermalStatus >= PowerManager.THERMAL_STATUS_SEVERE
            val low = !battery.isCharging &&
                battery.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY) < 20
            if (thermal || power.isPowerSaveMode || low || memory.lowMemory ||
                memory.availMem < 768L * 1024 * 1024) return@runCatching 0
            val cm = requireNotNull(activity.getSystemService(ConnectivityManager::class.java))
            val network = cm.getNetworkCapabilities(cm.activeNetwork)
            val cheap = !cm.isActiveNetworkMetered && network != null &&
                network.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) &&
                network.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED) &&
                !network.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)
            if (cheap) 5 else 1
        }.getOrDefault(0)
        invoke.resolve(JSObject().apply { put("flags", flags) })
    }

    @Command
    fun setOwner(invoke: Invoke) = respond(invoke) { args -> JSObject(MeetingRecorderRuntime.setOwner(activity, args.ownerId).toString()) }

    @Command
    fun setAvatar(invoke: Invoke) {
        val accepted = runCatching {
            val args = invoke.parseArgs(MeetingArgs::class.java)
            MeetingRecorderRuntime.setAvatar(requireNotNull(args.ownerId), args.recordingId,
                requireNotNull(args.conversationId), requireNotNull(args.avatar))
        }.getOrDefault(false)
        invoke.resolve(JSObject().apply { put("accepted", accepted) })
    }

    @Command
    fun getState(invoke: Invoke) = respond(invoke) { args ->
        val state = MeetingRecorderRuntime.state(activity, args.ownerId)
        if (openRequested) {
            openRequested = false
            if (!state.isNull("activeId")) recordingView?.post {
                recordingView?.evaluateJavascript("window.dispatchEvent(new Event('yonder-open-recording'))", null)
            }
        }
        JSObject(state.toString())
    }

    @Command
    fun listInputs(invoke: Invoke) = respond(invoke) { args ->
        val owner = requireNotNull(args.ownerId) { "invalid_owner" }
        JSObject(MeetingRecorderRuntime.listInputs(activity, owner, args.recordingId).toString())
    }

    @Command
    fun setInput(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(MeetingArgs::class.java)
            val owner = requireNotNull(args.ownerId) { "invalid_owner" }
            if (MeetingRecorderRuntime.state(activity, owner).isNull("activeId")) {
                resumeInterrupted(invoke, args, owner, args.inputId)
            } else {
                thread(name = "meeting-audio-route") {
                    respond(invoke) { JSObject(MeetingRecorderRuntime.setInput(activity, owner, args.recordingId, args.inputId).toString()) }
                }
            }
        } catch (error: Exception) {
            invoke.reject(error.message ?: "meeting_recorder_failed")
        }
    }

    private fun hasMicrophone() =
        activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    @Command
    fun requestMicrophone(invoke: Invoke) {
        if (hasMicrophone()) invoke.resolveObject(true)
        else requestPermissionForAlias("microphone", invoke, "microphoneResult")
    }

    @PermissionCallback
    fun microphoneResult(invoke: Invoke) = invoke.resolveObject(hasMicrophone())

    @Suppress("OVERRIDE_DEPRECATION")
    override fun onStop() {
        MeetingRecorderRuntime.stop("foreground_only_backgrounded", expectedOwner = activity)
    }

    private fun visible() = !activity.isFinishing && !activity.isDestroyed &&
        activity.window.decorView.windowVisibility == View.VISIBLE

    // Stay on the activity thread through fallback so onStop cannot race a new foreground-only capture.
    private fun launch(invoke: Invoke, owner: String, intent: Intent) = activity.runOnUiThread {
        try {
            require(hasMicrophone()) { "microphone_denied" }
            require(visible()) { "activity_unavailable" }
            val state = MeetingRecorderRuntime.state(activity, owner)
            require(state.isNull("activeId") && MeetingRecorderService.startResult == null) { "recording_busy" }
            fun complete(result: Result<Unit>) {
                try {
                    if (result.exceptionOrNull() is MeetingRecorderService.ForegroundUnavailable) {
                        require(visible()) { "activity_unavailable" }
                        requireNotNull(MeetingRecorderService.startArguments(intent)).capture(activity)
                    } else result.getOrThrow()
                    invoke.resolve(JSObject(MeetingRecorderRuntime.state(activity, owner).toString()))
                } catch (error: Exception) {
                    invoke.reject(error.message ?: "meeting_recorder_start_failed")
                }
            }
            MeetingRecorderService.startResult = ::complete
            try {
                // A visible app can start an ordinary service and promote it immediately. If promotion
                // is refused, there is no unfulfilled startForegroundService deadline.
                checkNotNull(activity.startService(intent))
            } catch (error: RuntimeException) {
                MeetingRecorderService.startResult = null
                complete(Result.failure(MeetingRecorderService.ForegroundUnavailable(error)))
            }
        } catch (error: Exception) {
            invoke.reject(error.message ?: "meeting_recorder_start_failed")
        }
    }

    @Command
    fun start(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(MeetingArgs::class.java)
            val owner = requireNotNull(args.ownerId) { "invalid_owner" }
            val intent = Intent(activity, MeetingRecorderService::class.java).setAction("start")
                .putExtra("ownerId", owner).putExtra("title", args.title).putExtra("conversationId", args.conversationId)
                .putExtra("separateSpeakers", args.separateSpeakers)
                .putExtra("transportMode", args.transportMode)
            args.backup?.let { backup ->
                intent.putExtra("backupMeetingId", backup.meetingId)
                    .putExtra("backupSourceId", backup.sourceId)
                    .putExtra("backupClockOffsetMs", backup.clockOffsetMs)
                    .putExtra("backupFirstSegmentIndex", backup.firstSegmentIndex)
            }
            launch(invoke, owner, intent)
        } catch (error: Exception) {
            invoke.reject(error.message ?: "meeting_recorder_start_failed")
        }
    }

    @Command
    fun stop(invoke: Invoke) = respond(invoke) { args ->
        val owner = requireNotNull(args.ownerId) { "invalid_owner" }
        if (MeetingRecorderRuntime.state(activity, owner).isNull("activeId")) MeetingRecorderRuntime.concludeInterrupted(activity, owner, args.recordingId)
        else MeetingRecorderRuntime.stop(null, owner, args.recordingId)
        JSObject(MeetingRecorderRuntime.state(activity, owner).toString())
    }

    @Command
    fun pause(invoke: Invoke) = respond(invoke) { args ->
        val owner = requireNotNull(args.ownerId) { "invalid_owner" }
        MeetingRecorderRuntime.pause(owner, args.recordingId)
        JSObject(MeetingRecorderRuntime.state(activity, owner).toString())
    }

    @Command
    fun resume(invoke: Invoke) {
        val args = invoke.parseArgs(MeetingArgs::class.java)
        val owner = args.ownerId
        if (owner == null || !MeetingRecorderRuntime.state(activity, owner).isNull("activeId")) {
            respond(invoke) { a ->
                val o = requireNotNull(a.ownerId) { "invalid_owner" }
                MeetingRecorderRuntime.resume(activity, o, a.recordingId)
                JSObject(MeetingRecorderRuntime.state(activity, o).toString())
            }
            return
        }
        resumeInterrupted(invoke, args, owner)
    }

    // Use the foreground service so a continued recording runs when the UI goes to the background.
    private fun resumeInterrupted(invoke: Invoke, args: MeetingArgs, owner: String, inputId: String? = null) {
        val intent = Intent(activity, MeetingRecorderService::class.java).setAction("resume")
            .putExtra("ownerId", owner).putExtra("recordingId", args.recordingId).putExtra("inputId", inputId)
        launch(invoke, owner, intent)
    }

    @Command
    fun removeLocalRecording(invoke: Invoke) = respond(invoke) { args ->
        val owner = requireNotNull(args.ownerId) { "invalid_owner" }
        JSObject().put("removed", MeetingRecorderRuntime.removeEnded(activity, owner, args.recordingId))
    }

    @Command
    fun readAudio(invoke: Invoke) = respond(invoke) { args ->
        val owner = requireNotNull(args.ownerId) { "invalid_owner" }
        val audio = MeetingRecorderRuntime.read(activity, owner, args.recordingId, args.segmentIndex)
        JSObject().put("bytes", JSArray.from(audio.map { it.toInt() and 255 }.toTypedArray()))
    }

    @Command
    fun readPreviewAudio(invoke: Invoke) = respond(invoke) { args ->
        val owner = requireNotNull(args.ownerId) { "invalid_owner" }
        val audio = MeetingRecorderRuntime.readPreview(owner, args.recordingId, args.readerId, args.release)
        JSObject().put("bytes", JSArray.from(audio.map { it.toInt() and 255 }.toTypedArray()))
    }
}
