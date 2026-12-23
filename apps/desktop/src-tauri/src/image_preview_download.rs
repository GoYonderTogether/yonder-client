use std::{
    fs,
    io::{self, Write},
    path::{Component, Path, PathBuf},
};

use serde::{Deserialize, Serialize};
use tauri::{ipc::InvokeBody, plugin::TauriPlugin, AppHandle, Manager, Runtime};
use tempfile::NamedTempFile;

#[derive(Deserialize, Serialize)]
struct SavedImage {
    name: String,
    inode: String,
}

fn file_name(name: &str) -> Option<&Path> {
    let path = Path::new(name);
    match path.components().next() {
        Some(Component::Normal(part))
            if part == path.as_os_str() && !name.chars().any(char::is_control) =>
        {
            Some(path)
        }
        _ => None,
    }
}

fn file_fingerprint(meta: &fs::Metadata) -> String {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        meta.ino().to_string()
    }
    #[cfg(not(unix))]
    {
        let nanos = meta
            .modified()
            .ok()
            .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|duration| duration.as_nanos())
            .unwrap_or(0);
        format!("{}:{nanos}", meta.len())
    }
}

fn save_copy(dir: &Path, name: &str, bytes: &[u8]) -> io::Result<SavedImage> {
    fs::create_dir_all(dir)?;
    let name = file_name(name).unwrap_or_else(|| Path::new("image"));
    let stem = name.file_stem().unwrap_or_default().to_string_lossy();
    let extension = name
        .extension()
        .map(|ext| format!(".{}", ext.to_string_lossy()))
        .unwrap_or_default();
    let mut temp = NamedTempFile::new_in(dir)?;
    temp.write_all(bytes)?;
    let inode = file_fingerprint(&temp.as_file().metadata()?);
    for index in 0.. {
        let name = if index == 0 {
            name.to_string_lossy().into_owned()
        } else {
            format!("{stem} ({index}){extension}")
        };
        match temp.persist_noclobber(dir.join(&name)) {
            Ok(_) => return Ok(SavedImage { name, inode }),
            Err(error) if error.error.kind() == io::ErrorKind::AlreadyExists => temp = error.file,
            Err(error) => return Err(error.error),
        }
    }
    unreachable!()
}

fn existing_copy(dir: &Path, image: &SavedImage) -> io::Result<Option<PathBuf>> {
    let Some(name) = file_name(&image.name) else {
        return Ok(None);
    };
    let path = dir.join(name);
    match fs::symlink_metadata(&path) {
        Ok(meta) if meta.is_file() && file_fingerprint(&meta) == image.inode => Ok(Some(path)),
        Ok(_) => Ok(None),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

#[tauri::command]
async fn save<R: Runtime>(
    app: AppHandle<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<SavedImage, String> {
    let InvokeBody::Raw(body) = request.body() else {
        return Err("Expected an image download payload.".into());
    };
    let separator = body
        .iter()
        .position(|byte| *byte == b'\n')
        .ok_or("Missing filename.")?;
    let name: String =
        serde_json::from_slice(&body[..separator]).map_err(|error| error.to_string())?;
    let dir = app
        .path()
        .download_dir()
        .map_err(|error| error.to_string())?;
    save_copy(&dir, &name, &body[separator + 1..]).map_err(|error| error.to_string())
}

#[tauri::command]
async fn check<R: Runtime>(
    app: AppHandle<R>,
    image: SavedImage,
    reveal: bool,
) -> Result<bool, String> {
    let dir = app
        .path()
        .download_dir()
        .map_err(|error| error.to_string())?;
    let Some(path) = existing_copy(&dir, &image).map_err(|error| error.to_string())? else {
        return Ok(false);
    };
    if reveal {
        tauri_plugin_opener::reveal_item_in_dir(path).map_err(|error| error.to_string())?;
    }
    Ok(true)
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    tauri::plugin::Builder::new("yonder-image-preview-download")
        .invoke_handler(tauri::generate_handler![save, check])
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_numbered_copies_and_checks_the_saved_file() {
        let dir = tempfile::tempdir().unwrap();
        let first = save_copy(dir.path(), "雪.png", b"original").unwrap();
        let second = save_copy(dir.path(), "雪.png", b"copy").unwrap();
        assert_eq!(second.name, "雪 (1).png");
        assert_eq!(fs::read(dir.path().join(&first.name)).unwrap(), b"original");
        let second_path = existing_copy(dir.path(), &second).unwrap().unwrap();
        assert_eq!(fs::read(&second_path).unwrap(), b"copy");
        fs::remove_file(second_path).unwrap();
        assert!(existing_copy(dir.path(), &second).unwrap().is_none());
        assert!(file_name("../雪.png").is_none());
    }
}
