use super::{Job, Result};
use hyper_util::client::proxy::matcher::Matcher;
use reqwest::{blocking::Response, redirect::Policy, Url};
use std::{
    io::{Read, Write},
    net::{IpAddr, SocketAddr, ToSocketAddrs},
    time::Duration,
};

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
// Select the route once per hop. A CONNECT proxy resolves the destination;
// its own (often loopback) address is not the origin address.
fn proxy_for(url: &Url, matcher: &Matcher) -> Result<Option<reqwest::Proxy>> {
    let uri = url
        .origin()
        .ascii_serialization()
        .parse()
        .map_err(|_| "invalid_input")?;
    let Some(route) = matcher.intercept(&uri) else {
        return Ok(None);
    };
    let mut proxy = reqwest::Proxy::https(route.uri().to_string()).map_err(|_| "network_error")?;
    if let Some(auth) = route.basic_auth() {
        proxy = proxy.custom_http_auth(auth.clone());
    } else if let Some((user, password)) = route.raw_auth() {
        proxy = proxy.basic_auth(user, password);
    }
    Ok(Some(proxy))
}

fn direct_peers(addrs: impl Iterator<Item = SocketAddr>) -> Result<Vec<SocketAddr>> {
    // Clash TUN maps domain lookups into 198.18.0.0/15. Literal IP URLs
    // are rejected by host() before routing. Pin only usable DNS answers.
    let peers: Vec<_> = addrs
        .filter(|addr| {
            public(addr.ip())
                || matches!(addr.ip(), IpAddr::V4(ip) if matches!(ip.octets(), [198, 18..=19, ..]))
        })
        .collect();
    if peers.is_empty() {
        return Err("address_forbidden");
    }
    Ok(peers)
}

fn request(url: &Url, referer: Option<&str>, job: &Job) -> Result<Response> {
    let name = host(url)?;
    let proxy = proxy_for(url, &Matcher::from_system())?;
    job.check()?;
    let _ = rustls::crypto::ring::default_provider().install_default();
    let builder = reqwest::blocking::Client::builder()
        .no_proxy()
        .https_only(true)
        .redirect(Policy::none())
        .connect_timeout(Duration::from_secs(8))
        .timeout(job.remaining()?)
        .user_agent("Yonder/1.0 (compatible; Mobile; LinkReader)");
    let mut peers = None;
    let builder = if let Some(proxy) = proxy {
        builder.proxy(proxy)
    } else {
        let addresses = direct_peers((name, 443).to_socket_addrs().map_err(|_| "network_error")?)?;
        let builder = builder.resolve_to_addrs(name, &addresses);
        peers = Some(addresses);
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
    if let Some(peers) = peers {
        if !response
            .remote_addr()
            .is_some_and(|addr| peers.contains(&addr))
        {
            return Err("address_forbidden");
        }
    }
    Ok(response)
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
    for _ in 0..5 {
        job.check()?;
        let response = request(&target, referer, job)?;
        let header = |key: &str| response.headers().get(key).and_then(|h| h.to_str().ok());
        if matches!(response.status().as_u16(), 301 | 302 | 303 | 307 | 308) {
            target = target
                .join(header("location").ok_or("network_error")?)
                .map_err(|_| "network_error")?;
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
    #[test]
    fn proxy_applies_to_ordinary_pages_and_providers() {
        for proxy in [
            "http://127.0.0.1:7890",
            "https://proxy.example.org:443",
            "socks5h://localhost:1080",
        ] {
            let matcher = Matcher::builder()
                .https(proxy)
                .no("direct.example.org")
                .build();
            for url in ["https://example.org/a", "https://api.github.com/repos/a/b"] {
                let url = Url::parse(url).unwrap();
                assert!(host(&url).is_ok());
                assert!(proxy_for(&url, &matcher).unwrap().is_some());
            }
            let direct = Url::parse("https://direct.example.org").unwrap();
            assert!(proxy_for(&direct, &matcher).unwrap().is_none());
        }
    }

    #[test]
    fn pin_only_public_or_tun_answers() {
        let peers = |ips: &[&str]| {
            direct_peers(ips.iter().map(|s| SocketAddr::new(s.parse().unwrap(), 443)))
        };
        for ip in [
            "198.18.0.1",
            "198.19.255.254",
            "8.8.8.8",
            "2606:4700:4700::1111",
        ] {
            assert_eq!(
                peers(&["::1", ip, "127.0.0.1"]).unwrap(),
                peers(&[ip]).unwrap()
            );
        }
        assert_eq!(
            peers(&["127.0.0.1", "169.254.169.254", "fd00::1"]),
            Err("address_forbidden")
        );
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
