use crate::{
    capture::Capture,
    model::{
        now_ms, resume_deadline, upload_ready, valid_key, BackupSource, KnownActive,
        RecorderInputs, RecorderState, Recording,
    },
    persistence::Store,
    preview_pcm::PreviewPcm,
};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};

mod input;

const MAX_PACKET_GAP: Duration = Duration::from_secs(5);

enum Action {
    Owner(Option<String>),
    State(String, Option<u64>, Option<KnownActive>),
    Manifests(String),
    BindUpload(String, String, String),
    Start(
        String,
        String,
        Option<String>,
        bool,
        Option<String>,
        Option<BackupSource>,
    ),
    Stop(String, String),
    Pause(String, String),
    Resume(String, String),
    ListInputs(String, String),
    SetInput(String, String, String),
    Audio(String, String, usize),
    RemoveEnded(String, String),
    PreviewAudio(String, String, String, bool),
    Finish,
    InterruptForRestart(bool),
    Active,
}
enum Reply {
    State(RecorderState),
    Manifests(Arc<[Recording]>),
    Audio(Vec<u8>),
    Bool(bool),
    Inputs(RecorderInputs),
    Active(bool),
}
struct Request {
    action: Action,
    reply: mpsc::Sender<Result<Reply, String>>,
}

#[derive(Clone)]
pub struct DesktopRecorder {
    sender: mpsc::Sender<Request>,
}

struct Active {
    capture: Capture,
    recording: Recording,
    pending: Vec<i16>,
    last_audio: Duration,
    audio_level: f32,
    zero_samples: u64,
    input_fallback: bool,
    probed_gap: bool,
    paused: bool,
    preview: Option<PreviewPcm>,
}
struct CachedRecordings {
    loaded: Instant,
    records: Arc<[Recording]>,
    revision: u64,
}
struct Worker {
    store: Store,
    owner: Option<String>,
    active: Option<Active>,
    cached_recordings: Option<CachedRecordings>,
    preview_tail: Option<(String, PreviewPcm)>,
    restart: Option<Restart>,
    on_active: Box<dyn Fn(bool) + Send>,
}

enum Restart {
    Idle,
    Recording { owner: String, id: String },
}

impl Active {
    fn silent(&self) -> bool {
        !self.paused
            && self.zero_samples
                >= u64::from(self.recording.sample_rate) * u64::from(self.recording.channels) * 10
    }

    fn append_samples(&mut self, samples: Vec<i16>) {
        push_preview(
            &self.recording,
            self.pending.len(),
            &mut self.preview,
            &samples,
        );
        self.pending.extend(samples);
    }

    fn replace_capture(&mut self, replacement: Capture) {
        let Capture {
            stream, receiver, ..
        } = std::mem::replace(&mut self.capture, replacement);
        drop(stream);
        while let Ok((samples, _)) = receiver.try_recv() {
            self.append_samples(samples);
        }
        self.audio_level = 0.0;
        self.zero_samples = 0;
        self.probed_gap = false;
        self.last_audio = crate::capture_clock::now();
        if !self.paused {
            self.capture.accept_samples();
        }
    }
}

fn push_preview(
    recording: &Recording,
    pending: usize,
    preview: &mut Option<PreviewPcm>,
    samples: &[i16],
) {
    if let Some(preview) = preview {
        let rate = recording.sample_rate as usize;
        let channels = recording.channels as usize;
        let remaining = (rate * recording.remaining_ms() as usize).div_ceil(1000) * channels;
        let count = samples.len().min(remaining.saturating_sub(pending));
        let start_ms = recording.saved_duration_ms + (pending * 1000 / rate / channels) as u64;
        preview.push(start_ms as u32, &samples[..count]);
    }
}

