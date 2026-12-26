use super::*;
use sha2::{Digest, Sha256};

#[test]
fn private_ipv4_and_virtual_interface_filters_work() {
    assert!(is_private_lan_ipv4(Ipv4Addr::new(10, 0, 0, 5)));
    assert!(is_private_lan_ipv4(Ipv4Addr::new(172, 16, 1, 1)));
    assert!(is_private_lan_ipv4(Ipv4Addr::new(192, 168, 50, 9)));
    assert!(!is_private_lan_ipv4(Ipv4Addr::new(127, 0, 0, 1)));
    assert!(!is_private_lan_ipv4(Ipv4Addr::new(1, 1, 1, 1)));
    assert!(is_virtual_interface("utun4"));
    assert!(is_virtual_interface("docker0"));
    assert!(is_virtual_interface("pdp_ip0"));
    assert!(is_virtual_interface("ipsec0"));
    assert!(!is_virtual_interface("en0"));
}

#[test]
fn direct_probe_verifies_hmac_without_leaking_fingerprint() {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    let port = listener.local_addr().unwrap().port();
    let fp = generate_fingerprint();
    let stop = Arc::new(AtomicBool::new(false));
    let handler: LanHandler = Arc::new(|_| Err("not_found"));
    spawn_lan_server(
        listener,
        "dev_peer_1".into(),
        fp.clone(),
        stop.clone(),
        true,
        handler,
    );

    let target = SocketAddrV4::new(Ipv4Addr::LOCALHOST, port);

    let mut raw_stream = TcpStream::connect(target).unwrap();
    writeln!(
        raw_stream,
        "{}",
        json!({ "type": "yonder.lan.ping", "nonce": "n_check123" })
    )
    .unwrap();
    raw_stream.flush().unwrap();
    let mut raw_reply = String::new();
    BufReader::new(raw_stream).read_line(&mut raw_reply).unwrap();
    assert!(!raw_reply.contains(&fp), "raw fingerprint leaked in pong");
    assert!(raw_reply.contains("\"proof\""));

    let rtt = probe_endpoint(target, "dev_peer_1", &fp, &[], true);
    assert!(rtt.is_some());

    let wrong_fp = "0".repeat(64);
    assert!(probe_endpoint(target, "dev_peer_1", &wrong_fp, &[], true).is_none());
    assert!(probe_endpoint(target, "dev_other", &fp, &[], true).is_none());

    stop.store(true, Ordering::SeqCst);
}

