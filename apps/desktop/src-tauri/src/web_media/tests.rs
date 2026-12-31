use super::*;
use std::fs;
fn job() -> Job {
    Job {
        owner: "local".into(),
        id: "request".into(),
        expires: Instant::now() + Duration::from_secs(90),
        stop: AtomicBool::new(false),
    }
}
#[test]
fn owner_boundary_and_safe_export() {
    let root = tempfile::tempdir().unwrap();
    let dir = store::owner_dir(root.path(), "one").unwrap();
    let other = store::owner_dir(root.path(), "two").unwrap();
    let src = dir.join("track");
    fs::write(
        &src,
        "WEBVTT\n\n00:01.000 --> 00:03.000\nfirst\n\n00:04.000 --> 00:06.000\nsecond",
    )
    .unwrap();
    let job = job();
    let file = store::save(&dir, &src, store::identify(&src, "text/vtt").unwrap(), &job).unwrap();
    let id = file["id"].as_str().unwrap();
    let path = store::find(&dir, id).unwrap();
    assert!(store::find(&other, id).is_err());
    assert!(store::find(&dir, "../../anything").is_err());
    let result = transform::process(&path, None, "subtitles", 4., Some(7.), &job).unwrap();
    assert_eq!(
        result["text"],
        "1\n00:00:04,000 --> 00:00:06,000\nsecond\n\n"
    );
    let srt = store::find(&dir, result["id"].as_str().unwrap()).unwrap();
    let output = tempfile::tempdir().unwrap();
    let target = store::export(&srt, output.path(), &job).unwrap();
    assert!(target["name"].as_str().unwrap().starts_with("小未-"));
    assert_eq!(target["name"], result["name"]);
    assert_ne!(target, store::export(&srt, output.path(), &job).unwrap());
    job.stop.store(true, Ordering::Release);
    assert_eq!(
        store::export(&srt, output.path(), &job).unwrap_err(),
        "cancelled"
    );
    store::clear(&dir).unwrap();
    assert!(!srt.exists());
    assert!(output
        .path()
        .join(target["name"].as_str().unwrap())
        .is_file());
}
#[test]
fn stop_cancels_every_member_of_a_request() {
    let job = Arc::new(job());
    let second = Arc::new(super::tests::job());
    JOBS.lock().unwrap().extend([job.clone(), second.clone()]);
    cancel(job.id.clone());
    assert_eq!(job.check(), Err("cancelled"));
    assert_eq!(second.check(), Err("cancelled"));
    drop(Ticket(job));
    drop(Ticket(second));
}
#[test]
fn deny_local_hops_and_credentials() {
    for url in [
        "https://127.0.0.1/file",
        "https://localhost/",
        "https://[::1]/",
        "https://198.18.0.1/",
        "https://169.254.169.254/",
        "https://192.168.0.2",
        "http://example.org",
        "file:///etc/passwd",
        "https://user:pass@example.org",
    ] {
        assert_eq!(
            network::download(url, None, Vec::new(), 1000, false, &job()).unwrap_err(),
            "address_forbidden"
        );
    }
}
#[test]
#[ignore = "requires a supplied public fixture and local ffmpeg"]
fn local_movie() {
    let root = tempfile::tempdir().unwrap();
    let dir = store::owner_dir(root.path(), "local").unwrap();
    let input = dir.join("sample");
    fs::copy(std::env::var("YONDER_VIDEO").unwrap(), &input).unwrap();
    let job = job();
    let raw = store::save(
        &dir,
        &input,
        store::identify(&input, "video/mp4").unwrap(),
        &job,
    )
    .unwrap();
    let path = store::find(&dir, raw["id"].as_str().unwrap()).unwrap();
    let target = PathBuf::from(std::env::var("YONDER_TEST_EXPORT").unwrap());
    for (action, from, to) in [
        ("video", 0., None),
        ("clip", 8., Some(13.)),
        ("frame", 10., None),
        ("audio", 0., None),
    ] {
        let output = transform::process(&path, None, action, from, to, &job).unwrap();
        let file = store::find(&dir, output["id"].as_str().unwrap()).unwrap();
        let info = store::export(&file, &target, &job).unwrap();
        println!("{action}: {} bytes, {}", output["size"], info["name"]);
    }
}
#[test]
#[ignore = "explicit public network check"]
fn live_public() {
    use std::net::ToSocketAddrs;
    for url in [
        "https://www.bing.com/search?format=rss&q=rustlang",
        "https://api.github.com/repos/rust-lang/rust/issues/1",
        "https://api.bilibili.com/x/web-interface/view?bvid=BV1qi421h7jY",
        "https://www.bilibili.com/",
    ] {
        let name = reqwest::Url::parse(url).unwrap();
        let host = name.host_str().unwrap();
        let fake = (host, 443)
            .to_socket_addrs()
            .unwrap()
            .any(|a| a.ip().to_string().starts_with("198.18."));
        let mut bytes = Vec::new();
        let result = network::download(url, None, &mut bytes, 4 * MIB, true, &job());
        println!(
            "host={host} reserved_dns={fake} result={:?}",
            result.as_ref().map(|(_, mime, size)| (mime, *size))
        );
        let (_, _, size) = result.expect("public HTTPS fetch must reach HTTP 200");
        assert!(size > 0);
        let raw = std::str::from_utf8(&bytes).unwrap();
        match host {
            "api.github.com" | "api.bilibili.com" => {
                let data: Value = serde_json::from_str(raw).unwrap();
                let item = if host == "api.bilibili.com" {
                    assert_eq!(data["code"], 0);
                    assert_eq!(data["data"]["bvid"], "BV1qi421h7jY");
                    &data["data"]
                } else {
                    assert_eq!(data["number"], 1);
                    &data
                };
                assert!(item["title"].as_str().is_some_and(|t| !t.trim().is_empty()));
            }
            "www.bing.com" => assert!(
                raw.contains("<item>")
                    && raw.contains("<link>")
                    && raw.to_lowercase().contains("rust")
            ),
            _ => assert!(raw.contains("<title") && raw.contains("哔哩哔哩")),
        }
        println!("{host} expected content verified");
    }
}

