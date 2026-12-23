//! Puts back the file names that TeX on Windows damages in SyncTeX data: it
//! converts them to the system's code page (`chgto_oem` in `synctex.c`), where
//! Hangul becomes bytes we cannot read, or `?`. The recorder file of the same
//! run (`-recorder`) names the same files in UTF-8, in the order they were read.

use std::collections::HashMap;

/// `/` for `\`, without the `./` steps. Applied to both sides alike.
fn tidy(name: &[u8]) -> Vec<u8> {
    let mut name: Vec<u8> = name
        .iter()
        .map(|&b| if b == b'\\' { b'/' } else { b })
        .collect();
    while name.starts_with(b"./") {
        name.drain(..2);
    }
    while let Some(at) = name.windows(3).position(|w| w == b"/./") {
        name.drain(at..at + 2);
    }
    name
}

/// What follows one of `folders` in `name`. TeX may have changed the case of
/// the drive letter.
fn below<'a>(name: &'a [u8], folders: &[Vec<u8>]) -> Option<&'a [u8]> {
    folders.iter().find_map(|folder| {
        let (start, rest) = name.split_at_checked(folder.len())?;
        start
            .eq_ignore_ascii_case(folder)
            .then_some(rest.strip_prefix(b"/")?)
    })
}

/// `synctex` (uncompressed) with its input names restored. `root` is the folder
/// TeX ran in, `encode` what TeX did to names. `None` if there is nothing to
/// change.
///
/// The folder and the file name may be damaged independently: TeX 2026 reports
/// the folder in the system's code page and leaves names below it in UTF-8. So
/// the folder is recognized however it is spelled and replaced by the real one,
/// and only what follows it is looked up in the recorder file.
pub(crate) fn restore(
    synctex: &[u8],
    recorder: &str,
    root: &str,
    encode: &dyn Fn(&str) -> Vec<u8>,
) -> Option<Vec<u8>> {
    let root = root.replace('\\', "/");
    let root = root.trim_end_matches('/');
    let recorded = recorder.lines().find_map(|l| l.strip_prefix("PWD "));
    let folders: Vec<Vec<u8>> = [Some(root), recorded.map(str::trim_end)]
        .into_iter()
        .flatten()
        .flat_map(|f| [tidy(f.as_bytes()), tidy(&encode(f))])
        .collect();
    let relative = |name: &[u8]| !name.starts_with(b"/") && name.get(1) != Some(&b':');
    // Damaged name, below the folder or in full, to the real ones, in order.
    let mut names: HashMap<Vec<u8>, Vec<String>> = HashMap::new();
    for name in recorder.lines().filter_map(|l| l.strip_prefix("INPUT ")) {
        let name = tidy(name.trim_end().as_bytes());
        let real = below(&name, &folders).unwrap_or(&name);
        // The recorder's own spelling of the folder may be the damaged one.
        let Ok(real) = std::str::from_utf8(real) else {
            continue;
        };
        let damaged = tidy(&encode(real));
        if damaged != real.as_bytes() {
            let list = names.entry(damaged).or_default();
            if !list.iter().any(|n| n == real) {
                list.push(real.to_string());
            }
        }
    }
    let mut seen: HashMap<Vec<u8>, usize> = HashMap::new();
    let mut changed = false;
    let mut out = Vec::with_capacity(synctex.len());
    for line in synctex.split_inclusive(|&b| b == b'\n') {
        let restored = line.strip_prefix(b"Input:").and_then(|rest| {
            let colon = rest.iter().position(|&b| b == b':')?;
            let (tag, name) = (&rest[..colon], &rest[colon + 1..]);
            let end = name
                .iter()
                .position(|&b| b == b'\r' || b == b'\n')
                .unwrap_or(name.len());
            let written = tidy(&name[..end]);
            let inside =
                below(&written, &folders).or_else(|| relative(&written).then_some(&written[..]));
            let key = inside.unwrap_or(&written);
            let real = match names.get(key) {
                // Names that collide are told apart by the order they come in.
                Some(list) => {
                    let nth = seen.entry(key.to_vec()).or_default();
                    let real = &list[(*nth).min(list.len() - 1)];
                    *nth += 1;
                    real.as_str()
                }
                None => std::str::from_utf8(inside?).ok()?,
            };
            let real = if inside.is_some() && relative(real.as_bytes()) {
                format!("{root}/{real}")
            } else {
                real.to_string()
            };
            (real.as_bytes() != written)
                .then(|| [b"Input:", tag, b":", real.as_bytes(), &name[end..]].concat())
        });
        changed |= restored.is_some();
        out.extend_from_slice(restored.as_deref().unwrap_or(line));
    }
    changed.then_some(out)
}

