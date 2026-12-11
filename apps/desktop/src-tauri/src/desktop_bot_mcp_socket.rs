use crate::desktop_bot_mcp_http::{serve_same_user, ToolOutcome, MAX_CONNECTIONS};
use crate::desktop_bot_mcp_tools::Tool;
use std::{
    fs::{self, DirBuilder, File, OpenOptions},
    future::Future,
    io,
    os::{
        fd::AsRawFd,
        unix::fs::{DirBuilderExt, FileTypeExt, MetadataExt, OpenOptionsExt, PermissionsExt},
    },
    path::{Path, PathBuf},
    sync::Arc,
};
use tokio::{net::UnixListener, task::JoinSet};

pub(super) async fn serve<F, Fut>(listener: UnixListener, uid: u32, call: F)
where
    F: Fn(Tool) -> Fut + Send + Sync + 'static,
    Fut: Future<Output = ToolOutcome> + Send + 'static,
{
    let call = Arc::new(call);
    let mut connections = JoinSet::new();
    loop {
        while connections.try_join_next().is_some() {}
        if connections.len() == MAX_CONNECTIONS {
            let _ = connections.join_next().await;
        }
        let Ok((stream, _)) = listener.accept().await else {
            return;
        };
        connections.spawn(serve_same_user(stream, uid, call.clone()));
    }
}

pub(super) struct SocketPath {
    path: PathBuf,
    device: u64,
    inode: u64,
    _lock: File,
}

impl SocketPath {
    pub(super) fn bind() -> io::Result<(Self, UnixListener, u32)> {
        // The macOS sockaddr_un limit is 104 bytes, so avoid paths under the user home directory.
        let uid = unsafe { libc::geteuid() };
        let directory = PathBuf::from(format!("/tmp/yonder-mcp-{uid}"));
        let (path, listener) = Self::bind_in(&directory, uid)?;
        Ok((path, listener, uid))
    }

    fn bind_in(directory: &Path, uid: u32) -> io::Result<(Self, UnixListener)> {
        match DirBuilder::new().mode(0o700).create(directory) {
            Ok(()) => {}
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error),
        }
        let metadata = fs::symlink_metadata(directory)?;
        if !metadata.is_dir() || metadata.uid() != uid || metadata.mode() & 0o777 != 0o700 {
            return Err(io::ErrorKind::PermissionDenied.into());
        }

        let lock = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
            .open(directory.join("desktop.lock"))?;
        let metadata = lock.metadata()?;
        if !metadata.is_file() || metadata.uid() != uid || metadata.mode() & 0o777 != 0o600 {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        // Keep the lock through unlink on shutdown. After a crash the kernel releases it.
        if unsafe { libc::flock(lock.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
            return Err(io::Error::last_os_error());
        }

        let path = directory.join("desktop.sock");
        match fs::symlink_metadata(&path) {
            Ok(metadata) if metadata.file_type().is_socket() && metadata.uid() == uid => {
                fs::remove_file(&path)?;
            }
            Ok(_) => return Err(io::ErrorKind::PermissionDenied.into()),
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error),
        }
        let listener = UnixListener::bind(&path)?;
        let metadata = fs::symlink_metadata(&path)?;
        let path = Self {
            path,
            device: metadata.dev(),
            inode: metadata.ino(),
            _lock: lock,
        };
        fs::set_permissions(&path.path, fs::Permissions::from_mode(0o600))?;
        Ok((path, listener))
    }
}

impl Drop for SocketPath {
    fn drop(&mut self) {
        if fs::symlink_metadata(&self.path).is_ok_and(|metadata| {
            metadata.file_type().is_socket()
                && metadata.dev() == self.device
                && metadata.ino() == self.inode
        }) {
            let _ = fs::remove_file(&self.path);
        }
    }
}

#[cfg(test)]
#[path = "desktop_bot_mcp_socket_test.rs"]
mod tests;
