//! The job lifecycle after a command starts: kill reaching the whole tree, the restart check's
//! three outcomes, the completion notice's exactly-once rule, retention, and cancellation by the
//! command id. The runner's own spawning and foreground window are in `shell_runner_test.rs`.

use crate::shell_job::{cancel as cancel_command, event, resume, settle_all};
use crate::shell_jobs::{Job, JobStatus, Jobs};
use crate::shell::SHELL_MAX_FINISHED_JOBS;
use crate::shell_runner::{Notify, Runner};
use crate::shell_test_support::{args, run_job, run_shell, sandbox, wait_done};
use serde_json::json;

#[test]
fn kill_ends_the_job_and_its_children() {
    let (runner, root) = sandbox("kill");
    let result = run_shell(
        &runner,
        // A subshell that would outlive its parent: `kill_tree` has to reach the group.
        "sleep 30 & sleep 30; echo never",
        args(json!({"background": true})),
    )
    .unwrap();
    let id = result["jobId"].as_str().unwrap().to_owned();
    // Give the children a moment to exist before the group signal.
    std::thread::sleep(std::time::Duration::from_millis(200));
    let killed = run_job(&runner, "kill", args(json!({"jobId": id}))).unwrap();
    assert_eq!(killed["running"], false);
    assert!(killed["exitCode"].is_null());
    let state = runner.state.lock().unwrap();
    assert_eq!(state.jobs.get(&id).unwrap().status, JobStatus::Killed);
    drop(state);
    let listed = run_job(&runner, "list", args(json!({}))).unwrap();
    assert_eq!(listed["jobs"][0]["status"], "killed");
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn restart_marks_a_vanished_process_lost_with_no_exit_code() {
    let (_runner, root) = sandbox("restart-lost");
    // A record written by hand for a pid that no longer exists, as a crashed client would leave it.
    let mut jobs = Jobs::default();
    let dir = root.join("jobs/job-dead");
    std::fs::create_dir_all(&dir).unwrap();
    jobs.items.push(Job {
        id: "job-dead".into(),
        command: "false".into(),
        workdir: root.clone(),
        started_ms: 1,
        pid: 999_999,
        start_token: String::new(),
        log_path: dir.join("output.log"),
        notify: true,
        notified: false,
        status: JobStatus::Running,
        exit_code: None,
        stdin: false,
        connection_id: "con_shell".into(),
        revision: 3,
        next_notice: None,
        elevated: false,
        justification: None,
    });
    jobs.save(&root.join("jobs.json")).unwrap();
    let restored = Runner::new(root.join("jobs.json"), root.join("jobs"));
    let (adopted, finished, lost) = resume(&restored);
    assert_eq!((adopted, finished, lost), (0, 0, 1));
    let state = restored.state.lock().unwrap();
    let job = state.jobs.get("job-dead").unwrap();
    assert_eq!(job.status, JobStatus::Lost);
    assert_eq!(job.exit_code, None);
    drop(state);
    // The completion event says lost, and does not invent a code.
    let event = event(
        &restored
            .state
            .lock()
            .unwrap()
            .jobs
            .get("job-dead")
            .unwrap()
            .clone(),
    );
    assert_eq!(event["status"], "lost");
    assert!(event["exitCode"].is_null());
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn restart_reads_the_exit_file_for_a_job_that_ended_while_the_client_was_away() {
    let (_runner, root) = sandbox("restart-exit");
    let mut jobs = Jobs::default();
    let dir = root.join("jobs/job-ended");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("output.log"), "run").unwrap();
    std::fs::write(dir.join("output.exit"), "42").unwrap();
    jobs.items.push(Job {
        id: "job-ended".into(),
        command: "build".into(),
        workdir: root.clone(),
        started_ms: 1,
        pid: 999_999,
        start_token: String::new(),
        log_path: dir.join("output.log"),
        notify: true,
        notified: false,
        status: JobStatus::Running,
        exit_code: None,
        stdin: false,
        connection_id: "con_shell".into(),
        revision: 3,
        next_notice: None,
        elevated: false,
        justification: None,
    });
    jobs.save(&root.join("jobs.json")).unwrap();
    let restored = Runner::new(root.join("jobs.json"), root.join("jobs"));
    let (adopted, finished, lost) = resume(&restored);
    assert_eq!((adopted, finished, lost), (0, 1, 0));
    let state = restored.state.lock().unwrap();
    let job = state.jobs.get("job-ended").unwrap();
    assert_eq!(job.status, JobStatus::Done);
    assert_eq!(job.exit_code, Some(42));
    assert!(!job.notified);
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn a_local_emit_is_not_a_receipt_and_unconfirmed_jobs_survive_restart() {
    let (runner, root) = sandbox("notify");
    let result = run_shell(&runner, "printf done", args(json!({"background": true}))).unwrap();
    let id = result["jobId"].as_str().unwrap().to_owned();
    let _ = wait_done(&runner, &id);
    let seen = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
    let sink = seen.clone();
    let notify: Notify = std::sync::Arc::new(move |job: &Job| {
        sink.lock().unwrap().push(job.id.clone());
        false
    });
    settle_all(&runner, &notify);
    settle_all(&runner, &notify);
    assert_eq!(*seen.lock().unwrap(), vec![id.clone()]);
    let restored = Runner::new(root.join("jobs.json"), root.join("jobs"));
    resume(&restored);
    settle_all(&restored, &notify);
    assert_eq!(seen.lock().unwrap().len(), 2);
    let receipt = |connection, revision, outcome| {
        crate::shell_job::notice(&restored, &id, connection, revision, outcome)
    };
    assert!(receipt("other", 3, Some(true)).is_err());
    assert!(receipt("con_shell", 4, Some(true)).is_err());
    assert_eq!(receipt("con_shell", 3, None).unwrap()["outputTail"], "done");
    assert!(!Jobs::load(&restored.jobs_file).get(&id).unwrap().notified);
    receipt("con_shell", 3, Some(true)).unwrap();
    resume(&restored);
    settle_all(&restored, &notify);
    assert_eq!(seen.lock().unwrap().len(), 2);
    assert!(Jobs::load(&restored.jobs_file).get(&id).unwrap().notified);
    let _ = std::fs::remove_dir_all(root);
}

fn finished_job(runner: &Runner, index: usize) -> Job {
    let id = format!("job-{index:x}-0000");
    let dir = runner.jobs_root.join(&id);
    std::fs::create_dir(&dir).unwrap();
    std::fs::write(dir.join("output.log"), "saved").unwrap();
    Job {
        id,
        command: "echo".into(),
        workdir: runner.jobs_root.clone(),
        started_ms: index as u64,
        pid: 0,
        start_token: String::new(),
        log_path: dir.join("output.log"),
        notify: false,
        notified: false,
        status: JobStatus::Done,
        exit_code: Some(0),
        stdin: false,
        connection_id: "con_shell".into(),
        revision: 3,
        next_notice: None,
        elevated: false,
        justification: None,
    }
}

#[test]
fn retention_keeps_running_jobs_and_drops_the_oldest_finished_ones() {
    let (runner, root) = sandbox("retention");
    let notify: Notify = std::sync::Arc::new(|_| panic!("no notices requested"));
    let unknown = finished_job(&runner, 500); // e.g. awaiting elevation before registration
    let mut running = finished_job(&runner, 0);
    running.status = JobStatus::Running;
    running.pid = std::process::id();
    {
        let mut state = runner.state.lock().unwrap();
        state.jobs.items.push(running.clone());
        state.commands.insert("cmd".into(), "job-1-0000".into());
        state
            .jobs
            .items
            .extend((1..=51).rev().map(|i| finished_job(&runner, i)));
    }
    settle_all(&runner, &notify);
    assert!(!runner.jobs_root.join("job-1-0000").exists());
    assert!(runner.state.lock().unwrap().commands.is_empty());
    assert_eq!(
        Jobs::load(&runner.jobs_file).items.len(),
        SHELL_MAX_FINISHED_JOBS + 1
    );
    runner
        .state
        .lock()
        .unwrap()
        .jobs
        .items
        .extend((52..=151).map(|i| finished_job(&runner, i)));
    settle_all(&runner, &notify);
    settle_all(&runner, &notify);
    let jobs = Jobs::load(&runner.jobs_file);
    assert_eq!(jobs.items.len(), SHELL_MAX_FINISHED_JOBS + 1);
    assert!(jobs.get(&running.id).is_some() && running.log_path.exists());
    assert!(jobs.get("job-66-0000").unwrap().log_path.exists()); // 102..=151
    assert!(!runner.jobs_root.join("job-65-0000").exists());
    assert!(unknown.log_path.exists());
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn retention_after_restart_waits_for_the_lost_job_notice() {
    let (runner, root) = sandbox("retention-restart");
    let mut jobs = Jobs::default();
    jobs.items
        .extend((0..=52).map(|i| finished_job(&runner, i)));
    jobs.items[0].notify = true;
    jobs.items[0].status = JobStatus::Running;
    let log = jobs.items[0].log_path.clone();
    jobs.save(&runner.jobs_file).unwrap();
    // The previous process removed a directory before its new index landed.
    std::fs::remove_dir_all(runner.jobs_root.join(&jobs.items[1].id)).unwrap();
    assert_eq!(resume(&runner), (0, 0, 1));
    let unavailable: Notify = std::sync::Arc::new(|_| false);
    settle_all(&runner, &unavailable);
    assert!(log.exists());
    assert!(!jobs.items[2].log_path.exists());
    assert_eq!(Jobs::load(&runner.jobs_file).items.len(), 51);
    let id = &jobs.items[0].id;
    let report = crate::shell_job::notice(&runner, id, "con_shell", 3, None).unwrap();
    assert_eq!(report["status"], "lost");
    assert_eq!(report["outputTail"], "saved");
    crate::shell_job::notice(&runner, id, "con_shell", 3, Some(true)).unwrap();
    settle_all(&runner, &unavailable);
    assert!(!log.exists());
    assert_eq!(Jobs::load(&runner.jobs_file).items.len(), 50);
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn retention_skips_ambiguous_directories_and_retries_when_work_finishes() {
    let (runner, root) = sandbox("retention-boundaries");
    let notify: Notify = std::sync::Arc::new(|_| false);
    let mut jobs = Jobs::default();
    jobs.items
        .extend((0..=55).map(|i| finished_job(&runner, i)));
    let outside = root.join("outside");
    std::fs::create_dir(&outside).unwrap();
    std::fs::write(outside.join("output.log"), "untouched").unwrap();
    jobs.items[0].log_path = outside.join("output.log");
    jobs.items[1].id = "../outside".into();
    jobs.items[1].log_path = runner.jobs_root.join("../outside/output.log");
    jobs.items.push(jobs.items[2].clone());
    jobs.items[3].status = JobStatus::Killed;
    jobs.items[3].pid = std::process::id(); // a kill that did not stop the process
    let extra = jobs.items[4].log_path.with_file_name("unrecognised");
    std::fs::write(&extra, "keep").unwrap();
    let log = jobs.items[4].log_path.clone();
    jobs.items[5].log_path.set_file_name("other.log");
    runner.state.lock().unwrap().jobs = jobs;
    settle_all(&runner, &notify);
    assert_eq!(
        std::fs::read(outside.join("output.log")).unwrap(),
        b"untouched"
    );
    for index in 0..6 {
        assert!(runner
            .jobs_root
            .join(format!("job-{index}-0000/output.log"))
            .exists());
    }
    std::fs::remove_file(extra).unwrap();
    settle_all(&runner, &notify);
    assert!(log.exists()); // no repeated filesystem work on unchanged ticks
    runner
        .state
        .lock()
        .unwrap()
        .jobs
        .items
        .push(finished_job(&runner, 56));
    settle_all(&runner, &notify);
    assert!(!log.exists());
    assert_eq!(Jobs::load(&runner.jobs_file).items.len(), 56);
    std::fs::remove_dir_all(root).unwrap();
}

#[cfg(unix)]
#[test]
fn retention_rejects_links_to_job_directories_and_contents() {
    use std::os::unix::fs::symlink;
    let (runner, root) = sandbox("retention-symlink");
    let mut jobs = Jobs::default();
    jobs.items
        .extend((0..=51).map(|i| finished_job(&runner, i)));
    let first = runner.jobs_root.join(&jobs.items[0].id);
    let outside = root.join("outside");
    std::fs::rename(&first, &outside).unwrap();
    symlink(&outside, &first).unwrap();
    let log = &jobs.items[1].log_path;
    std::fs::remove_file(log).unwrap();
    symlink(outside.join("output.log"), log).unwrap();
    assert!(jobs.prune(50, &runner.jobs_root).is_empty());
    assert!(first.is_symlink() && jobs.items[1].log_path.is_symlink());
    assert_eq!(std::fs::read(outside.join("output.log")).unwrap(), b"saved");
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn a_command_id_maps_to_the_job_so_a_late_cancel_still_reaches_it() {
    let (runner, root) = sandbox("cancel");
    let result = run_shell(
        &runner,
        "sleep 30; echo never",
        args(json!({"background": true})),
    )
    .unwrap();
    assert_eq!(result["status"], "running");
    assert!(cancel_command(&runner, "cmd_1"));
    {
        let state = runner.state.lock().unwrap();
        assert_eq!(state.jobs.items[0].status, JobStatus::Killed);
    }
    assert!(!cancel_command(&runner, "cmd_1"));
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn restart_adopts_a_live_process_and_notes_its_completion() {
    let (runner, root) = sandbox("restart-adopt");
    let result = run_shell(
        &runner,
        "sleep 5",
        args(json!({"background": true, "notify": false})),
    )
    .unwrap();
    let id = result["jobId"].as_str().unwrap().to_owned();
    // A second runner on the same jobs file is what the next client start builds: it holds no child
    // handle, only the record, and has to decide from pid plus start token.
    let restored = Runner::new(root.join("jobs.json"), root.join("jobs"));
    let (adopted, finished, lost) = resume(&restored);
    assert_eq!((adopted, finished, lost), (1, 0, 0));
    let pid = {
        let state = restored.state.lock().unwrap();
        assert_eq!(state.jobs.get(&id).unwrap().status, JobStatus::Running);
        state.jobs.get(&id).unwrap().pid
    };
    // The adopted record is not waiting on a child, so killing it goes by pid.
    let killed = run_job(&restored, "kill", args(json!({"jobId": id})));
    assert_eq!(killed.unwrap()["running"], false);
    assert_eq!(
        restored.state.lock().unwrap().jobs.get(&id).unwrap().status,
        JobStatus::Killed
    );
    // The original runner still holds the child; reaping it is this test's job, as the client's own
    // live handle would be reaped by `settle` after a normal kill.
    let _ = cancel_command(&runner, "cmd_1");
    for _ in 0..40 {
        if !crate::shell_process::alive(pid, "") {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn shell_jobs_are_scoped_before_prefix_matching_and_legacy_jobs_are_read_only() {
    let (runner, root) = sandbox("scope");
    let mut foreign = finished_job(&runner, 0x11);
    foreign.connection_id = "other".into();
    let mut old = finished_job(&runner, 0x12);
    old.revision = 2;
    let mut legacy = serde_json::to_value(finished_job(&runner, 3)).unwrap();
    legacy.as_object_mut().unwrap().remove("revision");
    let current = finished_job(&runner, 1);
    runner.state.lock().unwrap().jobs.items = vec![
        current, foreign, old, serde_json::from_value(legacy).unwrap(),
    ];
    let list = run_job(&runner, "list", json!({})).unwrap();
    assert_eq!(list["jobs"].as_array().unwrap().len(), 2);
    let call = |action, id: &str| run_job(&runner, action, json!({"jobId": id}));
    assert_eq!(call("log", "job-1").unwrap()["output"], "saved");
    assert_eq!(call("status", "job-3").unwrap()["output"], "saved");
    for id in ["job-11-0000", "job-12-0000"] {
        for action in ["status", "log", "wait", "write", "kill"] {
            assert_eq!(call(action, id), Err("job_not_found"));
        }
    }
    for action in ["write", "kill"] {
        assert_eq!(call(action, "job-3"), Err("job_not_found"));
    }
    std::fs::remove_dir_all(root).unwrap();
}
