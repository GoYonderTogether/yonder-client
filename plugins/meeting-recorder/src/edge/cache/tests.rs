use super::*;
use std::io::BufRead;
use std::{net::TcpListener, path::PathBuf, thread};

struct Temp(PathBuf);
impl Temp {
    fn new(name: &str) -> Self {
        let p = std::env::temp_dir().join(format!("device-model-{}-{name}", std::process::id()));
        fs::create_dir(&p).unwrap();
        Self(p)
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

const SMALL: Model = Model {
    name: "unit",
    bytes: 3,
    digest: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    files: &[(
        "nested/weights",
        3,
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    )],
};

fn respond(body: &'static str, range: bool) -> (String, thread::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let t = thread::spawn(move || {
        let (mut socket, _) = listener.accept().unwrap();
        let req = io::BufReader::new(&socket)
            .lines()
            .map_while(Result::ok)
            .take_while(|l| !l.is_empty())
            .collect::<Vec<_>>()
            .join("\n")
            .to_ascii_lowercase();
        assert_eq!(req.contains("range: bytes=1-"), range);
        write!(socket, "HTTP/1.1 {body}").unwrap();
    });
    (format!("http://{address}/test"), t)
}

#[test]
fn resumes_only_matching_ranges_and_rejects_bad_checksum() {
    let temp = Temp::new("resume");
    let path = temp.0.join("partial");
    let _ = rustls::crypto::ring::default_provider().install_default();
    let c = Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(3))
        .build()
        .unwrap();
    fs::write(&path, b"a").unwrap();
    let (url, thread) = respond(
        "206 Partial Content\r\nContent-Range: bytes 0-1/3\r\nContent-Length: 2\r\n\r\nbc",
        true,
    );
    assert!(SMALL.download(&c, &url, &path, &|| true).is_err());
    thread.join().unwrap();
    assert_eq!(fs::read(&path).unwrap(), b"a");
    let (url, thread) = respond(
        "206 Partial Content\r\nContent-Range: bytes 1-2/3\r\nContent-Length: 2\r\n\r\nbc",
        true,
    );
    SMALL.download(&c, &url, &path, &|| true).unwrap();
    thread.join().unwrap();
    assert_eq!(fs::read(&path).unwrap(), b"abc");
    fs::write(&path, b"a").unwrap();
    let (url, thread) = respond("200 OK\r\nContent-Length: 3\r\n\r\nbad", true);
    assert!(SMALL.download(&c, &url, &path, &|| true).is_err());
    thread.join().unwrap();
    assert!(!path.exists());
}

#[test]
fn extracts_only_named_files_and_detects_corrupt_cache() {
    let temp = Temp::new("unpack");
    let path = temp.0.join("model.tar.bz2");
    let encoder =
        bzip2::write::BzEncoder::new(File::create(&path).unwrap(), bzip2::Compression::default());
    let mut tar = tar::Builder::new(encoder);
    for name in ["unit/nested/weights", "unit/script.py", "unknown/weights"] {
        let mut header = tar::Header::new_gnu();
        header.set_size(3);
        header.set_mode(0o755);
        header.set_cksum();
        tar.append_data(&mut header, name, &b"abc"[..]).unwrap();
    }
    tar.into_inner().unwrap().finish().unwrap();
    let dir = temp.0.join("weights");
    fs::create_dir(&dir).unwrap();
    SMALL.extract(&path, &dir, &|| true).unwrap();
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
    assert_eq!(fs::read(dir.join("nested/weights")).unwrap(), b"abc");
    fs::write(dir.join("nested/weights"), b"bad").unwrap();
    assert!(SMALL.verify_install(&dir).is_err());
}

#[test]
fn pinned_archives_roundtrip_when_available() {
    let Some(dir) = std::env::var_os("YONDER_ASR_TEST_ARCHIVES") else {
        return;
    };
    let temp = Temp::new("catalog");
    for model in [super::super::catalog::STREAM, super::super::catalog::BATCH] {
        let path = Path::new(&dir).join(format!("{}.tar.bz2", model.name));
        verify(&path, model.bytes, model.digest).unwrap();
        let target = temp.0.join(model.name);
        fs::create_dir(&target).unwrap();
        model.extract(&path, &target, &|| true).unwrap();
        model.verify_install(&target).unwrap();
    }
}
