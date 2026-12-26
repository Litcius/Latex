//! ZIP import and export. Archives are untrusted input.
use crate::error::{Code, CoreError, Result};
use crate::fsops::{unique_id, TEMP_PREFIX};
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
fn ignored(parts: &[String]) -> bool {
    parts
        .iter()
        .any(|p| *p == "__MACOSX" || *p == ".DS_Store" || p.eq_ignore_ascii_case(".git"))
        || parts.windows(2).any(|w| {
            w[0] == ".litcius" && ["build", "layout", "preview", "trash"].contains(&w[1].as_str())
        })
}

/// One entry to extract.
struct Entry {
    index: usize,
    /// Path components, checked.
    parts: Vec<String>,
    is_dir: bool,
}

type Archive = zip::ZipArchive<std::fs::File>;

fn open(path: &Path, limits: ZipLimits) -> Result<Archive> {
    let archive = zip::ZipArchive::new(std::fs::File::open(path)?).map_err(zip_err)?;
    if archive.len() > limits.max_entries {
        return Err(CoreError::invalid_input("the archive has too many entries"));
    }
    Ok(archive)
}

/// The name of an entry. Without the UTF-8 flag the zip crate reads CP437, but
/// Windows tools write the system code page: UTF-8 and CP949 are tried first.
fn decode_name(raw: &[u8], fallback: &str) -> String {
    if let Ok(name) = std::str::from_utf8(raw) {
        return name.to_string();
    }
    encoding_rs::EUC_KR
        .decode_without_bom_handling_and_without_replacement(raw)
        .map_or_else(|| fallback.to_string(), |name| name.into_owned())
}

/// Validates every name before anything is written and strips a single
/// wrapping directory. Links and ignored entries are left out.
fn plan(archive: &mut Archive) -> Result<Vec<Entry>> {
    let mut names = Vec::with_capacity(archive.len());
    for index in 0..archive.len() {
        let file = archive.by_index_raw(index).map_err(zip_err)?;
        let link = file.unix_mode().is_some_and(|m| m & 0o170_000 == 0o120_000);
        names.push((decode_name(file.name_raw(), file.name()), link));
    }
    // Some Windows tools separate with `\`; only then is it read as `/`.
    let backslashes = !names.iter().any(|(name, _)| name.contains('/'));
    let mut entries = Vec::new();
    for (index, (name, link)) in names.into_iter().enumerate() {
        let raw = if backslashes {
            name.replace('\\', "/")
        } else {
            name
        };
        let is_dir = raw.ends_with('/');
        let parts: Vec<String> = raw
            .split('/')
            .filter(|p| !p.is_empty() && *p != ".")
            .map(str::to_string)
            .collect();
        if raw.starts_with('/') || raw.contains('\\') || parts.iter().any(|p| p == "..") {
            return Err(CoreError::invalid_path(format!(
                "unsafe path in archive: {raw:?}"
            )));
        }
        if parts.is_empty() || ignored(&parts) || link {
            continue;
        }
        parts.iter().try_for_each(|p| crate::paths::check_name(p))?;
        entries.push(Entry {
            index,
            parts,
            is_dir,
        });
    }
    if let Some(top) = entries.first().map(|e| e.parts[0].clone()) {
        if entries
            .iter()
            .all(|e| e.parts[0] == top && (e.parts.len() > 1 || e.is_dir))
        {
            entries.retain_mut(|e| {
                e.parts.remove(0);
                !e.parts.is_empty()
            });
        }
    }
    Ok(entries)
}

/// Writes one file that must not exist yet. `total` counts the real bytes of
/// everything written for one import.
fn write_entry(
    archive: &mut Archive,
    index: usize,
    path: &Path,
    limits: ZipLimits,
    total: &mut u64,
) -> Result<()> {
    let source = archive.by_index(index).map_err(zip_err)?;
    let mut out = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)?;
    // Count real bytes: declared sizes can lie.
    let allowed = limits.max_file_bytes.min(limits.max_total_bytes - *total);
    let written = std::io::copy(&mut source.take(allowed + 1), &mut out)?;
    if written > allowed {
        return Err(CoreError::invalid_input(
            "the archive expands beyond the size limit",
        ));
    }
    *total += written;
    Ok(())
}