fn flush_pending(
    store: &Store,
    recording: &mut Recording,
    pending: &mut Vec<i16>,
    partial: bool,
) -> Result<(), String> {
    let rate = recording.sample_rate as usize;
    let channels = recording.channels as usize;
    while recording.remaining_ms() > 0 {
        let size = (rate * recording.remaining_ms().min(4000) as usize).div_ceil(1000) * channels;
        let available = size.min(pending.len());
        if available < rate.div_ceil(1000) * channels || (available < size && !partial) {
            break;
        }
        let rest = pending.split_off(available);
        // Consume before writing: WAV rename may succeed even if its manifest update fails.
        let samples = std::mem::replace(pending, rest);
        store.append(recording, &samples)?;
    }
    Ok(())
}

impl DesktopRecorder {
    pub fn new(root: PathBuf) -> Result<Self, String> {
        Self::with_state_listener(root, |_| {})
    }

    pub fn with_state_listener(
        root: PathBuf,
        listener: impl Fn(bool) + Send + 'static,
    ) -> Result<Self, String> {
        let store = Store::new(root)?;
        let (sender, receiver) = mpsc::channel::<Request>();
        std::thread::Builder::new()
            .name("meeting-recorder".into())
            .spawn(move || {
                let mut worker = Worker {
                    store,
                    owner: None,
                    active: None,
                    cached_recordings: None,
                    preview_tail: None,
                    restart: None,
                    on_active: Box::new(listener),
                };
                loop {
                    if let Err(error) = worker.drain() {
                        let _ = worker.finish(Some(error));
                    }
                    let next = if worker.active.as_ref().is_some_and(|active| !active.paused) {
                        receiver.recv_timeout(Duration::from_millis(20))
                    } else {
                        receiver
                            .recv()
                            .map_err(|_| mpsc::RecvTimeoutError::Disconnected)
                    };
                    match next {
                        Ok(request) => {
                            let _ = request.reply.send(worker.handle(request.action));
                        }
                        Err(mpsc::RecvTimeoutError::Timeout) => (),
                        Err(_) => {
                            let _ = worker.finish(None);
                            break;
                        }
                    }
                }
            })
            .map_err(|e| e.to_string())?;
        Ok(Self { sender })
    }

    fn request(&self, action: Action) -> Result<Reply, String> {
        let (reply, result) = mpsc::channel();
        self.sender
            .send(Request { action, reply })
            .map_err(|_| "meeting_recorder_unavailable")?;
        result.recv().map_err(|_| "meeting_recorder_unavailable")?
    }

