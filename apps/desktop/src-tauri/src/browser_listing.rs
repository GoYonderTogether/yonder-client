// Supplement already visible links in an approved Agent Window. Never click a card, navigate,
// read a user's tabs, forward tracking parameters, or add new actionable references.
use super::super::{Bsk, Session};
use super::{guard_same_page, Tab};
use serde_json::Value;
use std::sync::atomic::AtomicBool;
use std::time::Duration;
use tauri::{AppHandle, Url};

fn selector(page: &str) -> Option<&'static str> {
    Some(match page {
        "https://www.bilibili.com/" => r#"a[href*="/video/"]"#,
        "https://www.douyin.com/jingxuan" => r#"a[href*="/video/"],a[href*="/note/"]"#,
        "https://www.xiaohongshu.com/explore" => {
            r#"a[href*="/explore/"],a[href*="/discovery/item/"]"#
        }
        "https://www.zhihu.com/" => ".ContentItem-title a[href]",
        "https://www.youtube.com/" => "a#video-title-link[href]",
        _ => return None,
    })
}

fn public_link(page: &str, raw: &str) -> Option<String> {
    let base = Url::parse(page).ok()?;
    let mut url = base.join(raw).ok()?;
    if !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || url.scheme() != "https"
    {
        return None;
    }
    let host = url.host_str()?;
    if base.host_str() != Some(host)
        && !(base.host_str() == Some("www.zhihu.com") && host == "zhuanlan.zhihu.com")
    {
        return None;
    }
    let decimal = |s: &str| (1..=20).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit());
    let path: Vec<_> = url.path().trim_end_matches('/').split('/').collect();
    let query = match (host, path.as_slice()) {
        ("www.bilibili.com", ["", "video", id])
            if (id.starts_with("BV")
                && id.len() == 12
                && id.bytes().all(|b| b.is_ascii_alphanumeric()))
                || id.strip_prefix("av").is_some_and(decimal) =>
        {
            None
        }
        ("www.douyin.com", ["", "video" | "note", id]) if decimal(id) && id.len() >= 16 => None,
        ("www.xiaohongshu.com", ["", "explore", id] | ["", "discovery", "item", id])
            if id.len() == 24 && id.bytes().all(|b| b.is_ascii_hexdigit()) =>
        {
            None
        }
        ("www.zhihu.com", ["", "question", id]) | ("zhuanlan.zhihu.com", ["", "p", id])
            if decimal(id) =>
        {
            None
        }
        ("www.zhihu.com", ["", "question", id, "answer", a]) if decimal(id) && decimal(a) => None,
        ("www.youtube.com", ["", "watch"]) => {
            let mut ids = url.query_pairs().filter(|(k, _)| k == "v");
            let (_, id) = ids.next()?;
            if ids.next().is_some()
                || id.len() != 11
                || !id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
            {
                return None;
            }
            Some(format!("v={id}"))
        }
        _ => return None,
    };
    url.set_query(query.as_deref());
    url.set_fragment(None);
    Some(url.to_string())
}

fn cover(page: &str, value: &str) -> Option<String> {
    if value.len() > 640 || !(value.starts_with("https://") || value.starts_with("//")) {
        return None;
    }
    let url = Url::parse(page).ok()?.join(value).ok()?;
    if !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.scheme() != "https"
    {
        return None;
    }
    let path = url.path();
    let valid = match (page, url.host_str()?) {
        ("https://www.bilibili.com/", "i0.hdslb.com" | "i1.hdslb.com" | "i2.hdslb.com") => {
            path.starts_with("/bfs/archive/")
        }
        ("https://www.xiaohongshu.com/explore", "sns-webpic-qc.xhscdn.com") => {
            path.contains('!') && !path.contains("avatar")
        }
        _ => false,
    };
    valid.then(|| url.to_string())
}

