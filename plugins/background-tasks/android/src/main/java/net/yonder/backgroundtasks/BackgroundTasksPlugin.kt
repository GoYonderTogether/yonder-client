package net.yonder.backgroundtasks

import android.app.Activity
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONObject

@TauriPlugin
class BackgroundTasksPlugin(host: Activity) : Plugin(host) {
    private val uploads = UploadQueue.get(host)
    private val media = DeviceMedia(host)
    @Command fun deviceMedia(invoke: Invoke) = media.run(invoke)

    @Command fun stage(invoke: Invoke) = submit(invoke, "stage")
    @Command fun run(invoke: Invoke) = submit(invoke, "run")
    @Command fun cancel(invoke: Invoke) = submit(invoke, "cancel")

    private fun submit(invoke: Invoke, command: String) {
        // Parsing a 2 MiB chunk on the UI thread blocks the next lifecycle transition.
        uploads.submit(command, { JSONObject(invoke.getRawArgs()) }) { result ->
            invoke.resolve(JSObject().apply {
                put("status", result.status)
                result.code?.let { put("code", it) }
                result.body?.let { put("body", it) }
            })
        }
    }
}
