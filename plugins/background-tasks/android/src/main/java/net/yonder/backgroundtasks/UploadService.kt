package net.yonder.backgroundtasks

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.Looper
import java.util.concurrent.Executors
import kotlin.concurrent.thread

class UploadService : Service() {
    companion object {
        internal const val NOTICE = 7393
        private const val CHANNEL = "file-transfers"
    }

    private val running = mutableSetOf<Upload>()
    private val workers = Executors.newFixedThreadPool(2)
    private val main = Handler(Looper.getMainLooper())
    private val notices = UploadNotices()
    private var displayed: UploadNotice? = null
    private val updateNotice = object : Runnable {
        override fun run() {
            val state = notices.current(running) ?: return
            // Keep the system's deferral for short transfers, including updates while still deferred.
            if (state != displayed) runCatching {
                if (Build.VERSION.SDK_INT < 31 || notifications.activeNotifications.any { it.id == NOTICE }) {
                    notifications.notify(NOTICE, notification(state))
                    displayed = state
                }
            }
            main.postDelayed(this, 500)
        }
    }
    private var latestStart = 0
    private val notifications by lazy { requireNotNull(getSystemService(NotificationManager::class.java)) }

    override fun onBind(intent: Intent?) = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        latestStart = startId
        val upload = intent?.getStringExtra("id")?.let { UploadQueue.get(this).find(it) }
        if (upload == null) {
            if (running.isEmpty()) stopSelf(startId)
            return START_NOT_STICKY
        }
        if (!running.add(upload)) return START_NOT_STICKY
        try {
            if (Build.VERSION.SDK_INT >= 26) {
                val name = if (upload.chinese) "文件传输" else "File transfers"
                notifications.createNotificationChannel(NotificationChannel(CHANNEL, name, NotificationManager.IMPORTANCE_LOW))
            }
            val state = requireNotNull(notices.current(running))
            val notice = notification(state)
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTICE, notice, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
            else startForeground(NOTICE, notice)
            displayed = state
        } catch (_: RuntimeException) {
            complete(upload, TransferResult("unsupported"))
            return START_NOT_STICKY
        }

        if (running.size == 1) main.postDelayed(updateNotice, 500)
        val timeout = Runnable {
            complete(upload, TransferResult("failed"))
            thread(name = "release-upload") { upload.cancel() }
        }
        main.postDelayed(timeout, 20 * 60_000L)
        workers.execute {
            val status = upload.transfer()
            main.post {
                main.removeCallbacks(timeout)
                complete(upload, status)
            }
        }
        return START_NOT_STICKY
    }

    private fun complete(upload: Upload, status: TransferResult) {
        if (!running.remove(upload)) return
        upload.finish(status)
        if (notices.current(running) == null) {
            main.removeCallbacks(updateNotice)
            if (stopSelfResult(latestStart)) stopForeground(STOP_FOREGROUND_REMOVE)
        }
    }

    @Suppress("DEPRECATION")
    private fun notification(state: UploadNotice): Notification {
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL)
                      else Notification.Builder(this)
        builder.setSmallIcon(android.R.drawable.stat_sys_upload)
            .setContentTitle(state.title)
            .setProgress(100, state.percent ?: 0, state.percent == null)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
        if (state.detail.isNotEmpty()) builder.setContentText(state.detail)
        if (Build.VERSION.SDK_INT >= 31) builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_DEFERRED)
        packageManager.getLaunchIntentForPackage(packageName)?.let {
            builder.setContentIntent(PendingIntent.getActivity(this, NOTICE, it, PendingIntent.FLAG_IMMUTABLE))
        }
        return builder.build()
    }

    override fun onTimeout(startId: Int, fgsType: Int) {
        abortTransfers()
        stopSelf()
    }

    override fun onDestroy() {
        abortTransfers()
        super.onDestroy()
    }

    private fun abortTransfers() {
        main.removeCallbacksAndMessages(null)
        val abandoned = running.toList()
        running.clear()
        workers.shutdownNow()
        // Do not block the main thread on a socket during a system timeout.
        if (abandoned.isNotEmpty()) thread(name = "release-uploads") {
            for (upload in abandoned) {
                upload.finish(TransferResult("failed"))
                upload.cancel()
            }
        }
    }
}
