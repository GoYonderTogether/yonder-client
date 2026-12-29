use super::{Job, Result};
use reqwest::{blocking::Response, redirect::Policy, Url};
use std::{
    io::{Read, Write},
    net::{IpAddr, ToSocketAddrs},
    time::Duration,
};

// Keep the OS trust store and TLS name verification, but choose the actual peer
// before dialing. No cookies, environment proxies, user headers, credentials or automatic redirects.
fn public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => {
            let [a, b, c, _] = ip.octets();
            !matches!(a, 0 | 10 | 127 | 224..=255)
                && !ip.is_private()
                && !ip.is_link_local()
                && !ip.is_documentation()
                && !matches!(
                    (a, b, c),
                    (100, 64..=127, _) | (192, 0, 0) | (192, 88, 99) | (198, 18..=19, _)
                )
                && ip.octets() != [168, 63, 129, 16]
        }
        IpAddr::V6(ip) => {
            let [a, b, ..] = ip.segments();
            (0x2000..=0x3fff).contains(&a)
                && !matches!(
                    (a, b),
                    (0x2001, 0..=0x1ff | 0xdb8) | (0x2002, _) | (0x3fff, 0..=0xfff)
                )
        }
    }
}
fn host(url: &Url) -> Result<&str> {
    let name = url.host_str().ok_or("address_forbidden")?;
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.as_str().len() > 16384
        || url.domain().is_none()
        || !name.contains('.')
        || name.ends_with('.')
        || matches!(
            name.rsplit('.').next(),
            Some(
                "localhost"
                    | "local"
                    | "lan"
                    | "onion"
                    | "home"
                    | "test"
                    | "internal"
                    | "arpa"
                    | "invalid"
            )
        )
    {
        return Err("address_forbidden");
    }
    Ok(name)
}
// Only the built-in public text providers can use a system-selected tunnel.
// The proxy resolves these exact hosts. Arbitrary pages and media always pin DNS.
#[cfg(target_os = "macos")]
fn provider(url: &Url) -> bool {
    let path = url.path();
    let leaf = path.strip_suffix('/').unwrap_or(path);
    let object_id = |id: &str| id.len() == 24 && id.bytes().all(|b| b.is_ascii_hexdigit());
    let video_id =
        |id: &str| (1..=20).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_digit());
    let slug = |id: &str| {
        id.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
    };
    match url.host_str() {
        Some("www.bing.com" | "cn.bing.com") => path == "/search",
        Some("api.github.com") => path == "/" || path.starts_with("/repos/"),
        Some("www.bilibili.com") => path == "/" || path.starts_with("/video/"),
        Some("api.bilibili.com") => path.starts_with("/x/"),
        Some("www.iesdouyin.com") => leaf.strip_prefix("/share/video/").is_some_and(video_id),
        Some("www.douyin.com") => leaf.strip_prefix("/video/").is_some_and(video_id),
        Some("www.xiaoyuzhoufm.com") => leaf.strip_prefix("/episode/").is_some_and(object_id),
        Some("m.okjike.com") => leaf.strip_prefix("/topics/").is_some_and(object_id),
        Some("www.youtube.com") => {
            path == "/watch"
                && url
                    .query_pairs()
                    .any(|(k, v)| k == "v" && v.len() == 11 && slug(&v))
        }
        Some("v.douyin.com" | "b23.tv") => leaf
            .strip_prefix('/')
            .is_some_and(|id| (4..=32).contains(&id.len()) && slug(id)),
        _ => false,
    }
}
fn route(url: &Url, text: bool) -> Option<std::net::SocketAddr> {
    #[cfg(target_os = "macos")]
    if text && provider(url) {
        extern "C" {
            fn yonder_provider_proxy_port(url: *const std::ffi::c_char) -> u16;
        }
        let raw = std::ffi::CString::new(url.as_str()).ok()?;
        let port = unsafe { yonder_provider_proxy_port(raw.as_ptr()) };
        if port != 0 {
            return Some(([127, 0, 0, 1], port).into());
        }
    }
    let _ = (url, text);
    None
}
fn request(url: &Url, referer: Option<&str>, job: &Job, text: bool) -> Result<(Response, bool)> {
    let name = host(url)?;
    let peers: Vec<_> = (name, 443)
        .to_socket_addrs()
        .map_err(|_| "network_error")?
        .collect();
    let proxy = route(url, text);
    if peers.is_empty()
        || peers.iter().any(|p| {
            !public(p.ip())
                && !(proxy.is_some()
                    && matches!(p.ip(), IpAddr::V4(addr) if matches!(addr.octets(), [198,18,..])))
        })
    {
        return Err("address_forbidden");
    }
    job.check()?;
    let _ = rustls::crypto::ring::default_provider().install_default();
    let builder = reqwest::blocking::Client::builder()
        .no_proxy()
        .https_only(true)
        .redirect(Policy::none())
        .resolve_to_addrs(name, &peers)
        .connect_timeout(Duration::from_secs(8))
        .timeout(job.remaining()?)
        .user_agent("Yonder/1.0 (compatible; Mobile; LinkReader)");
    let builder = if let Some(addr) = proxy {
        builder.proxy(reqwest::Proxy::https(format!("http://{addr}")).map_err(|_| "network_error")?)
    } else {
        builder
    };
    #[cfg(target_os = "android")]
    let builder = {
        let roots =
            rustls::RootCertStore::from_iter(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
        builder.tls_backend_preconfigured(
            rustls::ClientConfig::builder()
                .with_root_certificates(roots)
                .with_no_client_auth(),
        )
    };
    let mut request = builder
        .build()
        .map_err(|_| "network_error")?
        .get(url.clone())
        .header("accept-encoding", "identity");
    if referer.is_some()
        && [
            ".bilivideo.com",
            ".bilivideo.cn",
            ".bilibili.com",
            ".hdslb.com",
        ]
        .iter()
        .any(|domain| name.ends_with(domain))
    {
        request = request.header("referer", "https://www.bilibili.com/");
    }
    let response = request.send().map_err(|e| {
        if e.is_timeout() {
            "timeout"
        } else {
            "network_error"
        }
    })?;
    if !response
        .remote_addr()
        .is_some_and(|peer| proxy.map_or_else(|| peers.contains(&peer), |addr| addr == peer))
    {
        return Err("address_forbidden");
    }
    Ok((response, proxy.is_some()))
}

pub(super) fn gzip_encoding(headers: &reqwest::header::HeaderMap, text: bool) -> Result<bool> {
    let mut values = headers.get_all("content-encoding").iter();
    let Some(first) = values.next() else {
        return Ok(false);
    };
    if values.next().is_some() {
        return Err("network_error");
    }
    let encoding = first.to_str().map_err(|_| "network_error")?.trim();
    if encoding.eq_ignore_ascii_case("identity") {
        Ok(false)
    } else if text && encoding.eq_ignore_ascii_case("gzip") {
        Ok(true)
    } else {
        Err("network_error")
    }
}

// A gzip header or a sequence of empty members can consume many reads before
// producing output. Check cancellation on both sides of the decoder.
struct CheckedReader<'a, R>(R, &'a Job);
impl<R: Read> Read for CheckedReader<'_, R> {
    fn read(&mut self, dst: &mut [u8]) -> std::io::Result<usize> {
        self.1.check().map_err(std::io::Error::other)?;
        self.0.read(dst)
    }
}

