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
    private var displayedPercent = 0
    private val updateNotice = object : Runnable {
        override fun run() {
            if (running.isEmpty()) return
            // Notification permission and upload permission are independent.
            if (progress() != displayedPercent) runCatching { notifications.notify(NOTICE, notification()) }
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
            val notice = notification()
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTICE, notice, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
            else startForeground(NOTICE, notice)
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
        if (running.isEmpty()) {
            main.removeCallbacks(updateNotice)
            if (stopSelfResult(latestStart)) stopForeground(STOP_FOREGROUND_REMOVE)
        }
    }

    private fun progress(): Int {
        val bytes = running.sumOf { it.sent }
        val total = running.sumOf { it.total }.coerceAtLeast(1)
        return (100L * bytes / total).toInt().coerceAtMost(99)
    }

    @Suppress("DEPRECATION")
    private fun notification(): Notification {
        val percent = progress()
        displayedPercent = percent
        val title = if (running.first().chinese) "正在上传文件" else "Uploading files"
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL)
                      else Notification.Builder(this)
        builder.setSmallIcon(android.R.drawable.stat_sys_upload)
            .setContentTitle(title)
            .setContentText("$percent%")
            .setProgress(100, percent, false)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
        if (Build.VERSION.SDK_INT >= 31) builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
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
