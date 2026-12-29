package net.yonder.backgroundtasks

import android.app.Instrumentation
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Process
import android.os.SystemClock
import androidx.work.NetworkType
import androidx.work.WorkInfo
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import java.io.File
import java.util.UUID
import java.util.concurrent.TimeUnit

private fun Context.job(key: UUID) = File(noBackupFilesDir, "count-$key")
private fun Context.checkpoint(key: UUID) = getSharedPreferences("count-$key", Context.MODE_PRIVATE)

// Only the instrumentation APK has this worker, its test files and the pause controls.
class CountLinesWorker(context: Context, params: WorkerParameters) : DeferredLocalWorker(context, params) {
    override fun process(key: UUID): Result {
        val folder = applicationContext.job(key)
        val saved = applicationContext.checkpoint(key)
        fun allowed() = !isStopped && File(folder, "allowed").exists()
        if (!allowed()) return Result.failure()
        val lines = File(folder, "lines").readLines()
        var cursor = saved.getInt("next", 0)
        var count = saved.getInt("count", 0)
        while (cursor < lines.size) {
            if (!allowed()) return Result.failure()
            val end = minOf(cursor + 2, lines.size)
            count += lines.subList(cursor, end).count { it.isNotBlank() }
            if (cursor == 2 && File(folder, "hold").exists()) {
                File(folder, "computed").createNewFile()
                try {
                    val limit = SystemClock.elapsedRealtime() + 20_000
                    while (!isStopped && File(folder, "hold").exists()) {
                        check(SystemClock.elapsedRealtime() < limit)
                        Thread.sleep(50)
                    }
                } finally {
                    if (isStopped) File(folder, "stopped").createNewFile()
                }
            }
            if (!allowed()) return Result.failure()
            val visits = saved.getString("visits", "") + cursor
            check(saved.edit().putInt("next", end).putInt("count", count).putString("visits", visits)
                .putInt("pid", Process.myPid()).commit())
            cursor = end
            if (cursor == 2 && File(folder, "retry").exists()) return Result.retry()
        }
        return Result.success()
    }
}

class OtherWorker(context: Context, params: WorkerParameters) : DeferredLocalWorker(context, params) {
    override fun process(key: UUID) = Result.success()
}

internal class DeferredWorkTest(private val runner: Instrumentation, private val report: Bundle) {
    private val targetContext = runner.targetContext
    private val manager = WorkManager.getInstance(targetContext)

