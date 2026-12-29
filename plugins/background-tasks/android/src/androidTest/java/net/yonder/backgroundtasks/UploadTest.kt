package net.yonder.backgroundtasks

import android.app.Activity
import android.app.Instrumentation
import android.app.Notification
import android.app.NotificationManager
import android.content.Intent
import android.os.Bundle
import android.util.Base64
import org.json.JSONObject
import java.io.File
import java.net.InetAddress
import java.net.ServerSocket
import java.net.URL
import java.util.UUID
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

class UploadTestActivity : Activity() {
    private var stopped = false
    val backgrounded = CountDownLatch(1)

    override fun onStart() {
        super.onStart()
        stopped = false
    }

    override fun onStop() {
        super.onStop()
        stopped = true
        if (!hasWindowFocus()) backgrounded.countDown()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (stopped && !hasFocus) backgrounded.countDown()
    }

    fun inBackground() = stopped && !hasWindowFocus()
}

class UploadTest : Instrumentation() {
    private val uploads by lazy { UploadQueue.get(targetContext) }
    private val manager by lazy { requireNotNull(targetContext.getSystemService(NotificationManager::class.java)) }
    private val report = Bundle()
    private var phase: String? = null

    override fun onCreate(arguments: Bundle?) {
        super.onCreate(arguments)
        phase = arguments?.getString("phase")
        start()
    }

