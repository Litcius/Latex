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

fn absolute(name: &[u8], folder: &[u8]) -> Vec<u8> {
    let name = tidy(name);
    if name.starts_with(b"/") || name.get(1) == Some(&b':') {
        return name;
    }
    [folder, b"/", &name].concat()
}

/// `synctex` (uncompressed) with its input names restored. `encode` is what TeX
/// did to them. `None` if there is nothing to change.
pub(crate) fn restore(
    synctex: &[u8],
    recorder: &str,
    encode: &dyn Fn(&str) -> Vec<u8>,
) -> Option<Vec<u8>> {
    let folder = recorder
        .lines()
        .find_map(|l| l.strip_prefix("PWD "))?
        .trim_end();
    let folder = folder.replace('\\', "/");
    // Damaged name to the real ones that turn into it, in order.
    let mut names: HashMap<Vec<u8>, Vec<String>> = HashMap::new();
    for name in recorder.lines().filter_map(|l| l.strip_prefix("INPUT ")) {
        let real = absolute(name.trim_end().as_bytes(), folder.as_bytes());
        let real = String::from_utf8(real).ok()?;
        let damaged = tidy(&encode(&real));
        if damaged != real.as_bytes() {
            let list = names.entry(damaged).or_default();
            if !list.contains(&real) {
                list.push(real);
            }
        }
    }
    let folder = tidy(&encode(&folder));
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
            let damaged = absolute(&name[..end], &folder);
            let real = names.get(&damaged)?;
            // Names that collide are told apart by the order they come in.
            let nth = seen.entry(damaged).or_default();
            let real = &real[(*nth).min(real.len() - 1)];
            *nth += 1;
            Some([b"Input:", tag, b":", real.as_bytes(), &name[end..]].concat())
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
        let restored = restore(synctex, recorder, &western).unwrap();
        assert_eq!(
            String::from_utf8(restored).unwrap(),
            "SyncTeX Version:1\nInput:1:C:/w/논문/main.tex\nInput:2:C:/tl/article.cls\n\
             Input:3:C:/w/논문/chapters/서론.tex\nInput:4:C:/w/논문/chapters/본론.tex\nContent:\n"
        );
        // Nothing to do where names arrive as they are.
        let same = |name: &str| name.as_bytes().to_vec();
        assert_eq!(restore(synctex, recorder, &same), None);
    }
}
