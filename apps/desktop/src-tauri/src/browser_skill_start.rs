use super::{
    choices, identifier, notify, ops, BrowserSkillState, Bsk, Daemon, Engine, Selection, Session,
    LIMIT, NEXT, QUICK,
};
use crate::local_files_text::now_ms;
use crate::task_browser::Scope;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

pub(super) fn start(
    app: &AppHandle,
    cli: &Bsk,
    scope: &Scope,
    selected: &Selection,
    daemon: Daemon,
    cancel: &AtomicBool,
) -> Result<Value, String> {
    scope.require(app)?;
    if !choices(app, &scope.context, &[]).contains(selected) {
        return Err("permission_denied".into());
    }
    if cli.ready_daemon()? != daemon {
        return Err("browser_disconnected".into());
    }
    let mut nonce = [0u8; 16];
    getrandom::fill(&mut nonce).map_err(|_| "operation_failed")?;
    let id = format!("bsk-session-{:032x}", u128::from_le_bytes(nonce));
    let state = app.state::<BrowserSkillState>();
    {
        let mut state = state.lock().map_err(|_| "read_failed")?;
        if state.sessions.len() + state.starting >= LIMIT {
            return Err("operation_failed".into());
        }
        state.starting += 1;
    }
    let sequence = NEXT.fetch_add(1, Ordering::Relaxed);
    let stamp = now_ms();
    // A tracked start suppresses upstream skill-sync and lets us clean up an interrupted start.
    let ticket = format!(
        "{}:{:08x}-{:04x}-4000-8000-{:012x}",
        stamp + 90_000,
        std::process::id(),
        sequence as u16,
        stamp
    );
    let mut argv = vec![
        "session",
        "start",
        "--browser",
        &selected.profile.id,
        "--request-id",
        &ticket,
        "--no-focus",
        "--agent-name",
        "Yonder",
        "--controller-color",
        "#2684ff",
    ];
    if selected.private {
        argv.push("--incognito");
    }
    let result = (|| {
        cli.json(
            &["session", "request", &ticket, "--prepare"],
            QUICK,
            Some(cancel),
        )?;
        let raw = cli.json(&argv, Duration::from_secs(22), Some(cancel))?;
        if cli.daemon().as_ref() != Some(&daemon) {
            return Err("browser_session_not_found".into());
        }
        if raw["browser_instance_id"] != selected.profile.id {
            return Err("permission_denied".into());
        }
        let upstream = raw["session_id"]
            .as_str()
            .and_then(identifier)
            .ok_or("operation_failed")?
            .to_string();
        let tabs = ops::tabs(cli, &upstream, cancel)?;
        let [initial_tab] = tabs.as_slice() else {
            return Err("permission_denied".into());
        };
        if !ops::blank(&initial_tab.url) {
            return Err("permission_denied".into());
        }
        if selected.profile.engine == Engine::Edge && initial_tab.url.is_empty() {
            // Edge may report a pending blank page first. Wait for that exact
            // owned tab to commit before exposing a session to navigation.
            let deadline = Instant::now() + Duration::from_secs(3);
            loop {
                std::thread::sleep(Duration::from_millis(125));
                let remaining = deadline.saturating_duration_since(Instant::now());
                if remaining.is_zero() {
                    return Err("operation_failed".into());
                }
                match ops::tabs_for(cli, &upstream, cancel, remaining)?.as_slice() {
                    [tab] if tab.id == initial_tab.id && tab.active == initial_tab.active => {
                        match tab.url.as_str() {
                            "about:blank" => break,
                            "" => {}
                            _ => return Err("permission_denied".into()),
                        }
                    }
                    _ => return Err("permission_denied".into()),
                }
            }
        }
        scope.require(app)?;
        if !choices(app, &scope.context, &[]).contains(selected) {
            return Err("permission_denied".into());
        }
        if cancel.load(Ordering::SeqCst) {
            return Err("cancelled".into());
        }
        cli.json(
            &["session", "request", &ticket, "--claim"],
            QUICK,
            Some(cancel),
        )?;
        Ok::<Session, String>(Session {
            scope: scope.clone(),
            engine: selected.profile.engine,
            upstream,
            daemon: daemon.clone(),
            owned_tabs: HashSet::from([initial_tab.id]),
            approved: HashSet::new(),
            refs: HashMap::new(),
            observation: None,
            pending_origin: None,
            url: String::new(),
            title: String::new(),
            busy: false,
        })
    })();
    let mut state = state.lock().map_err(|_| "read_failed")?;
    state.starting -= 1;
    match result {
        Ok(item) if !state.selected.contains(selected) => {
            drop(state);
            if cli.daemon().as_ref() == Some(&daemon) {
                let _ = cli.json(&["session", "stop", &item.upstream], QUICK, None);
            }
            Err("permission_denied".into())
        }
        Ok(item) => {
            let row = item.known(scope, &id);
            state.sessions.insert(id.clone(), item);
            drop(state);
            notify(app);
            Ok(json!({"kind":"browser_session","sessionId":id,
                "provider": selected.profile.engine.provider().id(),"sessions":[row]}))
        }
        Err(error) => {
            drop(state);
            if cli.daemon().as_ref() == Some(&daemon) {
                let _ = cli.json(&["session", "request", &ticket, "--cancel"], QUICK, None);
            }
            Err(error)
        }
    }
}
