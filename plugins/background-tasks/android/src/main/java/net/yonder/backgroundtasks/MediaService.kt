package net.yonder.backgroundtasks

import android.app.*
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.SystemClock
import java.util.concurrent.ConcurrentHashMap

// Only foreground, user-initiated media operations may request a data-sync lease.
// Never include a link, account, file name or chat text in the system notification.
class MediaService : Service() {
    companion object {
        private const val NOTICE = 7394
        private const val CHANNEL = "file-transfers"
        private const val STOP = "stop-media"
        private val leases = ConcurrentHashMap<String, Long>()

        fun begin(context: Context, id: String) {
            leases[id] = SystemClock.elapsedRealtime() + 100000
            val intent = Intent(context, MediaService::class.java)
            try {
                if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent)
            } catch (e: RuntimeException) {
                leases.remove(id)
                throw e
            }
        }

        fun active(id: String) = (leases[id] ?: 0L) > SystemClock.elapsedRealtime()
        fun finish(context: Context, id: String) {
            if (leases.remove(id) != null && leases.isEmpty()) context.stopService(Intent(context, MediaService::class.java))
        }
    }

    override fun onBind(intent: Intent?) = null
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == STOP || leases.isEmpty()) {
            leases.clear()
            stopSelf()
            return START_NOT_STICKY
        }
        val zh = resources.configuration.locales[0].language == "zh"
        if (Build.VERSION.SDK_INT >= 26) {
            val channel = NotificationChannel(CHANNEL, if (zh) "文件传输" else "File transfers", NotificationManager.IMPORTANCE_LOW)
            getSystemService(NotificationManager::class.java)?.createNotificationChannel(channel)
        }
        val stop = PendingIntent.getService(this, NOTICE, Intent(this, MediaService::class.java).setAction(STOP), PendingIntent.FLAG_IMMUTABLE)
        @Suppress("DEPRECATION")
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else Notification.Builder(this)
        val notice = builder.setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle(if (zh) "正在处理分享的媒体" else "Processing shared media")
            .setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false)
            .addAction(Notification.Action.Builder(null, if (zh) "停止" else "Stop", stop).build()).build()
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTICE, notice, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
            else startForeground(NOTICE, notice)
        } catch (_: RuntimeException) {
            leases.clear()
            stopSelf()
        }
        android.os.Handler(mainLooper).postDelayed({
            if (leases.keys.none { active(it) }) stopSelfResult(startId)
        }, 101000)
        return START_NOT_STICKY
    }
    override fun onTimeout(startId: Int, fgsType: Int) { leases.clear(); stopSelf() }
}
