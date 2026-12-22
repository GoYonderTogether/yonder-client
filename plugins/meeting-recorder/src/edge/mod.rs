//! Optional computation follows recorder events. No microphone callback, durable writer or
//! uploader ever waits for a network request, a free inference slot or an engine response.
mod cache;
mod capacity;
mod catalog;

use super::{edge_engine, main_window, model::valid_key};
use capacity::{Capacity, BATCH, FETCH, LIVE};
use edge_engine::{Sentence, Stream};
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU32, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, Runtime, WebviewWindow};

const UNAVAILABLE: &str = "edge_unavailable";
const WRONG_OWNER: &str = "owner_mismatch";

#[derive(Default)]
pub(crate) struct Edge {
    cache: Option<PathBuf>,
    state: Mutex<State>,
    ready: AtomicU32,
    recording: AtomicBool,
    capacity: Capacity,
    // Loading models and running batch jobs must not race or exhaust memory.
    load: Mutex<()>,
}

#[derive(Default)]
struct State {
    owner: Option<String>,
    reader: Option<Reader>,
    generation: u64,
    preparing: bool,
    next: Option<Instant>,
    retry: Option<Instant>,
    failures: u32,
    last_capacity: u32,
}

type Slot = Arc<Mutex<Option<Stream>>>;
struct Reader {
    id: String,
    slot: Slot,
}

impl Edge {
    pub(crate) fn new(cache: Option<PathBuf>) -> Self {
        Self {
            cache,
            ..Self::default()
        }
    }
}

fn cache_root<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    if let Some(root) = &app.state::<Edge>().cache {
        return Ok(root.clone());
    }
    app.path()
        .app_cache_dir()
        .map(|p| p.join("device-models"))
        .map_err(|_| UNAVAILABLE.into())
}

fn supported() -> u32 {
    if !edge_engine::available() {
        return 0;
    }
    if cfg!(any(target_os = "macos", windows)) {
        LIVE | BATCH
    } else if cfg!(any(target_os = "ios", target_os = "android")) {
        LIVE
    } else {
        0
    }
}

impl State {
    fn check(&self, owner: &str) -> Result<u64, String> {
        if self.owner.as_deref() != Some(owner) {
            return Err(WRONG_OWNER.into());
        }
        Ok(self.generation)
    }
    fn change_owner(&mut self, owner: Option<String>) -> Option<Reader> {
        if self.owner == owner {
            return None;
        }
        self.generation = self.generation.wrapping_add(1);
        self.owner = owner;
        self.wake();
        self.reader.take()
    }
    fn wake(&mut self) {
        self.failures = 0;
        self.next = None;
        self.retry = None;
    }
    fn may_retry(&mut self, flags: u32, now: Instant) -> bool {
        if self.last_capacity != flags {
            self.wake();
            self.last_capacity = flags;
        }
        self.failures < 4 && self.retry.is_none_or(|at| at <= now)
    }
    fn failed(&mut self, now: Instant) {
        self.failures += 1;
        self.retry = Some(now + Duration::from_secs(30u64 << self.failures));
    }
    fn reader(&self, owner: &str, id: &str) -> Result<Slot, String> {
        self.check(owner)?;
        self.reader
            .as_ref()
            .filter(|r| r.id == id)
            .map(|r| r.slot.clone())
            .ok_or_else(|| UNAVAILABLE.into())
    }
    fn current(&self, owner: &str, id: &str, slot: &Slot) -> bool {
        self.reader(owner, id).is_ok_and(|s| Arc::ptr_eq(&s, slot))
    }
}

pub(crate) fn owner<R: Runtime>(app: &AppHandle<R>, owner: Option<String>, recording: bool) {
    let edge = app.state::<Edge>();
    let previous = edge.state.lock().unwrap().change_owner(owner);
    if let Some(old) = previous {
        tauri::async_runtime::spawn_blocking(move || drop(old));
    }
    observe(app, recording);
}

pub(crate) fn wake<R: Runtime>(app: &AppHandle<R>) {
    if let Some(edge) = app.try_state::<Edge>() {
        edge.state.lock().unwrap().wake();
    }
}

