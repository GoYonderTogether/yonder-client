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

class UploadTestActivity : Activity()

class UploadTest : Instrumentation() {
    private val uploads by lazy { UploadQueue.get(targetContext) }
    private val manager by lazy { requireNotNull(targetContext.getSystemService(NotificationManager::class.java)) }
    private val report = Bundle()

    override fun onCreate(arguments: Bundle?) {
        super.onCreate(arguments)
        start()
    }

    override fun onStart() {
        val test = runCatching {
            val activity = startActivitySync(Intent(targetContext, UploadTestActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            try {
                waitForIdleSync()
                check(manager.areNotificationsEnabled()) { "Grant POST_NOTIFICATIONS to the test APK" }
                check(runCatching { signedDestination("http://127.0.0.1/upload") }.isFailure)
                check(runCatching { signedDestination("https://example.org/upload") }.isFailure)
                check(runCatching { signedDestination("https://user@bucket.aliyuncs.com/upload") }.isFailure)
                verify(activity, 403, "expired")
                verify(activity, 307, "failed")
                verify(activity, 0, "failed")
                verify(activity, 200, "cancelled")
                verify(activity, 200, "ok")
                verify(activity, 201, "ok", relay = true)
            } finally {
                runOnMainSync { activity.finish() }
            }
        }
        test.exceptionOrNull()?.let { report.putString("failure", it.stackTraceToString()) }
        finish(if (test.isSuccess) Activity.RESULT_OK else Activity.RESULT_CANCELED, report)
    }

    private fun verify(activity: Activity, code: Int, expected: String, relay: Boolean = false) {
        val id = UUID.randomUUID().toString()
        val data = ByteArray(if (relay) 4 * 1024 * 1024 else 131_073) { (it % 173).toByte() }
        val files = if (relay) listOf(1, 2) else listOf(3)
        for ((index, number) in files.withIndex()) {
            val staged = ArrayBlockingQueue<TransferResult>(1)
            uploads.submit("stage", {
                val encoded = Base64.encodeToString(data, index * MAX_PART_SIZE, minOf(data.size, MAX_PART_SIZE), Base64.NO_WRAP)
                JSONObject().put("id", id).put("number", number).put("data", encoded)
            }) { staged.offer(it) }
            check(staged.poll(10, TimeUnit.SECONDS)?.status == "ok")
        }
        val connected = CountDownLatch(1)
        val readBody = CountDownLatch(if (relay) 1 else 0)
        val received = ArrayBlockingQueue<ByteArray>(1)
        val release = CountDownLatch(1)
        val result = ArrayBlockingQueue<TransferResult>(1)
        ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")).use { server ->
            server.soTimeout = 10_000
            val receiver = thread {
                runCatching {
                    server.accept().use { socket ->
                        socket.soTimeout = 25_000
                        val input = socket.getInputStream().buffered()
                        fun line(): String = buildString {
                            while (true) {
                                val c = input.read()
                                check(c >= 0)
                                if (c == 10) break
                                if (c != 13) append(c.toChar())
                            }
                        }
                        check(line().startsWith(if (relay) "POST /test " else "PUT /test "))
                        while (line().isNotEmpty()) { }
                        connected.countDown()
                        check(readBody.await(25, TimeUnit.SECONDS))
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
                val localFiles = files.map { File(targetContext.noBackupFilesDir, "outgoing-parts/$id/$it") }
                val headers = if (relay) relayHeaders(JSONObject().put("authorization", "Bearer example")
                    .put("content-type", "multipart/form-data; boundary=test")) else null
                uploads.start(id, listOf(Request(destination, localFiles, headers)), true) { result.offer(it) }
                check(connected.await(8, TimeUnit.SECONDS)) { "Transport did not start, status ${result.peek()?.status}" }
                if (relay) {
                    runOnMainSync { check(activity.moveTaskToBack(true)) }
                    Thread.sleep(800)
                    check(!activity.hasWindowFocus())
                    val notice = manager.activeNotifications.single { it.id == UploadService.NOTICE }.notification
                    check(notice.flags and Notification.FLAG_ONGOING_EVENT != 0)
                    check(notice.extras.getInt(Notification.EXTRA_PROGRESS_MAX) == 100)
                    report.putString("notice", notice.extras.getCharSequence(Notification.EXTRA_TITLE).toString())
                    report.putInt("backgroundBytes", data.size)
                    // The server only reads the 4 MiB payload after the Android activity is backgrounded.
                    Thread.sleep(10_000)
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
                if (relay) check(response?.code == code && response.body == "{}")
                check(status == expected) { "Expected $expected, got $status" }
                check(!File(targetContext.noBackupFilesDir, "outgoing-parts/$id").exists())
                for (i in 1..40) {
                    if (manager.activeNotifications.none { it.id == UploadService.NOTICE }) break
                    Thread.sleep(50)
                }
                check(manager.activeNotifications.none { it.id == UploadService.NOTICE })
                report.putString("case-${code}-$expected", status)
            } finally {
                release.countDown()
                receiver.join(1500)
            }
        }
    }
}
