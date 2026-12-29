package net.yonderbot.app

import android.app.Activity
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin
import com.tencent.mm.opensdk.modelmsg.SendMessageToWX
import com.tencent.mm.opensdk.modelmsg.WXMediaMessage
import com.tencent.mm.opensdk.modelmsg.WXTextObject
import com.tencent.mm.opensdk.modelmsg.WXWebpageObject
import com.tencent.mm.opensdk.openapi.WXAPIFactory
import java.util.UUID

@InvokeArg
class WechatShareArgs {
  lateinit var scene: String
  lateinit var text: String
  var url: String? = null
}

@TauriPlugin
class YonderWechatPlugin(private val host: Activity) : Plugin(host) {
  private val api by lazy {
    WXAPIFactory.createWXAPI(host.applicationContext, BuildConfig.WECHAT_APP_ID, true)
  }

  private fun installed() = host.packageName == "net.yonderbot.app" && api.isWXAppInstalled

  @Command
  fun available(invoke: Invoke) {
    invoke.resolveObject(runCatching { installed() }.getOrDefault(false))
  }

  @Command
  fun share(invoke: Invoke) {
    val args = invoke.parseArgs(WechatShareArgs::class.java)
    val accepted = runCatching {
      if (!installed() || !api.registerApp(BuildConfig.WECHAT_APP_ID)) return@runCatching false
      val req = SendMessageToWX.Req().apply {
        transaction = UUID.randomUUID().toString()
        scene = when (args.scene) {
          "session" -> SendMessageToWX.Req.WXSceneSession
          "timeline" -> SendMessageToWX.Req.WXSceneTimeline
          else -> return@runCatching false
        }
        message = args.url?.let {
          WXMediaMessage(WXWebpageObject(it)).apply { title = args.text }
        } ?: WXMediaMessage(WXTextObject(args.text))
      }
      req.checkArgs() && api.sendReq(req)
    }.getOrDefault(false)
    if (accepted) invoke.resolve() else invoke.reject("Cannot open WeChat")
  }
}
