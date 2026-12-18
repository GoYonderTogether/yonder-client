//! Native LAN auto-discovery and proxy-bypassed direct reachability probing.
//!
//! Runs completely outside the WebView HTTP stack so requests:
//! 1. Never pass through `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY` / system PAC proxies.
//! 2. Dial direct RFC 1918 IPv4 literals (avoiding Fake-IP DNS hijacking of `.local` hostnames).
//! 3. Bind to the matching physical LAN subnet source IP on desktop to avoid non-bypass TUN capture.
//! 4. Verify each peer's cloud-anchored ephemeral fingerprint before reporting `reachable: true`.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    io::{BufRead, BufReader, Write},
    net::{IpAddr, Ipv4Addr, SocketAddr, SocketAddrV4, TcpListener, TcpStream, UdpSocket},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{Manager, State, WebviewWindow, Window, WindowEvent};

pub const LAN_PREFERRED_PORT: u16 = 45_976;
pub const LAN_BEACON_PORT: u16 = 45_977;
const PROBE_TIMEOUT: Duration = Duration::from_millis(1_500);
const MAX_LINE_BYTES: usize = 4 * 1024;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LanEndpoint {
    pub ip: String,
    pub port: u16,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub iface_kind: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LanStarted {
    pub tls_fingerprint: String,
    pub endpoints: Vec<LanEndpoint>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanCandidateInput {
    pub device_id: String,
    pub tls_fingerprint: String,
    pub endpoints: Vec<LanEndpoint>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProbedLanPeer {
    pub peer_device_id: String,
    pub reachable: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rtt_ms: Option<u64>,
    pub transport: String,
    pub proxy_bypassed: bool,
    pub verified_at: String,
}

#[derive(Default)]
pub struct LanDirectState {
    active: Mutex<Option<ActiveLan>>,
}

struct ActiveLan {
    device_id: String,
    fingerprint: String,
    port: u16,
    stop: Arc<AtomicBool>,
    discovered_ips: Arc<Mutex<HashSet<String>>>,
}

impl Drop for ActiveLan {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
    }
}

pub fn is_private_lan_ipv4(ip: Ipv4Addr) -> bool {
    let [a, b, _, _] = ip.octets();
    a == 10 || (a == 172 && (16..=31).contains(&b)) || (a == 192 && b == 168)
}

fn is_virtual_interface(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.starts_with("lo")
        || lower.starts_with("utun")
        || lower.starts_with("tun")
        || lower.starts_with("tap")
        || lower.starts_with("awdl")
        || lower.starts_with("llw")
        || lower.starts_with("bridge")
        || lower.starts_with("docker")
        || lower.starts_with("veth")
        || lower.starts_with("tailscale")
        || lower.starts_with("wg")
        || lower.starts_with("zt")
}

fn iface_kind_of(name: &str) -> &'static str {
    let lower = name.to_ascii_lowercase();
    if lower.starts_with("en0") || lower.starts_with("wlan") || lower.starts_with("wi-fi") || lower.starts_with("wl") {
        "wifi"
    } else if lower.starts_with("en") || lower.starts_with("eth") {
        "ethernet"
    } else {
        "other"
    }
}

/// Enumerate active private RFC 1918 IPv4 addresses on physical interfaces.
pub fn local_lan_ipv4s() -> Vec<(Ipv4Addr, &'static str)> {
    let mut found: Vec<(Ipv4Addr, &'static str)> = Vec::new();
    let mut seen = HashSet::new();

    #[cfg(all(unix, not(any(target_os = "android", target_os = "ios"))))]
    {
        let mut addrs: *mut libc::ifaddrs = std::ptr::null_mut();
        if unsafe { libc::getifaddrs(&mut addrs) } == 0 && !addrs.is_null() {
            let mut cursor = addrs;
            while !cursor.is_null() {
                let ifa = unsafe { &*cursor };
                if !ifa.ifa_name.is_null() && !ifa.ifa_addr.is_null() {
                    let flags = ifa.ifa_flags as i32;
                    let is_up = (flags & libc::IFF_UP) != 0 && (flags & libc::IFF_RUNNING) != 0;
                    let is_loopback = (flags & libc::IFF_LOOPBACK) != 0;
                    if is_up && !is_loopback {
                        let name = unsafe { std::ffi::CStr::from_ptr(ifa.ifa_name) }
                            .to_string_lossy()
                            .into_owned();
                        if !is_virtual_interface(&name)
                            && i32::from(unsafe { (*ifa.ifa_addr).sa_family }) == libc::AF_INET
                        {
                            let sin = unsafe { &*(ifa.ifa_addr as *const libc::sockaddr_in) };
                            let ip = Ipv4Addr::from(u32::from_be(sin.sin_addr.s_addr));
                            if is_private_lan_ipv4(ip) && seen.insert(ip) {
                                found.push((ip, iface_kind_of(&name)));
                            }
                        }
                    }
                }
                cursor = ifa.ifa_next;
            }
            unsafe { libc::freeifaddrs(addrs) };
        }
    }

    // Fallback (Windows, iOS, Android, or minimal environments): query default outbound interface via UDP connect.
    if found.is_empty() {
        if let Ok(sock) = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)) {
            if sock.connect("192.0.2.1:80").is_ok() {
                if let Ok(SocketAddr::V4(local)) = sock.local_addr() {
                    let ip = *local.ip();
                    if is_private_lan_ipv4(ip) && seen.insert(ip) {
                        found.push((ip, "wifi"));
                    }
                }
            }
        }
    }
    found
}