#[test]
fn encrypted_file_preview_roundtrip_and_security() {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    let port = listener.local_addr().unwrap().port();
    let fp = generate_fingerprint();
    let stop = Arc::new(AtomicBool::new(false));

    let payload_len = 5 * 1024 * 1024;
    let mut payload = vec![0u8; payload_len];
    for (i, byte) in payload.iter_mut().enumerate() {
        *byte = ((i * 31 + 17) & 0xff) as u8;
    }
    let digest_hex = hex_encode(&Sha256::digest(&payload));
    let meta = json!({
        "kind": "file",
        "name": "sample-5mb.bin",
        "mimeType": "application/octet-stream",
        "sha256": digest_hex,
    })
    .to_string()
    .into_bytes();
    let mut expected_packet = Vec::with_capacity(4 + meta.len() + payload.len());
    expected_packet.extend_from_slice(&(meta.len() as u32).to_be_bytes());
    expected_packet.extend_from_slice(&meta);
    expected_packet.extend_from_slice(&payload);
    let expected_arc = Arc::new(expected_packet);
    let payload_arc = Arc::new(payload);

    let server_expected = expected_arc.clone();
    let server_payload = payload_arc.clone();
    let handler: LanHandler = Arc::new(move |req| match req.op.as_str() {
        "file_stat" => Ok(json!({
            "kind": "file",
            "name": "sample-5mb.bin",
            "mimeType": "application/octet-stream",
            "size": server_payload.len(),
            "modifiedMs": 1_700_000_000_000u64,
        })
        .to_string()
        .into_bytes()),
        "file_range" => {
            let off = req.offset.unwrap_or(0) as usize;
            let len = req.length.unwrap_or(0) as usize;
            let end = (off + len).min(server_payload.len());
            let slice = if off < server_payload.len() {
                &server_payload[off..end]
            } else {
                &[]
            };
            let mut out = Vec::with_capacity(16 + slice.len());
            out.extend_from_slice(&(server_payload.len() as u64).to_be_bytes());
            out.extend_from_slice(&1_700_000_000_000u64.to_be_bytes());
            out.extend_from_slice(slice);
            Ok(out)
        }
        _ => match req.path.as_str() {
            "sample-5mb.bin" => Ok((*server_expected).clone()),
            "denied.txt" => Err("permission_denied"),
            "conflict.txt" => Err("conflict"),
            _ => Err("not_found"),
        },
    });

    spawn_lan_server(
        listener,
        "dev_mac".into(),
        fp.clone(),
        stop.clone(),
        true,
        handler,
    );

    let addr = SocketAddrV4::new(Ipv4Addr::LOCALHOST, port);
    let mk_req = |path: &str| LanDataRequest {
        op: "file_preview".into(),
        owner_id: "usr_1".into(),
        connection_id: "con_1".into(),
        revision: 1,
        path: path.into(),
        args: json!({}),
        offset: None,
        length: None,
    };

    // 1. Persistent multi-request session (stat + multiple range reads over ONE handshake).
    let mut client =
        LanEncryptedClient::connect(addr, "dev_ios", "dev_mac", &fp, &[], true).unwrap();
    let st = client.stat("usr_1", "con_1", 1, "sample-5mb.bin").unwrap();
    assert_eq!(st.size, payload_arc.len() as u64);
    assert_eq!(st.kind, "file");
    let (t1, _, r1) = client
        .read_range("usr_1", "con_1", 1, "sample-5mb.bin", 0, 1024)
        .unwrap();
    let (t2, _, r2) = client
        .read_range("usr_1", "con_1", 1, "sample-5mb.bin", 1_048_576, 2048)
        .unwrap();
    assert_eq!(t1, payload_arc.len() as u64);
    assert_eq!(t2, payload_arc.len() as u64);
    assert_eq!(&r1[..], &payload_arc[0..1024]);
    assert_eq!(&r2[..], &payload_arc[1_048_576..1_048_576 + 2048]);
    drop(client);

    // 2. 5 MiB encrypted roundtrip + throughput measurement.
    let started = Instant::now();
    let got = fetch_file_preview_over_lan(
        addr,
        "dev_ios",
        "dev_mac",
        &fp,
        &mk_req("sample-5mb.bin"),
        &[],
        true,
    )
    .expect("encrypted 5 MiB fetch failed");
    let elapsed = started.elapsed();
    assert_eq!(got.len(), expected_arc.len());
    assert_eq!(got, *expected_arc);
    let secs = elapsed.as_secs_f64().max(1e-6);
    let mib_s = (got.len() as f64 / (1024.0 * 1024.0)) / secs;
    println!(
        "[lan_tls benchmark] 5 MiB encrypted roundtrip: {:.2} ms ({:.1} MiB/s)",
        secs * 1000.0,
        mib_s
    );

    // 3. Wrong fingerprint is rejected at handshake.
    let wrong_fp = "f".repeat(64);
    assert_eq!(
        fetch_file_preview_over_lan(
            addr,
            "dev_ios",
            "dev_mac",
            &wrong_fp,
            &mk_req("sample-5mb.bin"),
            &[],
            true,
        )
        .unwrap_err(),
        "lan_handshake_failed"
    );

    // 4. Domain error code propagation.
    assert_eq!(
        fetch_file_preview_over_lan(addr, "dev_ios", "dev_mac", &fp, &mk_req("denied.txt"), &[], true)
            .unwrap_err(),
        "permission_denied"
    );
    assert_eq!(
        fetch_file_preview_over_lan(addr, "dev_ios", "dev_mac", &fp, &mk_req("conflict.txt"), &[], true)
            .unwrap_err(),
        "conflict"
    );
    assert_eq!(
        fetch_file_preview_over_lan(addr, "dev_ios", "dev_mac", &fp, &mk_req("missing.txt"), &[], true)
            .unwrap_err(),
        "not_found"
    );

    // 5. Tampered AEAD frame is rejected.
    let unbound = aead::UnboundKey::new(&aead::CHACHA20_POLY1305, &[7u8; 32]).unwrap();
    let key = aead::LessSafeKey::new(unbound);
    let mut wire = Vec::new();
    let mut wseq = 0u64;
    write_encrypted_message(&mut wire, &key, &mut wseq, b"hello encrypted world").unwrap();
    wire[6] ^= 0x01;
    let mut cursor = std::io::Cursor::new(wire);
    let mut rseq = 0u64;
    assert_eq!(
        read_encrypted_message(&mut cursor, &key, &mut rseq, 1024).unwrap_err(),
        "lan_io_error"
    );

    // 6. Truncated stream (missing final chunk) is rejected.
    let mut wire2 = Vec::new();
    let mut wseq2 = 0u64;
    write_encrypted_message(
        &mut wire2,
        &key,
        &mut wseq2,
        &vec![42u8; CHUNK_PLAINTEXT_BYTES + 10],
    )
    .unwrap();
    let first_len = u32::from_be_bytes(wire2[0..4].try_into().unwrap()) as usize;
    let truncated = wire2[..4 + first_len].to_vec();
    let mut cursor2 = std::io::Cursor::new(truncated);
    let mut rseq2 = 0u64;
    assert_eq!(
        read_encrypted_message(&mut cursor2, &key, &mut rseq2, CHUNK_PLAINTEXT_BYTES * 2)
            .unwrap_err(),
        "lan_io_error"
    );

    stop.store(true, Ordering::SeqCst);
}
