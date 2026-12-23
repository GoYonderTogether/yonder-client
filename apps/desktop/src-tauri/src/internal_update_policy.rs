use super::{Result, DENIED};
use serde_json::Value;

pub(super) fn package_digest<'a>(url: &'a str, api: &str, target: &str) -> Result<&'a str> {
    let suffix = match target {
        "darwin-aarch64" | "darwin-x86_64" => ".app.tar.gz",
        "windows-aarch64" | "windows-x86_64" => ".exe",
        _ => return Err(DENIED.into()),
    };
    let digest = url
        .strip_prefix(&format!("{api}/__test/updates/{target}/"))
        .and_then(|s| s.strip_suffix(suffix))
        .ok_or(DENIED)?;
    if digest.len() != 64
        || !digest
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    {
        return Err(DENIED.into());
    }
    Ok(digest)
}

pub(super) fn operation(value: &Value) -> Result<(&str, u32)> {
    let map = value.as_object().filter(|m| m.len() == 1).ok_or(DENIED)?;
    let (op, id) = map.iter().next().ok_or(DENIED)?;
    let id = u32::try_from(id.as_u64().ok_or(DENIED)?).map_err(|_| DENIED)?;
    match op.as_str() {
        "internalClose" | "internalDownload" | "internalInstall" => Ok((op, id)),
        _ => Err(DENIED.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_current_target_content_addressed_package() {
        let api = "https://lab.example.org";
        let sha = "a1".repeat(32);
        let target = "darwin-aarch64";
        let url = format!("{api}/__test/updates/{target}/{sha}.app.tar.gz");
        assert_eq!(package_digest(&url, api, target).unwrap(), sha);
        let exe = format!("{api}/__test/updates/windows-x86_64/{sha}.exe");
        assert_eq!(package_digest(&exe, api, "windows-x86_64").unwrap(), sha);
        for wrong in [
            exe,
            url.replace("https:", "http:"),
            url.replace("lab.", "test."),
            url.replace(target, "darwin-x86_64"),
            url.replace(&sha, &sha.to_uppercase()),
            url.replace(&sha, "../arbitrary"),
            url.replace(&sha, "deadbeef"),
            url.replace("app.tar.gz", "exe"),
            format!("{url}?arg"),
            format!("{url}#foo"),
        ] {
            assert!(package_digest(&wrong, api, target).is_err())
        }
    }

    #[test]
    fn webview_cannot_supply_url_version_headers_or_another_action() {
        for op in ["internalClose", "internalDownload", "internalInstall"] {
            let v = json!({(op):1234});
            assert_eq!(operation(&v).unwrap(), (op, 1234));
        }
        for value in [
            json!({"internalDownload":7,"headers":{}}),
            json!({"internalInstall":42,"url":"https://example.org"}),
            json!({"internalClose":1,"internalInstall":1}),
            json!({"version":"99.0.0","platforms":{}}),
            json!({"internalInstall":4294967296u64}),
            json!({"internalInstall":-1}),
            json!({"internalInstall":"7"}),
            json!({"download":7}),
            json!({}),
            json!(null),
        ] {
            assert!(operation(&value).is_err());
        }
    }
}
