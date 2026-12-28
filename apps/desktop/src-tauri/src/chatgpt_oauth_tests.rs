use super::{callback::callback_query, *};
use std::collections::HashMap;

#[test]
fn callback_requires_the_pending_state_and_cannot_replace_the_codex_client() {
    let parse = |query: &str| {
        let url = Url::parse(&format!("http://localhost:1455/auth/callback?{query}")).unwrap();
        callback_query(&url, "expected")
    };
    assert!(parse("state=wrong&error=access_denied").is_none());
    assert!(parse("state=expected&state=wrong&code=one").is_none());
    assert!(matches!(
        parse("state=expected&error=access_denied"),
        Some(Err("authorization_cancelled"))
    ));
    assert!(matches!(
        parse("state=expected&client_id=other&code=one"),
        Some(Err("authorization_account_mismatch"))
    ));
    assert_eq!(
        parse("state=expected&code=two").unwrap().unwrap().code,
        "two"
    );
}

#[test]
fn loopback_replies_to_the_real_callback_after_ignoring_another_state() {
    tauri::async_runtime::block_on(async {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let authority = listener.local_addr().unwrap().to_string();
        let callback = tauri::async_runtime::spawn(receive_callback(
            listener,
            authority.clone(),
            "expected".into(),
        ));
        let _ = rustls::crypto::ring::default_provider().install_default();
        let client = Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(3))
            .build()
            .unwrap();
        let url = format!("http://{authority}{CALLBACK}");
        let wrong = client
            .get(format!("{url}?state=another&code=1"))
            .send()
            .await
            .unwrap();
        assert_eq!(wrong.status(), reqwest::StatusCode::BAD_REQUEST);
        let response = client
            .get(format!("{url}?state=expected&code=2"))
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), reqwest::StatusCode::OK);
        assert_eq!(response.headers()["Cache-Control"], "no-store");
        assert_eq!(callback.await.unwrap().unwrap().code, "2");
    });
}

#[test]
fn pkce_uses_codex_browser_grant_without_a_public_api_resource() {
    let attempt = Attempt {
        state: "expected".into(),
        verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk".into(),
        redirect: format!("http://localhost:{PORT}{CALLBACK}"),
    };
    let initial = attempt.authorization_url(None);
    let query: HashMap<_, _> = initial.query_pairs().collect();
    assert_eq!(
        query["code_challenge"],
        "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
    );
    assert_eq!(initial.path(), "/oauth/authorize");
    assert_eq!(query["redirect_uri"], "http://localhost:1455/auth/callback");
    assert_eq!(query["client_id"], CODEX_CLIENT_ID);
    assert_eq!(query["scope"], SCOPES);
    assert_eq!(query["state"], attempt.state);
    assert!(!query.contains_key("nonce"));
    assert_eq!(query["codex_cli_simplified_flow"], "true");
    assert!(!query.contains_key("resource"));
    assert!(!query.contains_key("id_token_hint"));
    assert_eq!(TOKEN, "https://auth.openai.com/oauth/token");
}