pub(super) fn copy_body(
    source: impl Read,
    mut output: impl Write,
    limit: u64,
    declared: Option<u64>,
    gzip: bool,
    job: &Job,
) -> Result<u64> {
    if declared.is_some_and(|n| n > limit) {
        return Err("too_large");
    }
    // One sentinel byte distinguishes an exactly full response from overflow
    // when the server did not declare a Content-Length.
    let mut wire = CheckedReader(source, job).take(limit + 1);
    let mut decoder;
    let body: &mut dyn Read = if gzip {
        decoder = flate2::read::MultiGzDecoder::new(&mut wire);
        &mut decoder
    } else {
        &mut wire
    };
    let mut total = 0;
    let mut bytes = [0u8; 32768];
    loop {
        job.check()?;
        let result = body.read(&mut bytes);
        job.check()?;
        let count = match result {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) => {
                return Err(if wire.limit() == 0 {
                    "too_large"
                } else if e.kind() == std::io::ErrorKind::TimedOut {
                    "timeout"
                } else {
                    "network_error"
                })
            }
        };
        total += count as u64;
        if total > limit {
            return Err("too_large");
        }
        output
            .write_all(&bytes[..count])
            .map_err(|_| "file_unavailable")?;
    }
    if wire.limit() == 0 {
        return Err("too_large");
    }
    let received = limit + 1 - wire.limit();
    if total == 0 || declared.is_some_and(|n| n != received) {
        return Err("network_error");
    }
    Ok(total)
}

