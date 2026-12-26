//! Native LAN auto-discovery, zero-leak HMAC reachability probing, and end-to-end
//! encrypted persistent peer-to-peer file transport (`X25519` + `HKDF-SHA256` + chunked
//! `ChaCha20-Poly1305` anchored to the cloud-exchanged ephemeral peer secret).
//!
//! Runs completely outside the WebView HTTP stack so requests:
//! 1. Never pass through `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY` / system PAC proxies.
//! 2. Dial direct RFC 1918 IPv4 literals (avoiding Fake-IP DNS hijacking of `.local` hostnames).
//! 3. Bind to the matching physical LAN subnet source IP on desktop & iOS to avoid non-bypass TUN/VPN capture.
//! 4. Authenticate peers via HMAC-SHA256 without exposing the cloud-anchored secret on the LAN.
//! 5. Support multi-request persistent encrypted sessions (`file_preview`, `file_stat`, `file_range`).

use ring::{
    aead, agreement, hkdf, hmac,
    rand::{SecureRandom, SystemRandom},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    io::{BufRead, BufReader, ErrorKind, Read, Write},
    net::{IpAddr, Ipv4Addr, SocketAddr, SocketAddrV4, TcpListener, TcpStream, UdpSocket},
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{ipc::Response, AppHandle, Manager, State, WebviewWindow, Window, WindowEvent};

pub const LAN_PREFERRED_PORT: u16 = 45_976;
const PROBE_TIMEOUT: Duration = Duration::from_millis(1_500);
const DATA_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_LINE_BYTES: usize = 4 * 1024;
const MAX_CONCURRENT_CONNS: usize = 16;
const CHUNK_PLAINTEXT_BYTES: usize = 256 * 1024;
const MAX_REQUEST_BYTES: usize = 32 * 1024;
const MAX_PREVIEW_RESPONSE_BYTES: usize = 1 + 20 * 1024 * 1024 + 512 * 1024 + 4;
const RESPONSE_OK: u8 = 0x00;
const RESPONSE_ERR: u8 = 0x01;

type LanHandler = Arc<dyn Fn(&LanDataRequest) -> Result<Vec<u8>, &'static str> + Send + Sync>;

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
    #[serde(skip_serializing_if = "Option::is_none")]
    pub endpoint: Option<LanEndpoint>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanPreviewTarget {
    pub device_id: String,
    pub ip: String,
    pub port: u16,
    pub tls_fingerprint: String,
}

fn default_op_preview() -> String {
    "file_preview".into()
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LanDataRequest {
    #[serde(default = "default_op_preview")]
    pub op: String,
    pub owner_id: String,
    pub connection_id: String,
    pub revision: u64,
    pub path: String,
    #[serde(default)]
    pub args: Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub offset: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub length: Option<u64>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LanFileStat {
    pub kind: String,
    pub name: String,
    pub mime_type: String,
    pub size: u64,
    pub modified_ms: u64,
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

pub fn lan_client_device_id(state: &LanDirectState) -> Result<String, String> {
    state
        .active
        .lock()
        .map_err(|_| "lan_unavailable".to_string())?
        .as_ref()
        .map(|active| active.device_id.clone())
        .ok_or_else(|| "lan_unavailable".to_string())
}

pub fn is_private_lan_ipv4(ip: Ipv4Addr) -> bool {
    let [a, b, _, _] = ip.octets();
    a == 10 || (a == 172 && (16..=31).contains(&b)) || (a == 192 && b == 168)
}

#[cfg(any(all(unix, not(target_os = "android")), test))]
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
        || lower.starts_with("pdp_ip")
        || lower.starts_with("ipsec")
        || lower.starts_with("anpi")
        || lower.starts_with("ap")
        || lower.starts_with("stf")
        || lower.starts_with("gif")
        || lower.starts_with("xhc")
}

#[cfg(all(unix, not(target_os = "android")))]
fn iface_kind_of(name: &str) -> &'static str {
    let lower = name.to_ascii_lowercase();
    if lower.starts_with("en0")
        || lower.starts_with("wlan")
        || lower.starts_with("wi-fi")
        || lower.starts_with("wl")
    {
        "wifi"
    } else if lower.starts_with("en") || lower.starts_with("eth") {
        "ethernet"
    } else {
        "other"
    }
}

/// Enumerate active private RFC 1918 IPv4 addresses on physical interfaces (desktop + iOS).
pub fn local_lan_ipv4s() -> Vec<(Ipv4Addr, &'static str)> {
    let mut found: Vec<(Ipv4Addr, &'static str)> = Vec::new();
    let mut seen = HashSet::new();

    #[cfg(all(unix, not(target_os = "android")))]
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

    // Fallback (Windows, Android, or minimal environments): query default outbound interface via UDP connect.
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

#[cfg(any(desktop, target_os = "ios"))]
fn same_slash24(a: Ipv4Addr, b: Ipv4Addr) -> bool {
    let ao = a.octets();
    let bo = b.octets();
    ao[0] == bo[0] && ao[1] == bo[1] && ao[2] == bo[2]
}

fn hex_encode(bytes: &[u8]) -> String {
    use std::fmt::Write;
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        let _ = write!(out, "{byte:02x}");
    }
    out
}

pub fn hex_decode_exact<const N: usize>(hex: &str) -> Option<[u8; N]> {
    if hex.len() != N * 2 {
        return None;
    }
    let bytes = hex.as_bytes();
    let mut out = [0u8; N];
    for i in 0..N {
        let hi = hex_nibble(bytes[i * 2])?;
        let lo = hex_nibble(bytes[i * 2 + 1])?;
        out[i] = (hi << 4) | lo;
    }
    Some(out)
}

fn hex_nibble(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

fn random_bytes<const N: usize>() -> Result<[u8; N], &'static str> {
    let rng = SystemRandom::new();
    let mut out = [0u8; N];
    rng.fill(&mut out).map_err(|_| "lan_rng_failed")?;
    Ok(out)
}

fn generate_fingerprint() -> String {
    let bytes: [u8; 32] = random_bytes().expect("OS CSPRNG unavailable");
    hex_encode(&bytes)
}

fn hmac_tag(secret: &[u8; 32], parts: &[&[u8]]) -> [u8; 32] {
    let key = hmac::Key::new(hmac::HMAC_SHA256, secret);
    let mut ctx = hmac::Context::with_key(&key);
    for (index, part) in parts.iter().enumerate() {
        if index > 0 {
            ctx.update(b"\0");
        }
        ctx.update(part);
    }
    let tag = ctx.sign();
    let mut out = [0u8; 32];
    out.copy_from_slice(tag.as_ref());
    out
}

fn verify_hmac_tag(secret: &[u8; 32], parts: &[&[u8]], expected: &[u8; 32]) -> bool {
    let key = hmac::Key::new(hmac::HMAC_SHA256, secret);
    let mut msg = Vec::new();
    for (index, part) in parts.iter().enumerate() {
        if index > 0 {
            msg.push(0);
        }
        msg.extend_from_slice(part);
    }
    hmac::verify(&key, &msg, expected).is_ok()
}

fn pong_proof(secret: &[u8; 32], device_id: &str, nonce: &str) -> [u8; 32] {
    hmac_tag(
        secret,
        &[b"yonder.lan.pong:v1", device_id.as_bytes(), nonce.as_bytes()],
    )
}

fn hello_tag(
    secret: &[u8; 32],
    client_device_id: &str,
    server_device_id: &str,
    client_pub: &[u8; 32],
    client_nonce: &[u8; 16],
) -> [u8; 32] {
    hmac_tag(
        secret,
        &[
            b"yonder.lan.hello:v1",
            client_device_id.as_bytes(),
            server_device_id.as_bytes(),
            client_pub,
            client_nonce,
        ],
    )
}

fn ack_tag(
    secret: &[u8; 32],
    client_device_id: &str,
    server_device_id: &str,
    client_pub: &[u8; 32],
    server_pub: &[u8; 32],
    client_nonce: &[u8; 16],
    server_nonce: &[u8; 16],
) -> [u8; 32] {
    hmac_tag(
        secret,
        &[
            b"yonder.lan.ack:v1",
            client_device_id.as_bytes(),
            server_device_id.as_bytes(),
            client_pub,
            server_pub,
            client_nonce,
            server_nonce,
        ],
    )
}

struct AeadKeyType;

impl hkdf::KeyType for AeadKeyType {
    fn len(&self) -> usize {
        32
    }
}

fn derive_session_keys(
    shared: &[u8],
    secret: &[u8; 32],
    client_nonce: &[u8; 16],
    server_nonce: &[u8; 16],
    client_device_id: &str,
    server_device_id: &str,
) -> Result<(aead::LessSafeKey, aead::LessSafeKey), &'static str> {
    let mut salt_bytes = Vec::with_capacity(64);
    salt_bytes.extend_from_slice(secret);
    salt_bytes.extend_from_slice(client_nonce);
    salt_bytes.extend_from_slice(server_nonce);
    let prk = hkdf::Salt::new(hkdf::HKDF_SHA256, &salt_bytes).extract(shared);

    let expand_key = |label: &[u8]| -> Result<aead::LessSafeKey, &'static str> {
        let info = [
            label,
            b"\0",
            client_device_id.as_bytes(),
            b"\0",
            server_device_id.as_bytes(),
        ];
        let okm = prk
            .expand(&info, AeadKeyType)
            .map_err(|_| "lan_handshake_failed")?;
        let mut raw = [0u8; 32];
        okm.fill(&mut raw).map_err(|_| "lan_handshake_failed")?;
        let unbound = aead::UnboundKey::new(&aead::CHACHA20_POLY1305, &raw)
            .map_err(|_| "lan_handshake_failed")?;
        Ok(aead::LessSafeKey::new(unbound))
    };

    Ok((
        expand_key(b"yonder.lan.c2s.v1")?,
        expand_key(b"yonder.lan.s2c.v1")?,
    ))
}

fn frame_nonce(seq: u64) -> aead::Nonce {
    let mut bytes = [0u8; 12];
    bytes[4..12].copy_from_slice(&seq.to_be_bytes());
    aead::Nonce::assume_unique_for_key(bytes)
}

fn frame_aad(is_final: bool, seq: u64) -> [u8; 9] {
    let mut aad = [0u8; 9];
    aad[0] = u8::from(is_final);
    aad[1..9].copy_from_slice(&seq.to_be_bytes());
    aad
}

fn write_encrypted_message<W: Write>(
    writer: &mut W,
    key: &aead::LessSafeKey,
    seq: &mut u64,
    plaintext: &[u8],
) -> Result<(), &'static str> {
    let total = plaintext.len();
    let mut offset = 0usize;
    loop {
        let end = (offset + CHUNK_PLAINTEXT_BYTES).min(total);
        let is_final = end == total;
        let current_seq = *seq;
        let mut buf = Vec::with_capacity((end - offset) + aead::CHACHA20_POLY1305.tag_len());
        buf.extend_from_slice(&plaintext[offset..end]);
        key.seal_in_place_append_tag(
            frame_nonce(current_seq),
            aead::Aad::from(frame_aad(is_final, current_seq)),
            &mut buf,
        )
        .map_err(|_| "lan_io_error")?;
        let len = u32::try_from(buf.len()).map_err(|_| "lan_io_error")?;
        writer
            .write_all(&len.to_be_bytes())
            .map_err(|_| "lan_io_error")?;
        writer.write_all(&buf).map_err(|_| "lan_io_error")?;
        *seq = current_seq.checked_add(1).ok_or("lan_io_error")?;
        offset = end;
        if is_final {
            break;
        }
    }
    writer.flush().map_err(|_| "lan_io_error")?;
    Ok(())
}