    fun verify(phase: String) {
        check(phase in setOf("prepare", "resume"))
        if (phase == "resume") return verifyRetry()
        val activity = runner.startActivitySync(Intent(targetContext, UploadTestActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) as UploadTestActivity
        try {
            runner.waitForIdleSync()
            runner.runOnMainSync { check(activity.moveTaskToBack(true)) }
            check(activity.backgrounded.await(8, TimeUnit.SECONDS))
            runner.runOnMainSync { check(activity.inBackground()) }
            report.putBoolean("activityStopped", true)
            stopAndRevoke()
            prepareRetry()
        } finally {
            runner.runOnMainSync { activity.finish() }
        }
    }

    private fun await(label: String, seconds: Long = 20, check: () -> Boolean) {
        val end = SystemClock.elapsedRealtime() + seconds * 1000
        while (!check()) {
            if (SystemClock.elapsedRealtime() > end) error("Timed out waiting for $label")
            Thread.sleep(100)
        }
    }

    private fun job(flag: String): UUID {
        val key = UUID.randomUUID()
        val dir = targetContext.job(key)
        check(dir.mkdir())
        File(dir, "lines").writeText("one\n\ntwo\n  \nthree\nfour\n")
        File(dir, "allowed").createNewFile()
        File(dir, flag).createNewFile()
        return key
    }

    private fun enqueue(key: UUID) {
        DeferredLocalWorker.enqueue(targetContext, key, CountLinesWorker::class.java)
            .result.get(10, TimeUnit.SECONDS)
    }

    private fun records(key: UUID) = manager.getWorkInfosForUniqueWork(
        DeferredLocalWorker.name(key, CountLinesWorker::class.java)
    ).get(10, TimeUnit.SECONDS)

    private fun stopAndRevoke() {
        val key = job("hold")
        val dir = targetContext.job(key)
        val saved = targetContext.checkpoint(key)
        enqueue(key)
        await("second chunk") { File(dir, "computed").exists() }
        val work = records(key).single().id
        enqueue(key)
        val other = OtherWorker::class.java
        DeferredLocalWorker.enqueue(targetContext, key, other, NetworkType.UNMETERED, charging = true)
            .result.get(10, TimeUnit.SECONDS)
        val constraints = manager.getWorkInfosForUniqueWork(DeferredLocalWorker.name(key, other))
            .get(10, TimeUnit.SECONDS).single().constraints
        check(constraints.requiresCharging() && constraints.requiredNetworkType == NetworkType.UNMETERED)
        DeferredLocalWorker.cancel(targetContext, key, other).result.get(10, TimeUnit.SECONDS)
        check(records(key).single().let { it.id == work && it.state == WorkInfo.State.RUNNING })
        DeferredLocalWorker.cancel(targetContext, key, CountLinesWorker::class.java).result.get(10, TimeUnit.SECONDS)
        await("cooperative stop") { File(dir, "stopped").exists() }
        check(records(key).single().state == WorkInfo.State.CANCELLED)
        check(saved.getInt("next", -1) == 2)
        check(File(dir, "computed").delete())
        enqueue(key)
        await("resumed chunk") { File(dir, "computed").exists() }
        check(File(dir, "allowed").delete())
        check(File(dir, "hold").delete())
        await("revocation before commit") { records(key).any { it.state == WorkInfo.State.FAILED } }
        val denied = records(key).single { it.state == WorkInfo.State.FAILED }.id
        enqueue(key)
        await("revocation before reading") { records(key).any { it.id != denied && it.state == WorkInfo.State.FAILED } }
        check(saved.getInt("next", -1) == 2 && saved.getInt("count", -1) == 1)
        check(File(dir, "allowed").createNewFile())
        enqueue(key)
        await("completion") { records(key).any { it.state == WorkInfo.State.SUCCEEDED } }
        verifyCount(key)
        report.putString("cancelRevokeResume", "ok")
    }

    private fun prepareRetry() {
        val key = job("retry")
        enqueue(key)
        await("retry scheduled") {
            val info = records(key).single()
            info.state == WorkInfo.State.ENQUEUED && info.runAttemptCount == 1
        }
        val work = records(key).single().id
        check(targetContext.checkpoint(key).getInt("next", -1) == 2)
        File(targetContext.noBackupFilesDir, "resume").writeText("$key\n$work\n${Process.myPid()}")
        report.putString("work", work.toString())
        report.putInt("firstPid", Process.myPid())
    }

    private fun verifyRetry() {
        val receipt = File(targetContext.noBackupFilesDir, "resume")
        val (stored, work, pid) = receipt.readLines()
        val key = UUID.fromString(stored)
        check(Process.myPid() != pid.toInt())
        // No new request here. The WorkManager database must retain the original request.
        await("same request after retry", 90) {
            val info = records(key).single()
            check(info.id.toString() == work)
            info.state == WorkInfo.State.SUCCEEDED
        }
        val finalPid = targetContext.checkpoint(key).getInt("pid", -1)
        check(finalPid != pid.toInt())
        verifyCount(key)
        report.putInt("finalPid", finalPid)
        report.putString("resumedWork", work)
        receipt.delete()
    }

    private fun verifyCount(key: UUID) {
        val saved = targetContext.checkpoint(key)
        check(saved.getString("visits", "") == "024")
        check(saved.getInt("next", -1) == 6 && saved.getInt("count", -1) == 4)
        report.putString("checkpoints", "0,2,4")
        report.putInt("nonBlank", 4)
        targetContext.job(key).deleteRecursively()
        targetContext.deleteSharedPreferences("count-$key")
    }
}
