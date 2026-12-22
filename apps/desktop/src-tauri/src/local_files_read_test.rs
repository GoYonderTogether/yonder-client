use crate::local_files::describe_binary as describe;
use crate::local_files_mutations::nonce;
use crate::local_files_read::{read_page, scan_count, Page, Start};
use crate::local_files_text::hash;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;

fn dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "yonder-read-{name}-{}-{}",
        std::process::id(),
        nonce()
    ));
    fs::create_dir_all(&dir).unwrap();
    dir.canonicalize().unwrap()
}

fn page(path: &Path, start: Start, limit: usize) -> Result<(Page, String), &'static str> {
    read_page(path, start, limit, &AtomicBool::new(false), u64::MAX)
}

#[test]
fn a_file_that_is_one_huge_line_can_be_read_to_the_end_by_byte_range() {
    let root = dir("one-line");
    let body: Vec<u8> = (0..200_000u32).map(|i| b'a' + (i % 26) as u8).collect();
    let path = root.join("messages.json");
    fs::write(&path, &body).unwrap();
    let (first, whole) = page(&path, Start::Line(1), 2000).unwrap();
    assert_eq!(whole, hash(&body));
    assert_eq!(first.line_bytes, Some(200_000));
    assert_eq!((first.start_byte, first.end_byte), (0, 65_536));
    assert!(first.truncated);
    assert_eq!(first.total_lines, 1);
    let mut rebuilt = first.content.clone();
    let mut next = first.end_byte;
    loop {
        let (more, again) = page(&path, Start::Byte(next), 2000).unwrap();
        assert_eq!(again, whole);
        assert_eq!(more.start_byte, next);
        assert_eq!(more.start_line, 1);
        rebuilt.extend_from_slice(&more.content);
        next = more.end_byte;
        if more.line_bytes.is_none() {
            assert!(!more.truncated);
            break;
        }
    }
    assert_eq!(rebuilt, body);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn byte_offsets_report_their_line_and_start_on_a_character() {
    let root = dir("bytes");
    let path = root.join("t.txt");
    fs::write(&path, "one\ntwo\nthree\n").unwrap();
    let (p, _) = page(&path, Start::Byte(4), 2000).unwrap();
    assert_eq!(p.content, b"two\nthree");
    assert_eq!((p.start_line, p.end_line, p.total_lines), (2, 3, 3));
    assert_eq!((p.start_byte, p.end_byte), (4, 13));
    assert!(!p.truncated);
    let (past, _) = page(&path, Start::Byte(14), 2000).unwrap();
    assert!(past.content.is_empty());
    assert!(!past.truncated);
    assert_eq!((past.start_line, past.end_line), (4, 3));
    let accented = root.join("accent.txt");
    fs::write(&accented, "a\u{e9}\nb\n").unwrap();
    let (inside, _) = page(&accented, Start::Byte(2), 2000).unwrap();
    assert_eq!(inside.content, b"\nb");
    assert_eq!(inside.start_byte, 3);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn a_file_over_the_old_size_ceiling_pages_with_the_whole_file_hash() {
    let root = dir("big");
    let path = root.join("big.log");
    let body = b"abcd\n".repeat(6_900_000);
    assert!(body.len() as u64 > 32 * 1024 * 1024);
    fs::write(&path, &body).unwrap();
    let (p, h) = page(&path, Start::Line(10), 2).unwrap();
    assert_eq!(p.content, b"abcd\nabcd");
    assert_eq!(
        (p.start_line, p.end_line, p.total_lines),
        (10, 11, 6_900_000)
    );
    assert!(p.truncated);
    assert_eq!((p.start_byte, p.end_byte), (45, 54));
    assert_eq!(h, hash(&body));
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn a_binary_file_is_reported_with_its_type_before_its_size_matters() {
    let root = dir("binary");
    let path = root.join("archive.sqlite3");
    let mut body = b"SQLite format 3\0".to_vec();
    body.resize(33 * 1024 * 1024, 7);
    fs::write(&path, &body).unwrap();
    assert_eq!(page(&path, Start::Line(1), 2000).err(), Some("binary_file"));
    assert_eq!(describe(&path), Some((body.len() as u64, "sqlite")));
    let nul = root.join("data.bin");
    fs::write(&nul, b"text\n\0more").unwrap();
    assert_eq!(page(&nul, Start::Line(1), 2000).err(), Some("binary_file"));
    assert_eq!(describe(&nul), Some((10, "unknown")));
    let latin = root.join("latin1.txt");
    fs::write(&latin, [b'a', 0xff, b'\n']).unwrap();
    assert_eq!(
        page(&latin, Start::Line(1), 2000).err(),
        Some("unsupported_file")
    );
    fs::remove_dir_all(root).unwrap();
}

fn preview(
    path: &Path,
    offset: u64,
    expected_sha256: Option<&str>,
) -> Result<crate::local_files_read::PreviewPage, &'static str> {
    crate::local_files_read::read_preview_page(
        path,
        offset,
        expected_sha256,
        &AtomicBool::new(false),
        u64::MAX,
    )
}

#[test]
fn preview_pages_concatenate_exactly_across_multibyte_utf8_and_crlf() {
    let root = dir("preview-concat");
    let path = root.join("mixed.txt");

    let mut payload = Vec::new();
    // Place CRLF right across the 64 KiB boundary (65535..\n at 65536).
    payload.extend(std::iter::repeat_n(b'a', 65535));
    payload.extend_from_slice(b"\r\n");
    // Fill second page so a 4-byte emoji straddles its 64 KiB boundary.
    payload.extend_from_slice("中文English".as_bytes());
    payload.resize(65535 + 65534, b'x');
    payload.extend_from_slice("🦀尾段\r\n".as_bytes());
    fs::write(&path, &payload).unwrap();

    let scans = scan_count();
    let mut assembled = Vec::new();
    let mut offset = 0u64;
    let mut expected: Option<String> = None;
    let mut pages = 0usize;

    loop {
        let page = preview(&path, offset, expected.as_deref()).unwrap();
        assert!(std::str::from_utf8(&page.content).is_ok());
        assert!(page.content.len() <= 65536);
        if let Some(prev) = &expected {
            assert_eq!(prev, &page.sha256);
        } else {
            expected = Some(page.sha256.clone());
        }
        assert!(!page.content.ends_with(b"\r"));
        assembled.extend_from_slice(&page.content);
        pages += 1;
        match page.next_offset {
            Some(next) => offset = next,
            None => break,
        }
    }

    assert_eq!(pages, 3);
    #[cfg(unix)]
    let cached = crate::local_files_read::cacheable(&fs::metadata(&path).unwrap());
    #[cfg(not(unix))]
    let cached = false;
    assert_eq!(scan_count() - scans, if cached { 1 } else { pages });
    assert_eq!(assembled, payload);
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn preview_page_rejects_mid_utf8_and_out_of_bounds_offsets() {
    let root = dir("preview-offset");
    let path = root.join("utf8.txt");
    let content = "a🦀中";
    fs::write(&path, content).unwrap();

    assert_eq!(preview(&path, 2, None).err(), Some("path_invalid"));
    assert_eq!(preview(&path, 6, None).err(), Some("path_invalid"));
    assert_eq!(
        preview(&path, content.len() as u64 + 1, None).err(),
        Some("path_invalid")
    );
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn preview_page_respects_cancellation_and_expiration_after_warmup() {
    let root = dir("preview-cancel-expire");
    let path = root.join("warm.txt");
    fs::write(&path, vec![b'x'; 80 * 1024]).unwrap();
    let warm = preview(&path, 0, None).unwrap();
    for (cancel, expiry) in [(true, u64::MAX), (false, 1)] {
        assert_eq!(
            crate::local_files_read::read_preview_page(
                &path,
                warm.next_offset.unwrap(),
                Some(&warm.sha256),
                &AtomicBool::new(cancel),
                expiry,
            )
            .err(),
            Some("cancelled")
        );
    }
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn preview_page_detects_same_size_in_place_edit_outside_page_with_restored_mtime() {
    use std::io::{Seek, SeekFrom, Write};

    let root = dir("preview-inplace");
    let path = root.join("same-size.txt");
    let data = vec![b'x'; 80 * 1024];
    fs::write(&path, &data).unwrap();

    let mtime = fs::metadata(&path).unwrap().modified().unwrap();
    let first = preview(&path, 0, None).unwrap();

    let mut file = fs::OpenOptions::new().write(true).open(&path).unwrap();
    file.seek(SeekFrom::Start(1024)).unwrap();
    file.write_all(b"EDITED").unwrap();
    file.sync_all().unwrap();
    file.set_modified(mtime).unwrap();
    drop(file);

    assert_eq!(
        preview(&path, first.next_offset.unwrap(), Some(&first.sha256)).err(),
        Some("conflict")
    );
    let updated = preview(&path, 0, None).unwrap();
    assert_ne!(updated.sha256, first.sha256);
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn preview_page_detects_file_replacement_at_same_path_and_wrong_expected_hash() {
    let root = dir("preview-replace");
    let path = root.join("target.txt");
    let replacement = root.join("replacement.txt");

    fs::write(&path, vec![b'a'; 80 * 1024]).unwrap();
    let first = preview(&path, 0, None).unwrap();

    assert_eq!(
        preview(
            &path,
            first.next_offset.unwrap(),
            Some("0000000000000000000000000000000000000000000000000000000000000000"),
        )
        .err(),
        Some("conflict")
    );

    fs::write(&replacement, vec![b'b'; 80 * 1024]).unwrap();
    fs::rename(&replacement, &path).unwrap();

    assert_eq!(
        preview(&path, first.next_offset.unwrap(), Some(&first.sha256)).err(),
        Some("conflict")
    );
    let second = preview(&path, 0, None).unwrap();
    assert_eq!(second.content, vec![b'b'; 65536]);
    assert_ne!(second.sha256, first.sha256);
    let _ = fs::remove_dir_all(&root);
}

#[test]
#[ignore]
fn preview_paging_benchmark() {
    use std::time::Instant;

    let root = dir("preview-bench");
    let chunk = "中英文混合 benchmark 🦀 line\r\n".as_bytes();

    for (label, target_bytes) in [("256KiB", 256 * 1024), ("4MiB", 4 * 1024 * 1024)] {
        let path = root.join(format!("{label}.txt"));
        let mut payload = chunk.repeat(target_bytes / chunk.len());
        payload.resize(target_bytes, b'x');
        fs::write(&path, &payload).unwrap();

        let scans = scan_count();
        let t0 = Instant::now();
        let first = preview(&path, 0, None).unwrap();
        let first_elapsed = t0.elapsed();
        assert!(!first.content.is_empty());

        let t1 = Instant::now();
        let mut next = first.next_offset;
        let expected = first.sha256;
        let mut subsequent_pages = 0usize;
        while let Some(offset) = next {
            if subsequent_pages >= 8 {
                break;
            }
            let page = preview(&path, offset, Some(&expected)).unwrap();
            assert!(!page.content.is_empty());
            subsequent_pages += 1;
            next = page.next_offset;
        }
        let subsequent_elapsed = t1.elapsed();
        assert!(subsequent_pages > 0 && subsequent_pages <= 8);

        println!(
            "preview_paging_benchmark [{label}]: first_page={:?}, subsequent_pages={subsequent_pages}, subsequent_total={:?}, full_scans={}",
            first_elapsed,
            subsequent_elapsed, scan_count() - scans
        );
    }

    let _ = fs::remove_dir_all(&root);
}