pub(super) fn download(
    url: &str,
    referer: Option<&str>,
    mut output: impl Write,
    limit: u64,
    text: bool,
    job: &Job,
) -> Result<(Url, String, u64)> {
    let mut target = Url::parse(url).map_err(|_| "invalid_input")?;
    let mut provider_only = false;
    for _ in 0..5 {
        job.check()?;
        let (response, routed) = request(&target, referer, job, text)?;
        provider_only |= routed;
        let header = |key: &str| response.headers().get(key).and_then(|h| h.to_str().ok());
        if matches!(response.status().as_u16(), 301 | 302 | 303 | 307 | 308) {
            target = target
                .join(header("location").ok_or("network_error")?)
                .map_err(|_| "network_error")?;
            #[cfg(target_os = "macos")]
            if provider_only && !provider(&target) {
                return Err("address_forbidden");
            }
            continue;
        }
        if response.status() != 200 {
            return Err("network_error");
        }
        let gzip = gzip_encoding(response.headers(), text)?;
        #[cfg(test)]
        println!(
            "HTTP 200 gzip={gzip} wire_length={:?}",
            response.content_length()
        );
        let declared = response.content_length();
        let mime = header("content-type")
            .unwrap_or_default()
            .split(';')
            .next()
            .unwrap_or_default()
            .trim()
            .to_ascii_lowercase();
        if provider_only
            && !(mime.starts_with("text/")
                || matches!(
                    mime.as_str(),
                    "application/json"
                        | "application/xml"
                        | "application/rss+xml"
                        | "application/atom+xml"
                        | "application/xhtml+xml"
                ))
        {
            return Err("media_unavailable");
        }
        let limit = if text {
            limit.min(4 * super::MIB)
        } else {
            limit
        };
        let total = copy_body(response, &mut output, limit, declared, gzip, job)?;
        return Ok((target, mime, total));
    }
    Err("network_error")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(target_os = "macos")]
    #[test]
    fn provider_scope() {
        for url in [
            "https://api.github.com.attacker.org/repos/a/b",
            "https://github.com/repos/a/b",
            "https://api.github.com/user",
            "https://cdn.bilivideo.com/file",
            "https://cn.bing.com/other",
            "https://example.org/video/",
            "https://m.okjike.com/topics/5ad027e9109cf90017f79587/post",
            "https://www.xiaoyuzhoufm.com/episode/65fcf65f2d9eae5d0a50b631%2f",
            "https://www.youtube.com/watch?v=bad",
            "https://www.youtube.com/watch/other?v=wgpOsxHkeTw",
            "https://www.douyin.com/video/7724647951104758515.mp4",
            "https://www.iesdouyin.com/share/video/123/audio",
            "https://v.douyin.com/foo/bar",
            "https://b23.tv/video.mp4",
            "https://b23.tv.example.org/f83tYhg",
        ] {
            let url = Url::parse(url).unwrap();
            assert!(!provider(&url));
            assert!(route(&url, true).is_none());
        }
        for url in [
            "https://www.bing.com/search",
            "https://www.xiaoyuzhoufm.com/episode/65fcf65f2d9eae5d0a50b631",
            "https://m.okjike.com/topics/5ad027e9109cf90017f79587/",
            "https://www.youtube.com/watch?v=wgpOsxHkeTw",
            "https://www.douyin.com/video/7724647951104758515",
            "https://www.iesdouyin.com/share/video/7724647951104758515/",
            "https://v.douyin.com/abc_-xyz1/",
            "https://b23.tv/a1bCDef",
            "https://api.github.com/repos/a/b/issues/1",
            "https://api.bilibili.com/x/web-interface/view",
        ] {
            let url = Url::parse(url).unwrap();
            assert!(provider(&url));
            assert!(route(&url, false).is_none());
        }
    }
    #[test]
    fn public_only() {
        for address in [
            "127.0.0.1",
            "0.0.0.0",
            "100.64.0.1",
            "169.254.169.254",
            "172.16.1.1",
            "192.168.1.1",
            "198.18.0.1",
            "::1",
            "::ffff:127.0.0.1",
            "fe80::1",
            "fd00::1",
            "2002::1",
            "2001:db8::1",
            "64:ff9b::1",
        ] {
            assert!(!public(address.parse().unwrap()))
        }
        for address in ["8.8.8.8", "2606:4700:4700::1111"] {
            assert!(public(address.parse().unwrap()))
        }
        for url in [
            "http://example.org",
            "https://user:pw@example.org",
            "https://example.org:99",
            "https://0x7f000001",
            "https://[::1]",
            "https://x.local",
            "file:///tmp/file",
        ] {
            assert!(host(&Url::parse(url).unwrap()).is_err())
        }
    }
}
