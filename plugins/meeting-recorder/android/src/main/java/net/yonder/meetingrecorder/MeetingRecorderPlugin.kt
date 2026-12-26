package net.yonder.meetingrecorder

import android.Manifest
import android.app.Activity
import android.app.ActivityManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.os.PowerManager
import android.app.NotificationManager
import android.content.Intent
import android.os.Build
import android.webkit.WebView
import app.tauri.PermissionState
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
    Permission(strings = [Manifest.permission.RECORD_AUDIO], alias = "microphone"),
    Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = "notifications")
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

    @Command
    fun start(invoke: Invoke) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", invoke, "microphoneResult")
            return
        }
        ensureNotificationPermission(invoke)
    }

    @PermissionCallback
    fun microphoneResult(invoke: Invoke) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) invoke.reject("microphone_denied")
        else ensureNotificationPermission(invoke)
    }

    private fun ensureNotificationPermission(invoke: Invoke) {
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", invoke, "notificationResult")
        } else begin(invoke)
    }

    @PermissionCallback
    fun notificationResult(invoke: Invoke) {
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            // M1 requires an accessible background control. Declining must not start a hidden recorder.
            invoke.reject("notifications_denied")
        } else begin(invoke)
    }

    private fun begin(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(MeetingArgs::class.java)
            val owner = requireNotNull(args.ownerId) { "invalid_owner" }
            require(!activity.isFinishing) { "activity_unavailable" }
            val notifications = activity.getSystemService(NotificationManager::class.java)
            require(notifications.areNotificationsEnabled()) { "notifications_disabled" }
            if (Build.VERSION.SDK_INT >= 26) {
                require(notifications.getNotificationChannel("meeting-recording")?.importance != NotificationManager.IMPORTANCE_NONE) { "notifications_disabled" }
            }
            val state = MeetingRecorderRuntime.state(activity, owner)
            require(state.isNull("activeId") && MeetingRecorderService.startResult == null) { "recording_busy" }
            MeetingRecorderService.startResult = { result ->
                result.fold({ invoke.resolve(JSObject(MeetingRecorderRuntime.state(activity, owner).toString())) },
                    { error -> invoke.reject(error.message ?: "meeting_recorder_start_failed") })
            }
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
            if (Build.VERSION.SDK_INT >= 26) activity.startForegroundService(intent) else activity.startService(intent)
        } catch (error: Exception) {
            MeetingRecorderService.startResult = null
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
        try {
            if (getPermissionState("microphone") != PermissionState.GRANTED) { invoke.reject("microphone_denied"); return }
            require(MeetingRecorderService.startResult == null) { "recording_busy" }
            MeetingRecorderService.startResult = { result ->
                result.fold({ invoke.resolve(JSObject(MeetingRecorderRuntime.state(activity, owner).toString())) },
                    { error -> invoke.reject(error.message ?: "meeting_recorder_resume_failed") })
            }
            val intent = Intent(activity, MeetingRecorderService::class.java).setAction("resume")
                .putExtra("ownerId", owner).putExtra("recordingId", args.recordingId).putExtra("inputId", inputId)
            if (Build.VERSION.SDK_INT >= 26) activity.startForegroundService(intent) else activity.startService(intent)
        } catch (error: Exception) {
            MeetingRecorderService.startResult = null
            invoke.reject(error.message ?: "meeting_recorder_resume_failed")
        }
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