fn enrich(elements: &mut [Value], page: &str, response: &Value) {
    // The image and caption can be two anchors. Only join the exact same work's public URL.
    let mut covers = std::collections::HashMap::new();
    for item in response["items"].as_array().into_iter().flatten() {
        if !item["redacted"].as_array().is_some_and(Vec::is_empty) {
            continue;
        }
        let Some(url) = item["values"]["href"]
            .as_str()
            .and_then(|u| public_link(page, u))
        else {
            continue;
        };
        if let Some(src) = item["values"]["cover"]
            .as_str()
            .and_then(|s| cover(page, s))
        {
            covers
                .entry(url.trim_end_matches('/').to_owned())
                .or_insert(src);
        }
        let Some(id) = item["ref"].as_str().and_then(|r| r.strip_prefix('@')) else {
            continue;
        };
        let Some(link) = elements
            .iter_mut()
            .find(|el| el["ref"] == id && el["role"] == "link")
        else {
            continue;
        };
        let Some(label) = link["name"]
            .as_str()
            .map(str::trim)
            .filter(|t| !t.is_empty())
        else {
            continue;
        };
        if ["title", "label", "alt"].iter().any(|k| {
            item["values"][k]
                .as_str()
                .is_some_and(|t| t.trim() == label)
        }) {
            link["value"] = Value::String(url);
        }
    }
    for el in elements {
        if let Some(src) = el["value"]
            .as_str()
            .and_then(|url| covers.get(url.trim_end_matches('/')))
        {
            el["cover"] = Value::String(src.clone());
        }
    }
}

pub(super) fn supplement(
    app: &AppHandle,
    cli: &Bsk,
    session: &mut Session,
    tab: &Tab,
    cancel: &AtomicBool,
    result: &mut Value,
) -> Result<(), String> {
    let Some(css) = selector(&tab.url) else {
        return Ok(());
    };
    let Some(elements) = result["elements"].as_array_mut() else {
        return Ok(());
    };
    let Some(context) = session.observation.as_ref() else {
        return Ok(());
    };
    let data=cli.json(&["read","--session",&session.upstream,"--tab-id",&tab.id.to_string(),"--context",&context.context,"--selector",css,
      "--fields-json",r#"[{"key":"title","read":"text"},{"key":"label","read":"attribute","attribute":"title"},{"key":"alt","read":"attribute","selector":"img","attribute":"alt"},{"key":"href","read":"attribute","attribute":"href"},{"key":"cover","read":"attribute","selector":"img","attribute":"src"}]"#,
      "--max-nodes","45","--max-bytes","32000"], Duration::from_secs(4), Some(cancel));
    guard_same_page(app, cli, session, tab, cancel)?;
    if let Ok(data) = data {
        if data["tab_id"] == tab.id && data["page_url"] == tab.url && data["frame_url"] == tab.url {
            enrich(elements, &tab.url, &data);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_visible_matching_news_cards_have_public_links() {
        let page = "https://www.bilibili.com/";
        let mut elements = vec![json!({"ref":"e1","role":"link","name":"料理"})];
        let mut item = json!({"ref":"@e1","redacted":[],"values":{"href":"//www.bilibili.com/video/BV1234567890/?track=42#title","title":"电影"}});
        enrich(&mut elements, page, &json!({"items":[item]}));
        assert!(elements[0]["value"].is_null());
        item["values"]["title"] = json!("料理");
        enrich(&mut elements, page, &json!({"items":[item]}));
        assert_eq!(
            elements[0]["value"],
            "https://www.bilibili.com/video/BV1234567890/"
        );
        let src = "https://i1.hdslb.com/bfs/archive/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.jpg";
        let mut image =
            json!({"ref":"@e3","redacted":[],"values":{"href":"/video/BV1234567891","cover":src}});
        enrich(&mut elements, page, &json!({"items":[item,image]}));
        assert!(elements[0]["cover"].is_null());
        image["values"]["href"] = json!("/video/BV1234567890");
        enrich(&mut elements, page, &json!({"items":[item,image]}));
        assert_eq!(elements[0]["cover"], src);
        assert!(cover(page, &format!("{src}?token=unused")).is_none());
        assert!(cover(page, "https://unknown.example/bfs/archive/photo.jpg").is_none());
        assert!(selector("https://www.bilibili.com/account").is_none());
        assert!(public_link(page, "//example.org/video/BV1234567890").is_none());
        assert!(public_link(page, "https://user@www.bilibili.com/video/BV1234567890").is_none());
        assert!(public_link(page, "/account/settings").is_none());
        assert_eq!(
            public_link("https://www.youtube.com/", "/watch?v=1234567890a&track=42").as_deref(),
            Some("https://www.youtube.com/watch?v=1234567890a")
        );
    }
}
