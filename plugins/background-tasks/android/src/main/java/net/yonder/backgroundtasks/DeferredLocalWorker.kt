package net.yonder.backgroundtasks

import android.content.Context
import androidx.work.Constraints
import androidx.work.Data
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequest
import androidx.work.Operation
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import java.util.UUID

/**
 * Use a concrete worker with the public (Context, WorkerParameters) constructor, so
 * WorkManager can recreate it before the UI starts. Persist the job before enqueueing.
 * The caller owns account checks, revocation and checkpoints. Check isStopped and
 * authorization between chunks, including before publishing a result. Keep the
 * class name stable across releases with outstanding requests for that worker.
 */
abstract class DeferredLocalWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    companion object {
        private const val TASK = "localTaskId"
        internal fun name(key: UUID, worker: Class<out DeferredLocalWorker>) = "yonder.local.${worker.name}.$key"

        fun enqueue(
            context: Context,
            key: UUID,
            worker: Class<out DeferredLocalWorker>,
            network: NetworkType = NetworkType.NOT_REQUIRED,
            charging: Boolean = false,
        ): Operation {
            require(key.version() == 4) { "Use a random task UUID" }
            val request = OneTimeWorkRequest.Builder(worker)
                .setInputData(Data.Builder().putString(TASK, key.toString()).build())
                .setConstraints(Constraints.Builder().setRequiredNetworkType(network).setRequiresCharging(charging).build())
                .build()
            return WorkManager.getInstance(context).enqueueUniqueWork(name(key, worker), ExistingWorkPolicy.KEEP, request)
        }

        fun cancel(context: Context, key: UUID, worker: Class<out DeferredLocalWorker>): Operation =
            WorkManager.getInstance(context).cancelUniqueWork(name(key, worker))
    }

    final override fun doWork(): Result {
        val id = inputData.getString(TASK) ?: return Result.failure()
        val key = runCatching { UUID.fromString(id) }.getOrNull() ?: return Result.failure()
        if (key.version() != 4 || key.toString() != id) return Result.failure()
        return if (isStopped) Result.retry() else process(key)
    }

    protected abstract fun process(key: UUID): Result
}
