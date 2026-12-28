#[path = "browser_official.rs"]
mod official;
mod worker {
    use super::official::{connect, CLIENTS, PORT};
    use std::{
        path::PathBuf,
        sync::{mpsc, Arc, Mutex},
        thread,
        time::Duration,
    };
    pub(super) struct Worker {
        pub key: String,
        pub endpoint: Arc<Mutex<Option<(PathBuf, PathBuf)>>>,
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
            let endpoint = Arc::new(Mutex::new(None));
            let shared_endpoint = endpoint.clone();
            let task = thread::spawn(move || loop {
                let Some(mut conn) = connect(&resources, &shared, &private, PORT, &rx) else {
                    return;
                };
                if let Ok(mut slot) = shared_endpoint.lock() {
                    *slot = Some((conn.client.clone(), conn.home.clone()));
                }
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
                    } else if !conn.home.join("run/daemon.sock").exists() || !conn.client.is_file()
                    {
                        return;
                    }
                }
                if let Ok(mut slot) = shared_endpoint.lock() {
                    *slot = None;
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
                endpoint,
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
}

// macOS Chrome invokes the signed Yonder executable directly, before Tauri opens any window.
// A build without its own store ID or packaged companion cannot register or pair.
use serde_json::{json, Value};
use std::fs;
use std::io::{self, Read, Write};
use std::os::unix::fs::DirBuilderExt;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;

const NAME: &str = "app.yonder.browser";
const STORE_ID: Option<&str> = option_env!("YONDER_CHROME_EXTENSION_ID");
const URL: &str = "ws://127.0.0.1:53841/extension";

fn origin(id: &str) -> Option<String> {
    (id.len() == 32
        && id.bytes().all(|c| (b'a'..=b'p').contains(&c))
        && id != "hhcmgoofomhgciiibhipgmgkgnoenaoi")
        .then(|| format!("chrome-extension://{id}/"))
}

struct Package {
    exe: PathBuf,
    binary: PathBuf,
    root: PathBuf,
    manifest: PathBuf,
    sender: String,
}

impl Package {
    fn installed() -> Option<Self> {
        let id = STORE_ID?;
        let sender = origin(id)?;
        let home = PathBuf::from(std::env::var_os("HOME")?);
        let exe = std::env::current_exe().ok()?;
        let binary = exe.parent()?.parent()?.join("Resources/browser/bsk");
        if !binary.is_file() || !home.is_absolute() {
            return None;
        }
        Some(Self {
            exe, binary, sender, root: home.join(".yonder/browser").join(&id[..8]),
            manifest: home.join("Library/Application Support/Google/Chrome/NativeMessagingHosts/app.yonder.browser.json"),
        })
    }

    fn register(&self) -> io::Result<()> {
        let dir = self.manifest.parent().unwrap();
        fs::create_dir_all(dir)?;
        let value = json!({"name":NAME,"type":"stdio","description":"Yonder browser pairing",
            "path":self.exe,"allowed_origins":[self.sender]});
        let mut file = tempfile::NamedTempFile::new_in(dir)?;
        file.write_all(value.to_string().as_bytes())?;
        file.persist(&self.manifest)?;
        Ok(())
    }

    fn command(&self, key: &str) -> Command {
        let mut cmd = Command::new(&self.binary);
        cmd.env("BSK_HOME", self.root.join(key))
            .env("BSK_AUTO_START", "0")
            .env("BSK_BROWSER_WAIT_MS", "0")
            .env("BSK_AUTO_UPDATE", "off")
            // "off" still checks for newer releases. Updates are part of the verified app bundle.
            .env("BSK_UPDATE_MANIFEST_URL", "http://127.0.0.1:1/disabled")
            .stdin(Stdio::null())
            .stderr(Stdio::null());
        cmd
    }

    fn start(&self, key: String) -> io::Result<Service> {
        fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(self.root.join(&key))?;
        self.register()?;
        let child = self
            .command(&key)
            .args([
                "daemon",
                "start",
                "--mode",
                "server",
                "--listen",
                "127.0.0.1",
                "--port",
                "53841",
                "--public-url",
                URL,
            ])
            .stdout(Stdio::null())
            .spawn()?;
        let service = Service {
            key,
            child,
            active: self.root.join("active"),
        };
        let mut file = tempfile::NamedTempFile::new_in(&self.root)?;
        file.write_all(service.identity().as_bytes())?;
        file.persist(&service.active)?;
        Ok(service)
    }

