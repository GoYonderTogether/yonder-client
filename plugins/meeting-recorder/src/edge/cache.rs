use super::catalog::{Model, MIRRORS};
use bzip2::read::BzDecoder;
use reqwest::{
    blocking::Client,
    header::{CONTENT_RANGE, RANGE},
    StatusCode,
};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    path::Path,
    time::{Duration, Instant},
};

const MIB: u64 = 1024 * 1024;
type Result<T> = io::Result<T>;
fn invalid() -> io::Error {
    io::Error::from(io::ErrorKind::InvalidData)
}

fn verify(file: &Path, len: u64, expected: &str) -> Result<()> {
    let meta = file.symlink_metadata()?;
    if !meta.is_file() || meta.len() != len {
        return Err(invalid());
    }
    let mut sha = Sha256::new();
    io::copy(&mut File::open(file)?, &mut sha)?;
    if format!("{:x}", sha.finalize()) != expected {
        return Err(invalid());
    }
    Ok(())
}

impl Model {
    pub fn verify_install(&self, dir: &Path) -> Result<()> {
        if !dir.symlink_metadata()?.is_dir() {
            return Err(invalid());
        }
        for &(name, size, sha) in self.files {
            let path = dir.join(name);
            if !path
                .parent()
                .ok_or_else(invalid)?
                .symlink_metadata()?
                .is_dir()
            {
                return Err(invalid());
            }
            verify(&path, size, sha)?;
        }
        Ok(())
    }

    fn extract(&self, archive: &Path, staging: &Path, permit: &impl Fn() -> bool) -> Result<()> {
        let max_unpacked = self.files.iter().map(|f| f.1).sum::<u64>() + 16 * MIB;
        let mut archive =
            tar::Archive::new(BzDecoder::new(File::open(archive)?).take(max_unpacked));
        for item in archive.entries()? {
            let mut entry = item?;
            if !entry.header().entry_type().is_file() {
                continue;
            }
            // Never unpack an arbitrary path, mode, archive link or sample script.
            let path = entry.path()?;
            let Ok(name) = path.strip_prefix(self.name) else {
                continue;
            };
            let Some(&(name, len, _)) = self.files.iter().find(|f| name == Path::new(f.0)) else {
                continue;
            };
            if entry.size() != len {
                return Err(invalid());
            }
            let out = staging.join(name);
            fs::create_dir_all(out.parent().ok_or_else(invalid)?)?;
            let mut file = File::create_new(out)?;
            let mut left = len;
            while left > 0 {
                if !permit() {
                    return Err(io::ErrorKind::Interrupted.into());
                }
                let window = left.min(4 * MIB);
                if io::copy(&mut entry.by_ref().take(window), &mut file)? != window {
                    return Err(invalid());
                }
                left -= window;
            }
            file.sync_all()?;
        }
        self.verify_install(staging)
    }

    pub fn install(&self, root: &Path, permit: &impl Fn() -> bool) -> Result<()> {
        fs::create_dir_all(root)?;
        // Keep the free space reserve for recording. Only one installation per app can run.
        let required = self.bytes + self.files.iter().map(|f| f.1).sum::<u64>() + 1024 * MIB;
        if fs2::available_space(root)? < required {
            return Err(io::Error::other("model_space"));
        }
        let destination = root.join(self.name);
        let partial = root.join(format!("{}.part", self.name));
        let staging = root.join(format!("{}.installing", self.name));
        let _ = rustls::crypto::ring::default_provider().install_default();
        let client = Client::builder();
        // Android's rustls platform verifier requires a separate JNI service. Use
        // the pinned Mozilla roots for these two public HTTPS endpoints instead.
        #[cfg(target_os = "android")]
        let client = {
            let roots =
                rustls::RootCertStore::from_iter(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
            let tls = rustls::ClientConfig::builder()
                .with_root_certificates(roots)
                .with_no_client_auth();
            client.tls_backend_preconfigured(tls)
        };
        let client = client
            .https_only(true)
            .connect_timeout(Duration::from_secs(8))
            .timeout(Duration::from_secs(25))
            .build()
            .map_err(io::Error::other)?;
        for base in MIRRORS {
            if !permit() {
                break;
            }
            let url = format!("{base}{}.tar.bz2", self.name);
            if self.download(&client, &url, &partial, permit).is_err() {
                continue;
            }
            if staging.try_exists()? {
                fs::remove_dir_all(&staging)?;
            }
            fs::create_dir(&staging)?;
            if let Err(e) = self.extract(&partial, &staging, permit) {
                let _ = fs::remove_dir_all(&staging);
                return Err(e);
            }
            if destination.try_exists()? {
                fs::remove_dir_all(&destination)?;
            }
            fs::rename(&staging, &destination)?;
            let _ = fs::remove_file(partial);
            return Ok(());
        }
        Err(io::Error::other("model_unavailable"))
    }

    fn download(
        &self,
        client: &Client,
        url: &str,
        partial: &Path,
        permit: &impl Fn() -> bool,
    ) -> Result<()> {
        let mut offset = match partial.symlink_metadata() {
            Ok(m) if !m.is_file() => return Err(invalid()),
            Ok(m) if m.len() <= self.bytes => m.len(),
            Ok(_) => {
                fs::remove_file(partial)?;
                0
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => 0,
            Err(e) => return Err(e),
        };
        if offset < self.bytes {
            let mut request = client.get(url);
            if offset != 0 {
                request = request.header(RANGE, format!("bytes={offset}-"));
            }
            let mut response = request.send().map_err(io::Error::other)?;
            match response.status() {
                StatusCode::OK => offset = 0,
                StatusCode::PARTIAL_CONTENT if offset != 0 => {
                    let expected = format!("bytes {offset}-{}/{}", self.bytes - 1, self.bytes);
                    if response
                        .headers()
                        .get(CONTENT_RANGE)
                        .and_then(|v| v.to_str().ok())
                        != Some(expected.as_str())
                    {
                        return Err(invalid());
                    }
                }
                _ => return Err(invalid()),
            }
            if response
                .content_length()
                .is_some_and(|n| n != self.bytes - offset)
            {
                return Err(invalid());
            }
            let mut out = OpenOptions::new()
                .create(true)
                .write(true)
                .append(offset > 0)
                .truncate(offset == 0)
                .open(partial)?;
            let mut buffer = vec![0u8; 128 * 1024];
            let start = Instant::now();
            let mut received = 0;
            loop {
                if !permit() {
                    return Err(io::ErrorKind::Interrupted.into());
                }
                let n = response.read(&mut buffer)?;
                if n == 0 {
                    break;
                }
                received += n as u64;
                if received + offset > self.bytes {
                    return Err(invalid());
                }
                out.write_all(&buffer[..n])?;
                // Bounds background traffic even on fast networks.
                let target = Duration::from_millis(received * 1000 / (4 * MIB));
                std::thread::sleep(target.saturating_sub(start.elapsed()));
            }
            out.sync_all()?;
            if received + offset != self.bytes {
                return Err(io::ErrorKind::UnexpectedEof.into());
            }
        }
        if verify(partial, self.bytes, self.digest).is_err() {
            fs::remove_file(partial)?;
            return Err(invalid());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests;