    fn state_request(&self, action: Action) -> Result<RecorderState, String> {
        match self.request(action)? {
            Reply::State(state) => Ok(state),
            _ => unreachable!(),
        }
    }
    pub fn set_owner(&self, owner: Option<String>) -> Result<RecorderState, String> {
        self.state_request(Action::Owner(owner))
    }
    pub fn get_state(&self, owner: String) -> Result<RecorderState, String> {
        self.state_since(owner, None)
    }
    pub fn state_since(
        &self,
        owner: String,
        history_revision: Option<u64>,
    ) -> Result<RecorderState, String> {
        self.poll_state(owner, history_revision, None)
    }
    pub(crate) fn poll_state(
        &self,
        owner: String,
        history_revision: Option<u64>,
        known_active: Option<KnownActive>,
    ) -> Result<RecorderState, String> {
        self.state_request(Action::State(owner, history_revision, known_active))
    }
    /// Upload and tray checks only need committed records, never a live preview.
    pub(crate) fn manifests(&self, owner: String) -> Result<Arc<[Recording]>, String> {
        match self.request(Action::Manifests(owner))? {
            Reply::Manifests(records) => Ok(records),
            _ => unreachable!(),
        }
    }
    pub(crate) fn bind_upload(
        &self,
        owner: String,
        id: String,
        conversation: String,
    ) -> Result<(), String> {
        self.request(Action::BindUpload(owner, id, conversation))
            .map(|_| ())
    }
    pub fn start(&self, owner: String, title: String) -> Result<RecorderState, String> {
        self.start_for_conversation(owner, title, None, false, None, None)
    }
    pub fn start_for_conversation(
        &self,
        owner: String,
        title: String,
        conversation: Option<String>,
        separate_speakers: bool,
        transport_mode: Option<String>,
        backup: Option<BackupSource>,
    ) -> Result<RecorderState, String> {
        if let Some(id) = &conversation {
            valid_key(id)?;
        }
        self.state_request(Action::Start(
            owner,
            title,
            conversation,
            separate_speakers,
            transport_mode,
            backup,
        ))
    }
    pub fn stop(&self, owner: String, id: String) -> Result<RecorderState, String> {
        self.state_request(Action::Stop(owner, id))
    }
    pub fn pause(&self, owner: String, id: String) -> Result<RecorderState, String> {
        self.state_request(Action::Pause(owner, id))
    }
    pub fn resume(&self, owner: String, id: String) -> Result<RecorderState, String> {
        self.state_request(Action::Resume(owner, id))
    }
    pub fn list_inputs(&self, owner: String, id: String) -> Result<RecorderInputs, String> {
        match self.request(Action::ListInputs(owner, id))? {
            Reply::Inputs(inputs) => Ok(inputs),
            _ => unreachable!(),
        }
    }
    pub fn set_input(
        &self,
        owner: String,
        id: String,
        input_id: String,
    ) -> Result<RecorderState, String> {
        self.state_request(Action::SetInput(owner, id, input_id))
    }
    pub fn finish(&self) {
        let _ = self.request(Action::Finish);
    }
    /// The app is about to restart: keep the audio and mark it continuable instead of ended.
    pub fn interrupt_for_restart(&self, restore: bool) -> Result<(), String> {
        self.request(Action::InterruptForRestart(restore))
            .map(|_| ())
    }
    pub fn is_recording(&self) -> bool {
        matches!(self.request(Action::Active), Ok(Reply::Active(true)))
    }
    pub fn read_audio(&self, owner: String, id: String, index: usize) -> Result<Vec<u8>, String> {
        match self.request(Action::Audio(owner, id, index))? {
            Reply::Audio(bytes) => Ok(bytes),
            _ => unreachable!(),
        }
    }
    pub fn remove_ended(&self, owner: String, id: String) -> Result<bool, String> {
        match self.request(Action::RemoveEnded(owner, id))? {
            Reply::Bool(removed) => Ok(removed),
            _ => unreachable!(),
        }
    }
    pub fn read_preview_audio(
        &self,
        owner: String,
        id: String,
        reader: String,
        release: bool,
    ) -> Result<Vec<u8>, String> {
        match self.request(Action::PreviewAudio(owner, id, reader, release))? {
            Reply::Audio(bytes) => Ok(bytes),
            _ => unreachable!(),
        }
    }
}

impl Worker {
    fn authorize(&self, owner: &str) -> Result<(), String> {
        valid_key(owner)?;
        if self.owner.as_deref() != Some(owner) {
            return Err("meeting_owner_mismatch".into());
        }
        Ok(())
    }

    fn manifests(&mut self) -> Result<Arc<[Recording]>, String> {
        // Mutations and explicit reloads invalidate this snapshot. An idle poll also retries
        // entries skipped by Store::list after a transient filesystem error.
        if let Some(cache) = &self.cached_recordings {
            if self.active.is_some() || cache.loaded.elapsed() < Duration::from_secs(60) {
                return Ok(Arc::clone(&cache.records));
            }
        }
        let active = self.active.as_ref().map(|item| item.recording.id.as_str());
        let records: Arc<[Recording]> = self
            .owner
            .as_deref()
            .map(|owner| self.store.list(owner, active))
            .transpose()?
            .unwrap_or_default()
            .into();
        // Another reader (including the upload queue) can refresh the cache before the next poll.
        static NEXT_REVISION: AtomicU64 = AtomicU64::new(1);
        self.cached_recordings = Some(CachedRecordings {
            loaded: Instant::now(),
            records: Arc::clone(&records),
            revision: NEXT_REVISION.fetch_add(1, Ordering::Relaxed),
        });
        Ok(records)
    }

