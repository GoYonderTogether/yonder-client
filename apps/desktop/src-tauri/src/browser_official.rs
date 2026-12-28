// The store extension owns its update cycle. Only switch the two verified binaries
// inside our signed bundle. Never start, repair, stop or update a third-party daemon.
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::time::{Duration, Instant};

pub(super) const PORT: u16 = 52800;
pub(super) const CLIENTS: [(&str, &str); 2] = [("bsk", "0.7.1"), ("bsk-previous", "0.7.0")];

fn command(bin: &Path, home: &Path) -> Command {
    let mut cmd = Command::new(bin);
    for (key, _) in std::env::vars_os() {
        if key
            .to_string_lossy()
            .to_ascii_uppercase()
            .starts_with("BSK_")
        {
            cmd.env_remove(key);
        }
    }
    cmd.env("BSK_HOME", home)
        .env("BSK_AUTO_START", "0")
        .env("BSK_BROWSER_WAIT_MS", "0")
        .env("BSK_AUTO_UPDATE", "off")
        // "off" still checks for newer releases. Updates are part of the verified app bundle.
        .env("BSK_UPDATE_MANIFEST_URL", "http://127.0.0.1:1/disabled")
        .stdin(Stdio::null())
        .stderr(Stdio::null());
    cmd
}
fn status(bin: &Path, home: &Path) -> Option<Value> {
    use std::io::Read;
    let mut child = Owned(
        command(bin, home)
            .args(["status", "--json"])
            .stdout(Stdio::piped())
            .spawn()
            .ok()?,
    );
    let stdout = child.0.stdout.take()?;
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        if stdout.take(1024 * 1024).read_to_end(&mut bytes).is_ok() {
            let _ = tx.send(bytes);
        }
    });
    let deadline = Instant::now() + Duration::from_secs(2);
    let bytes = rx
        .recv_timeout(deadline.saturating_duration_since(Instant::now()))
        .ok()?;
    while Instant::now() < deadline {
        if let Some(exit) = child.0.try_wait().ok()? {
            return exit
                .success()
                .then(|| serde_json::from_slice(&bytes).ok())
                .flatten();
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    None
}

fn client_for(resources: &Path, info: &Value) -> Option<PathBuf> {
    if info["protocol_version"] != "2.1" {
        return None;
    }
    if info["last_protocol_mismatch"].is_object() && info["browsers"].as_array()?.is_empty() {
        return None;
    }
    let version = info["daemon_version"].as_str()?;
    CLIENTS
        .iter()
        .find(|(name, v)| *v == version && resources.join(name).is_file())
        .or_else(|| {
            CLIENTS
                .iter()
                .find(|(name, _)| resources.join(name).is_file())
        })
        .map(|(name, _)| resources.join(name))
}

pub(super) struct Owned(pub(super) Child);
impl Drop for Owned {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

pub(super) struct Connection {
    pub(super) client: PathBuf,
    pub(super) home: PathBuf,
    pub(super) owned: Option<Owned>,
}

// A crashed companion can leave both files on disk. Only a confirmed absent
// process allows private startup. Never unlink shared files or stop their owner.
pub(super) fn shared_stopped(home: &Path) -> bool {
    let Ok(file) = std::fs::File::open(home.join("daemon.json")) else {
        return false;
    };
    use std::io::Read;
    let Ok(state) = serde_json::from_reader::<_, Value>(file.take(4096)) else {
        return false;
    };
    let Some(pid) = state["pid"]
        .as_u64()
        .and_then(|id| i32::try_from(id).ok())
        .filter(|id| *id > 0)
    else {
        return false;
    };
    // Signal zero checks liveness without sending a signal.
    unsafe {
        libc::kill(pid, 0) != 0
            && std::io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH)
    }
}

pub(super) fn connect(
    resources: &Path,
    shared: &Path,
    private: &Path,
    port: u16,
    stop: &Receiver<()>,
) -> Option<Connection> {
    use std::os::unix::fs::DirBuilderExt;
    use std::sync::mpsc::TryRecvError;
    let available = || matches!(stop.try_recv(), Err(TryRecvError::Empty));
    // A crash can leave our own valid service listening. Reconnect as a
    // borrower: a previous process's PID never gives us permission to kill it.
    for home in [private, shared] {
        if !(home.join("run/daemon.sock").try_exists().ok()?
            || home.join("daemon.json").try_exists().ok()?)
            || shared_stopped(home)
        {
            continue;
        }
        // An unresponsive, inaccessible or incompatible service must never be displaced.
        for (name, _) in CLIENTS {
            if !available() {
                return None;
            }
            if let Some(info) = status(&resources.join(name), home) {
                if home == private
                    && (info["ws_port"] != port || !home.join("run/daemon.sock").exists())
                {
                    continue;
                }
                let Some(client) = client_for(resources, &info) else {
                    continue;
                };
                return Some(Connection {
                    client,
                    home: home.to_owned(),
                    owned: None,
                });
            }
        }
        return None;
    }
    std::fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(private)
        .ok()?;
    for (name, version) in CLIENTS {
        let client = resources.join(name);
        if !client.is_file() {
            continue;
        }
        if !available() || std::net::TcpListener::bind(("127.0.0.1", port)).is_err() {
            return None;
        }
        let mut start = command(&client, private);
        if version == "0.7.1" {
            start.env("BSK_DAEMON_IDLE", "never");
        }
        let Ok(child) = start
            .args([
                "daemon",
                "start",
                "--foreground",
                "--port",
                &port.to_string(),
            ])
            .stdout(Stdio::null())
            .spawn()
        else {
            continue;
        };
        let mut owned = Owned(child);
        let deadline = Instant::now() + Duration::from_secs(3);
        while Instant::now() < deadline {
            if !matches!(
                stop.recv_timeout(Duration::from_millis(75)),
                Err(mpsc::RecvTimeoutError::Timeout)
            ) {
                return None;
            }
            if owned.0.try_wait().ok()?.is_some() {
                break;
            }
            if !private.join("run/daemon.sock").exists() {
                continue;
            }
            let Some(info) = status(&client, private) else {
                continue;
            };
            if info["pid"] != owned.0.id() || info["ws_port"] != port {
                return None;
            }
            if info["daemon_version"] == version && info["protocol_version"] == "2.1" {
                return Some(Connection {
                    client,
                    home: private.to_owned(),
                    owned: Some(owned),
                });
            }
            // No downgrade on an authentication error or a protocol mismatch.
            return None;
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs;
    fn port() -> u16 {
        std::net::TcpListener::bind(("127.0.0.1", 0))
            .unwrap()
            .local_addr()
            .unwrap()
            .port()
    }
    #[test]
    fn no_protocol_guess() {
        assert!(client_for(
            Path::new("/tmp"),
            &json!({"protocol_version":"3.0","daemon_version":"0.7.1"})
        )
        .is_none());
    }
    #[test]
    #[ignore = "requires both verified Mac companions"]
    fn fallback_upgrade_and_borrow() {
        let dir = tempfile::tempdir_in("/tmp").unwrap();
        let root = dir.path();
        let current = PathBuf::from(std::env::var_os("YONDER_TEST_BSK").unwrap());
        let old = current.with_file_name("bsk-previous");
        let shared = root.join("shared");
        let private = root.join("owned");
        let (_tx, rx) = mpsc::channel();
        for (bin, source) in [("bsk-previous", old), ("bsk", current)] {
            fs::copy(source, root.join(bin)).unwrap();
        }
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(root.join("bsk"), fs::Permissions::from_mode(0o600)).unwrap();
        let private_port = port();
        let a = connect(root, &shared, &private, private_port, &rx).unwrap();
        assert_eq!(a.client, root.join("bsk-previous"));
        assert_eq!(
            status(&a.client, &private).unwrap()["daemon_version"],
            "0.7.0"
        );
        fs::set_permissions(root.join("bsk"), fs::Permissions::from_mode(0o700)).unwrap();
        let again = connect(root, &shared, &private, private_port, &rx).unwrap();
        assert!(again.owned.is_none());
        assert_eq!(again.client, a.client);
        assert_eq!(again.home, private);
        drop(again);
        let b = connect(root, &private, &shared, port(), &rx).unwrap();
        assert!(b.owned.is_none());
        assert_eq!(b.client, a.client);
        drop(b);
        assert_eq!(
            status(&a.client, &private).unwrap()["pid"],
            a.owned.as_ref().unwrap().0.id()
        );
        drop(a);
        let c = connect(root, &shared, &private, port(), &rx).unwrap();
        assert_eq!(c.client, root.join("bsk"));
        assert_eq!(
            status(&c.client, &private).unwrap()["daemon_version"],
            "0.7.1"
        );
        drop(c);
        assert!(!shared.exists());
        // An interrupted exit leaves metadata and a dead socket. Do not modify
        // either. Use the current signed companion in our private directory.
        fs::create_dir_all(shared.join("run")).unwrap();
        let socket = shared.join("run/daemon.sock");
        drop(std::os::unix::net::UnixListener::bind(&socket).unwrap());
        let metadata = shared.join("daemon.json");
        let stale = fs::read(private.join("daemon.json")).unwrap();
        fs::write(&metadata, &stale).unwrap();
        let occupied = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        assert!(connect(
            root,
            &shared,
            &private,
            occupied.local_addr().unwrap().port(),
            &rx
        )
        .is_none());
        let recovered = connect(root, &shared, &private, port(), &rx).unwrap();
        assert!(recovered.owned.is_some());
        assert_eq!(fs::read(&metadata).unwrap(), stale);
        assert!(socket.exists());
        drop(recovered);
        fs::write(&metadata, json!({"pid":std::process::id()}).to_string()).unwrap();
        assert!(!shared_stopped(&shared));
        fs::write(&metadata, b"broken").unwrap();
        assert!(!shared_stopped(&shared));
    }
    #[test]
    #[ignore = "read-only check of an existing Chrome connection"]
    fn existing_chrome() {
        let dir = tempfile::tempdir_in("/tmp").unwrap();
        let bin = PathBuf::from(std::env::var_os("YONDER_TEST_BSK").unwrap());
        let shared = PathBuf::from(std::env::var_os("HOME").unwrap()).join(".bsk");
        let before = status(&bin, &shared).unwrap();
        assert!(before["browsers"]
            .as_array()
            .unwrap()
            .iter()
            .any(|b| b["browser_name"] == "chrome"
                && b["extension_protocol_version"] == "2.1"
                && b["unresponsive"] == false));
        let (_tx, rx) = mpsc::channel();
        let existing = connect(
            bin.parent().unwrap(),
            &shared,
            &dir.path().join("unused"),
            port(),
            &rx,
        )
        .unwrap();
        assert!(existing.owned.is_none());
        drop(existing);
        assert!(before["pid"] == status(&bin, &shared).unwrap()["pid"]);
    }
}
