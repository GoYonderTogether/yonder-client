// Changes hold the Store lock
// first, so reset, reconnect and picker completion cannot race a grant replacement.
use super::{directory_record as record, AppleResources, Context, Grant};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, MutexGuard,
};

#[derive(Default)]
pub(super) struct Directory {
    picking: Option<Arc<AtomicBool>>,
    retired: std::collections::HashSet<String>,
    listed: bool,
    pub remember: bool,
    pub unavailable: bool,
    pub pending: Option<Arc<Vec<u8>>>,
    pub active: Option<(String, u64, Arc<Vec<u8>>)>,
}

impl Directory {
    pub fn clear(&mut self) {
        if let Some(token) = self.picking.take() {
            token.store(true, Ordering::SeqCst);
        }
        self.pending = None;
        self.listed = false;
        self.unavailable = false;
        self.remember = false;
        if let Some((id, _, _)) = self.active.take() {
            self.retired.insert(id);
        }
    }

    // Never retarget an earlier relative path, even after process restart. The
    // local grant metadata still reserves its connection ID.
    pub fn bind_new(&mut self, id: &str, grants: &[Grant]) -> Result<Arc<Vec<u8>>, String> {
        let selected = self.pending.take().ok_or("permission_denied")?;
        if self.active.is_some()
            || self.retired.contains(id)
            || grants.iter().any(|grant| grant.connection_id == id)
        {
            return Err("permission_denied".into());
        }
        Ok(selected)
    }

    pub fn revoke(&mut self, id: &str) {
        record::forget();
        self.retired.insert(id.to_owned());
        self.clear();
    }

    // An unrelated ready snapshot can arrive between local authorization and
    // publication of the new connection. Once listed, disappearance is revocation.
    pub fn reconcile(&mut self, connections: &[super::Revision]) {
        let Some((id, revision, _)) = self.active.as_ref() else {
            return;
        };
        match connections.iter().find(|item| &item.id == id) {
            Some(item) if item.revision == *revision => self.listed = true,
            None if !self.listed => (),
            _ => self.revoke(id.clone().as_str()),
        }
    }

    pub fn restore(&mut self, context: &Context, grant: &Grant) {
        if self.active.is_some()
            || self.retired.contains(&grant.connection_id)
            || !grant.matches(context)
        {
            return;
        }
        match record::load(context, grant) {
            Ok(Some(bytes)) => {
                self.active = Some((grant.connection_id.clone(), grant.revision, Arc::new(bytes)));
                self.listed = true;
            }
            Ok(None) => self.unavailable = false,
            Err(()) => self.unavailable = true,
        }
    }

    pub fn checked(&mut self, status: i32) -> bool {
        self.unavailable = status != 0;
        if status == 1 {
            self.clear();
            record::forget();
        }
        status == 0
    }

    pub fn selection(&self, grant: &Grant) -> Option<Arc<Vec<u8>>> {
        self.active
            .as_ref()
            .filter(|(id, revision, _)| *id == grant.connection_id && *revision == grant.revision)
            .map(|(_, _, data)| data.clone())
    }
}

