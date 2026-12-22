use crate::error::{CoreError, Result};
use crate::types::{SearchHit, SearchResult};
use std::path::Path;

pub const MAX_HITS: usize = 2000;
const MAX_FILE: u64 = 10 << 20;

fn utf16(s: &str) -> u32 {
    s.encode_utf16().count() as u32
}

/// Columns and lengths are 1-based UTF-16 units, as editors count them.
pub fn search(
    root: &Path,
    skip: Option<&Path>,
    query: &str,
    regex: bool,
    case_sensitive: bool,
    whole_word: bool,
) -> Result<SearchResult> {
    let mut result = SearchResult {
        hits: Vec::new(),
        truncated: false,
    };
    if query.is_empty() {
        return Ok(result);
    }
    let pattern = if regex {
        query.to_string()
    } else {
        regex::escape(query)
    };
    let re = regex::RegexBuilder::new(&pattern)
        .case_insensitive(!case_sensitive)
        .size_limit(1 << 20)
        .build()
        .map_err(|e| CoreError::invalid_input(format!("invalid search pattern: {e}")))?;
    let word = |c: Option<char>| c.is_some_and(|c| c.is_alphanumeric() || c == '_');
    for (path, rel) in crate::fsops::walk(root, skip) {
        if std::fs::metadata(&path).map_or(true, |m| m.len() > MAX_FILE) {
            continue;
        }
        let Ok(bytes) = std::fs::read(&path) else {
            continue;
        };
        let Ok((text, _)) = crate::fsops::decode(&bytes) else {
            continue;
        };
        for (number, line) in text.lines().enumerate() {
            for m in re.find_iter(line).filter(|m| !m.is_empty()) {
                if whole_word {
                    let before = line[..m.start()].chars().next_back();
                    let after = line[m.end()..].chars().next();
                    if (word(before) && word(m.as_str().chars().next()))
                        || (word(after) && word(m.as_str().chars().next_back()))
                    {
                        continue;
                    }
                }
                if result.hits.len() == MAX_HITS {
                    result.truncated = true;
                    return Ok(result);
                }
                // Keep previews of very long lines around the match.
                let skip_chars = line[..m.start()].chars().count().saturating_sub(80);
                result.hits.push(SearchHit {
                    path: rel.clone(),
                    line: number as u32 + 1,
                    column: utf16(&line[..m.start()]) + 1,
                    length: utf16(m.as_str()),
                    preview: line.chars().skip(skip_chars).take(240).collect(),
                });
            }
        }
    }
    Ok(result)
}
