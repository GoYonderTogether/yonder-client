use super::*;
use crate::local_files_mutations::nonce;
use crate::local_files_text::hash;
use std::sync::{atomic::Ordering, Mutex};

// `execute()` intentionally rejects overlapping scans (`search`/`index`/`grep`) with a process-wide
// `SCAN.try_lock()`. Serialize tests that invoke scan operations so parallel test threads do not
// collide on that guard.
static SCAN_TEST_LOCK: Mutex<()> = Mutex::new(());

#[test]
fn search_paths_use_posix_for_folders_and_preserve_native_device_paths() {
    assert_eq!(
        search_result_path(Path::new(r"sub\file.txt"), true),
        "sub/file.txt"
    );
    assert_eq!(
        search_result_path(Path::new(r"C:\data\file.txt"), false),
        r"C:\data\file.txt"
    );
}
use crate::local_files_store::Capabilities;
#[test]
fn whole_device_fixture_create_cas_delete_restore_and_old_folder_scope() {
    let _scan_guard = SCAN_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let root = std::env::temp_dir().join(format!("yonder-modify-fixture-{}", nonce()));
    fs::create_dir_all(&root).unwrap();
    let root = root.canonicalize().unwrap();
    let recovery = root.join("recovery");
    let context = Context {
        owner_id: "mem_test".into(),
        device_id: "dev_test".into(),
        session_id: "ses_test".into(),
    };
    let read = Grant {
        owner_id: context.owner_id.clone(),
        device_id: context.device_id.clone(),
        connection_id: "con_read".into(),
        root: PathBuf::new(),
        scope: "device".into(),
        connector_id: "local-files".into(),
        capabilities: Capabilities { file_tools: false, ..Capabilities::default() },
        revision: 2,
    };
    let write = Grant {
        connection_id: "con_write".into(),
        connector_id: "computer-control".into(),
        capabilities: Capabilities { file_tools: true, ..Capabilities::default() },
        ..read.clone()
    };
    let cancel = AtomicBool::new(false);
    let path = root.join("fixture.txt").to_string_lossy().into_owned();
    let call = |grant: &Grant, op: &str, path: &str, args: Value| {
        execute(
            grant,
            &context,
            op,
            path,
            &args,
            &recovery,
            &cancel,
            u64::MAX,
        )
    };
    let created = call(&write, "create", &path, json!({"content":"one"})).unwrap();
    assert_eq!(created["hash"], hash(b"one"));
    assert_eq!(
        call(&write, "create", &path, json!({"content":"overwrite"})),
        Err("already_exists")
    );
    assert_eq!(
        call(
            &write,
            "edit",
            &path,
            json!({"content":"two","expectedHash":hash(b"unread")})
        ),
        Err("conflict")
    );
    let edited = call(
        &write,
        "edit",
        &path,
        json!({"content":"two","expectedHash":hash(b"one")}),
    )
    .unwrap();
    assert_eq!(
        call(&read, "read", &path, json!({})).unwrap()["content"],
        "two"
    );
    assert_eq!(
        call(&read, "delete", &path, json!({"expectedHash":hash(b"two")})),
        Err("permission_denied")
    );
    let undo = json!({"recoveryId": edited["recoveryId"]});
    assert!(edited["recoveryId"].as_str().unwrap().starts_with("edit-"));
    assert_eq!(call(&write, "restore", &path, json!({})), Err("not_found"));
    let other = Grant { connection_id: "other".into(), ..write.clone() };
    assert_eq!(call(&other, "restore", "", undo.clone()), Err("permission_denied"));
    for other in [
        Context { owner_id: "other".into(), ..context.clone() },
        Context { device_id: "other".into(), ..context.clone() },
    ] {
        assert_eq!(
            execute(&write, &other, "restore", "", &undo, &recovery, &cancel, u64::MAX),
            Err("permission_denied")
        );
    }
    fs::write(&path, "user").unwrap();
    assert_eq!(call(&write, "restore", "", undo.clone()), Err("conflict"));
    assert_eq!(fs::read_to_string(&path).unwrap(), "user");
    fs::write(&path, "two").unwrap();
    let restored = call(&write, "restore", "", undo.clone()).unwrap();
    assert_eq!(restored, json!({"kind":"restore","path": path,"hash":hash(b"one")}));
    assert_eq!(fs::read_to_string(&path).unwrap(), "one");
    assert_eq!(call(&write, "restore", "", undo), Err("not_found"));
    fs::write(&path, "two").unwrap();
    let deleted = call(
        &write,
        "delete",
        &path,
        json!({"expectedHash":hash(b"two")}),
    )
    .unwrap();
    assert!(!Path::new(&path).exists());
    assert_eq!(
        call(
            &write,
            "restore",
            root.join("wrong-target.txt").to_str().unwrap(),
            json!({"recoveryId":deleted["recoveryId"]})
        ),
        Err("path_invalid")
    );
    call(
        &write,
        "restore",
        "",
        json!({"recoveryId":deleted["recoveryId"]}),
    )
    .unwrap();
    assert_eq!(fs::read_to_string(&path).unwrap(), "two");
    let deleted_again = call(
        &write,
        "delete",
        &path,
        json!({"expectedHash":hash(b"two")}),
    )
    .unwrap();
    let reconnected = Grant {
        connection_id: "con_reconnected".into(),
        ..write.clone()
    };
    let session = Context {
        session_id: "ses_new".into(),
        ..context.clone()
    };
    let foreign = Context {
        owner_id: "mem_foreign".into(),
        ..session.clone()
    };
    assert_eq!(
        execute(
            &reconnected,
            &foreign,
            "restore",
            "",
            &json!({"recoveryId":deleted_again["recoveryId"]}),
            &recovery,
            &cancel,
            u64::MAX
        ),
        Err("permission_denied")
    );
    execute(
        &reconnected,
        &session,
        "restore",
        &path,
        &json!({}),
        &recovery,
        &cancel,
        u64::MAX,
    )
    .unwrap();
    assert_eq!(fs::read_to_string(&path).unwrap(), "two");

    let old:Grant=serde_json::from_value(json!({"owner_id":context.owner_id,"device_id":context.device_id,"connection_id":"old","root":root})).unwrap();
    assert_eq!(old.scope, "folder");
    fs::create_dir(root.join("nested")).unwrap();
    fs::write(root.join("nested").join("search.txt"), "fixture").unwrap();
    let found = call(&old, "search", ".", json!({"query":"search.txt"})).unwrap();
    assert_eq!(found["entries"][0]["path"], "nested/search.txt");
    assert!(call(&old, "read", &path, json!({})).is_err());
    assert_eq!(
        call(&old, "read", "fixture.txt", json!({})).unwrap()["content"],
        "two"
    );
    assert_eq!(
        call(&read, "index", root.to_str().unwrap(), json!({})).unwrap()["kind"],
        "index"
    );
    cancel.store(true, Ordering::SeqCst);
    assert_eq!(
        call(
            &write,
            "create",
            root.join("cancelled").to_str().unwrap(),
            json!({"content":"no"})
        ),
        Err("cancelled")
    );
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn paged_read_and_local_edit_preserve_versions_and_newlines() {
    let root = std::env::temp_dir().join(format!("yonder-v2-{}", nonce()));
    fs::create_dir_all(&root).unwrap();
    let root = root.canonicalize().unwrap();
    let context = Context {
        owner_id: "owner".into(),
        device_id: "device".into(),
        session_id: "session".into(),
    };
    let read = Grant {
        owner_id: context.owner_id.clone(),
        device_id: context.device_id.clone(),
        connection_id: "read".into(),
        root: root.clone(),
        scope: "folder".into(),
        connector_id: "local-files".into(),
        capabilities: Capabilities::default(),
        revision: 1,
    };
    let write = Grant {
        scope: "device".into(),
        connector_id: "computer-control".into(),
        capabilities: Capabilities { file_tools: true, ..Capabilities::default() },
        ..read.clone()
    };
    let cancel = AtomicBool::new(false);
    let call = |grant: &Grant, op: &str, path: &str, args: Value| {
        execute(
            grant,
            &context,
            op,
            path,
            &args,
            &root.join("recovery"),
            &cancel,
            u64::MAX,
        )
    };
    let body = format!("{}last\n", "line\n".repeat(20000));
    fs::write(root.join("large"), &body).unwrap();
    let page = call(&read, "read", "large", json!({"offset": 100, "limit": 2})).unwrap();
    assert_eq!(page["content"], "line\nline");
    assert_eq!(page["startLine"], 100);
    assert_eq!(page["endLine"], 101);
    assert_eq!(page["totalLines"], 20001);
    assert_eq!(page["hash"], hash(body.as_bytes()));
    assert_eq!(page["truncated"], true);
    let empty = call(&read, "read", "large", json!({"offset": 30000})).unwrap();
    assert_eq!(empty["content"], "");
    assert_eq!(empty["truncated"], false);
    let path = root.join("edit");
    let name = path.to_str().unwrap();
    let original = "\u{feff}one\r\ntwo\r\none\r\ntwo\r\n";
    fs::write(&path, original).unwrap();
    let args = json!({"oldString":"one\ntwo", "newString":"yes\nno", "expectedHash":hash(original.as_bytes())});
    assert_eq!(
        call(&write, "edit", name, args.clone()),
        Err("multiple_matches")
    );
    assert_eq!(
        candidate_lines(&write, name, &args, &cancel, u64::MAX).unwrap(),
        vec![1, 3]
    );
    assert_eq!(
        call(
            &write,
            "edit",
            name,
            json!({"oldString":"missing", "newString":"x", "expectedHash":hash(original.as_bytes())})
        ),
        Err("no_match")
    );
    assert_eq!(
        call(
            &write,
            "edit",
            name,
            json!({"oldString":"one", "newString":"x", "expectedHash":hash(b"stale")})
        ),
        Err("conflict")
    );
    let result = call(&write, "edit", name, json!({"oldString":"one\ntwo", "newString":"yes\nno", "replaceAll":true, "expectedHash":hash(original.as_bytes())})).unwrap();
    assert_eq!(result["replacements"], 2);
    assert_eq!(
        fs::read_to_string(&path).unwrap(),
        "\u{feff}yes\r\nno\r\nyes\r\nno\r\n"
    );
    let current = fs::read(&path).unwrap();
    let result = call(&write, "edit", name, json!({"oldString":"yes", "newString":"", "expectedHash":hash(&current), "replaceAll":true})).unwrap();
    assert_eq!(result["replacements"], 2);
    let many = root.join("many");
    fs::write(&many, vec![b'a'; 1024 * 1024]).unwrap();
    let many_result = call(&write, "edit", many.to_str().unwrap(), json!({"oldString":"a", "newString":"", "replaceAll":true, "expectedHash":hash(&vec![b'a'; 1024 * 1024])})).unwrap();
    assert_eq!(many_result["replacements"], 1024 * 1024);
    assert_eq!(fs::metadata(&many).unwrap().len(), 0);
    let undo = json!({"recoveryId":many_result["recoveryId"]});
    assert_eq!(call(&write, "restore", name, undo.clone()), Err("path_invalid"));
    call(&write, "restore", "", undo).unwrap();
    assert_eq!(fs::read(many).unwrap(), vec![b'a'; 1024 * 1024]);
    let single = root.join("single");
    fs::write(&single, "before").unwrap();
    let single_result = call(
        &write,
        "edit",
        single.to_str().unwrap(),
        json!({"oldString":"before", "newString":"after", "expectedHash":hash(b"before")}),
    )
    .unwrap();
    assert_eq!(single_result["replacements"], 1);
    assert_eq!(fs::read_to_string(single).unwrap(), "after");
    let current = fs::read(&path).unwrap();
    let mut perms = fs::metadata(&path).unwrap().permissions();
    perms.set_readonly(true);
    fs::set_permissions(&path, perms).unwrap();
    assert_eq!(
        call(
            &write,
            "edit",
            name,
            json!({"content":"x", "expectedHash":hash(&current)})
        ),
        Err("permission_denied")
    );
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(&path, root.join("link")).unwrap();
        assert_eq!(
            call(
                &write,
                "edit",
                root.join("link").to_str().unwrap(),
                json!({"content":"x", "expectedHash":hash(&current)})
            ),
            Err("unsupported_file")
        );
    }
    assert_eq!(
        execute(
            &read,
            &context,
            "read",
            "large",
            &json!({}),
            &root.join("recovery"),
            &cancel,
            0
        ),
        Err("cancelled")
    );
    cancel.store(true, Ordering::SeqCst);
    assert_eq!(call(&read, "read", "large", json!({})), Err("cancelled"));
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn discovery_receipts_keep_requested_paths_skip_binary_and_respect_limits() {
    let _scan_guard = SCAN_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let root = std::env::temp_dir()
        .canonicalize()
        .unwrap()
        .join(format!("yonder-receipts-{}", nonce()));
    fs::create_dir_all(root.join("docs")).unwrap();
    fs::create_dir(root.join(".yonder-trash")).unwrap();
    fs::write(root.join("docs/visible.txt"), "visible").unwrap();
    let context = Context {
        owner_id: "owner".into(),
        device_id: "device".into(),
        session_id: "session".into(),
    };
    let grant = Grant {
        owner_id: context.owner_id.clone(),
        device_id: context.device_id.clone(),
        connection_id: "read".into(),
        root: root.clone(),
        scope: "folder".into(),
        connector_id: "local-files".into(),
        capabilities: Capabilities::default(),
        revision: 1,
    };
    let cancel = AtomicBool::new(false);
    let call = |op: &str, path: &str, args: Value| {
        execute(
            &grant,
            &context,
            op,
            path,
            &args,
            &root.join("recovery"),
            &cancel,
            u64::MAX,
        )
    };
    let list = call("list", ".", json!({})).unwrap();
    assert_eq!(list["path"], ".");
    assert!(!list["entries"]
        .as_array()
        .unwrap()
        .iter()
        .any(|entry| entry["name"] == ".yonder-trash"));
    assert_eq!(call("list", "docs", json!({})).unwrap()["path"], "docs");
    let mut binary = b"needle\n".to_vec();
    binary.extend(vec![b'x'; 70_000]);
    binary.extend_from_slice(b"\0needle\n");
    fs::write(root.join("binary.txt"), binary).unwrap();
    let grep = call(
        "grep",
        "binary.txt",
        json!({"query":"needle", "literal":true, "limit":1}),
    )
    .unwrap();
    assert!(grep["matches"].as_array().unwrap().is_empty());
    let mut deep = root.clone();
    for _ in 0..4 {
        deep.push("\u{1}".repeat(180));
        fs::create_dir(&deep).unwrap();
    }
    for n in 0..190 {
        fs::write(deep.join(format!("item-{n:03}.txt")), "x").unwrap();
    }
    let result = call("search", ".", json!({"query":"item"})).unwrap();
    assert_eq!(result["truncated"], true);
    assert_eq!(result["stopReason"], "budget");
    assert!(serde_json::to_vec(&result).unwrap().len() < 512 * 1024);
    for entry in result["entries"].as_array().unwrap() {
        assert!(entry["path"].as_str().unwrap().encode_utf16().count() <= 1024);
    }
    assert!(path_in_budget(&"x".repeat(1024), 1024));
    assert!(!path_in_budget(&"x".repeat(1025), 1024));
    assert!(path_in_budget(&"😀".repeat(2048), 4096));
    assert!(!path_in_budget(&"😀".repeat(2049), 4096));
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn selected_folder_search_reports_modified_time_without_reading_or_scanning_siblings() {
    let _guard = SCAN_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let base = std::env::temp_dir().join(format!("yonder-presentation-{}", nonce()));
    let root = base.join("selected");
    fs::create_dir_all(&root).unwrap();
    fs::write(root.join("路演稿-A.txt"), "old").unwrap();
    fs::write(root.join("路演稿-B.txt"), "new").unwrap();
    fs::write(base.join("路演稿-outside.txt"), "never show").unwrap();
    for (name, seconds) in [("路演稿-A.txt", 100), ("路演稿-B.txt", 200), ("../路演稿-outside.txt", 300)] {
        let file = fs::File::open(root.join(name)).unwrap();
        file.set_times(fs::FileTimes::new().set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs(seconds))).unwrap();
    }
    let context = Context { owner_id: "mem_test".into(), device_id: "dev_test".into(), session_id: "ses_test".into() };
    let grant = Grant { root: root.canonicalize().unwrap(), owner_id: context.owner_id.clone(),
        device_id: context.device_id.clone(), connection_id: "con_read".into(),
        scope: "folder".into(), connector_id: "local-files".into(),
        capabilities: Capabilities::default(), revision: 2 };
    let out = execute(&grant, &context, "search", ".", &json!({"query":"路演稿"}), &base,
        &AtomicBool::new(false), u64::MAX).unwrap();
    let files=out["entries"].as_array().unwrap();
    assert_eq!(files.len(), 2);
    let latest=files.iter().max_by_key(|row| row["modifiedAtMs"].as_u64()).unwrap();
    assert_eq!(latest, &json!({"path":"路演稿-B.txt","type":"file","modifiedAtMs":200000}));
    fs::remove_dir_all(base).unwrap();
}

#[test]
fn folder_continuation_device_receipt_fixture() {
    let Some(base) = std::env::var_os("YONDER_FOLDER_TEST_ROOT") else { return; };
    let base = PathBuf::from(base).canonicalize().unwrap();
    assert!(base.file_name().unwrap().to_string_lossy().starts_with("yonder-folder-flow-"));
    let command: Value = serde_json::from_slice(&fs::read(base.join("command.json")).unwrap()).unwrap();
    assert_eq!(command["connectorId"], "local-files");
    assert_eq!(command["scope"], "folder");
    assert_eq!(command["operation"], "search");
    assert_eq!(command["capabilities"], json!({"fileTools":false,"terminal":false,"desktop":false,"browser":false}));
    let conn = command["connectionId"].as_str().unwrap();
    let context = Context {
        owner_id: "mem_test".into(),
        device_id: command["deviceId"].as_str().unwrap().into(),
        session_id: "ses_test".into(),
    };
    let grant = Grant {
        owner_id: context.owner_id.clone(),
        device_id: context.device_id.clone(),
        connection_id: conn.into(),
        root: base.join("selected").canonicalize().unwrap(),
        scope: "folder".into(),
        connector_id: "local-files".into(),
        capabilities: Capabilities::default(),
        revision: command["revision"].as_u64().unwrap(),
    };
    let result = execute(&grant,&context,"search",command["path"].as_str().unwrap(),&command["args"],&base,
        &AtomicBool::new(false),u64::MAX).unwrap();
    fs::write(base.join("result.json"),serde_json::to_vec(&result).unwrap()).unwrap();
}
