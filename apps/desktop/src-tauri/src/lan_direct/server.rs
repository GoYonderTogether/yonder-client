use super::*;

pub(super) fn bind_lan_listener() -> Result<(TcpListener, u16), String> {
    if let Ok(listener) = TcpListener::bind((Ipv4Addr::UNSPECIFIED, LAN_PREFERRED_PORT)) {
        return Ok((listener, LAN_PREFERRED_PORT));
    }
    let listener = TcpListener::bind((Ipv4Addr::UNSPECIFIED, 0))
        .map_err(|_| "lan_bind_failed".to_string())?;
    let port = listener
        .local_addr()
        .map_err(|_| "lan_bind_failed".to_string())?
        .port();
    Ok((listener, port))
}

fn handle_hello_session(
    reader: &mut BufReader<TcpStream>,
    writer: &mut TcpStream,
    msg: &Value,
    server_device_id: &str,
    secret: &[u8; 32],
    handler: &LanHandler,
) -> Result<(), &'static str> {
    let _ = reader.get_ref().set_read_timeout(Some(DATA_TIMEOUT));
    let _ = writer.set_write_timeout(Some(DATA_TIMEOUT));
    if msg.get("version").and_then(Value::as_u64) != Some(1) {
        return Err("lan_handshake_failed");
    }
    let client_device_id = msg
        .get("clientDeviceId")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty() && s.len() <= 128)
        .ok_or("lan_handshake_failed")?;
    let client_pub = msg
        .get("clientPub")
        .and_then(Value::as_str)
        .and_then(hex_decode_exact::<32>)
        .ok_or("lan_handshake_failed")?;
    let client_nonce = msg
        .get("clientNonce")
        .and_then(Value::as_str)
        .and_then(hex_decode_exact::<16>)
        .ok_or("lan_handshake_failed")?;
    let client_tag = msg
        .get("authTag")
        .and_then(Value::as_str)
        .and_then(hex_decode_exact::<32>)
        .ok_or("lan_handshake_failed")?;

    if !verify_hmac_tag(
        secret,
        &[
            b"yonder.lan.hello:v1",
            client_device_id.as_bytes(),
            server_device_id.as_bytes(),
            &client_pub,
            &client_nonce,
        ],
        &client_tag,
    ) {
        return Err("lan_handshake_failed");
    }

    let rng = SystemRandom::new();
    let server_priv = agreement::EphemeralPrivateKey::generate(&agreement::X25519, &rng)
        .map_err(|_| "lan_handshake_failed")?;
    let server_pub_raw = server_priv
        .compute_public_key()
        .map_err(|_| "lan_handshake_failed")?;
    let mut server_pub = [0u8; 32];
    server_pub.copy_from_slice(server_pub_raw.as_ref());
    let server_nonce: [u8; 16] = random_bytes()?;

    let peer_pub = agreement::UnparsedPublicKey::new(&agreement::X25519, &client_pub);
    let (c2s_key, s2c_key) = agreement::agree_ephemeral(server_priv, &peer_pub, |shared| {
        derive_session_keys(
            shared,
            secret,
            &client_nonce,
            &server_nonce,
            client_device_id,
            server_device_id,
        )
    })
    .map_err(|_| "lan_handshake_failed")??;

    let server_tag = ack_tag(
        secret,
        client_device_id,
        server_device_id,
        &client_pub,
        &server_pub,
        &client_nonce,
        &server_nonce,
    );
    let ack = json!({
        "type": "yonder.lan.hello_ack",
        "version": 1,
        "serverDeviceId": server_device_id,
        "serverPub": hex_encode(&server_pub),
        "serverNonce": hex_encode(&server_nonce),
        "authTag": hex_encode(&server_tag),
    });
    writer.write_all(format!("{ack}\n").as_bytes()).map_err(|_| "lan_io_error")?;
    writer.flush().map_err(|_| "lan_io_error")?;

    let mut c2s_seq: u64 = 0;
    let mut s2c_seq: u64 = 0;

    // Persistent multi-request loop over the authenticated encrypted channel.
    loop {
        let req_bytes = match read_encrypted_message(reader, &c2s_key, &mut c2s_seq, MAX_REQUEST_BYTES) {
            Ok(bytes) => bytes,
            Err("lan_eof") => return Ok(()),
            Err(err) => return Err(err),
        };
        let req: LanDataRequest = match serde_json::from_slice(&req_bytes) {
            Ok(req) => req,
            Err(_) => {
                let mut err = Vec::with_capacity(1 + 12);
                err.push(RESPONSE_ERR);
                err.extend_from_slice(b"path_invalid");
                write_encrypted_message(writer, &s2c_key, &mut s2c_seq, &err)?;
                continue;
            }
        };
        let response_plain = match handler(&req) {
            Ok(packet) => {
                if packet.len() + 1 > MAX_PREVIEW_RESPONSE_BYTES {
                    let mut err = Vec::with_capacity(1 + 9);
                    err.push(RESPONSE_ERR);
                    err.extend_from_slice(b"too_large");
                    err
                } else {
                    let mut ok = Vec::with_capacity(1 + packet.len());
                    ok.push(RESPONSE_OK);
                    ok.extend_from_slice(&packet);
                    ok
                }
            }
            Err(code) => {
                let mut err = Vec::with_capacity(1 + code.len());
                err.push(RESPONSE_ERR);
                err.extend_from_slice(code.as_bytes());
                err
            }
        };
        write_encrypted_message(writer, &s2c_key, &mut s2c_seq, &response_plain)?;
    }
}