    fn state(&mut self) -> Result<RecorderState, String> {
        self.state_since(None, None)
    }

    fn state_since(
        &mut self,
        known: Option<u64>,
        known_active: Option<KnownActive>,
    ) -> Result<RecorderState, String> {
        let active_id = self
            .active
            .as_ref()
            .map(|active| active.recording.id.clone());
        let manifests = self.manifests()?;
        let history_revision = self
            .cached_recordings
            .as_ref()
            .filter(|_| active_id.is_some())
            .map(|cache| cache.revision);
        let active_only = known.is_some()
            && known == history_revision
            && known_active
                .as_ref()
                .is_none_or(|a| Some(&a.id) == active_id.as_ref());
        let mut active_duration_ms = None;
        let mut recordings = if active_only {
            Vec::new()
        } else {
            manifests.to_vec()
        };
        if let Some(active) = &self.active {
            let item = &active.recording;
            let duration = item.duration_ms
                + active.pending.len() as u64 * 1000
                    / item.sample_rate as u64
                    / item.channels as u64;
            // Committed segments only append during this capture. A route change can
            // replace input_id without appending; in that case send the whole live row.
            if active_only
                && known_active.is_some_and(|a| {
                    a.segment_count > 0
                        && a.segment_count == item.segments.len()
                        && a.input_id == item.input_id
                })
            {
                active_duration_ms = Some(duration);
            } else {
                let mut snapshot = item.clone();
                snapshot.duration_ms = duration;
                if active_only {
                    recordings = vec![snapshot];
                } else if let Some(stored) = recordings.iter_mut().find(|r| r.id == item.id) {
                    *stored = snapshot;
                } else {
                    // A transient manifest read can miss this live capture. Only fill the reply.
                    self.authorize(&item.owner_id)?;
                    let index = recordings.partition_point(|r| r.started_at >= item.started_at);
                    recordings.insert(index, snapshot);
                }
            }
        }
        let now = now_ms();
        let input_selection_supported = active_id.is_some()
            || recordings
                .iter()
                .any(|recording| resume_deadline(recording).is_some_and(|end| now < end));
        Ok(RecorderState {
            supported: true,
            history_revision,
            active_only,
            active_duration_ms,
            active_id,
            paused: self.active.as_ref().is_some_and(|active| active.paused),
            pause_supported: true,
            input_selection_supported,
            input_fallback: self.active.as_ref().is_some_and(|a| a.input_fallback),
            input_recovering: self.active.as_ref().is_some_and(|a| {
                !a.paused
                    && crate::capture_clock::now().saturating_sub(a.last_audio)
                        >= Duration::from_secs(1)
            }),
            audio_silent: self.active.as_ref().is_some_and(Active::silent),
            audio_level: self
                .active
                .as_ref()
                .map_or(0.0, |active| active.audio_level),
            recordings,
        })
    }

