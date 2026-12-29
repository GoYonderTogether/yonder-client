package net.yonderbot.app

import android.app.Activity
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin
import com.tencent.mm.opensdk.modelmsg.SendAuth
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
  fun authAppId(invoke: Invoke) {
    if (runCatching { installed() }.getOrDefault(false)) invoke.resolveObject(BuildConfig.WECHAT_APP_ID)
    else invoke.resolve()
  }

  @Command
  fun authorize(invoke: Invoke) {
    val args = invoke.parseArgs(WechatAuthArgs::class.java)
    WechatAuth.begin(args.state, invoke)
    val accepted = runCatching {
      installed() && api.registerApp(BuildConfig.WECHAT_APP_ID) && api.sendReq(SendAuth.Req().apply {
        state = args.state
        scope = "snsapi_userinfo"
      })
    }.getOrDefault(false)
    if (!accepted) WechatAuth.complete(args.state, null)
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

// Store only the live SDK request, never the server's redemption ticket.
@InvokeArg
class WechatAuthArgs { lateinit var state: String }

internal object WechatAuth {
  private var pending: Pair<String, Invoke>? = null
  private val handler = android.os.Handler(android.os.Looper.getMainLooper())

  @Synchronized
  fun begin(state: String, invoke: Invoke) {
    pending?.second?.reject("WeChat authorization superseded")
    pending = Pair(state, invoke)
    handler.postDelayed({ complete(state, null) }, 300_000L)
  }

  @Synchronized
  fun complete(state: String?, code: String?) {
    val (expected, invoke) = pending ?: return
    if (state != expected) return
    pending = null
    if (code.isNullOrBlank()) invoke.reject("WeChat authorization cancelled")
    else invoke.resolveObject(code)
  }
}