fn handle_lan_stream(
    mut stream: TcpStream,
    peer_ip: IpAddr,
    device_id: &str,
    secret: &[u8; 32],
    allow_loopback: bool,
    handler: &LanHandler,
) {
    let allowed_ip = match peer_ip {
        IpAddr::V4(v4) => is_private_lan_ipv4(v4) || (allow_loopback && v4.is_loopback()),
        IpAddr::V6(_) => false,
    };
    if !allowed_ip {
        return;
    }
    let _ = stream.set_read_timeout(Some(PROBE_TIMEOUT));
    let _ = stream.set_write_timeout(Some(PROBE_TIMEOUT));
    // A short final frame must not wait for a delayed ACK from the reader.
    let _ = stream.set_nodelay(true);
    let Ok(cloned) = stream.try_clone() else {
        return;
    };
    let mut reader = BufReader::new(cloned);
    let mut line = String::new();
    let Ok(read) = reader
        .by_ref()
        .take((MAX_LINE_BYTES + 1) as u64)
        .read_line(&mut line)
    else {
        return;
    };
    if read == 0 || read > MAX_LINE_BYTES {
        return;
    }
    let Ok(msg) = serde_json::from_str::<Value>(&line) else {
        return;
    };
    match msg.get("type").and_then(Value::as_str) {
        Some("yonder.lan.ping") => {
            let nonce = msg.get("nonce").and_then(Value::as_str).unwrap_or("");
            if nonce.is_empty() || nonce.len() > 128 {
                return;
            }
            let proof = pong_proof(secret, device_id, nonce);
            let reply = json!({
                "type": "yonder.lan.pong",
                "nonce": nonce,
                "deviceId": device_id,
                "proof": hex_encode(&proof),
            });
            let _ = stream.write_all(format!("{reply}\n").as_bytes());
            let _ = stream.flush();
        }
        Some("yonder.lan.hello") => {
            let _ = handle_hello_session(&mut reader, &mut stream, &msg, device_id, secret, handler);
        }
        _ => {}
    }
}

pub(crate) fn spawn_lan_server(
    listener: TcpListener,
    device_id: String,
    fingerprint: String,
    stop: Arc<AtomicBool>,
    allow_loopback: bool,
    handler: LanHandler,
) {
    let Some(secret) = hex_decode_exact::<32>(&fingerprint) else {
        return;
    };
    let _ = listener.set_nonblocking(true);
    let inflight = Arc::new(AtomicUsize::new(0));
    thread::spawn(move || {
        while !stop.load(Ordering::SeqCst) {
            match listener.accept() {
                Ok((stream, addr)) => {
                    if inflight.fetch_add(1, Ordering::SeqCst) >= MAX_CONCURRENT_CONNS {
                        inflight.fetch_sub(1, Ordering::SeqCst);
                        drop(stream);
                        continue;
                    }
                    let _ = stream.set_nonblocking(false);
                    let device_id = device_id.clone();
                    let inflight = inflight.clone();
                    let handler = handler.clone();
                    thread::spawn(move || {
                        handle_lan_stream(
                            stream,
                            addr.ip(),
                            &device_id,
                            &secret,
                            allow_loopback,
                            &handler,
                        );
                        inflight.fetch_sub(1, Ordering::SeqCst);
                    });
                }
                Err(err) if err.kind() == ErrorKind::WouldBlock => {
                    // Wake immediately on arrival, while keeping shutdown bounded.
                    #[cfg(unix)]
                    {
                        use std::os::fd::AsRawFd;
                        let mut fd = libc::pollfd {
                            fd: listener.as_raw_fd(),
                            events: libc::POLLIN,
                            revents: 0,
                        };
                        // SAFETY: the listener and its single pollfd live through the call.
                        if unsafe { libc::poll(&mut fd, 1, 40) } < 0
                            && std::io::Error::last_os_error().kind() != ErrorKind::Interrupted
                        {
                            break;
                        }
                    }
                    #[cfg(not(unix))]
                    thread::sleep(Duration::from_millis(40));
                }
                Err(_) => break,
            }
        }
    });
}