fn same_slash24(a: Ipv4Addr, b: Ipv4Addr) -> bool {
    let ao = a.octets();
    let bo = b.octets();
    ao[0] == bo[0] && ao[1] == bo[1] && ao[2] == bo[2]
}

fn generate_fingerprint() -> String {
    use std::fmt::Write;
    let mut bytes = [0u8; 32];
    #[cfg(not(target_os = "android"))]
    let filled = getrandom::fill(&mut bytes).is_ok();
    #[cfg(target_os = "android")]
    let filled = false;
    if !filled {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(1);
        let pid = u128::from(std::process::id());
        let mut seed = nanos ^ (pid.rotate_left(37));
        for chunk in bytes.chunks_mut(8) {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            chunk.copy_from_slice(&(seed as u64).to_be_bytes());
        }
    }
    let mut hex = String::with_capacity(64);
    for byte in bytes {
        let _ = write!(hex, "{byte:02x}");
    }
    hex
}

fn constant_time_eq_hex(a: &str, b: &str) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (left, right) in a.bytes().zip(b.bytes()) {
        diff |= left.to_ascii_lowercase() ^ right.to_ascii_lowercase();
    }
    diff == 0
}

fn iso_now() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    // Civil date conversion from Unix seconds (Howard Hinnant's algorithm) so zero extra crates are required on mobile.
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    let hour = rem / 3_600;
    let minute = (rem % 3_600) / 60;
    let second = rem % 60;
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + if month <= 2 { 1 } else { 0 };
    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.000Z")
}

fn bind_lan_listener() -> Result<(TcpListener, u16), String> {
    if let Ok(listener) = TcpListener::bind((Ipv4Addr::UNSPECIFIED, LAN_PREFERRED_PORT)) {
        return Ok((listener, LAN_PREFERRED_PORT));
    }
    let listener = TcpListener::bind((Ipv4Addr::UNSPECIFIED, 0)).map_err(|_| "lan_bind_failed".to_string())?;
    let port = listener
        .local_addr()
        .map_err(|_| "lan_bind_failed".to_string())?
        .port();
    Ok((listener, port))
}

