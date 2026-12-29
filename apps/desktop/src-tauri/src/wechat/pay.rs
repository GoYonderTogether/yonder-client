#[cfg(wechat_sdk)]
use tauri::Manager;
use tauri::{AppHandle, Runtime};

#[tauri::command]
pub(super) async fn pay_app_id<R: Runtime>(app: AppHandle<R>) -> Option<String> {
    #[cfg(not(wechat_sdk))]
    {
        let _ = app;
        None
    }
    #[cfg(wechat_sdk)]
    {
        app.state::<super::Wechat<R>>()
            .0
            .run_mobile_plugin_async("payAppId", ())
            .await
            .ok()
    }
}

// Tauri's default argument convention maps these to the signed camelCase fields.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub(super) async fn pay<R: Runtime>(
    app: AppHandle<R>,
    app_id: String,
    partner_id: String,
    prepay_id: String,
    package_value: String,
    nonce_str: String,
    time_stamp: String,
    sign: String,
) -> Result<(), String> {
    let params = serde_json::json!({
        "appId":app_id, "partnerId":partner_id, "prepayId":prepay_id, "packageValue":package_value,
        "nonceStr":nonce_str, "timeStamp":time_stamp, "sign":sign,
    });
    #[cfg(not(wechat_sdk))]
    {
        let _ = (app, params);
        Err("WeChat Pay unavailable".into())
    }
    #[cfg(wechat_sdk)]
    {
        app.state::<super::Wechat<R>>()
            .0
            .run_mobile_plugin_async("pay", params)
            .await
            .map_err(|_| "Cannot open WeChat Pay".into())
    }
}