/// What TeX does to a name on this system.
#[cfg(windows)]
pub(crate) fn system_encoding(name: &str) -> Vec<u8> {
    use windows_sys::Win32::Globalization::{GetACP, GetOEMCP, WideCharToMultiByte};
    use windows_sys::Win32::Storage::FileSystem::AreFileApisANSI;
    let wide: Vec<u16> = name.encode_utf16().collect();
    let Ok(length) = i32::try_from(wide.len()) else {
        return name.as_bytes().to_vec();
    };
    // SAFETY: no arguments.
    let page = unsafe {
        if AreFileApisANSI() != 0 {
            GetACP()
        } else {
            GetOEMCP()
        }
    };
    let convert = |out: *mut u8, room: i32| {
        // SAFETY: `wide` holds `length` units and `out` has `room` bytes, or
        // `room` is 0, which only asks for the size.
        unsafe {
            WideCharToMultiByte(
                page,
                0,
                wide.as_ptr(),
                length,
                out,
                room,
                std::ptr::null(),
                std::ptr::null_mut(),
            )
        }
    };
    let size = convert(std::ptr::null_mut(), 0);
    let mut bytes = vec![0; usize::try_from(size).unwrap_or(0)];
    if size <= 0 || convert(bytes.as_mut_ptr(), size) != size {
        return name.as_bytes().to_vec();
    }
    bytes
}

#[cfg(not(windows))]
pub(crate) fn system_encoding(name: &str) -> Vec<u8> {
    name.as_bytes().to_vec()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// As on a Western European Windows.
    fn western(name: &str) -> Vec<u8> {
        name.chars()
            .map(|c| if c.is_ascii() { c as u8 } else { b'?' })
            .collect()
    }

    #[test]
    fn damaged_names_are_restored_from_the_recorder_file() {
        let recorder = "PWD C:\\w\\논문\r\nINPUT ./main.tex\r\nINPUT C:/tl/article.cls\r\n\
                        INPUT ./chapters/서론.tex\r\nINPUT ./chapters/서론.tex\r\n\
                        INPUT ./chapters/본론.tex\r\nOUTPUT main.log\r\n";
        let synctex = b"SyncTeX Version:1\nInput:1:C:/w/??/./main.tex\n\
                        Input:2:C:/tl/article.cls\nInput:3:C:/w/??/./chapters/??.tex\n\
                        Input:4:C:/w/??/./chapters/??.tex\nContent:\n";
        let restored = restore(synctex, recorder, "C:\\w\\논문", &western).unwrap();
        assert_eq!(
            String::from_utf8(restored).unwrap(),
            "SyncTeX Version:1\nInput:1:C:/w/논문/main.tex\nInput:2:C:/tl/article.cls\n\
             Input:3:C:/w/논문/chapters/서론.tex\nInput:4:C:/w/논문/chapters/본론.tex\nContent:\n"
        );
        // Only the folder damaged, as TeX Live 2026 writes it, with the
        // recorder file damaged alike or missing.
        let mixed = "SyncTeX Version:1\nInput:1:C:/w/??/./main.tex\r\n\
                     Input:2:c:/tl/article.cls\nInput:3:C:/w/??/chapters/서론.tex\n\
                     Input:4:c:/w/??/.litcius/build/main.aux\nContent:\n";
        let expected = "SyncTeX Version:1\nInput:1:C:/w/논문/main.tex\r\n\
                        Input:2:c:/tl/article.cls\nInput:3:C:/w/논문/chapters/서론.tex\n\
                        Input:4:C:/w/논문/.litcius/build/main.aux\nContent:\n";
        for recorder in [
            "PWD C:/w/??\r\nINPUT ./main.tex\r\nINPUT ./chapters/서론.tex\r\n",
            "",
        ] {
            let restored = restore(mixed.as_bytes(), recorder, "C:\\w\\논문", &western).unwrap();
            assert_eq!(String::from_utf8(restored).unwrap(), expected);
        }

        // Nothing to do where names arrive as they are.
        let same = |name: &str| name.as_bytes().to_vec();
        assert_eq!(
            restore(expected.as_bytes(), recorder, "C:\\w\\논문", &same),
            None
        );
    }
}