fn handle_probe_stream(mut stream: TcpStream, peer_ip: IpAddr, device_id: &str, fingerprint: &str, allow_loopback: bool) {
    let allowed_ip = match peer_ip {
        IpAddr::V4(v4) => is_private_lan_ipv4(v4) || (allow_loopback && v4.is_loopback()),
        IpAddr::V6(_) => false,
    };
    if !allowed_ip {
        return;
    }
    let _ = stream.set_read_timeout(Some(PROBE_TIMEOUT));
    let _ = stream.set_write_timeout(Some(PROBE_TIMEOUT));
    let mut reader = BufReader::new(match stream.try_clone() {
        Ok(cloned) => cloned,
        Err(_) => return,
    });
    let mut line = String::new();
    let Ok(read) = reader.read_line(&mut line) else {
        return;
    };
    if read == 0 || read > MAX_LINE_BYTES {
        return;
    }
    let Ok(msg) = serde_json::from_str::<Value>(&line) else {
        return;
    };
    if msg.get("type").and_then(Value::as_str) != Some("yonder.lan.ping") {
        return;
    }
    let nonce = msg.get("nonce").and_then(Value::as_str).unwrap_or("");
    if nonce.is_empty() || nonce.len() > 128 {
        return;
    }
    let reply = json!({
        "type": "yonder.lan.pong",
        "nonce": nonce,
        "deviceId": device_id,
        "fingerprint": fingerprint,
    });
    let _ = writeln!(stream, "{reply}");
    let _ = stream.flush();
}

fn spawn_lan_server(
    listener: TcpListener,
    device_id: String,
    fingerprint: String,
    stop: Arc<AtomicBool>,
    allow_loopback: bool,
) {
    let _ = listener.set_nonblocking(true);
    thread::spawn(move || {
        while !stop.load(Ordering::SeqCst) {
            match listener.accept() {
                Ok((stream, addr)) => {
                    let _ = stream.set_nonblocking(false);
                    let device_id = device_id.clone();
                    let fingerprint = fingerprint.clone();
                    thread::spawn(move || {
                        handle_probe_stream(stream, addr.ip(), &device_id, &fingerprint, allow_loopback);
                    });
                }
                Err(err) if err.kind() == std::io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(40));
                }
                Err(_) => break,
            }
        }
    });
}

/// Optional lightweight subnet UDP beacon for privacy-preserving peer discovery (carries no account PII).
fn spawn_udp_beacon(port: u16, tag: String, stop: Arc<AtomicBool>, discovered: Arc<Mutex<HashSet<String>>>) {
    thread::spawn(move || {
        let Ok(socket) = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, LAN_BEACON_PORT)) else {
            return;
        };
        let _ = socket.set_broadcast(true);
        let _ = socket.set_read_timeout(Some(Duration::from_millis(250)));
        let packet = json!({ "v": 1, "tag": tag, "port": port }).to_string();
        let mut last_send = Instant::now() - Duration::from_secs(30);
        let mut buf = [0u8; 512];
        while !stop.load(Ordering::SeqCst) {
            if last_send.elapsed() >= Duration::from_secs(15) {
                last_send = Instant::now();
                for (ip, _) in local_lan_ipv4s() {
                    let [a, b, c, _] = ip.octets();
                    let bcast = SocketAddrV4::new(Ipv4Addr::new(a, b, c, 255), LAN_BEACON_PORT);
                    let _ = socket.send_to(packet.as_bytes(), bcast);
                }
            }
            if let Ok((len, SocketAddr::V4(src))) = socket.recv_from(&mut buf) {
                if is_private_lan_ipv4(*src.ip()) {
                    if let Ok(val) = serde_json::from_slice::<Value>(&buf[..len]) {
                        if val.get("v").and_then(Value::as_u64) == Some(1) {
                            if let Ok(mut set) = discovered.lock() {
                                set.insert(src.ip().to_string());
                            }
                        }
                    }
                }
            }
        }
    });
}