// Piggyback on the recorder state observer. This avoids a background poll loop, and lets
// installation continue when the user returns to Wi-Fi or stops recording.
pub(crate) fn observe<R: Runtime>(app: &AppHandle<R>, recording: bool) {
    let edge = app.state::<Edge>();
    edge.recording.store(recording, Ordering::Release);
    let needed = supported() & !edge.ready.load(Ordering::Acquire);
    if needed == 0 || recording {
        return;
    }
    let mut state = edge.state.lock().unwrap();
    if state.owner.is_none() || state.preparing || state.next.is_some_and(|at| at > Instant::now())
    {
        return;
    }
    state.preparing = true;
    let generation = state.generation;
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let edge = app.state::<Edge>();
        // A failed mirror must not cause endless large downloads. Recheck only local
        // conditions while parked, and restart on foreground or connectivity changes.
        let flags = edge.capacity.flags(&app);
        let allowed = edge.state.lock().unwrap().may_retry(flags, Instant::now());
        let failed = allowed && prepare(&app, &edge, generation, needed).is_err();
        let mut state = edge.state.lock().unwrap();
        state.preparing = false;
        if state.generation == generation {
            if failed {
                state.failed(Instant::now());
            }
            state.next = Some(Instant::now() + Duration::from_secs(15));
        }
    });
}

fn prepare<R: Runtime>(
    app: &AppHandle<R>,
    edge: &Edge,
    generation: u64,
    needed: u32,
) -> Result<(), String> {
    let root = cache_root(app)?;
    let busy = || {
        edge.recording.load(Ordering::Acquire)
            || edge.state.lock().unwrap().generation != generation
    };
    for (flag, model) in [(LIVE, &catalog::STREAM), (BATCH, &catalog::BATCH)] {
        if needed & flag == 0 || busy() {
            continue;
        }
        let flags = edge.capacity.flags(app);
        if flags & flag == 0 {
            continue;
        }
        if model.verify_install(&root.join(model.name)).is_err() {
            let permitted = || !busy() && edge.capacity.flags(app) & (flag | FETCH) == flag | FETCH;
            if !permitted() {
                continue;
            }
            if model.install(&root, &permitted).is_err() {
                if !permitted() {
                    continue;
                }
                return Err(UNAVAILABLE.into());
            }
        }
        edge.ready.fetch_or(flag, Ordering::Release);
    }
    Ok(())
}

fn samples(pcm: &[u8], max_bytes: usize) -> Result<Vec<i16>, String> {
    if pcm.is_empty() || pcm.len() % 2 != 0 || pcm.len() > max_bytes {
        return Err("edge_invalid_audio".into());
    }
    Ok(pcm
        .chunks_exact(2)
        .map(|x| i16::from_le_bytes([x[0], x[1]]))
        .collect())
}

async fn worker<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|_| UNAVAILABLE.to_string())?
}

#[derive(serde::Serialize)]
pub(crate) struct Status {
    streaming: bool,
    batch: bool,
}

fn routes(ready: u32, capacity: u32, idle: bool) -> Status {
    let flags = ready & capacity;
    Status {
        streaming: flags & LIVE != 0,
        batch: flags & BATCH != 0 && idle,
    }
}

#[tauri::command]
pub(crate) async fn edge_status<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    owner_id: String,
) -> Result<Status, String> {
    main_window(&window)?;
    worker(move || {
        let edge = app.state::<Edge>();
        edge.state.lock().unwrap().check(&owner_id)?;
        let idle = edge.state.lock().unwrap().reader.is_none() && edge.load.try_lock().is_ok();
        Ok(routes(
            edge.ready.load(Ordering::Acquire),
            edge.capacity.flags(&app),
            idle,
        ))
    })
    .await
}