fn read_encrypted_message<R: Read>(
    reader: &mut R,
    key: &aead::LessSafeKey,
    seq: &mut u64,
    max_plaintext_bytes: usize,
) -> Result<Vec<u8>, &'static str> {
    let tag_len = aead::CHACHA20_POLY1305.tag_len();
    let max_frame_len = CHUNK_PLAINTEXT_BYTES + tag_len;
    let mut out = Vec::new();
    let mut first_frame = true;
    loop {
        let mut len_buf = [0u8; 4];
        match reader.read_exact(&mut len_buf) {
            Ok(()) => {}
            Err(err) if first_frame && err.kind() == ErrorKind::UnexpectedEof => {
                return Err("lan_eof");
            }
            Err(_) => return Err("lan_io_error"),
        }
        first_frame = false;
        let frame_len = u32::from_be_bytes(len_buf) as usize;
        if frame_len < tag_len || frame_len > max_frame_len {
            return Err("lan_io_error");
        }
        let mut frame = vec![0u8; frame_len];
        reader.read_exact(&mut frame).map_err(|_| "lan_io_error")?;

        let current_seq = *seq;
        // Check final=false first, then final=true. Exactly one matches the authenticated chunk flag.
        let mut non_final_attempt = frame.clone();
        let (chunk, is_final) = match key.open_in_place(
            frame_nonce(current_seq),
            aead::Aad::from(frame_aad(false, current_seq)),
            &mut non_final_attempt,
        ) {
            Ok(plain) => (plain.to_vec(), false),
            Err(_) => {
                let plain = key
                    .open_in_place(
                        frame_nonce(current_seq),
                        aead::Aad::from(frame_aad(true, current_seq)),
                        &mut frame,
                    )
                    .map_err(|_| "lan_io_error")?;
                (plain.to_vec(), true)
            }
        };
        if out.len().saturating_add(chunk.len()) > max_plaintext_bytes {
            return Err("too_large");
        }
        out.extend_from_slice(&chunk);
        *seq = current_seq.checked_add(1).ok_or("lan_io_error")?;
        if is_final {
            return Ok(out);
        }
    }
}

