use super::*;
use crate::env_test_support::{tar_gz, temp_layout, zip_bytes};

#[test]
fn msi_extraction_forbids_automatic_restart() {
    let archive = "Office Tools/LibreOffice.msi";
    let command = msi_command(Path::new(archive));
    assert_eq!(command.get_args().collect::<Vec<_>>(), ["/a", archive, "/qn", "/norestart"]);
}

#[test]
fn target_strips_leading_components_and_rejects_escapes() {
    let dest = Path::new("/d");
    assert_eq!(target(dest, Path::new("top/bin/node"), 1).unwrap(), Some(PathBuf::from("/d/bin/node")));
    assert_eq!(target(dest, Path::new("./a/b"), 0).unwrap(), Some(PathBuf::from("/d/a/b")));
    assert_eq!(target(dest, Path::new("top"), 1).unwrap(), None);
    assert!(target(dest, Path::new("../x"), 0).is_err());
    assert!(target(dest, Path::new("/etc/x"), 0).is_err());
}

#[test]
fn tar_gz_extracts_with_strip_and_keeps_the_executable_bit() {
    let layout = temp_layout("tar");
    let archive = layout.root.join("a.tar.gz");
    std::fs::write(&archive, tar_gz("node-v1", &[("bin/node", "#!/bin/sh\necho v1\n", 0o755), ("README", "hi", 0o644)])).unwrap();
    let dest = layout.root.join("out");
    extract("tar.gz", &archive, &dest, 1).unwrap();
    assert_eq!(std::fs::read_to_string(dest.join("README")).unwrap(), "hi");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(dest.join("bin/node")).unwrap().permissions().mode();
        assert_eq!(mode & 0o111, 0o111);
    }
}

#[test]
fn zip_extracts_nested_files() {
    let layout = temp_layout("zip");
    let archive = layout.root.join("a.whl");
    std::fs::write(&archive, zip_bytes(&[("docx/__init__.py", "x = 1\n"), ("docx-1.0.dist-info/METADATA", "Name: docx\n")])).unwrap();
    let dest = layout.root.join("site-packages");
    extract("zip", &archive, &dest, 0).unwrap();
    assert_eq!(std::fs::read_to_string(dest.join("docx/__init__.py")).unwrap(), "x = 1\n");
    assert!(dest.join("docx-1.0.dist-info/METADATA").is_file());
}

#[test]
fn a_truncated_archive_is_an_error() {
    let layout = temp_layout("trunc");
    let archive = layout.root.join("a.tar.gz");
    let bytes = tar_gz("t", &[("f", &"x".repeat(5000), 0o644)]);
    std::fs::write(&archive, &bytes[..bytes.len() / 2]).unwrap();
    assert!(extract("tar.gz", &archive, &layout.root.join("o"), 0).is_err());
    assert!(extract("rar", &archive, &layout.root.join("o2"), 0).is_err());
}