#[test]
fn verified_identity_is_bound_to_the_jwt_signature_client_and_expiration() {
    // A synthetic assertion signed with a discarded local RSA key.
    let n = "zoR1ApRpDLmkXx26WWAdQRCUw6U7RZbcqBMWSW4BdFnYWsVtQyWdi9hw1OCN9D_3xfQGsN0LFNp2Wg0C68ATSlmEcYLhHMN6BtvQK2AoYfj_pYE2FWHkbbsvnTEUJenYdyQkuSzyrwnFR7vGzFE-gDVkF_zUf-kWq9Mpdb1kKRVCAbEJvatvf9rApVeywUNshty74WU5WDuWHlki-6bL3_wJNWTYHYR-6MGECUg76apVLIMdh0YNxZDvjjAe3Dklv0zhgjcAPcr-rcmNRl5LpbBhpoUKmudPxfQR7qq1oufEBlomeOCTPh113knhGcswmFJ-bynU-loRPu4d8adQOQ";
    let assertion = "eyJhbGciOiJSUzI1NiIsImtpZCI6ImxvY2FsLXRlc3QifQ.eyJpc3MiOiJodHRwczovL2F1dGgub3BlbmFpLmNvbSIsImF1ZCI6ImNsaWVudC10ZXN0IiwiZXhwIjoyMDAwLCJub25jZSI6Im5vbmNlLXRlc3QiLCJzdWIiOiJsb2NhbC1zdWJqZWN0IiwiZW1haWwiOiJsb2NhbEBleGFtcGxlLmludmFsaWQifQ.yJ-I9j-EQ73LRCWVDFcUaI7jqUfsu9UlmOeEY-i3JBY2qN7bwKZvopiAfurd2Jy6yaG9VUg1R3op7jyewxM_DFOfmEB17IciCnG14_Y2fvkws0j1po4yVlDFj1pT2c2uh-6ZfbjqwcLWdn0DkvqKN_8cxFSbd4E0AQZKU5N97veYhAQtLSnU28pOylO3ryFbvBW8e-f5gfP1ek_E7F-pTzu8bv5h1BQYHOghmQhK6xdCuEu31kAkU5wM5TaoGPLY1oMEhF79KlRNLbYBKkRPjRUU4Su71krS-3U2dBWLbVmgc7e-Gsg0C1ocRXlzBhlNaXuUdB0nceMO-IhB5R5rYA";
    let keys = Jwks {
        keys: vec![Jwk {
            kid: "local-test".into(),
            kty: "RSA".into(),
            alg: Some("RS256".into()),
            n: Some(n.into()),
            e: Some("AQAB".into()),
        }],
    };
    let identity = verify_id_token(assertion, &keys, "client-test", 1999).unwrap();
    assert_eq!(identity.sub, "local-subject");
    assert!(verify_id_token(assertion, &keys, "other-client", 1999).is_err());
    assert!(verify_id_token(assertion, &keys, "client-test", 2000).is_err());
    let (body, sig) = assertion.rsplit_once('.').unwrap();
    let mut signature = decode_segment(sig).unwrap();
    signature[0] ^= 1;
    let tampered = format!("{body}.{}", URL_SAFE_NO_PAD.encode(signature));
    assert!(verify_id_token(&tampered, &keys, "client-test", 1999).is_err());
}

#[test]
fn codex_rotation_preserves_workspace_and_never_refreshes_an_old_grant() {
    use serde_json::json;
    for time in [
        json!(1_800_000_000),
        json!("1800000000"),
        json!(1_800_000_000_000u64),
        json!("2027-01-15T08:00:00Z"),
    ] {
        assert_eq!(refresh_time(time).unwrap(), Some(1_800_000_000));
    }
    let mut credentials = Credentials {
        client_id: "old-client".into(),
        subject: "old-subject".into(),
        chatgpt_account_id: Some("workspace".into()),
        email: None,
        id_token: "old-id".into(),
        access_token: "old-access".into(),
        refresh_token: "old-refresh".into(),
        expires_at: 1200,
        earliest_refresh_at: Some(1170),
        scopes: "chatgpt.tokens.use.direct".into(),
    };
    assert!(!credentials.refresh_due(1169));
    assert!(credentials.refresh_due(1170));
    assert!(!credentials.is_codex());
    assert!(matches!(
        tauri::async_runtime::block_on(refresh(&credentials, &client(None).unwrap())),
        Err("needs_reauth")
    ));
    credentials.client_id = CODEX_CLIENT_ID.into();
    assert!(credentials.is_codex());
    let reply = |workspace: &str| {
        let claims = json!({"https://api.openai.com/auth": {"chatgpt_account_id": workspace}, "exp":unix_now()+3600});
        serde_json::from_value::<TokenReply>(json!({
            "access_token":format!("a.{}.b", URL_SAFE_NO_PAD.encode(claims.to_string())),
            "scope":"openid profile email"
        }))
        .unwrap()
    };
    assert!(matches!(
        reply("other").apply(&mut credentials),
        Err("authorization_account_mismatch")
    ));
    assert_eq!(credentials.access_token, "old-access");
    reply("workspace").apply(&mut credentials).unwrap();
    assert_eq!(credentials.refresh_token, "old-refresh");
    let mut rotated = reply("workspace");
    rotated.refresh_token = Some("new-refresh".into());
    rotated.apply(&mut credentials).unwrap();
    assert_eq!(credentials.refresh_token, "new-refresh");
    assert_eq!(credentials.id_token, "old-id");
    credentials.chatgpt_account_id = None;
    credentials.refresh_token.clear();
    assert!(reply("workspace").apply(&mut credentials).is_err());
    assert!(!credentials.is_codex());
}