    fn handle(&mut self, action: Action) -> Result<Reply, String> {
        match action {
            Action::Owner(owner) => {
                if let Some(owner) = &owner {
                    valid_key(owner)?;
                }
                if self.owner != owner {
                    self.finish(None)?;
                    self.preview_tail = None;
                    self.owner = owner;
                }
                self.cached_recordings = None;
            }
            Action::State(owner, revision, active) => {
                self.authorize(&owner)?;
                return self.state_since(revision, active).map(Reply::State);
            }
            Action::Manifests(owner) => {
                self.authorize(&owner)?;
                return self.manifests().map(Reply::Manifests);
            }
            Action::BindUpload(owner, id, conversation) => {
                self.authorize(&owner)?;
                valid_key(&conversation)?;
                // Re-read before binding. The upload queue writes only upload.json, so all
                // recording mutations stay serialized with stop, resume and release here.
                self.cached_recordings = None;
                let records = self.manifests()?;
                let record = records
                    .iter()
                    .find(|r| r.id == id)
                    .ok_or("meeting_audio_not_found")?;
                if record.transport_mode.is_some() || !upload_ready(record, now_ms()) {
                    return Err("meeting_upload_not_ready".into());
                }
                if let Some(bound) = &record.conversation_id {
                    if bound != &conversation {
                        return Err("meeting_conversation_mismatch".into());
                    }
                } else {
                    let mut recording = record.clone();
                    recording.conversation_id = Some(conversation);
                    self.cached_recordings = None;
                    self.store.save(&recording)?;
                }
                return Ok(Reply::Bool(true));
            }
            Action::Start(
                owner,
                title,
                conversation,
                separate_speakers,
                transport_mode,
                backup,
            ) => {
                self.authorize(&owner)?;
                if self.active.is_some() || self.restart.is_some() {
                    return Err("meeting_already_recording".into());
                }
                let capture = Capture::new(None, None)?;
                self.cached_recordings = None;
                let mut recording = self.store.create_bound(
                    &owner,
                    &title,
                    capture.sample_rate,
                    capture.channels,
                    conversation,
                    separate_speakers,
                    transport_mode,
                    Some(capture.input_id.clone()),
                    backup,
                )?;
                if let Err(error) = capture.play() {
                    self.store.finish(&mut recording, Some(error.clone()))?;
                    return Err(error);
                }
                let preview = (recording.transport_mode.as_deref() == Some("live")).then(|| {
                    PreviewPcm::new(String::new(), (recording.sample_rate, recording.channels))
                });
                self.active = Some(Active {
                    capture,
                    recording,
                    pending: Vec::new(),
                    last_audio: crate::capture_clock::now(),
                    audio_level: 0.0,
                    zero_samples: 0,
                    input_fallback: false,
                    probed_gap: false,
                    paused: false,
                    preview,
                });
                (self.on_active)(true);
            }
            Action::Stop(owner, id) => {
                self.authorize(&owner)?;
                if self
                    .active
                    .as_ref()
                    .map(|active| active.recording.id.as_str())
                    != Some(id.as_str())
                {
                    if self.active.is_none() {
                        self.cached_recordings = None;
                        self.store.conclude(&owner, &id)?;
                        return self.state().map(Reply::State);
                    }
                    return Err("meeting_not_recording".into());
                }
                self.finish(None)?;
            }
            Action::Pause(owner, id) => {
                self.authorize(&owner)?;
                let active = self
                    .active
                    .as_mut()
                    .filter(|active| active.recording.id == id && !active.paused)
                    .ok_or("meeting_not_recording")?;
                active.capture.pause()?;
                while let Ok((samples, _)) = active.capture.receiver.try_recv() {
                    active.append_samples(samples);
                }
                flush_pending(
                    &self.store,
                    &mut active.recording,
                    &mut active.pending,
                    true,
                )?;
                if active.recording.remaining_ms() == 0 {
                    self.finish(None)?;
                } else {
                    active.paused = true;
                    active.audio_level = 0.0;
                    active.zero_samples = 0;
                    active.probed_gap = false;
                }
            }
            Action::Resume(owner, id) if self.active.is_none() => {
                self.resume_interrupted(&owner, &id, None)?;
            }
            Action::Resume(owner, id) => {
                self.authorize(&owner)?;
                let active = self
                    .active
                    .as_mut()
                    .filter(|active| active.recording.id == id && active.paused)
                    .ok_or("meeting_not_recording")?;
                active.capture.play()?;
                active.last_audio = crate::capture_clock::now();
                active.paused = false;
            }
            Action::ListInputs(owner, id) => {
                self.authorize(&owner)?;
                let input_id = match &self.active {
                    Some(active) if active.recording.id == id => {
                        Some(active.capture.input_id.clone())
                    }
                    Some(_) => return Err("meeting_not_recording".into()),
                    None => {
                        self.store.resumable(&owner, &id)?;
                        None
                    }
                };
                return Capture::inputs(input_id).map(Reply::Inputs);
            }
            Action::SetInput(owner, id, input_id) if self.active.is_none() => {
                self.resume_interrupted(&owner, &id, Some(&input_id))?;
            }
            Action::SetInput(owner, id, input_id) => {
                self.authorize(&owner)?;
                self.set_input(&id, &input_id)?;
            }
            Action::Audio(owner, id, index) => {
                self.authorize(&owner)?;
                return self.store.read_audio(&owner, &id, index).map(Reply::Audio);
            }
            Action::RemoveEnded(owner, id) => {
                self.authorize(&owner)?;
                if self
                    .active
                    .as_ref()
                    .is_some_and(|active| active.recording.id == id)
                {
                    return Ok(Reply::Bool(false));
                }
                self.cached_recordings = None;
                return self.store.remove_primary(&owner, &id).map(Reply::Bool);
            }
            Action::PreviewAudio(owner, id, reader, release) => {
                self.authorize(&owner)?;
                if let Some((recording, preview)) = &mut self.preview_tail {
                    if recording == &id && preview.reader() == reader {
                        if !release {
                            return Ok(Reply::Audio(preview.take()));
                        }
                        self.preview_tail = None;
                        return Ok(Reply::Audio(Vec::new()));
                    }
                }
                let active = self.active.as_mut().filter(|item| {
                    item.recording.id == id
                        && item.recording.transport_mode.as_deref() == Some("live")
                });
                let Some(active) = active else {
                    return Ok(Reply::Audio(Vec::new()));
                };
                if release {
                    if active
                        .preview
                        .as_ref()
                        .is_some_and(|preview| preview.reader() == reader)
                    {
                        active.preview = None;
                    }
                    return Ok(Reply::Audio(Vec::new()));
                }
                match &mut active.preview {
                    Some(preview) if preview.reader() == reader => {
                        return Ok(Reply::Audio(preview.take()))
                    }
                    _ if active.paused => return Ok(Reply::Audio(Vec::new())),
                    Some(preview) if preview.reader().is_empty() => preview.bind(reader),
                    _ => {
                        active.preview = Some(PreviewPcm::new(
                            reader,
                            (active.recording.sample_rate, active.recording.channels),
                        ));
                    }
                }
                return Ok(Reply::Audio(
                    active
                        .preview
                        .as_mut()
                        .map_or_else(Vec::new, PreviewPcm::take),
                ));
            }
            Action::Finish => self.finish(None)?,
            Action::InterruptForRestart(restore) => {
                if restore {
                    self.restore_after_restart_failure()?;
                } else if self.restart.is_none() {
                    let running = self.active.as_ref().filter(|active| !active.paused);
                    let (restart, reason) = match running {
                        Some(active) => (
                            Restart::Recording {
                                owner: active.recording.owner_id.clone(),
                                id: active.recording.id.clone(),
                            },
                            "meeting_app_restarting_live",
                        ),
                        None => (Restart::Idle, "meeting_app_restarting"),
                    };
                    self.finish(Some(reason.into()))?;
                    self.restart = Some(restart);
                }
                return Ok(Reply::Active(self.active.is_some()));
            }
            Action::Active => return Ok(Reply::Active(self.active.is_some())),
        }
        self.state().map(Reply::State)
    }

