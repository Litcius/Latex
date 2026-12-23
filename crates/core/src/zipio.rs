//! ZIP import and export. Archives are untrusted input.
use crate::error::{Code, CoreError, Result};
use std::io::{Read, Write};
use std::path::Path;

#[derive(Debug, Clone, Copy)]
pub struct ZipLimits {
    pub max_entries: usize,
    pub max_file_bytes: u64,
    pub max_total_bytes: u64,
}

impl Default for ZipLimits {
    fn default() -> Self {
        Self {
            max_entries: 20_000,
            max_file_bytes: 256 << 20,
            max_total_bytes: 1 << 30,
        }
    }
}

fn zip_err(e: zip::result::ZipError) -> CoreError {
    CoreError::invalid_input(format!("invalid ZIP archive: {e}"))
}

/// Entry names to skip silently.
fn ignored(parts: &[&str]) -> bool {
    parts
        .iter()
        .any(|p| *p == "__MACOSX" || *p == ".DS_Store" || p.eq_ignore_ascii_case(".git"))
        || parts
            .windows(2)
            .any(|w| w[0] == ".litcius" && ["build", "layout", "trash"].contains(&w[1]))
}

/// Extracts into `dest`, which must not exist. On failure nothing is left behind.
pub fn import(zip_path: &Path, dest: &Path, limits: ZipLimits) -> Result<()> {
    let mut archive = zip::ZipArchive::new(std::fs::File::open(zip_path)?).map_err(zip_err)?;
    if archive.len() > limits.max_entries {
        return Err(CoreError::invalid_input("the archive has too many entries"));
    }
    // Validate every name before writing anything.
    let mut entries = Vec::new();
    for index in 0..archive.len() {
        let file = archive.by_index_raw(index).map_err(zip_err)?;
        let raw = file.name().to_string();
        let link = file.unix_mode().is_some_and(|m| m & 0o170_000 == 0o120_000);
        let dir = raw.ends_with('/');
        let name = raw.strip_suffix('/').unwrap_or(&raw);
        let parts: Vec<&str> = name
            .split('/')
            .filter(|p| !p.is_empty() && *p != ".")
            .collect();
        if raw.starts_with('/') || raw.contains('\\') || parts.contains(&"..") {
            return Err(CoreError::invalid_path(format!(
                "unsafe path in archive: {raw:?}"
            )));
        }
        if parts.is_empty() || ignored(&parts) || link {
            continue;
        }
        parts.iter().try_for_each(|p| crate::paths::check_name(p))?;
        entries.push((index, parts.join("/"), dir));
    }
    // Strip a single wrapping directory.
    let wrapper = entries.first().and_then(|(_, first, _)| {
        let top = first.split('/').next()?;
        let prefix = format!("{top}/");
        entries
            .iter()
            .all(|(_, n, dir)| n.starts_with(&prefix) || (*dir && n == top))
            .then_some(prefix)
    });

    std::fs::create_dir(dest).map_err(|e| {
        if e.kind() == std::io::ErrorKind::AlreadyExists {
            CoreError::new(Code::Exists, format!("{} already exists", dest.display()))
        } else {
            e.into()
        }
    })?;
    let mut total = 0u64;
    let extract = || -> Result<()> {
        for (index, name, dir) in entries {
            let name = match &wrapper {
                Some(prefix) => match name.strip_prefix(prefix.as_str()) {
                    Some(rest) => rest.to_string(),
                    None => continue,
                },
                None => name,
            };
            let target = dest.join(&name);
            if dir {
                std::fs::create_dir_all(&target)?;
                continue;
            }
            if let Some(parent) = target.parent() {
                std::fs::create_dir_all(parent)?;
            }
            let file = archive.by_index(index).map_err(zip_err)?;
            let mut out = std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&target)?;
            // Count real bytes: declared sizes can lie.
            let allowed = limits.max_file_bytes.min(limits.max_total_bytes - total);
            let written = std::io::copy(&mut file.take(allowed + 1), &mut out)?;
            if written > allowed {
                return Err(CoreError::invalid_input(
                    "the archive expands beyond the size limit",
                ));
            }
            total += written;
        }
        Ok(())
    };
    let result = extract();
    if result.is_err() {
        let _ = std::fs::remove_dir_all(dest);
    }
    result
}

/// Writes the given files to `dest` atomically. Returns the file count.
pub fn export(files: &[(std::path::PathBuf, String)], dest: &Path) -> Result<usize> {
    let dir = dest
        .parent()
        .ok_or_else(|| CoreError::invalid_path("no parent directory"))?;
    let tmp = dir.join(format!(
        "{}{}",
        crate::fsops::TEMP_PREFIX,
        crate::fsops::unique_id()
    ));
    let write = || -> Result<usize> {
        let mut writer = zip::ZipWriter::new(std::fs::File::create(&tmp)?);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        let mut count = 0;
        for (path, rel) in files {
            if path == dest || *path == tmp {
                continue;
            }
            writer.start_file(rel.as_str(), options).map_err(zip_err)?;
            writer.write_all(&std::fs::read(path)?)?;
            count += 1;
        }
        writer.finish().map_err(zip_err)?.sync_all()?;
        crate::retry::rename(&tmp, dest)?;
        Ok(count)
    };
    let result = write();
    if result.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    result
}
