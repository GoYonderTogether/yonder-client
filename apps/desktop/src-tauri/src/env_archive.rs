//! Unpacking a downloaded artifact into a directory, the same way on every platform.
//!
//! `tar.gz` and `zip` (wheels are zips) are read with Rust crates. Three packages cannot be:
//! LibreOffice ships as a `.dmg` on macOS, an `.msi` on Windows and a tarball of `.deb` files on
//! Linux. The Linux one is still read in-process (`ar` + xz/gzip). The dmg and msi use the
//! operating system's own tools (`hdiutil`+`ditto`, `msiexec /a`), which is the only way to open
//! those two formats; `msiexec /a` makes an unpacked "administrative image" and installs nothing.

use std::fs::{self, File};
use std::io::{self, BufReader, Read};
use std::path::{Component, Path, PathBuf};

/// `entry` below `dest` after dropping `strip` leading components; `None` means "skip it".
/// An absolute path or a `..` is an error: an archive never writes outside its destination.
pub fn target(dest: &Path, entry: &Path, strip: usize) -> Result<Option<PathBuf>, String> {
    let mut parts = Vec::new();
    for component in entry.components() {
        match component {
            Component::Normal(part) => parts.push(part.to_owned()),
            Component::CurDir => {}
            _ => return Err(format!("unsafe path in archive: {}", entry.display())),
        }
    }
    if parts.len() <= strip {
        return Ok(None);
    }
    Ok(Some(parts[strip..].iter().fold(dest.to_path_buf(), |path, part| path.join(part))))
}

pub fn extract(kind: &str, archive: &Path, dest: &Path, strip: usize) -> Result<(), String> {
    fs::create_dir_all(dest).map_err(|e| format!("create {}: {e}", dest.display()))?;
    match kind {
        "tar.gz" => tar_gz(archive, dest, strip),
        "zip" => zip(archive, dest, strip),
        "deb-tar.gz" => crate::env_deb::extract(archive, dest),
        "dmg" => dmg(archive, dest),
        "msi" => msi(archive, dest),
        other => Err(format!("unsupported archive type {other}")),
    }
}

fn tar_gz(archive: &Path, dest: &Path, strip: usize) -> Result<(), String> {
    let file = File::open(archive).map_err(|e| format!("open archive: {e}"))?;
    unpack_tar(flate2::read::GzDecoder::new(BufReader::new(file)), dest, strip)
}

pub fn unpack_tar(reader: impl Read, dest: &Path, strip: usize) -> Result<(), String> {
    let mut archive = tar::Archive::new(reader);
    archive.set_preserve_permissions(true);
    for entry in archive.entries().map_err(|e| format!("read tar: {e}"))? {
        let mut entry = entry.map_err(|e| format!("read tar: {e}"))?;
        let path = entry.path().map_err(|e| format!("tar path: {e}"))?.into_owned();
        let Some(out) = target(dest, &path, strip)? else { continue };
        if let Some(parent) = out.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("create {}: {e}", parent.display()))?;
        }
        if out.symlink_metadata().is_ok() && !entry.header().entry_type().is_dir() {
            let _ = fs::remove_file(&out);
        }
        entry.unpack(&out).map_err(|e| format!("unpack {}: {e}", out.display()))?;
    }
    Ok(())
}