fn iso_now() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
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

mod server;
pub(crate) use server::spawn_lan_server;
use server::bind_lan_listener;

#[cfg(target_os = "ios")]
fn connect_bound_ios(local_ip: Ipv4Addr, target: SocketAddrV4, timeout: Duration) -> std::io::Result<TcpStream> {
    use std::os::fd::FromRawFd;
    unsafe {
        let fd = libc::socket(libc::AF_INET, libc::SOCK_STREAM, 0);
        if fd < 0 {
            return Err(std::io::Error::last_os_error());
        }
        let mut local_addr: libc::sockaddr_in = std::mem::zeroed();
        local_addr.sin_len = std::mem::size_of::<libc::sockaddr_in>() as u8;
        local_addr.sin_family = libc::AF_INET as libc::sa_family_t;
        local_addr.sin_port = 0;
        local_addr.sin_addr = libc::in_addr {
            s_addr: u32::from_ne_bytes(local_ip.octets()),
        };
        if libc::bind(
            fd,
            &local_addr as *const libc::sockaddr_in as *const libc::sockaddr,
            std::mem::size_of::<libc::sockaddr_in>() as libc::socklen_t,
        ) != 0
        {
            let err = std::io::Error::last_os_error();
            libc::close(fd);
            return Err(err);
        }
        let flags = libc::fcntl(fd, libc::F_GETFL, 0);
        if flags >= 0 {
            libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK);
        }
        let mut remote_addr: libc::sockaddr_in = std::mem::zeroed();
        remote_addr.sin_len = std::mem::size_of::<libc::sockaddr_in>() as u8;
        remote_addr.sin_family = libc::AF_INET as libc::sa_family_t;
        remote_addr.sin_port = target.port().to_be();
        remote_addr.sin_addr = libc::in_addr {
            s_addr: u32::from_ne_bytes(target.ip().octets()),
        };
        let rc = libc::connect(
            fd,
            &remote_addr as *const libc::sockaddr_in as *const libc::sockaddr,
            std::mem::size_of::<libc::sockaddr_in>() as libc::socklen_t,
        );
        if rc != 0 {
            let err = std::io::Error::last_os_error();
            if err.raw_os_error() != Some(libc::EINPROGRESS) {
                libc::close(fd);
                return Err(err);
            }
            let mut pfd = libc::pollfd {
                fd,
                events: libc::POLLOUT,
                revents: 0,
            };
            let wait_ms = timeout.as_millis().min(i32::MAX as u128) as i32;
            let prc = libc::poll(&mut pfd, 1, wait_ms);
            if prc <= 0 {
                libc::close(fd);
                return Err(std::io::Error::new(ErrorKind::TimedOut, "lan connect timeout"));
            }
            let mut so_err: libc::c_int = 0;
            let mut len = std::mem::size_of::<libc::c_int>() as libc::socklen_t;
            if libc::getsockopt(
                fd,
                libc::SOL_SOCKET,
                libc::SO_ERROR,
                &mut so_err as *mut libc::c_int as *mut libc::c_void,
                &mut len,
            ) != 0
                || so_err != 0
            {
                libc::close(fd);
                return Err(std::io::Error::from_raw_os_error(so_err));
            }
        }
        if flags >= 0 {
            libc::fcntl(fd, libc::F_SETFL, flags & !libc::O_NONBLOCK);
        }
        Ok(TcpStream::from_raw_fd(fd))
    }
}