/// Connect directly to a private IPv4 literal without any HTTP/SOCKS proxy; on desktop bind to matching `/24` NIC IP.
fn connect_direct_bypass_proxy(target: SocketAddrV4, local_ips: &[(Ipv4Addr, &'static str)]) -> std::io::Result<TcpStream> {
    #[cfg(desktop)]
    {
        if let Some((local_ip, _)) = local_ips.iter().find(|(ip, _)| same_slash24(*ip, *target.ip())) {
            let bound = tauri::async_runtime::block_on(async {
                let socket = tokio::net::TcpSocket::new_v4()?;
                socket.bind(SocketAddr::V4(SocketAddrV4::new(*local_ip, 0)))?;
                let stream = tokio::time::timeout(PROBE_TIMEOUT, socket.connect(SocketAddr::V4(target)))
                    .await
                    .map_err(|_| std::io::Error::new(std::io::ErrorKind::TimedOut, "lan connect timeout"))??;
                stream.into_std()
            });
            if let Ok(stream) = bound {
                let _ = stream.set_nonblocking(false);
                return Ok(stream);
            }
        }
    }
    let _ = local_ips;
    TcpStream::connect_timeout(&SocketAddr::V4(target), PROBE_TIMEOUT)
}

pub fn probe_endpoint(
    target: SocketAddrV4,
    expected_device_id: &str,
    expected_fingerprint: &str,
    local_ips: &[(Ipv4Addr, &'static str)],
    allow_loopback: bool,
) -> Option<u64> {
    if !is_private_lan_ipv4(*target.ip()) && !(allow_loopback && target.ip().is_loopback()) {
        return None;
    }
    let started = Instant::now();
    let mut stream = connect_direct_bypass_proxy(target, local_ips).ok()?;
    let _ = stream.set_read_timeout(Some(PROBE_TIMEOUT));
    let _ = stream.set_write_timeout(Some(PROBE_TIMEOUT));
    let nonce = format!("n_{}", &generate_fingerprint()[..24]);
    let ping = json!({ "type": "yonder.lan.ping", "nonce": nonce });
    writeln!(stream, "{ping}").ok()?;
    stream.flush().ok()?;

    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    let read = reader.read_line(&mut line).ok()?;
    if read == 0 || read > MAX_LINE_BYTES {
        return None;
    }
    let reply: Value = serde_json::from_str(&line).ok()?;
    if reply.get("type").and_then(Value::as_str) != Some("yonder.lan.pong") {
        return None;
    }
    if reply.get("nonce").and_then(Value::as_str) != Some(nonce.as_str()) {
        return None;
    }
    if reply.get("deviceId").and_then(Value::as_str) != Some(expected_device_id) {
        return None;
    }
    let got_fp = reply.get("fingerprint").and_then(Value::as_str)?;
    if !constant_time_eq_hex(got_fp, expected_fingerprint) {
        return None;
    }
    Some(started.elapsed().as_millis() as u64)
}

fn require_main(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("main window required".into())
    }
}

#[tauri::command]
pub async fn lan_direct_start(
    window: WebviewWindow,
    state: State<'_, LanDirectState>,
    device_id: String,
    account_tag: Option<String>,
) -> Result<LanStarted, String> {
    require_main(&window)?;
    if device_id.trim().is_empty() || device_id.len() > 128 {
        return Err("invalid_device_id".into());
    }
    {
        let active = state.active.lock().map_err(|_| "lan_unavailable".to_string())?;
        if let Some(existing) = active.as_ref() {
            if existing.device_id == device_id {
                let endpoints = local_lan_ipv4s()
                    .into_iter()
                    .map(|(ip, kind)| LanEndpoint {
                        ip: ip.to_string(),
                        port: existing.port,
                        iface_kind: Some(kind.to_string()),
                    })
                    .collect();
                return Ok(LanStarted {
                    tls_fingerprint: existing.fingerprint.clone(),
                    endpoints,
                });
            }
        }
    }
    let (listener, port) = bind_lan_listener()?;
    let fingerprint = generate_fingerprint();
    let stop = Arc::new(AtomicBool::new(false));
    let discovered = Arc::new(Mutex::new(HashSet::new()));
    spawn_lan_server(listener, device_id.clone(), fingerprint.clone(), stop.clone(), false);
    let tag = account_tag
        .filter(|t| !t.is_empty() && t.len() <= 32)
        .unwrap_or_else(|| fingerprint[..16].to_string());
    spawn_udp_beacon(port, tag, stop.clone(), discovered.clone());
    let endpoints = local_lan_ipv4s()
        .into_iter()
        .map(|(ip, kind)| LanEndpoint {
            ip: ip.to_string(),
            port,
            iface_kind: Some(kind.to_string()),
        })
        .collect();
    let mut active = state.active.lock().map_err(|_| "lan_unavailable".to_string())?;
    *active = Some(ActiveLan {
        device_id,
        fingerprint: fingerprint.clone(),
        port,
        stop,
        discovered_ips: discovered,
    });
    Ok(LanStarted {
        tls_fingerprint: fingerprint,
        endpoints,
    })
}

#[tauri::command]
pub fn lan_direct_stop(window: WebviewWindow, state: State<'_, LanDirectState>) -> Result<(), String> {
    require_main(&window)?;
    if let Ok(mut active) = state.active.lock() {
        drop(active.take());
    }
    Ok(())
}

#[tauri::command]
pub async fn lan_direct_probe_peers(
    window: WebviewWindow,
    state: State<'_, LanDirectState>,
    candidates: Vec<LanCandidateInput>,
) -> Result<Vec<ProbedLanPeer>, String> {
    require_main(&window)?;
    let discovered_hint: HashSet<String> = state
        .active
        .lock()
        .ok()
        .and_then(|slot| slot.as_ref().and_then(|a| a.discovered_ips.lock().ok().map(|s| s.clone())))
        .unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || {
        let local_ips = local_lan_ipv4s();
        let mut results = Vec::new();
        for candidate in candidates.into_iter().take(16) {
            let mut endpoints = candidate.endpoints;
            // Prioritize endpoints already seen via local subnet UDP beacon.
            endpoints.sort_by_key(|ep| usize::from(!discovered_hint.contains(&ep.ip)));
            let mut best_rtt: Option<u64> = None;
            for endpoint in endpoints.into_iter().take(4) {
                let Ok(ip) = endpoint.ip.parse::<Ipv4Addr>() else {
                    continue;
                };
                if let Some(rtt) = probe_endpoint(
                    SocketAddrV4::new(ip, endpoint.port),
                    &candidate.device_id,
                    &candidate.tls_fingerprint,
                    &local_ips,
                    false,
                ) {
                    best_rtt = Some(best_rtt.map_or(rtt, |prev| prev.min(rtt)));
                    break;
                }
            }
            results.push(ProbedLanPeer {
                peer_device_id: candidate.device_id,
                reachable: best_rtt.is_some(),
                rtt_ms: best_rtt,
                transport: "lan_tcp".into(),
                proxy_bypassed: true,
                verified_at: iso_now(),
            });
        }
        results
    })
    .await
    .map_err(|_| "probe_failed".to_string())
}

pub fn on_window_event(window: &Window, event: &WindowEvent) {
    if window.label() == "main" && matches!(event, WindowEvent::Destroyed) {
        if let Ok(mut active) = window.state::<LanDirectState>().active.lock() {
            drop(active.take());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn private_ipv4_and_virtual_interface_filters_work() {
        assert!(is_private_lan_ipv4(Ipv4Addr::new(10, 0, 0, 5)));
        assert!(is_private_lan_ipv4(Ipv4Addr::new(172, 16, 1, 1)));
        assert!(is_private_lan_ipv4(Ipv4Addr::new(192, 168, 50, 9)));
        assert!(!is_private_lan_ipv4(Ipv4Addr::new(127, 0, 0, 1)));
        assert!(!is_private_lan_ipv4(Ipv4Addr::new(1, 1, 1, 1)));
        assert!(is_virtual_interface("utun4"));
        assert!(is_virtual_interface("docker0"));
        assert!(!is_virtual_interface("en0"));
    }

    #[test]
    fn direct_probe_verifies_fingerprint_and_rejects_mismatch() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let fp = generate_fingerprint();
        let stop = Arc::new(AtomicBool::new(false));
        spawn_lan_server(listener, "dev_peer_1".into(), fp.clone(), stop.clone(), true);

        let target = SocketAddrV4::new(Ipv4Addr::LOCALHOST, port);
        // Matching fingerprint succeeds.
        let rtt = probe_endpoint(target, "dev_peer_1", &fp, &[], true);
        assert!(rtt.is_some());

        // Mismatched fingerprint is rejected (prevents same-IP-on-different-LAN false positive).
        let wrong_fp = "0".repeat(64);
        assert!(probe_endpoint(target, "dev_peer_1", &wrong_fp, &[], true).is_none());

        // Mismatched device id is rejected.
        assert!(probe_endpoint(target, "dev_other", &fp, &[], true).is_none());

        stop.store(true, Ordering::SeqCst);
    }
}
