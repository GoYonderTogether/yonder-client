//! The terminal jobs a device owns, written to `jobs.json` in the app's local data directory.
//!
//! A job outlives the command that started it: the process keeps running after the foreground
//! window, and the record is what a later `shell_job` call — or the next client start — reads
//! (TOOLS-V3 §4). The record holds exactly the fields the restart check needs: the command, the
//! working directory, the start time, the process and its start token, the log, whether the
//! completion was reported, and the state.
//!
//! The store does not write itself on every mutation: the runner owns the file and persists after
//! each change. That keeps the window between "process started" and "record on disk" as small as
//! one call, which is what a restart has to survive.

use crate::local_files_text::link_like;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub id: String,
    pub command: String,
    pub workdir: PathBuf,
    /// Unix milliseconds when the process was spawned.
    pub started_ms: u64,
    pub pid: u32,
    /// The process's own start time; guards against the OS handing its pid to another process.
    pub start_token: String,
    pub log_path: PathBuf,
    /// Passed by the caller; the completion event is sent once, then this is true.
    pub notify: bool,
    pub notified: bool,
    pub status: JobStatus,
    /// Read from the `.exit` file once the process is gone; `None` when it ended by a signal or
    /// the file is missing (`lost`). Never invented.
    pub exit_code: Option<i64>,
    pub stdin: bool,
    /// The connection the command ran under; the completion event goes to that connection.
    pub connection_id: String,
    // Older records remain readable but cannot establish the original grant.
    #[serde(default)]
    pub revision: u64,
    #[serde(skip)]
    pub next_notice: Option<std::time::Instant>,
    /// Whether this command ran with administrator rights (supplement §2). Absent in a record written
    /// before elevation existed, and `false` is exactly right for it.
    #[serde(default)]
    pub elevated: bool,
    /// The user-facing question the owner answered in the system prompt, kept for the run step that
    /// records what was shown (`None` for an ordinary command).
    #[serde(default)]
    pub justification: Option<String>,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum JobStatus {
    Running,
    Done,
    Killed,
    /// The process disappeared with no `.exit` record across a restart: the exit code is unknown.
    Lost,
}

impl JobStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            JobStatus::Running => "running",
            JobStatus::Done => "done",
            JobStatus::Killed => "killed",
            JobStatus::Lost => "lost",
        }
    }
    pub fn finished(self) -> bool {
        self != JobStatus::Running
    }
}

impl Job {
    pub fn matches_grant(&self, connection: &str, revision: u64, allow_legacy_read: bool) -> bool {
        self.connection_id == connection && revision != 0
            && (self.revision == revision || (allow_legacy_read && self.revision == 0))
    }

    /// The first few words, for a list line: enough to recognise the command, never the whole of it.
    pub fn name(&self) -> String {
        let words: Vec<&str> = self.command.split_whitespace().take(6).collect();
        let mut name = words.join(" ");
        if name.chars().count() > 80 {
            name = name.chars().take(80).collect();
        }
        if self.command.split_whitespace().count() > 6 {
            name.push('…');
        }
        name
    }
    pub fn elapsed_ms(&self, now: u64) -> u64 {
        now.saturating_sub(self.started_ms)
    }

    /// Only remove files the runner creates, after checking the entire directory. Never follow
    /// a stored path or recursively remove unrelated files. Leave the original log until last.
    fn remove_files(&self, root: &Path) -> bool {
        let prefix = format!("job-{:x}-", self.started_ms);
        if !self.id.strip_prefix(&prefix).is_some_and(|salt| {
            salt.len() == 4
                && salt
                    .bytes()
                    .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        }) {
            return false;
        }
        let dir = root.join(&self.id);
        if self.log_path.as_os_str() != dir.join("output.log").as_os_str()
            || crate::shell_process::alive(self.pid, &self.start_token)
        {
            return false;
        }
        match fs::symlink_metadata(&dir) {
            Ok(meta) if meta.is_dir() && !link_like(&meta) => {}
            // A previous pass may have removed the directory before jobs.json was saved.
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return true,
            _ => return false,
        }
        let Ok(entries) = fs::read_dir(&dir) else {
            return false;
        };
        let mut files = Vec::new();
        for entry in entries {
            let Ok(entry) = entry else { return false };
            if !entry
                .metadata()
                .is_ok_and(|meta| meta.is_file() && !link_like(&meta))
            {
                return false;
            }
            match entry.file_name().to_str() {
                Some("output.log" | "output.exit" | "command.ps1" | "runner.cmd") => {}
                Some(
                    "command.sh" | "elevated.sh" | "elevated.cmd" | "elevated.marker"
                    | "elevated.pid" | "elevated.group" | "elevation.kill",
                ) if self.elevated => {}
                _ => return false,
            }
            files.push(entry.path());
        }
        // On macOS the launcher may have exited while the privileged wrapper is still running.
        if self.elevated
            && crate::shell_elevation::recorded_pid(&dir)
                .is_some_and(|pid| crate::shell_process::alive(pid, ""))
        {
            return false;
        }
        files.sort_by_key(|file| file == &self.log_path);
        files.iter().all(|file| fs::remove_file(file).is_ok()) && fs::remove_dir(dir).is_ok()
    }
}