/// Connect directly to a private IPv4 literal without any HTTP/SOCKS proxy; bind to matching `/24` NIC IP on desktop & iOS.
fn connect_direct_bypass_proxy(
    target: SocketAddrV4,
    local_ips: &[(Ipv4Addr, &'static str)],
) -> std::io::Result<TcpStream> {
    #[cfg(desktop)]
    {
        if let Some((local_ip, _)) = local_ips
            .iter()
            .find(|(ip, _)| same_slash24(*ip, *target.ip()))
        {
            let bound = tauri::async_runtime::block_on(async {
                let socket = tokio::net::TcpSocket::new_v4()?;
                socket.bind(SocketAddr::V4(SocketAddrV4::new(*local_ip, 0)))?;
                let stream =
                    tokio::time::timeout(PROBE_TIMEOUT, socket.connect(SocketAddr::V4(target)))
                        .await
                        .map_err(|_| {
                            std::io::Error::new(ErrorKind::TimedOut, "lan connect timeout")
                        })??;
                stream.into_std()
            });
            if let Ok(stream) = bound {
                let _ = stream.set_nonblocking(false);
                return Ok(stream);
            }
        }
    }
    #[cfg(target_os = "ios")]
    {
        if let Some((local_ip, _)) = local_ips
            .iter()
            .find(|(ip, _)| same_slash24(*ip, *target.ip()))
        {
            if let Ok(stream) = connect_bound_ios(*local_ip, target, PROBE_TIMEOUT) {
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
    let secret = hex_decode_exact::<32>(expected_fingerprint)?;
    let started = Instant::now();
    let mut stream = connect_direct_bypass_proxy(target, local_ips).ok()?;
    let _ = stream.set_read_timeout(Some(PROBE_TIMEOUT));
    let _ = stream.set_write_timeout(Some(PROBE_TIMEOUT));
    let nonce_bytes: [u8; 12] = random_bytes().ok()?;
    let nonce = format!("n_{}", hex_encode(&nonce_bytes));
    let ping = json!({ "type": "yonder.lan.ping", "nonce": nonce });
    stream.write_all(format!("{ping}\n").as_bytes()).ok()?;
    stream.flush().ok()?;

    let reader = BufReader::new(stream);
    let mut line = String::new();
    let read = reader
        .take((MAX_LINE_BYTES + 1) as u64)
        .read_line(&mut line)
        .ok()?;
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
    let got_proof = reply
        .get("proof")
        .and_then(Value::as_str)
        .and_then(hex_decode_exact::<32>)?;
    if !verify_hmac_tag(
        &secret,
        &[
            b"yonder.lan.pong:v1",
            expected_device_id.as_bytes(),
            nonce.as_bytes(),
        ],
        &got_proof,
    ) {
        return None;
    }
    Some(started.elapsed().as_millis() as u64)
}

/// Persistent authenticated encrypted connection over `lan_tls`.
pub struct LanEncryptedClient {
    reader: BufReader<TcpStream>,
    writer: TcpStream,
    c2s_key: aead::LessSafeKey,
    s2c_key: aead::LessSafeKey,
    c2s_seq: u64,
    s2c_seq: u64,
}

impl LanEncryptedClient {
    pub fn connect(
        addr: SocketAddrV4,
        client_device_id: &str,
        server_device_id: &str,
        server_fingerprint: &str,
        local_ips: &[(Ipv4Addr, &'static str)],
        allow_loopback: bool,
    ) -> Result<Self, String> {
        if !is_private_lan_ipv4(*addr.ip()) && !(allow_loopback && addr.ip().is_loopback()) {
            return Err("lan_connect_failed".into());
        }
        let secret = hex_decode_exact::<32>(server_fingerprint)
            .ok_or_else(|| "lan_handshake_failed".to_string())?;
        let mut stream = connect_direct_bypass_proxy(addr, local_ips)
            .map_err(|_| "lan_connect_failed".to_string())?;
        let _ = stream.set_read_timeout(Some(DATA_TIMEOUT));
        let _ = stream.set_write_timeout(Some(DATA_TIMEOUT));
        let _ = stream.set_nodelay(true);

        let rng = SystemRandom::new();
        let client_priv = agreement::EphemeralPrivateKey::generate(&agreement::X25519, &rng)
            .map_err(|_| "lan_handshake_failed".to_string())?;
        let client_pub_raw = client_priv
            .compute_public_key()
            .map_err(|_| "lan_handshake_failed".to_string())?;
        let mut client_pub = [0u8; 32];
        client_pub.copy_from_slice(client_pub_raw.as_ref());
        let client_nonce: [u8; 16] = random_bytes().map_err(str::to_owned)?;
        let client_tag = hello_tag(
            &secret,
            client_device_id,
            server_device_id,
            &client_pub,
            &client_nonce,
        );

        let hello = json!({
            "type": "yonder.lan.hello",
            "version": 1,
            "clientDeviceId": client_device_id,
            "clientPub": hex_encode(&client_pub),
            "clientNonce": hex_encode(&client_nonce),
            "authTag": hex_encode(&client_tag),
        });
        stream.write_all(format!("{hello}\n").as_bytes()).map_err(|_| "lan_io_error".to_string())?;
        stream.flush().map_err(|_| "lan_io_error".to_string())?;

        let cloned = stream
            .try_clone()
            .map_err(|_| "lan_io_error".to_string())?;
        let mut reader = BufReader::new(cloned);
        let mut line = String::new();
        let read = reader
            .by_ref()
            .take((MAX_LINE_BYTES + 1) as u64)
            .read_line(&mut line)
            .map_err(|_| "lan_handshake_failed".to_string())?;
        if read == 0 || read > MAX_LINE_BYTES {
            return Err("lan_handshake_failed".into());
        }
        let ack: Value =
            serde_json::from_str(&line).map_err(|_| "lan_handshake_failed".to_string())?;
        if ack.get("type").and_then(Value::as_str) != Some("yonder.lan.hello_ack")
            || ack.get("version").and_then(Value::as_u64) != Some(1)
            || ack.get("serverDeviceId").and_then(Value::as_str) != Some(server_device_id)
        {
            return Err("lan_handshake_failed".into());
        }
        let server_pub = ack
            .get("serverPub")
            .and_then(Value::as_str)
            .and_then(hex_decode_exact::<32>)
            .ok_or_else(|| "lan_handshake_failed".to_string())?;
        let server_nonce = ack
            .get("serverNonce")
            .and_then(Value::as_str)
            .and_then(hex_decode_exact::<16>)
            .ok_or_else(|| "lan_handshake_failed".to_string())?;
        let server_tag = ack
            .get("authTag")
            .and_then(Value::as_str)
            .and_then(hex_decode_exact::<32>)
            .ok_or_else(|| "lan_handshake_failed".to_string())?;

        if !verify_hmac_tag(
            &secret,
            &[
                b"yonder.lan.ack:v1",
                client_device_id.as_bytes(),
                server_device_id.as_bytes(),
                &client_pub,
                &server_pub,
                &client_nonce,
                &server_nonce,
            ],
            &server_tag,
        ) {
            return Err("lan_handshake_failed".into());
        }

        let peer_pub = agreement::UnparsedPublicKey::new(&agreement::X25519, &server_pub);
        let (c2s_key, s2c_key) = agreement::agree_ephemeral(client_priv, &peer_pub, |shared| {
            derive_session_keys(
                shared,
                &secret,
                &client_nonce,
                &server_nonce,
                client_device_id,
                server_device_id,
            )
        })
        .map_err(|_| "lan_handshake_failed".to_string())?
        .map_err(str::to_owned)?;

        Ok(Self {
            reader,
            writer: stream,
            c2s_key,
            s2c_key,
            c2s_seq: 0,
            s2c_seq: 0,
        })
    }

    pub fn request(&mut self, req: &LanDataRequest) -> Result<Vec<u8>, String> {
        let req_bytes = serde_json::to_vec(req).map_err(|_| "path_invalid".to_string())?;
        if req_bytes.len() > MAX_REQUEST_BYTES {
            return Err("path_invalid".into());
        }
        write_encrypted_message(&mut self.writer, &self.c2s_key, &mut self.c2s_seq, &req_bytes)
            .map_err(str::to_owned)?;

        let resp = read_encrypted_message(
            &mut self.reader,
            &self.s2c_key,
            &mut self.s2c_seq,
            MAX_PREVIEW_RESPONSE_BYTES,
        )
        .map_err(str::to_owned)?;
        let (&status, payload) = resp
            .split_first()
            .ok_or_else(|| "lan_io_error".to_string())?;
        match status {
            RESPONSE_OK => Ok(payload.to_vec()),
            RESPONSE_ERR => {
                let code = std::str::from_utf8(payload).unwrap_or("read_failed");
                Err(code.to_string())
            }
            _ => Err("lan_io_error".into()),
        }
    }

    pub fn stat(
        &mut self,
        owner_id: &str,
        connection_id: &str,
        revision: u64,
        path: &str,
    ) -> Result<LanFileStat, String> {
        let bytes = self.request(&LanDataRequest {
            op: "file_stat".into(),
            owner_id: owner_id.into(),
            connection_id: connection_id.into(),
            revision,
            path: path.into(),
            args: json!({}),
            offset: None,
            length: None,
        })?;
        serde_json::from_slice(&bytes).map_err(|_| "read_failed".to_string())
    }

    pub fn read_range(
        &mut self,
        owner_id: &str,
        connection_id: &str,
        revision: u64,
        path: &str,
        offset: u64,
        length: u64,
    ) -> Result<(u64, u64, Vec<u8>), String> {
        let bytes = self.request(&LanDataRequest {
            op: "file_range".into(),
            owner_id: owner_id.into(),
            connection_id: connection_id.into(),
            revision,
            path: path.into(),
            args: json!({}),
            offset: Some(offset),
            length: Some(length),
        })?;
        if bytes.len() < 16 {
            return Err("read_failed".into());
        }
        let total = u64::from_be_bytes(bytes[0..8].try_into().unwrap());
        let mod_ms = u64::from_be_bytes(bytes[8..16].try_into().unwrap());
        Ok((total, mod_ms, bytes[16..].to_vec()))
    }
}

pub fn fetch_file_preview_over_lan(
    addr: SocketAddrV4,
    client_device_id: &str,
    server_device_id: &str,
    server_fingerprint: &str,
    request: &LanDataRequest,
    local_ips: &[(Ipv4Addr, &'static str)],
    allow_loopback: bool,
) -> Result<Vec<u8>, String> {
    let mut client = LanEncryptedClient::connect(
        addr,
        client_device_id,
        server_device_id,
        server_fingerprint,
        local_ips,
        allow_loopback,
    )?;
    client.request(request)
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
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, LanDirectState>,
    device_id: String,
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
    let expected_device = device_id.clone();
    #[cfg(desktop)]
    let handler: LanHandler = Arc::new(move |req: &LanDataRequest| match req.op.as_str() {
        "file_preview" => crate::local_files::execute_lan_file_preview(
            &app,
            &req.owner_id,
            &expected_device,
            &req.connection_id,
            req.revision,
            &req.path,
            &req.args,
        ),
        "file_stat" => crate::local_files::execute_lan_file_stat(
            &app,
            &req.owner_id,
            &expected_device,
            &req.connection_id,
            req.revision,
            &req.path,
        ),
        "file_range" => crate::local_files::execute_lan_file_range(
            &app,
            &req.owner_id,
            &expected_device,
            &req.connection_id,
            req.revision,
            &req.path,
            req.offset.unwrap_or(0),
            req.length.unwrap_or(512 * 1024),
        ),
        _ => Err("unsupported_operation"),
    });
    #[cfg(not(desktop))]
    let handler: LanHandler = {
        let _ = (&app, &expected_device);
        Arc::new(|_req: &LanDataRequest| Err("unsupported_platform"))
    };
    spawn_lan_server(
        listener,
        device_id.clone(),
        fingerprint.clone(),
        stop.clone(),
        false,
        handler,
    );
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
        .and_then(|slot| {
            slot.as_ref()
                .and_then(|a| a.discovered_ips.lock().ok().map(|s| s.clone()))
        })
        .unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || {
        let local_ips = local_lan_ipv4s();
        let mut results = Vec::new();
        for candidate in candidates.into_iter().take(16) {
            let mut endpoints = candidate.endpoints;
            endpoints.sort_by_key(|ep| usize::from(!discovered_hint.contains(&ep.ip)));
            let mut best: Option<(u64, LanEndpoint)> = None;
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
                    best = Some((rtt, endpoint));
                    break;
                }
            }
            let (rtt_ms, matched_endpoint) = match best {
                Some((rtt, ep)) => (Some(rtt), Some(ep)),
                None => (None, None),
            };
            results.push(ProbedLanPeer {
                peer_device_id: candidate.device_id,
                reachable: rtt_ms.is_some(),
                rtt_ms,
                transport: "lan_tls".into(),
                proxy_bypassed: true,
                verified_at: iso_now(),
                endpoint: matched_endpoint,
            });
        }
        results
    })
    .await
    .map_err(|_| "probe_failed".to_string())
}

#[tauri::command]
pub async fn lan_direct_fetch_file_preview(
    window: WebviewWindow,
    state: State<'_, LanDirectState>,
    target: LanPreviewTarget,
    request: LanDataRequest,
) -> Result<Response, String> {
    require_main(&window)?;
    let ip: Ipv4Addr = target
        .ip
        .parse()
        .map_err(|_| "lan_connect_failed".to_string())?;
    if !is_private_lan_ipv4(ip) || target.port == 0 {
        return Err("lan_connect_failed".into());
    }
    if hex_decode_exact::<32>(&target.tls_fingerprint).is_none() {
        return Err("lan_handshake_failed".into());
    }
    if target.device_id.trim().is_empty() || target.device_id.len() > 128 {
        return Err("lan_handshake_failed".into());
    }
    let client_device_id = lan_client_device_id(&state)?;

    let bytes = tauri::async_runtime::spawn_blocking(move || {
        let local_ips = local_lan_ipv4s();
        fetch_file_preview_over_lan(
            SocketAddrV4::new(ip, target.port),
            &client_device_id,
            &target.device_id,
            &target.tls_fingerprint,
            &request,
            &local_ips,
            false,
        )
    })
    .await
    .map_err(|_| "lan_io_error".to_string())??;

    Ok(Response::new(bytes))
}

pub fn on_window_event(window: &Window, event: &WindowEvent) {
    if window.label() == "main" && matches!(event, WindowEvent::Destroyed) {
        if let Ok(mut active) = window.state::<LanDirectState>().active.lock() {
            drop(active.take());
        }
    }
}

#[cfg(test)]
mod tests;
