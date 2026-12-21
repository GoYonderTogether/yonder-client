//! Never persist pre-edit contents where a device-wide file read could retrieve them.
//! The mutation lock also serializes version checks, insertion and consumption.
use super::{resolve, write, Context, Grant};
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::time::{Duration, Instant};

const MAX_EDITS: usize = 32;
const MAX_BYTES: usize = 64 * 1024 * 1024;
const TTL: Duration = Duration::from_secs(24 * 60 * 60);

struct Edit {
    id: String,
    deadline: Instant,
    owner: String,
    device: String,
    grant: Grant,
    path: String,
    target: PathBuf,
    before: Vec<u8>,
    after_hash: String,
}

pub(super) struct History(VecDeque<Edit>);

impl History {
    pub(super) const fn new() -> Self {
        Self(VecDeque::new())
    }

    pub(super) fn prune(&mut self) {
        let mut bytes = self
            .0
            .iter()
            .map(|edit| edit.before.capacity())
            .sum::<usize>();
        while self.0.front().is_some_and(|edit| {
            Instant::now() >= edit.deadline || self.0.len() > MAX_EDITS || bytes > MAX_BYTES
        }) {
            bytes -= self.0.pop_front().unwrap().before.capacity();
        }
    }

    pub(super) fn record(
        &mut self,
        grant: &Grant,
        context: &Context,
        path: &str,
        target: PathBuf,
        before: Vec<u8>,
        result: &mut Value,
    ) {
        let mut random = [0; 16];
        if getrandom::fill(&mut random).is_err() {
            return;
        }
        let id = format!("edit-{:032x}", u128::from_le_bytes(random));
        self.0.push_back(Edit {
            id: id.clone(),
            deadline: Instant::now() + TTL,
            owner: context.owner_id.clone(),
            device: context.device_id.clone(),
            grant: grant.clone(),
            path: path.to_owned(),
            target,
            before,
            after_hash: result["hash"].as_str().unwrap().to_owned(),
        });
        self.prune();
        result["recoveryId"] = json!(id);
    }

    pub(super) fn undo(
        &mut self,
        id: &str,
        grant: &Grant,
        context: &Context,
        path: &str,
        cancelled: &AtomicBool,
        expires: u64,
    ) -> Result<Value, &'static str> {
        let index = self
            .0
            .iter()
            .position(|edit| edit.id == id)
            .ok_or("not_found")?;
        let edit = &self.0[index];
        if edit.owner != context.owner_id
            || edit.device != context.device_id
            || edit.grant.connection_id != grant.connection_id
            || edit.grant.scope != grant.scope
            || edit.grant.root != grant.root
            || edit.grant.revision != grant.revision
            || grant.owner_id != edit.owner
            || grant.device_id != edit.device
        {
            return Err("permission_denied");
        }
        if resolve(grant, &edit.path, false)? != edit.target {
            return Err("conflict");
        }
        if !path.is_empty() && resolve(grant, path, false)? != edit.target {
            return Err("path_invalid");
        }
        let content = std::str::from_utf8(&edit.before).map_err(|_| "unsupported_file")?;
        let args = json!({"content":content, "expectedHash":edit.after_hash});
        let (mut result, _) = write(
            "restore",
            &edit.path,
            &edit.target,
            &args,
            cancelled,
            expires,
        )?;
        result["kind"] = json!("restore");
        self.0.remove(index);
        Ok(result)
    }
}

#[test]
fn history_evicts_oldest_and_expired_edits() {
    let context = Context {
        owner_id: "owner".into(),
        device_id: "device".into(),
        session_id: "session".into(),
    };
    let grant = Grant {
        owner_id: context.owner_id.clone(),
        device_id: context.device_id.clone(),
        connection_id: "connection".into(),
        root: PathBuf::new(),
        scope: "device".into(),
        connector_id: "computer-control".into(),
        capabilities: Default::default(),
        revision: 1,
    };
    let mut history = History::new();
    for i in 0..=MAX_EDITS {
        history.record(
            &grant,
            &context,
            "file",
            PathBuf::from("file"),
            vec![i as u8],
            &mut json!({"hash":"after"}),
        );
    }
    assert_eq!(history.0.len(), MAX_EDITS);
    assert_eq!(history.0[0].before, [1]);
    history.0[0].deadline = Instant::now();
    history.prune();
    assert_eq!(history.0[0].before, [2]);
}