    override fun onStart() {
        val test = runCatching {
            phase?.let {
                DeferredWorkTest(this, report).verify(it)
                return@runCatching
            }
            fun showActivity() = startActivitySync(Intent(targetContext, UploadTestActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            var activity = showActivity()
            try {
                waitForIdleSync()
                check(manager.areNotificationsEnabled()) { "Grant POST_NOTIFICATIONS to the test APK" }
                check(runCatching { signedDestination("http://127.0.0.1/upload") }.isFailure)
                check(runCatching { signedDestination("https://example.org/upload") }.isFailure)
                check(runCatching { signedDestination("https://user@bucket.aliyuncs.com/upload") }.isFailure)
                verifyPlans(targetContext.cacheDir)
                report.putString("plansAndConcurrentProgress", "ok")
                verify(activity, 403, "expired")
                verify(activity, 307, "failed")
                verify(activity, 0, "failed")
                verify(activity, 200, "cancelled")
                verify(activity, 200, "ok")
                verify(activity, 201, "ok", jpeg = true)
                verify(activity, 307, "failed", wav = true)
                verify(activity, 200, "ok", wav = true, background = true)
                runOnMainSync { activity.finish() }
                waitForIdleSync()
                activity = showActivity()
                waitForIdleSync()
                verify(activity, 201, "ok", background = true)
            } finally {
                runOnMainSync { activity.finish() }
            }
        }
        test.exceptionOrNull()?.let { report.putString("failure", it.stackTraceToString()) }
        finish(if (test.isSuccess) Activity.RESULT_OK else Activity.RESULT_CANCELED, report)
    }

    private fun verify(activity: Activity, code: Int, expected: String,
                       wav: Boolean = false, background: Boolean = false, jpeg: Boolean = false) {
        val post = wav || background || jpeg
        val id = UUID.randomUUID().toString()
        val data = when {
            wav -> wave()
            jpeg -> {
                val image = android.graphics.Bitmap.createBitmap(32, 32, android.graphics.Bitmap.Config.ARGB_8888)
                val output = java.io.ByteArrayOutputStream()
                check(image.compress(android.graphics.Bitmap.CompressFormat.JPEG, 90, output))
                image.recycle()
                output.toByteArray()
            }
            else -> ByteArray(if (background) 4 * 1024 * 1024 else 131_073) { (it % 173).toByte() }
        }
        val files = if (jpeg) listOf(1) else if (post) listOf(1, 2) else listOf(3)
        for ((index, number) in files.withIndex()) {
            val staged = ArrayBlockingQueue<TransferResult>(1)
            uploads.submit("stage", {
                val encoded = Base64.encodeToString(data, index * MAX_PART_SIZE, minOf(data.size - index * MAX_PART_SIZE, MAX_PART_SIZE), Base64.NO_WRAP)
                JSONObject().put("id", id).put("number", number).put("data", encoded)
            }) { staged.offer(it) }
            check(staged.poll(10, TimeUnit.SECONDS)?.status == "ok")
        }
        val connected = CountDownLatch(1)
        val readBody = CountDownLatch(if (background) 1 else 0)
        val received = ArrayBlockingQueue<ByteArray>(1)
        val release = CountDownLatch(1)
        val result = ArrayBlockingQueue<TransferResult>(1)
        ServerSocket().use { server ->
            // Keep the TCP window smaller than one audio segment until the app is backgrounded.
            server.receiveBufferSize = 64 * 1024
            server.bind(java.net.InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0), 1)
            server.soTimeout = 10_000
            val receiver = thread {
                runCatching {
                    server.accept().use { socket ->
                        socket.soTimeout = 40_000
                        val input = socket.getInputStream().buffered()
                        fun line(): String = buildString {
                            while (true) {
                                val c = input.read()
                                check(c >= 0)
                                if (c == 10) break
                                if (c != 13) append(c.toChar())
                            }
                        }
                        check(line().startsWith(if (post) "POST /test " else "PUT /test "))
                        val headers = generateSequence { line().ifEmpty { null } }.toList()
                        if (wav) check(headers.any { it.equals("content-type: audio/wav", ignoreCase = true) })
                        if (jpeg) check(headers.any { it.equals("content-type: image/jpeg", ignoreCase = true) })
                        check(headers.none { it.startsWith("cookie:", ignoreCase = true) })
                        connected.countDown()
                        check(readBody.await(40, TimeUnit.SECONDS))
                        val copy = ByteArray(data.size)
                        java.io.DataInputStream(input).readFully(copy)
                        received.offer(copy)
                        release.await(10, TimeUnit.SECONDS)
                        if (code != 0) {
                            val head = "HTTP/1.1 $code Test\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}"
                            socket.getOutputStream().write(head.toByteArray())
                        }
                    }
                }
            }
            try {
                // Only the instrumentation APK supplies a loopback destination to the transport.
                val destination = URL("http://127.0.0.1:${server.localPort}/test")
                val folder = File(targetContext.noBackupFilesDir, "outgoing-parts/$id")
                val request = if (post) {
                    val payload = when {
                        wav -> relay(WAV_URL, files.size, "audio/wav")
                        jpeg -> relay(PHOTO_URL, files.size, "image/jpeg")
                        else -> relay(FILE_URL, files.size)
                    }
                    val plan = requireNotNull(uploadRequests(folder, payload)).single()
                    Request(destination, plan.files, plan.relayHeaders)
                } else Request(destination, listOf(File(folder, "3")))
                uploads.start(id, listOf(request), true) { result.offer(it) }
                check(connected.await(8, TimeUnit.SECONDS)) { "Transport did not start, status ${result.peek()?.status}" }
                if (background) {
                    runOnMainSync { check(activity.moveTaskToBack(true)) }
                    // Lifecycle and focus callbacks can arrive in either order. Keep the UI thread free.
                    val probe = activity as UploadTestActivity
                    check(probe.backgrounded.await(6, TimeUnit.SECONDS)) { "Activity did not stop and lose focus" }
                    runOnMainSync { check(probe.inBackground()) }
                    // Android 12+ may defer a dataSync notification for a short transfer.
                    val notice = (1..100).firstNotNullOfOrNull {
                        val n = manager.activeNotifications.firstOrNull { it.id == UploadService.NOTICE }
                        if (n == null) Thread.sleep(200)
                        n?.notification
                    } ?: error("No active upload notification")
                    check(notice.flags and Notification.FLAG_ONGOING_EVENT != 0)
                    check(notice.extras.getInt(Notification.EXTRA_PROGRESS_MAX) == 100)
                    val title = notice.extras.getCharSequence(Notification.EXTRA_TITLE).toString()
                    check(notice.extras.getBoolean(Notification.EXTRA_PROGRESS_INDETERMINATE) == wav)
                    if (wav) {
                        check(title == "正在同步录音")
                        check(notice.extras.getCharSequence(Notification.EXTRA_TEXT).isNullOrEmpty())
                        report.putString("audioNotice", title)
                        report.putInt("backgroundWavBytes", data.size)
                    } else {
                        check(title == "正在上传文件")
                        report.putString("notice", title)
                        report.putInt("backgroundBytes", data.size)
                    }
                    sendStatus(1, Bundle().apply { putString("visible", if (wav) "wav" else "attachment") })
                    // The server only reads after the Android activity is backgrounded.
                    Thread.sleep(10_000)
                    runOnMainSync { check(probe.inBackground()) }
                    readBody.countDown()
                }
                check(received.poll(8, TimeUnit.SECONDS)?.contentEquals(data) == true) { "Incorrect upload" }
                if (expected == "cancelled") {
                    uploads.submit("cancel", { JSONObject().put("id", id) }) { }
                    Thread.sleep(200)
                }
                release.countDown()
                val response = result.poll(8, TimeUnit.SECONDS)
                val status = response?.status
                if (post && expected == "ok") check(response?.code == code && response.body == "{}")
                if (jpeg) report.putInt("jpegBytes", data.size)
                if (wav && expected == "ok") report.putInt("waveBytes", data.size)
                check(status == expected) { "Expected $expected, got $status" }
                check(!File(targetContext.noBackupFilesDir, "outgoing-parts/$id").exists())
                for (i in 1..40) {
                    if (manager.activeNotifications.none { it.id == UploadService.NOTICE }) break
                    Thread.sleep(50)
                }
                check(manager.activeNotifications.none { it.id == UploadService.NOTICE })
                report.putString("case-${if (wav) "wav-" else if (jpeg) "jpeg-" else ""}$code-$expected", status)
            } finally {
                release.countDown()
                receiver.join(1500)
            }
        }
    }
}