#[test]
#[ignore = "explicit public network check"]
fn live_social() {
    // Match the device parser's public share URL for a Douyin video.
    for (url, title, content) in [
        (
            "https://www.xiaoyuzhoufm.com/episode/65fcf65f2d9eae5d0a50b631",
            "EP132 当考古现场",
            "张星云",
        ),
        (
            "https://m.okjike.com/topics/5ad027e9109cf90017f79587",
            "博物馆收藏夹",
            "为你介绍世界各地",
        ),
        (
            "https://www.iesdouyin.com/share/video/7724647951104758515/",
            "海关博物馆",
            "济宁山水",
        ),
    ] {
        let mut bytes = Vec::new();
        let (target, mime, size) = network::download(url, None, &mut bytes, 4 * MIB, true, &job())
            .expect("public social page must reach HTTP 200");
        let raw = std::str::from_utf8(&bytes).unwrap();
        println!(
            "host={:?} mime={mime} size={size} title={} content={}",
            target.host_str(),
            raw.contains(title),
            raw.contains(content)
        );
        assert_eq!(mime, "text/html");
        assert!(raw.contains(title) && raw.contains(content));
    }
}

#[test]
fn text_only_gzip() {
    use reqwest::header::HeaderMap;
    let mut headers = HeaderMap::new();
    assert_eq!(network::gzip_encoding(&headers, false), Ok(false));
    for value in ["br", "gzip, identity", "deflate", ""] {
        headers.insert("content-encoding", value.parse().unwrap());
        assert!(network::gzip_encoding(&headers, true).is_err());
    }
    headers.insert("content-encoding", "GZip".parse().unwrap());
    assert_eq!(network::gzip_encoding(&headers, true), Ok(true));
    assert!(network::gzip_encoding(&headers, false).is_err());
    headers.append("content-encoding", "gzip".parse().unwrap());
    assert!(network::gzip_encoding(&headers, true).is_err());
}

#[test]
fn gzip_stream_limits_and_integrity() {
    use std::io::Write;
    let encode = |text: &[u8]| {
        let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        encoder.write_all(text).unwrap();
        encoder.finish().unwrap()
    };
    let mut job = job();
    // Preserve the metadata used by the device reader even with an empty SPA body.
    let head = r#"<title>官网</title><meta name="description" content="产品简介">"#;
    let body = r#"<div id="app"></div>"#;
    let mut wire = encode(head.as_bytes());
    wire.extend(encode(body.as_bytes()));
    let n = wire.len() as u64;
    let mut text = Vec::new();
    assert_eq!(
        network::copy_body(wire.as_slice(), &mut text, n, Some(n), true, &job),
        Ok((head.len() + body.len()) as u64)
    );
    assert_eq!(text, format!("{head}{body}").as_bytes());
    let read = |wire: &[u8], limit, declared| {
        network::copy_body(wire, std::io::sink(), limit, declared, true, &job)
    };
    assert_eq!(read(&wire, n - 1, None), Err("too_large"));
    assert_eq!(read(&wire, n - 1, Some(n)), Err("too_large"));
    assert_eq!(read(&wire, n, Some(n - 1)), Err("network_error"));
    assert_eq!(read(&wire[..wire.len() - 1], n, None), Err("network_error"));
    let mut corrupt = wire.clone();
    corrupt[wire.len() - 8] ^= 1;
    assert_eq!(read(&corrupt, n, None), Err("network_error"));
    corrupt = wire.clone();
    corrupt.push(1);
    assert_eq!(read(&corrupt, n + 1, None), Err("network_error"));
    let limit = 4 * MIB;
    let mut large = vec![b'x'; limit as usize];
    assert_eq!(read(&encode(&large), limit, None), Ok(limit));
    large.push(b'x');
    assert_eq!(read(&encode(&large), limit, None), Err("too_large"));
    job.stop.store(true, Ordering::Release);
    assert_eq!(read(&wire, n, None), Err("cancelled"));
    job.stop.store(false, Ordering::Release);
    job.expires = Instant::now();
    assert_eq!(
        network::copy_body(wire.as_slice(), std::io::sink(), n, None, true, &job),
        Err("timeout")
    );
}

#[test]
#[ignore = "explicit public network check"]
fn live_bilibili_video_page() {
    let mut bytes = Vec::new();
    let (target, mime, size) = network::download(
        "https://www.bilibili.com/video/BV1qi421h7jY/",
        None,
        &mut bytes,
        4 * MIB,
        true,
        &job(),
    )
    .unwrap();
    assert_eq!(target.host_str(), Some("www.bilibili.com"));
    assert_eq!(mime, "text/html");
    let text = std::str::from_utf8(&bytes).unwrap();
    assert!(
        text.contains("这里不是恐怖片场")
            && text.contains("BV1qi421h7jY")
            && text.contains("__INITIAL_STATE__")
    );
    println!("Bilibili video page title, bvid and __INITIAL_STATE__ verified, decoded={size}");
}

#[test]
#[ignore = "explicit public network check"]
fn live_ordinary_https() {
    let mut bytes = Vec::new();
    let (_, mime, _) = network::download(
        "https://example.org/",
        None,
        &mut bytes,
        4 * MIB,
        true,
        &job(),
    )
    .unwrap();
    assert_eq!(mime, "text/html");
    assert!(String::from_utf8_lossy(&bytes).contains("Example Domain"));
}
