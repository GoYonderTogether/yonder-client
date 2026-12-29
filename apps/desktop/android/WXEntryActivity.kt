package net.yonderbot.app.wxapi

import android.app.Activity
import android.os.Bundle
import com.tencent.mm.opensdk.modelbase.BaseReq
import com.tencent.mm.opensdk.modelbase.BaseResp
import com.tencent.mm.opensdk.openapi.IWXAPIEventHandler
import com.tencent.mm.opensdk.openapi.WXAPIFactory
import com.tencent.mm.opensdk.modelmsg.SendAuth
import net.yonderbot.app.BuildConfig
import net.yonderbot.app.WechatAuth

// Never interpret a return from the external app as delivery confirmation.
open class WXEntryActivity : Activity(), IWXAPIEventHandler {
  override fun onCreate(state: Bundle?) {
    super.onCreate(state)
    val api = WXAPIFactory.createWXAPI(this, BuildConfig.WECHAT_APP_ID, true)
    try {
      api.handleIntent(intent, this)
    } catch (_: RuntimeException) {
      // An exported activity can receive malformed intents from any application.
    } finally {
      api.detach()
      finish()
    }
  }

  override fun onReq(req: BaseReq?) = Unit
  override fun onResp(resp: BaseResp?) {
    if (resp is SendAuth.Resp) {
      WechatAuth.complete(resp.state, if (resp.errCode == BaseResp.ErrCode.ERR_OK) resp.code else null)
    }
  }
}

// Only the server's verified order status grants membership or credits.
class WXPayEntryActivity : WXEntryActivity() {
  override fun onResp(resp: BaseResp?) = Unit
}
