use std::sync::Mutex;

use zeroize::Zeroizing;

use crate::error::{Result, SyncError};

/// An access token. Zeroized on drop; `Debug` never prints it.
#[derive(Clone)]
pub struct Token(Zeroizing<String>);

impl Token {
    /// Accepts only printable ASCII so the value cannot break out of an HTTP header.
    pub fn new(value: &str) -> Result<Self> {
        let value = value.trim();
        if value.is_empty() || value.len() > 512 || !value.bytes().all(|b| b.is_ascii_graphic()) {
            return Err(SyncError::invalid("That does not look like a GitHub token"));
        }
        Ok(Self(Zeroizing::new(value.to_owned())))
    }

    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl std::fmt::Debug for Token {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Token(<redacted>)")
    }
}

/// Removes the token, anything shaped like a GitHub token and URL credentials from a message.
pub fn scrub(message: &str, token: Option<&Token>) -> String {
    let mut text = message.to_owned();
    if let Some(t) = token {
        text = text.replace(t.expose(), "<redacted>");
    }
    for prefix in ["ghp_", "gho_", "ghu_", "ghs_", "ghr_", "github_pat_"] {
        while let Some(start) = text.find(prefix) {
            let end = text[start..]
                .find(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
                .map_or(text.len(), |n| start + n);
            text.replace_range(start..end, "<redacted>");
        }
    }
    let mut from = 0;
    while let Some(found) = text[from..].find("://") {
        let start = from + found + 3;
        let end = text[start..]
            .find(|c: char| c == '/' || c.is_whitespace() || c == '\'' || c == '"')
            .map_or(text.len(), |n| start + n);
        if let Some(at) = text[start..end].rfind('@') {
            text.replace_range(start..start + at + 1, "");
        }
        from = start;
    }
    text
}

/// Where the token is kept between runs. Implementations must never write plain text files.
pub trait TokenStore: Send + Sync {
    fn load(&self) -> std::result::Result<Option<Token>, String>;
    fn save(&self, token: &Token) -> std::result::Result<(), String>;
    fn delete(&self) -> std::result::Result<(), String>;
}

/// The operating system credential store.
pub struct KeyringStore {
    service: String,
}

impl Default for KeyringStore {
    fn default() -> Self {
        Self {
            service: "dev.litcius.tex".into(),
        }
    }
}

impl KeyringStore {
    /// A separate slot, so tests against a fake GitHub never see a real token.
    #[cfg(feature = "test-endpoints")]
    pub fn for_tests() -> Self {
        Self {
            service: "dev.litcius.tex.test".into(),
        }
    }

    fn entry(&self) -> std::result::Result<keyring::v1::Entry, String> {
        keyring::v1::Entry::new(&self.service, "github").map_err(|e| e.to_string())
    }
}

impl TokenStore for KeyringStore {
    fn load(&self) -> std::result::Result<Option<Token>, String> {
        match self.entry()?.get_password() {
            Ok(value) => Ok(Token::new(&Zeroizing::new(value)).ok()),
            Err(keyring::v1::Error::NoEntry) => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }

    fn save(&self, token: &Token) -> std::result::Result<(), String> {
        self.entry()?
            .set_password(token.expose())
            .map_err(|e| e.to_string())
    }

    fn delete(&self) -> std::result::Result<(), String> {
        match self.entry()?.delete_credential() {
            Ok(()) | Err(keyring::v1::Error::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    }
}

#[derive(Default)]
struct Cache {
    loaded: bool,
    token: Option<Token>,
    persistent: bool,
}

/// The token for this session, backed by a [`TokenStore`] when one works.
pub(crate) struct Tokens {
    store: Box<dyn TokenStore>,
    cache: Mutex<Cache>,
}

impl Tokens {
    pub fn new(store: Box<dyn TokenStore>) -> Self {
        Self {
            store,
            cache: Mutex::default(),
        }
    }

    fn cache(&self) -> std::sync::MutexGuard<'_, Cache> {
        let mut cache = crate::lock(&self.cache);
        if !cache.loaded {
            cache.loaded = true;
            if let Ok(Some(token)) = self.store.load() {
                cache.token = Some(token);
                cache.persistent = true;
            }
        }
        cache
    }

    pub fn get(&self) -> Option<Token> {
        self.cache().token.clone()
    }

    pub fn persistent(&self) -> bool {
        self.cache().persistent
    }

    pub fn set(&self, token: Token) {
        let mut cache = self.cache();
        cache.persistent = self.store.save(&token).is_ok();
        if !cache.persistent {
            // Do not let an older stored token come back after a restart.
            let _ = self.store.delete();
        }
        cache.token = Some(token);
    }

    pub fn clear(&self) -> Result<()> {
        let mut cache = self.cache();
        cache.token = None;
        let was_persistent = std::mem::take(&mut cache.persistent);
        match self.store.delete() {
            Err(e) if was_persistent => Err(SyncError::io(
                "Could not remove the token from the credential store",
            )
            .with_detail(scrub(&e, None))),
            _ => Ok(()),
        }
    }
}