/// Extracts into the existing, empty directory `dest`; returns the files.
fn extract(
    archive: &mut Archive,
    entries: &[Entry],
    dest: &Path,
    limits: ZipLimits,
    total: &mut u64,
) -> Result<Vec<String>> {
    let mut files = Vec::new();
    for e in entries {
        let path = e.parts.iter().fold(dest.to_path_buf(), |d, p| d.join(p));
        if e.is_dir {
            std::fs::create_dir_all(&path)?;
            continue;
        }
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        write_entry(archive, e.index, &path, limits, total)?;
        files.push(e.parts.join("/"));
    }
    Ok(files)
}

/// The entry of an archive that holds nothing but one ZIP.
fn only_zip(entries: &[Entry]) -> Option<usize> {
    let mut files = entries.iter().filter(|e| !e.is_dir);
    let only = files.next()?;
    let name = only.parts.last()?.to_ascii_lowercase();
    (files.next().is_none() && name.ends_with(".zip")).then_some(only.index)
}

/// Extracts into `dest`, which must not exist. An archive that only holds one
/// ZIP is unpacked through it (one level, with shared limits). On failure
/// nothing is left behind.
pub fn import(zip_path: &Path, dest: &Path, limits: ZipLimits) -> Result<()> {
    let mut archive = open(zip_path, limits)?;
    let entries = plan(&mut archive)?;
    std::fs::create_dir(dest).map_err(|e| {
        if e.kind() == std::io::ErrorKind::AlreadyExists {
            CoreError::new(Code::Exists, format!("{} already exists", dest.display()))
        } else {
            e.into()
        }
    })?;
    let mut fill = || -> Result<()> {
        let mut total = 0;
        let Some(index) = only_zip(&entries) else {
            extract(&mut archive, &entries, dest, limits, &mut total)?;
            return Ok(());
        };
        let inner = dest.join(format!("{TEMP_PREFIX}{}", unique_id()));
        let outer = archive.len();
        write_entry(&mut archive, index, &inner, limits, &mut total)?;
        let mut nested = open(
            &inner,
            ZipLimits {
                max_entries: limits.max_entries.saturating_sub(outer),
                ..limits
            },
        )?;
        let entries = plan(&mut nested)?;
        extract(&mut nested, &entries, dest, limits, &mut total)?;
        drop(nested);
        std::fs::remove_file(&inner)?;
        Ok(())
    };
    let result = fill();
    if result.is_err() {
        let _ = std::fs::remove_dir_all(dest);
    }
    result
}

/// Extracts into `staging`, a new directory inside a project, and returns the
/// files. The archive's `.litcius` is left out, so that it cannot set the
/// project's options. On failure nothing is left behind.
pub fn unpack(zip_path: &Path, staging: &Path, limits: ZipLimits) -> Result<Vec<String>> {
    let mut archive = open(zip_path, limits)?;
    let mut entries = plan(&mut archive)?;
    entries.retain(|e| !e.parts.iter().any(|p| p.eq_ignore_ascii_case(".litcius")));
    if entries.iter().all(|e| e.is_dir) {
        return Err(CoreError::invalid_input("the archive holds no files"));
    }
    std::fs::create_dir(staging)?;
    let result = extract(&mut archive, &entries, staging, limits, &mut 0);
    if result.is_err() {
        let _ = std::fs::remove_dir_all(staging);
    }
    result
}

/// Writes the given files to `dest` atomically. Returns the file count.
pub fn export(files: &[(std::path::PathBuf, String)], dest: &Path) -> Result<usize> {
    let dir = dest
        .parent()
        .ok_or_else(|| CoreError::invalid_path("no parent directory"))?;
    let tmp = dir.join(format!("{TEMP_PREFIX}{}", unique_id()));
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