    fn restore_after_restart_failure(&mut self) -> Result<(), String> {
        let Some(Restart::Recording { owner, id }) = self.restart.take() else {
            return Ok(());
        };
        let mut recording = self.store.resumable(&owner, &id)?;
        recording.error = Some("meeting_app_restart_failed".into());
        self.cached_recordings = None;
        self.store.save(&recording)?;
        if self.owner.as_deref() == Some(&owner) {
            self.resume_interrupted(&owner, &id, None)?;
        }
        Ok(())
    }

    fn resume_interrupted(
        &mut self,
        owner: &str,
        id: &str,
        selected: Option<&str>,
    ) -> Result<(), String> {
        self.authorize(owner)?;
        if self.restart.is_some() {
            return Err("meeting_already_recording".into());
        }
        let recorded = self.store.resumable(owner, id)?;
        let pinned = selected.or(recorded.input_id.as_deref());
        let format = (recorded.sample_rate, recorded.channels);
        let input_error = |error| {
            if pinned.is_some() {
                "input_unavailable".into()
            } else {
                error
            }
        };
        let capture = Capture::new(pinned, Some(format)).map_err(input_error)?;
        capture.prepare().map_err(input_error)?;
        // Only reopen the manifest after the backend starts the chosen device.
        self.cached_recordings = None;
        let recording = self
            .store
            .reopen_with_input(owner, id, Some(capture.input_id.clone()))?;
        let preview = (recording.transport_mode.as_deref() == Some("live"))
            .then(|| PreviewPcm::new(String::new(), format));
        capture.accept_samples();
        self.active = Some(Active {
            capture,
            recording,
            pending: Vec::new(),
            last_audio: crate::capture_clock::now(),
            audio_level: 0.0,
            zero_samples: 0,
            input_fallback: false,
            probed_gap: false,
            paused: false,
            preview,
        });
        (self.on_active)(true);
        Ok(())
    }