/// Every record on this device plus the operations the runner needs.
#[derive(Default)]
pub struct Jobs {
    pub items: Vec<Job>,
    // Failed or protected entries get another pass on completion, notification or restart,
    // without retrying directory reads on every 700 ms watcher tick.
    last_prune: (usize, usize),
}

fn parse(bytes: &[u8]) -> Vec<Job> {
    serde_json::from_slice::<Vec<Job>>(bytes).unwrap_or_default()
}

impl Jobs {
    /// Read `jobs.json`. A missing file is an empty list; a corrupt one is too: the records protect
    /// running work, and a failed parse must not stop the client from starting.
    pub fn load(file: &Path) -> Jobs {
        let items = fs::read(file)
            .map(|bytes| parse(&bytes))
            .unwrap_or_default();
        Jobs {
            items,
            ..Jobs::default()
        }
    }

    pub fn save(&self, file: &Path) -> Result<(), String> {
        let parent = file.parent().ok_or("read_failed")?;
        fs::create_dir_all(parent).map_err(|_| "read_failed".to_string())?;
        let temp = file.with_extension(format!("{}.tmp", std::process::id()));
        let mut options = OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let result = (|| {
            let mut output = options.open(&temp).map_err(|_| "read_failed".to_string())?;
            let bytes = serde_json::to_vec(&self.items).map_err(|_| "read_failed".to_string())?;
            output
                .write_all(&bytes)
                .and_then(|_| output.sync_all())
                .map_err(|_| "read_failed".to_string())?;
            fs::rename(&temp, file).map_err(|_| "read_failed".to_string())
        })();
        if result.is_err() {
            let _ = fs::remove_file(&temp);
        }
        result
    }

    /// Full id, or an unambiguous prefix of one.
    pub fn find(&self, wanted: &str, visible: impl Fn(&Job) -> bool) -> Result<&Job, &'static str> {
        if let Some(job) = self.items.iter().find(|job| visible(job) && job.id == wanted) {
            return Ok(job);
        }
        let matches: Vec<&Job> = self
            .items
            .iter()
            .filter(|job| visible(job) && job.id.starts_with(wanted))
            .collect();
        match matches.len() {
            1 => Ok(matches[0]),
            0 => Err("job_not_found"),
            // A prefix that names two jobs is a question the caller has to answer, not a guess.
            _ => Err("multiple_matches"),
        }
    }

    pub fn get(&self, id: &str) -> Option<&Job> {
        self.items.iter().find(|job| job.id == id)
    }

    pub fn get_mut(&mut self, id: &str) -> Option<&mut Job> {
        self.items.iter_mut().find(|job| job.id == id)
    }

    pub fn running(&self) -> usize {
        self.items
            .iter()
            .filter(|job| job.status == JobStatus::Running)
            .count()
    }

    /// Keep the most recent finished jobs, plus anything that still owes a local notice.
    pub fn prune(&mut self, keep: usize, jobs_root: &Path) -> HashSet<String> {
        let mut dropped = HashSet::new();
        let finished = self.items.iter().filter(|job| job.status.finished());
        let excess = finished.clone().count().saturating_sub(keep);
        if excess == 0 {
            return dropped;
        }
        let pending = finished
            .clone()
            .filter(|job| job.notify && !job.notified)
            .count();
        if self.last_prune == (excess, pending) {
            return dropped;
        }
        self.last_prune = (excess, pending);
        if !fs::symlink_metadata(jobs_root).is_ok_and(|meta| meta.is_dir() && !link_like(&meta)) {
            return dropped;
        }
        let mut ids = HashMap::new();
        let mut dirs = HashMap::new();
        for job in &self.items {
            *ids.entry(job.id.to_ascii_lowercase()).or_insert(0) += 1;
            *dirs.entry(job.log_path.parent()).or_insert(0) += 1;
        }
        let mut finished: Vec<_> = finished.collect();
        finished.sort_by_key(|job| job.started_ms);
        for job in finished.into_iter().take(excess) {
            if (!job.notify || job.notified)
                && ids.get(&job.id) == Some(&1)
                && dirs[&job.log_path.parent()] == 1
                && job.remove_files(jobs_root)
            {
                dropped.insert(job.id.clone());
            }
        }
        self.items.retain(|job| !dropped.contains(&job.id));
        self.last_prune.0 -= dropped.len();
        dropped
    }
}
