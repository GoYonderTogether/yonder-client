use super::*;
use crate::env_test_support::temp_layout;
use std::io::Write;

/// An `ar` archive with a `debian-binary`, a `control.tar.gz` and the given data member.
fn deb(data_name: &str, data: &[u8]) -> Vec<u8> {
    fn member(out: &mut Vec<u8>, name: &str, body: &[u8]) {
        out.extend_from_slice(format!("{:<16}{:<12}{:<6}{:<6}{:<8}{:<10}`\n", name, 0, 0, 0, "100644", body.len()).as_bytes());
        out.extend_from_slice(body);
        if body.len() % 2 == 1 {
            out.push(b'\n');
        }
    }
    let mut out = b"!<arch>\n".to_vec();
    member(&mut out, "debian-binary", b"2.0\n");
    member(&mut out, "control.tar.gz", b"abc");
    member(&mut out, data_name, data);
    out
}

fn xz_of(bytes: &[u8]) -> Vec<u8> {
    let mut input = std::io::Cursor::new(bytes.to_vec());
    let mut out = Vec::new();
    lzma_rs::xz_compress(&mut input, &mut out).unwrap();
    out
}

fn plain_tar(files: &[(&str, &str)]) -> Vec<u8> {
    let mut builder = tar::Builder::new(Vec::new());
    for (name, content) in files {
        let mut header = tar::Header::new_gnu();
        header.set_size(content.len() as u64);
        header.set_mode(0o755);
        header.set_cksum();
        builder.append_data(&mut header, name, content.as_bytes()).unwrap();
    }
    builder.into_inner().unwrap()
}

#[test]
fn a_deb_with_xz_data_unpacks_below_the_destination() {
    let layout = temp_layout("deb-xz");
    let data = xz_of(&plain_tar(&[("./opt/libreoffice9/program/soffice", "#!/bin/sh\n")]));
    let dest = layout.root.join("out");
    let work = layout.root.join("work");
    std::fs::create_dir_all(&work).unwrap();
    unpack_deb(&mut std::io::Cursor::new(deb("data.tar.xz", &data)), &dest, &work).unwrap();
    assert!(dest.join("opt/libreoffice9/program/soffice").is_file());
}

#[test]
fn a_deb_with_gzip_data_unpacks_and_odd_members_are_padded() {
    let layout = temp_layout("deb-gz");
    let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
    gz.write_all(&plain_tar(&[("./usr/share/x", "1")])).unwrap();
    let dest = layout.root.join("out");
    let work = layout.root.join("work");
    std::fs::create_dir_all(&work).unwrap();
    unpack_deb(&mut std::io::Cursor::new(deb("data.tar.gz", &gz.finish().unwrap())), &dest, &work).unwrap();
    assert_eq!(std::fs::read_to_string(dest.join("usr/share/x")).unwrap(), "1");
}

#[test]
fn the_outer_tarball_only_unpacks_debs_directly_in_debs() {
    let layout = temp_layout("deb-outer");
    let inner = deb("data.tar.xz", &xz_of(&plain_tar(&[("./opt/lo/program/soffice", "x")])));
    let skipped = deb("data.tar.xz", &xz_of(&plain_tar(&[("./opt/menus/file", "y")])));
    let mut builder = tar::Builder::new(flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast()));
    for (path, bytes) in [("LO/DEBS/core.deb", &inner), ("LO/DEBS/desktop-integration/menus.deb", &skipped)] {
        let mut header = tar::Header::new_gnu();
        header.set_size(bytes.len() as u64);
        header.set_mode(0o644);
        header.set_cksum();
        builder.append_data(&mut header, path, bytes.as_slice()).unwrap();
    }
    let archive = layout.root.join("lo.tar.gz");
    std::fs::write(&archive, builder.into_inner().unwrap().finish().unwrap()).unwrap();
    let dest = layout.root.join("out");
    extract(&archive, &dest).unwrap();
    assert!(dest.join("opt/lo/program/soffice").is_file());
    assert!(!dest.join("opt/menus").exists());
    assert!(!dest.join(".deb-work").exists());
}

#[test]
fn zstd_data_is_refused_with_a_clear_error() {
    let layout = temp_layout("deb-zst");
    let work = layout.root.join("work");
    std::fs::create_dir_all(&work).unwrap();
    let error = unpack_deb(&mut std::io::Cursor::new(deb("data.tar.zst", b"zz")), &layout.root.join("o"), &work).unwrap_err();
    assert!(error.contains("unsupported deb compression"), "{error}");
}

/// Real LibreOffice package, run by hand:
/// `YONDER_REAL_DEB_TARBALL=/path/LibreOffice_..._Linux_x86-64_deb.tar.gz cargo test env_deb -- --ignored --nocapture`
#[test]
#[ignore]
fn the_real_libreoffice_deb_tarball_unpacks() {
    let Some(tarball) = std::env::var_os("YONDER_REAL_DEB_TARBALL") else { return };
    let layout = temp_layout("deb-real");
    let started = std::time::Instant::now();
    extract(Path::new(&tarball), &layout.root.join("out")).unwrap();
    let soffice = crate::env_shims::find_file(&layout.root.join("out"), "soffice", Some("program"), 8);
    println!("unpacked in {:?}, soffice at {:?}", started.elapsed(), soffice);
    assert!(soffice.is_some());
    let _ = std::fs::remove_dir_all(&layout.root);
}
