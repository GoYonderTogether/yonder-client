package net.yonder.meetingrecorder

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Bundle
import java.util.Locale
import android.os.IBinder
import org.json.JSONObject
import kotlin.concurrent.thread

internal enum class InputStatus { NORMAL, RECOVERING, SILENT, FALLBACK }

class MeetingRecorderService : Service() {
    internal data class StartArguments(val ownerId: String, val title: String, val conversationId: String?, val separateSpeakers: Boolean = false, val resumeId: String? = null, val transportMode: String? = null, val inputId: String? = null, val backup: JSONObject? = null) {
        fun capture(context: Context) {
            if (resumeId != null) MeetingRecorderRuntime.resumeInterrupted(context, ownerId, resumeId, inputId)
            else MeetingRecorderRuntime.start(context, ownerId, title, conversationId, separateSpeakers, transportMode, backup)
        }
    }

    internal class ForegroundUnavailable(cause: RuntimeException) : Exception(cause)

    companion object {
        internal var startResult: ((Result<Unit>) -> Unit)? = null
        private const val CHANNEL = "meeting-recording"
        private const val TITLE = "录音笔记 / Recording notes"
        internal const val OPEN_RECORDING = "net.yonder.meetingrecorder.OPEN"
        private const val NOTIFICATION = 7381
        internal fun startArguments(intent: Intent?): StartArguments? {
            if (intent?.action != "start" && intent?.action != "resume") return null
            val owner = intent.getStringExtra("ownerId") ?: return null
            val backupMeeting = intent.getStringExtra("backupMeetingId")
            val backup = backupMeeting?.let {
                val source = intent.getStringExtra("backupSourceId") ?: return null
                JSONObject().put("meetingId", it).put("sourceId", source)
                    .put("clockOffsetMs", intent.getLongExtra("backupClockOffsetMs", 0))
                    .put("firstSegmentIndex", intent.getIntExtra("backupFirstSegmentIndex", 0))
            }
            return StartArguments(
                owner, intent.getStringExtra("title") ?: "", intent.getStringExtra("conversationId"),
                intent.getBooleanExtra("separateSpeakers", false),
                if (intent.action == "resume") intent.getStringExtra("recordingId") else null,
                intent.getStringExtra("transportMode"),
                if (intent.action == "resume") intent.getStringExtra("inputId") else null,
                backup
            )
        }
    }

    private val classic by lazy {
        BitmapFactory.decodeResource(resources, R.drawable.yonder_classic, BitmapFactory.Options().apply { inSampleSize = 4 })
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun promote() {
        val notifications = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 26) {
            notifications.createNotificationChannel(NotificationChannel(CHANNEL, TITLE, NotificationManager.IMPORTANCE_LOW))
        }
        val foreground = notification(0, false)
        if (Build.VERSION.SDK_INT >= 30) startForeground(NOTIFICATION, foreground, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
        else startForeground(NOTIFICATION, foreground)
        MeetingRecorderRuntime.didChangeClock = { elapsedMs, paused, status, portrait ->
            // Never interrupt capture if notification permission changes in the background.
            try { notifications.notify(NOTIFICATION, notification(elapsedMs, paused, status, portrait)) } catch (_: RuntimeException) { }
        }
        MeetingRecorderRuntime.didStop = { stopForeground(STOP_FOREGROUND_REMOVE); stopSelf() }
    }

    private fun notification(elapsedMs: Long, paused: Boolean, status: InputStatus = InputStatus.NORMAL,
                             portrait: Bitmap? = null): Notification {
        val chinese = resources.configuration.locales[0].language == "zh"
        val label = when {
            paused -> if (chinese) "已暂停" else "Paused"
            status == InputStatus.RECOVERING -> if (chinese) "正在恢复收音" else "Restoring microphone"
            status == InputStatus.SILENT -> if (chinese) "未收到声音" else "No audio detected"
            status == InputStatus.FALLBACK -> if (chinese) "已切回内置麦克风" else "Using built-in microphone"
            else -> if (chinese) "录音中" else "Recording"
        }
        val seconds = elapsedMs / 1000
        val duration = String.format(Locale.ROOT, "%02d:%02d:%02d", seconds / 3600, seconds / 60 % 60, seconds % 60)
        @Suppress("DEPRECATION")
        val builder = (if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else Notification.Builder(this))
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setLargeIcon(portrait ?: classic)
            .setContentTitle(if (paused) "$label · $duration" else label)
            .setContentText(if (chinese) "Yonder · 点按返回" else "Yonder · Tap to return")
            .setWhen(System.currentTimeMillis() - elapsedMs)
            .setShowWhen(!paused)
            .setUsesChronometer(!paused)
            .setOnlyAlertOnce(true)
            .setOngoing(true)
        if (Build.VERSION.SDK_INT >= 31) builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
        if (Build.VERSION.SDK_INT >= 36 && !paused) {
            // Notification.EXTRA_REQUEST_PROMOTED_ONGOING is named only in newer SDKs.
            builder.addExtras(Bundle().apply { putBoolean("android.requestPromotedOngoing", true) })
        }
        packageManager.getLaunchIntentForPackage(packageName)?.let { launch ->
            launch.action = OPEN_RECORDING
            launch.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            builder.setContentIntent(PendingIntent.getActivity(this, 0, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
        }
        val stop = PendingIntent.getService(this, 1, Intent(this, MeetingRecorderService::class.java).setAction("stop"), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        builder.addAction(Notification.Action.Builder(null, if (chinese) "结束" else "Stop", stop).build())
        return builder.build()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == "stop") {
            MeetingRecorderRuntime.stop(null, expectedOwner = this)
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }
        // Never restart the microphone after process death or a service restart without a new user start.
        val arguments = startArguments(intent)
        if (arguments == null) { stopSelf(); return START_NOT_STICKY }
        val callback = startResult ?: run { stopSelf(); return START_NOT_STICKY }
        startResult = null
        try {
            promote()
        } catch (error: RuntimeException) {
            stopSelf()
            callback(Result.failure(ForegroundUnavailable(error)))
            return START_NOT_STICKY
        }
        // A microphone, storage, or ownership error must never retry capture through the Activity.
        fun capture() {
            val result = runCatching { arguments.capture(this) }
            if (result.isFailure) { stopForeground(STOP_FOREGROUND_REMOVE); stopSelf() }
            callback(result)
        }
        if (arguments.inputId != null) thread(name = "meeting-audio-route") { capture() }
        else capture()
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        MeetingRecorderRuntime.stop("service_stopped", expectedOwner = this)
        MeetingRecorderRuntime.didStop = null
        MeetingRecorderRuntime.didChangeClock = null
        super.onDestroy()
    }
}
