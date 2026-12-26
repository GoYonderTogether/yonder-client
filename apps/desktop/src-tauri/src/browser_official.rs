// The store extension owns its update cycle. Only switch the two verified binaries
// inside our signed bundle. Never start, repair, stop or update a third-party daemon.
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::thread;
use std::time::Duration;

const PORT: u16 = 52800;
const CLIENTS: [(&str, &str); 2] = [("bsk", "0.7.1"), ("bsk-previous", "0.7.0")];

fn command(bin: &Path, home: &Path) -> Command {
    let mut cmd = Command::new(bin);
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
    let result = command(bin, home)
        .args(["status", "--json"])
        .output()
        .ok()?;
    if !result.status.success() {
        return None;
    }
    serde_json::from_slice(&result.stdout).ok()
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

struct Owned(Child);
impl Drop for Owned {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

struct Connection {
    client: PathBuf,
    home: PathBuf,
    owned: Option<Owned>,
}

fn connect(
    resources: &Path,
    shared: &Path,
    private: &Path,
    port: u16,
    stop: &Receiver<()>,
) -> Option<Connection> {
    use std::os::unix::fs::DirBuilderExt;
    use std::sync::mpsc::TryRecvError;
    let available = || matches!(stop.try_recv(), Err(TryRecvError::Empty));
    if shared.join("run/daemon.sock").try_exists().ok()?
        || shared.join("daemon.json").try_exists().ok()?
    {
        // An unresponsive, inaccessible or incompatible service must never be displaced.
        for (name, _) in CLIENTS {
            if !available() {
                return None;
            }
            if let Some(info) = status(&resources.join(name), shared) {
                let client = client_for(resources, &info)?;
                return Some(Connection {
                    client,
                    home: shared.to_owned(),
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
        for _ in 0..40 {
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

pub(super) struct Worker {
    pub key: String,
    stop: mpsc::Sender<()>,
    task: Option<thread::JoinHandle<()>>,
}
impl Worker {
    pub fn active(&self) -> bool {
        self.task.as_ref().is_some_and(|t| !t.is_finished())
    }
    pub fn start(key: String) -> Option<Self> {
        let exe = std::env::current_exe().ok()?;
        let resources = exe.parent()?.parent()?.join("Resources/browser");
        if !CLIENTS
            .iter()
            .any(|(name, _)| resources.join(name).is_file())
        {
            return None;
        }
        let home = PathBuf::from(std::env::var_os("HOME")?);
        let shared = std::env::var_os("BSK_HOME")
            .filter(|s| !s.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join(".bsk"));
        let private = home.join(".yonder/browser").join(&key);
        if !shared.is_absolute() || !private.is_absolute() || shared == private {
            return None;
        }
        let (stop, rx) = mpsc::channel();
        let task = thread::spawn(move || loop {
            let Some(mut conn) = connect(&resources, &shared, &private, PORT, &rx) else {
                return;
            };
            loop {
                if !matches!(
                    rx.recv_timeout(Duration::from_secs(3)),
                    Err(mpsc::RecvTimeoutError::Timeout)
                ) {
                    return;
                }
                if let Some(child) = conn.owned.as_mut() {
                    if !matches!(child.0.try_wait(), Ok(None)) {
                        break;
                    }
                } else if !conn.home.join("run/daemon.sock").exists() || !conn.client.is_file() {
                    return;
                }
            }
            drop(conn);
            if !matches!(
                rx.recv_timeout(Duration::from_secs(3)),
                Err(mpsc::RecvTimeoutError::Timeout)
            ) {
                return;
            }
        });
        Some(Self {
            key,
            stop,
            task: Some(task),
        })
    }
}
impl Drop for Worker {
    fn drop(&mut self) {
        let _ = self.stop.send(());
        if let Some(task) = self.task.take() {
            let _ = task.join();
        }
    }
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
        let a = connect(root, &shared, &private, port(), &rx).unwrap();
        assert_eq!(a.client, root.join("bsk-previous"));
        assert_eq!(
            status(&a.client, &private).unwrap()["daemon_version"],
            "0.7.0"
        );
        fs::set_permissions(root.join("bsk"), fs::Permissions::from_mode(0o700)).unwrap();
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