    fn pair(&self, sender: &str, request: Value) -> Option<Value> {
        if sender != self.sender || request != json!({"action":"pair"}) {
            return None;
        }
        let file = self.root.join("active");
        let identity = fs::read_to_string(&file).ok()?;
        let (key, pid) = identity.split_once(' ')?;
        if key.len() != 32 || !key.bytes().all(|b| b.is_ascii_hexdigit()) {
            return None;
        }
        let status = self.command(key).args(["status", "--json"]).output().ok()?;
        let state: Value = serde_json::from_slice(&status.stdout).ok()?;
        if !status.status.success()
            || state["pid"] != pid.parse::<u32>().ok()?
            || state["ws_port"] != 53841
        {
            return None;
        }
        let output = self.command(key).args(["daemon", "pair"]).output().ok()?;
        let link = std::str::from_utf8(&output.stdout).ok()?.trim();
        let token = link.strip_prefix(URL)?.strip_prefix('#')?;
        if !output.status.success()
            || !(32..=256).contains(&token.len())
            || !token
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
            || fs::read_to_string(file).ok()? != identity
        {
            return None;
        }
        Some(json!({"link":link}))
    }
}

fn read_request(mut input: impl Read) -> Option<Value> {
    let mut size = [0; 4];
    input.read_exact(&mut size).ok()?;
    let len = u32::from_le_bytes(size) as usize;
    let mut bytes = [0; 128];
    let data = bytes.get_mut(..len)?;
    input.read_exact(data).ok()?;
    serde_json::from_slice(data).ok()
}

pub fn dispatch() -> bool {
    let Some(sender) = std::env::args_os()
        .nth(1)
        .and_then(|v| v.into_string().ok())
    else {
        return false;
    };
    if !sender.starts_with("chrome-extension://") {
        return false;
    }
    let response = Package::installed()
        .filter(|p| p.sender == sender)
        .and_then(|p| p.pair(&sender, read_request(io::stdin().lock())?))
        .unwrap_or_else(|| json!({"error":"pairing_unavailable"}))
        .to_string();
    let mut out = io::stdout().lock();
    let _ = out
        .write_all(&(response.len() as u32).to_le_bytes())
        .and_then(|_| out.write_all(response.as_bytes()));
    true
}

struct Service {
    key: String,
    child: Child,
    active: PathBuf,
}
impl Service {
    fn identity(&self) -> String {
        format!("{} {}", self.key, self.child.id())
    }
}
impl Drop for Service {
    fn drop(&mut self) {
        if fs::read_to_string(&self.active).ok() == Some(self.identity()) {
            let _ = fs::remove_file(&self.active);
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Default)]
pub(crate) struct BrowserHost(Mutex<Option<Service>>, Mutex<Option<worker::Worker>>);
impl BrowserHost {
    // Task commands share the grant-owned companion. Never race it for the port.
    pub(crate) fn endpoint(&self) -> Option<(PathBuf, PathBuf)> {
        if STORE_ID.is_some() {
            let package = Package::installed()?;
            let service = self.0.lock().ok()?;
            return Some((package.binary, package.root.join(&service.as_ref()?.key)));
        }
        let slot = self.1.lock().ok()?;
        let worker = slot.as_ref().filter(|w| w.active())?;
        let endpoint = worker.endpoint.lock().ok()?.clone();
        endpoint
    }

    pub(crate) fn stop(&self) {
        if let Ok(mut worker) = self.1.lock() {
            worker.take();
        }
        if let Ok(mut service) = self.0.lock() {
            service.take();
        }
    }
    pub(crate) fn reconcile(&self, key: Option<String>) {
        if STORE_ID.is_none() {
            let Ok(mut slot) = self.1.lock() else { return };
            if slot
                .as_ref()
                .is_some_and(|worker| Some(&worker.key) == key.as_ref() && worker.active())
            {
                return;
            }
            slot.take();
            *slot = key.and_then(worker::Worker::start);
            return;
        }
        let Ok(mut service) = self.0.lock() else {
            return;
        };
        if let Some(running) = service.as_mut() {
            if Some(&running.key) == key.as_ref() && matches!(running.child.try_wait(), Ok(None)) {
                return;
            }
        }
        service.take();
        if let (Some(key), Some(package)) = (key, Package::installed()) {
            *service = package.start(key).ok();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_foreign_extensions_and_invalid_frames() {
        assert!(origin("*").is_none());
        assert!(origin("hhcmgoofomhgciiibhipgmgkgnoenaoi").is_none());
        assert!(read_request(&129u32.to_le_bytes()[..]).is_none());
        assert!(read_request(&[1, 0, 0, 0][..]).is_none());
        let body = br#"{"action":"pair"}"#;
        let mut frame = (body.len() as u32).to_le_bytes().to_vec();
        frame.extend(body);
        assert_eq!(read_request(&frame[..]), Some(json!({"action":"pair"})));
    }

    #[test]
    #[ignore = "requires a verified BrowserSkill 0.7.1 executable in YONDER_TEST_BSK"]
    fn isolated_host_lifecycle() {
        let dir = tempfile::tempdir_in("/tmp").unwrap();
        let package = Package {
            exe: std::env::current_exe().unwrap(),
            binary: std::env::var_os("YONDER_TEST_BSK").unwrap().into(),
            root: dir.path().join(".yonder/browser/aaaaaaaa"),
            manifest: dir
                .path()
                .join("NativeMessagingHosts/app.yonder.browser.json"),
            sender: origin(&"a".repeat(32)).unwrap(),
        };
        let pair = || package.pair(&package.sender, json!({"action":"pair"}));
        assert!(pair().is_none());
        let service = package.start("c".repeat(32)).unwrap();
        let registration: Value =
            serde_json::from_slice(&fs::read(&package.manifest).unwrap()).unwrap();
        assert_eq!(registration["allowed_origins"], json!([package.sender]));
        assert!(package
            .pair(&origin(&"b".repeat(32)).unwrap(), json!({"action":"pair"}))
            .is_none());
        assert!(package
            .pair(&package.sender, json!({"action":"open"}))
            .is_none());
        assert!((0..20).any(|_| {
            std::thread::sleep(std::time::Duration::from_millis(100));
            pair().is_some()
        }));
        let host = BrowserHost(Mutex::new(Some(service)), Mutex::default());
        host.stop();
        assert!(pair().is_none());
        assert!(!package.root.join("active").exists());
    }
}