fn zip(archive: &Path, dest: &Path, strip: usize) -> Result<(), String> {
    let file = File::open(archive).map_err(|e| format!("open archive: {e}"))?;
    let mut zip = ::zip::ZipArchive::new(BufReader::new(file)).map_err(|e| format!("read zip: {e}"))?;
    for index in 0..zip.len() {
        let mut entry = zip.by_index(index).map_err(|e| format!("read zip: {e}"))?;
        let name = entry.enclosed_name().ok_or_else(|| format!("unsafe path in zip entry {index}"))?;
        let Some(out) = target(dest, &name, strip)? else { continue };
        if entry.is_dir() {
            fs::create_dir_all(&out).map_err(|e| format!("create {}: {e}", out.display()))?;
            continue;
        }
        if let Some(parent) = out.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("create {}: {e}", parent.display()))?;
        }
        let mode = entry.unix_mode();
        #[cfg(unix)]
        if mode.is_some_and(|m| m & 0o170000 == 0o120000) {
            let mut link = String::new();
            entry.read_to_string(&mut link).map_err(|e| format!("read zip: {e}"))?;
            let _ = fs::remove_file(&out);
            std::os::unix::fs::symlink(link, &out).map_err(|e| format!("symlink {}: {e}", out.display()))?;
            continue;
        }
        let mut file = File::create(&out).map_err(|e| format!("create {}: {e}", out.display()))?;
        io::copy(&mut entry, &mut file).map_err(|e| format!("write {}: {e}", out.display()))?;
        #[cfg(unix)]
        if let Some(mode) = mode {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&out, fs::Permissions::from_mode(mode & 0o7777));
        }
        let _ = mode;
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn dmg(archive: &Path, dest: &Path) -> Result<(), String> {
    use std::io::Write;
    use std::process::{Command, Stdio};
    let mount = dest.join(".mount");
    fs::create_dir_all(&mount).map_err(|e| format!("create mount point: {e}"))?;
    let mut attach = Command::new("hdiutil")
        .args(["attach", "-nobrowse", "-readonly", "-noverify", "-noautoopen", "-mountpoint"])
        .arg(&mount)
        .arg(archive)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("hdiutil: {e}"))?;
    // Answers a licence prompt if the image has one.
    if let Some(mut stdin) = attach.stdin.take() {
        let _ = stdin.write_all(b"Y\n");
    }
    let output = attach.wait_with_output().map_err(|e| format!("hdiutil: {e}"))?;
    if !output.status.success() {
        return Err(format!("hdiutil attach failed: {}", String::from_utf8_lossy(&output.stderr).trim()));
    }
    let copied = (|| {
        let app = fs::read_dir(&mount)
            .map_err(|e| format!("read mounted image: {e}"))?
            .flatten()
            .map(|e| e.path())
            .find(|p| p.extension().is_some_and(|x| x == "app"))
            .ok_or("no .app inside the disk image")?;
        let target = dest.join(app.file_name().unwrap());
        let status = Command::new("ditto").arg(&app).arg(&target).status().map_err(|e| format!("ditto: {e}"))?;
        status.success().then_some(()).ok_or_else(|| "ditto failed".to_string())
    })();
    let detached = Command::new("hdiutil").args(["detach", "-quiet"]).arg(&mount).status().is_ok_and(|s| s.success())
        || Command::new("hdiutil").args(["detach", "-force", "-quiet"]).arg(&mount).status().is_ok_and(|s| s.success());
    let _ = fs::remove_dir(&mount);
    copied?;
    detached.then_some(()).ok_or_else(|| "hdiutil detach failed".to_string())
}

#[cfg(not(target_os = "macos"))]
fn dmg(_: &Path, _: &Path) -> Result<(), String> {
    Err("a .dmg can only be unpacked on macOS".into())
}

#[cfg(any(windows, test))]
fn msi_command(archive: &Path) -> std::process::Command {
    let mut command = std::process::Command::new("msiexec");
    command.arg("/a").arg(archive).args(["/qn", "/norestart"]);
    command
}

#[cfg(windows)]
fn msi(archive: &Path, dest: &Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    let mut command = msi_command(archive);
    crate::windows_process::hide_console(&mut command);
    let status = command
        // `raw_arg`: msiexec wants TARGETDIR="path with spaces" as one token with the quotes.
        .raw_arg(format!("TARGETDIR=\"{}\"", dest.display()))
        .status()
        .map_err(|e| format!("msiexec: {e}"))?;
    status.success().then_some(()).ok_or_else(|| format!("msiexec exited with {status}"))
}

#[cfg(not(windows))]
fn msi(_: &Path, _: &Path) -> Result<(), String> {
    Err("an .msi can only be unpacked on Windows".into())
}

#[cfg(test)]
#[path = "env_archive_test.rs"]
mod tests;