impl AppleResources {
    pub(super) fn directory(&self) -> Result<MutexGuard<'_, Directory>, String> {
        self.directory.lock().map_err(|_| "read_failed".into())
    }

    pub(super) async fn choose(&self, remember: bool) -> Result<&'static str, String> {
        let token = Arc::new(AtomicBool::new(false));
        {
            let store = self.lock()?;
            store.require(store.context.as_ref().ok_or("permission_denied")?)?;
            let mut directory = self.directory()?;
            if directory.active.is_some() {
                return Err("permission_denied".into());
            }
            if directory.picking.is_some() {
                return Ok("undetermined");
            }
            directory.pending = None;
            directory.picking = Some(token.clone());
        }
        let result = super::confirmed::pick(token.clone()).await;
        let _store = self.lock()?;
        let mut directory = self.directory()?;
        if token.load(Ordering::SeqCst) {
            return Ok("undetermined");
        }
        directory.picking = None;
        match result {
            Ok(bytes) if !bytes.is_empty() => {
                directory.remember = remember;
                directory.pending = Some(Arc::new(bytes));
                Ok("granted")
            }
            Err(e) if e != "cancelled" => Err(e),
            _ => Ok("undetermined"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_bookmark_is_single_use_and_cannot_replace_an_existing_connection() {
        let mut state = Directory::default();
        let mut grant = Grant {
            owner_id: "o".into(),
            device_id: "d".into(),
            connection_id: "c".into(),
            scope: "device".into(),
            connector_id: "apple-files".into(),
            root: Default::default(),
            capabilities: Default::default(),
            revision: 1,
        };
        state.pending = Some(Arc::new(vec![1]));
        assert!(state.bind_new("c", std::slice::from_ref(&grant)).is_err());
        state.pending = Some(Arc::new(vec![2]));
        let data = state.bind_new("c", &[]).unwrap();
        assert!(state.bind_new("c", &[]).is_err());
        state.active = Some(("c".into(), 1, data));
        assert!(state.selection(&grant).is_some());
        grant.revision = 2;
        assert!(state.selection(&grant).is_none());
        state.revoke("c");
        state.pending = Some(Arc::new(vec![3]));
        assert!(state.bind_new("c", &[]).is_err());
        assert!(state.active.is_none());
    }
}

#[cfg(test)]
#[test]
fn suspension_preserves_the_exact_selection_and_disappearance_clears_it() {
    use super::Revision;
    let mut directory = Directory::default();
    let current = [Revision {
        id: "c".into(),
        revision: 1,
    }];
    directory.active = Some(("c".into(), 1, Arc::new(vec![1])));
    directory.reconcile(&[]);
    directory.reconcile(&current);
    directory.reconcile(&current);
    assert!(directory.active.is_some());
    directory.reconcile(&[]);
    assert!(directory.active.is_none());
    directory.reconcile(&current);
    assert!(directory.active.is_none());
    directory.active = Some(("d".into(), 1, Arc::new(vec![2])));
    directory.reconcile(&[Revision {
        id: "d".into(),
        revision: 2,
    }]);
    assert!(directory.active.is_none());
}

#[cfg(test)]
#[test]
fn restore_after_restart() {
    let context = Context {
        owner_id: "o".into(),
        device_id: "d".into(),
        session_id: "s".into(),
    };
    let mut grant = Grant {
        owner_id: "o".into(),
        device_id: "d".into(),
        connection_id: "c".into(),
        revision: 1,
        connector_id: "apple-files".into(),
        scope: "device".into(),
        root: Default::default(),
        capabilities: Default::default(),
    };
    let mut state = Directory::default();
    state.restore(&context, &grant);
    assert!(state.active.is_none()); // session-only grant
    record::save(&context, &grant, &[1, 2]).unwrap();
    let mut old = context.clone();
    old.session_id = "old".into();
    record::forget_matching(&old, &grant);
    state.restore(&context, &grant);
    assert_eq!(state.selection(&grant).unwrap().as_slice(), &[1, 2]);
    assert!(!state.checked(5)); // provider is unavailable
    assert!(state.unavailable);
    assert!(state.checked(0));
    assert!(!state.unavailable);
    assert!(!state.checked(1)); // expired scope
    assert!(record::load(&context, &grant).unwrap().is_none());
    assert!(state.active.is_none());
    for field in 0..5 {
        record::save(&context, &grant, &[1, 2]).unwrap();
        let mut other = context.clone();
        let mut changed = grant.clone();
        match field {
            0 => other.owner_id = "other".into(),
            1 => other.device_id = "other".into(),
            2 => other.session_id = "other".into(),
            3 => changed.connection_id = "other".into(),
            _ => changed.revision += 1,
        }
        assert!(record::load(&other, &changed).unwrap().is_none());
        assert!(record::load(&context, &grant).unwrap().is_none());
    }
    record::save(&context, &grant, &[2]).unwrap();
    record::forget_matching(&context, &grant);
    assert!(record::load(&context, &grant).unwrap().is_none());
    grant.revision += 1;
    record::save(&context, &grant, &[1]).unwrap();
    let mut restored = Directory::default();
    restored.restore(&context, &grant);
    restored.reconcile(&[]);
    assert!(restored.active.is_none());
    assert!(record::load(&context, &grant).unwrap().is_none());
}
