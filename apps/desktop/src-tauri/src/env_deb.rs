//! LibreOffice for Linux is a `.tar.gz` holding `DEBS/*.deb`. Each `.deb` is an `ar` archive whose
//! `data.tar.xz` (or `.gz`) holds the files, rooted at `./opt/libreofficeX.Y/...`. This reads
//! them in-process, so no `dpkg` or root is needed and the files go below the component directory.
//! Packages in subdirectories of `DEBS/` (desktop integration, menus) are not unpacked.

use std::fs::{self, File};
use std::io::{self, BufReader, BufWriter, Read};
use std::path::Path;

pub fn extract(archive: &Path, dest: &Path) -> Result<(), String> {
    let file = File::open(archive).map_err(|e| format!("open archive: {e}"))?;
    let mut outer = tar::Archive::new(flate2::read::GzDecoder::new(BufReader::new(file)));
    let work = dest.join(".deb-work");
    fs::create_dir_all(&work).map_err(|e| format!("create {}: {e}", work.display()))?;
    let mut unpacked = 0;
    for entry in outer.entries().map_err(|e| format!("read tar: {e}"))? {
        let mut entry = entry.map_err(|e| format!("read tar: {e}"))?;
        let path = entry.path().map_err(|e| format!("tar path: {e}"))?.into_owned();
        let is_deb = path.extension().is_some_and(|x| x == "deb")
            && path.parent().and_then(|p| p.file_name()).is_some_and(|n| n == "DEBS");
        if !is_deb {
            continue;
        }
        unpack_deb(&mut entry, dest, &work).map_err(|e| format!("{}: {e}", path.display()))?;
        unpacked += 1;
    }
    let _ = fs::remove_dir_all(&work);
    if unpacked == 0 {
        return Err("no .deb files in DEBS/".into());
    }
    Ok(())
}

pub fn unpack_deb(reader: &mut impl Read, dest: &Path, work: &Path) -> Result<(), String> {
    let mut magic = [0u8; 8];
    reader.read_exact(&mut magic).map_err(|e| format!("read deb: {e}"))?;
    if &magic != b"!<arch>\n" {
        return Err("not an ar archive".into());
    }
    loop {
        let mut header = [0u8; 60];
        match reader.read_exact(&mut header) {
            Ok(()) => {}
            Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => return Err("deb has no data member".into()),
            Err(e) => return Err(format!("read deb: {e}")),
        }
        let name = String::from_utf8_lossy(&header[..16]).trim().trim_end_matches('/').to_string();
        let size: u64 = String::from_utf8_lossy(&header[48..58])
            .trim()
            .parse()
            .map_err(|_| "bad ar member size".to_string())?;
        let mut member = reader.by_ref().take(size);
        if name.starts_with("data.tar") {
            let packed = work.join(&name);
            let mut file = File::create(&packed).map_err(|e| format!("write {name}: {e}"))?;
            io::copy(&mut member, &mut file).map_err(|e| format!("read {name}: {e}"))?;
            drop(file);
            let result = unpack_data(&name, &packed, dest, work);
            let _ = fs::remove_file(&packed);
            return result;
        }
        io::copy(&mut member, &mut io::sink()).map_err(|e| format!("read deb: {e}"))?;
        if size % 2 == 1 {
            let mut pad = [0u8; 1];
            let _ = reader.read_exact(&mut pad);
        }
    }
}

fn unpack_data(name: &str, packed: &Path, dest: &Path, work: &Path) -> Result<(), String> {
    let input = BufReader::new(File::open(packed).map_err(|e| format!("open {name}: {e}"))?);
    if name.ends_with(".gz") {
        return crate::env_archive::unpack_tar(flate2::read::GzDecoder::new(input), dest, 0);
    }
    if name.ends_with(".xz") {
        let plain = work.join("data.tar");
        {
            let mut input = input;
            let mut output = BufWriter::new(File::create(&plain).map_err(|e| format!("write data.tar: {e}"))?);
            lzma_rs::xz_decompress(&mut input, &mut output).map_err(|e| format!("xz: {e}"))?;
        }
        let file = File::open(&plain).map_err(|e| format!("open data.tar: {e}"))?;
        let result = crate::env_archive::unpack_tar(BufReader::new(file), dest, 0);
        let _ = fs::remove_file(&plain);
        return result;
    }
    if name == "data.tar" {
        return crate::env_archive::unpack_tar(input, dest, 0);
    }
    Err(format!("unsupported deb compression: {name}"))
}

#[cfg(test)]
#[path = "env_deb_test.rs"]
mod tests;