    fn set_input(&mut self, id: &str, input_id: &str) -> Result<(), String> {
        let active = self
            .active
            .as_mut()
            .filter(|active| active.recording.id == id)
            .ok_or("meeting_not_recording")?;
        if active.capture.input_id == input_id {
            active.input_fallback = false;
            return Ok(());
        }
        let format = (active.recording.sample_rate, active.recording.channels);
        let replacement =
            Capture::new(Some(input_id), Some(format)).map_err(|_| "input_unavailable")?;
        if active.paused {
            replacement.pause()
        } else {
            replacement.prepare()
        }
        .map_err(|_| "input_unavailable")?;

        active.switch(&self.store, replacement, false)
    }

    fn drain(&mut self) -> Result<(), String> {
        self.drain_with(Capture::fallback)
    }

    fn drain_with(
        &mut self,
        fallback: impl FnOnce(&str, (u32, u16)) -> Option<Capture>,
    ) -> Result<(), String> {
        let Some(active) = self.active.as_mut() else {
            return Ok(());
        };
        if active.paused {
            return Ok(());
        }
        active.read_input(&self.store, fallback)?;
        flush_pending(
            &self.store,
            &mut active.recording,
            &mut active.pending,
            false,
        )?;
        if active.recording.remaining_ms() == 0 {
            self.finish(None)?;
        }
        Ok(())
    }

    fn finish(&mut self, error: Option<String>) -> Result<(), String> {
        let Some(mut active) = self.active.take() else {
            return Ok(());
        };
        self.cached_recordings = None;
        let Capture {
            stream, receiver, ..
        } = active.capture;
        drop(stream);
        (self.on_active)(false);
        // A full channel or backend error may precede the worker reading already
        // accepted packets. Save them, but never splice post-sleep audio across a gap.
        let interrupted = error.as_deref() == Some("meeting_audio_capture_interrupted");
        while let Ok((samples, received_at)) = receiver.try_recv() {
            if interrupted && received_at.saturating_sub(active.last_audio) > MAX_PACKET_GAP {
                break;
            }
            active.last_audio = received_at;
            push_preview(
                &active.recording,
                active.pending.len(),
                &mut active.preview,
                &samples,
            );
            active.pending.extend(samples);
        }
        self.preview_tail = active
            .preview
            .filter(|reader| !reader.reader().is_empty())
            .map(|reader| (active.recording.id.clone(), reader));
        if !active.pending.is_empty() {
            if let Err(failure) = flush_pending(
                &self.store,
                &mut active.recording,
                &mut active.pending,
                true,
            ) {
                let _ = self
                    .store
                    .finish(&mut active.recording, Some(failure.clone()));
                return Err(failure);
            }
        }
        self.store.finish(&mut active.recording, error)
    }
}

#[cfg(test)]
mod tests;