#[tauri::command]
pub(crate) async fn edge_start<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    owner_id: String,
    reader_id: String,
) -> Result<bool, String> {
    main_window(&window)?;
    valid_key(&reader_id)?;
    worker(move || {
        let edge = app.state::<Edge>();
        let slot = Arc::new(Mutex::new(None));
        let Ok(_load) = edge.load.try_lock() else {
            return Ok(false);
        };
        let previous = {
            let mut state = edge.state.lock().unwrap();
            state.check(&owner_id)?;
            if edge.ready.load(Ordering::Acquire) & LIVE == 0 {
                return Ok(false);
            }
            state.reader.replace(Reader {
                id: reader_id.clone(),
                slot: slot.clone(),
            })
        };
        drop(previous);
        let result = (|| {
            if edge.capacity.flags(&app) & LIVE == 0 {
                return Ok(false);
            }
            let path = cache_root(&app)?.join(catalog::STREAM.name);
            if catalog::STREAM.verify_install(&path).is_err() {
                edge.ready.fetch_and(!LIVE, Ordering::Release);
                return Ok(false);
            }
            let stream = Stream::load(&path)?;
            if !edge
                .state
                .lock()
                .unwrap()
                .current(&owner_id, &reader_id, &slot)
            {
                return Ok(false);
            }
            *slot.lock().unwrap() = Some(stream);
            Ok(true)
        })();
        if result != Ok(true) {
            let mut state = edge.state.lock().unwrap();
            if state.current(&owner_id, &reader_id, &slot) {
                state.reader = None;
            }
        }
        result
    })
    .await
}

#[tauri::command]
pub(crate) async fn edge_feed<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    owner_id: String,
    reader_id: String,
    start_ms: u64,
    pcm: Vec<u8>,
) -> Result<Vec<Sentence>, String> {
    main_window(&window)?;
    worker(move || {
        let edge = app.state::<Edge>();
        let slot = edge.state.lock().unwrap().reader(&owner_id, &reader_id)?;
        let mut stream = slot.lock().map_err(|_| UNAVAILABLE)?;
        if edge.capacity.flags(&app) & LIVE == 0 {
            stream.take();
            return Err(UNAVAILABLE.into());
        }
        if start_ms > 21_600_000 {
            return Err("edge_invalid_audio".into());
        }
        let output = stream
            .as_mut()
            .ok_or(UNAVAILABLE)?
            .feed(start_ms, &samples(&pcm, 64 * 1024)?)?;
        if !edge
            .state
            .lock()
            .unwrap()
            .current(&owner_id, &reader_id, &slot)
        {
            return Err(UNAVAILABLE.into());
        }
        Ok(output)
    })
    .await
}

#[tauri::command]
pub(crate) async fn edge_stop<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    owner_id: String,
    reader_id: String,
    flush: bool,
) -> Result<Vec<Sentence>, String> {
    main_window(&window)?;
    worker(move || {
        let edge = app.state::<Edge>();
        let (slot, generation) = {
            let mut state = edge.state.lock().unwrap();
            let generation = state.check(&owner_id)?;
            let Ok(slot) = state.reader(&owner_id, &reader_id) else {
                return Ok(vec![]);
            };
            state.reader = None;
            (slot, generation)
        };
        let mut stream = slot.lock().map_err(|_| UNAVAILABLE)?.take();
        let Some(ref mut stream) = stream else {
            return Ok(vec![]);
        };
        if !flush {
            return Ok(vec![]);
        }
        let out = stream.finish()?;
        if edge.state.lock().unwrap().generation != generation {
            return Err(WRONG_OWNER.into());
        }
        Ok(out)
    })
    .await
}

#[tauri::command]
pub(crate) async fn edge_transcribe<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    owner_id: String,
    pcm: Vec<u8>,
) -> Result<String, String> {
    main_window(&window)?;
    #[cfg(any(target_os = "ios", target_os = "android"))]
    {
        let _ = (app, owner_id, pcm);
        Err(UNAVAILABLE.into())
    }
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    worker(move || {
        let edge = app.state::<Edge>();
        let generation = edge.state.lock().unwrap().check(&owner_id)?;
        let _permit = edge.load.try_lock().map_err(|_| UNAVAILABLE)?;
        if edge.state.lock().unwrap().reader.is_some()
            || edge.ready.load(Ordering::Acquire) & BATCH == 0
            || edge.capacity.flags(&app) & BATCH == 0
        {
            return Err(UNAVAILABLE.into());
        }
        let path = cache_root(&app)?.join(catalog::BATCH.name);
        if catalog::BATCH.verify_install(&path).is_err() {
            edge.ready.fetch_and(!BATCH, Ordering::Release);
            return Err(UNAVAILABLE.into());
        }
        let output = edge_engine::transcribe(&path, &samples(&pcm, 32000 * 30)?)?;
        if edge.state.lock().unwrap().generation != generation {
            return Err(WRONG_OWNER.into());
        }
        Ok(output)
    })
    .await
}

#[cfg(test)]
mod tests;
