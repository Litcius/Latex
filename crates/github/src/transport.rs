//! Fetch and push.
//!
//! The network is only used from a throw-away bare repository owned by Litcius
//! that borrows the project's objects. The project's configuration (`insteadOf`,
//! `pushurl`, `http.proxy`, `http.sslVerify`, ...) therefore cannot divert
//! credentials or weaken TLS.

use std::cell::{Cell, RefCell};
use std::io::Write as _;
use std::path::Path;

use git2::{
    AutotagOption, Cred, CredentialType, Direction, ErrorClass, ErrorCode, FetchOptions, Oid,
    ProxyOptions, PushOptions, RemoteCallbacks, RemoteRedirect, Repository, RepositoryInitOptions,
};
use tempfile::TempDir;

use crate::api::Endpoints;
use crate::error::{describe, is_transient};
use crate::token::{scrub, Token};

#[derive(Debug)]
pub(crate) enum RemoteError {
    Auth,
    Offline(String),
    /// A local lock or busy file.
    Busy(String),
    /// The remote moved since the fetch.
    Rejected(String),
    Other(String),
}

/// Names the step that failed. Anything local that may pass is `Busy`.
fn step(what: &'static str) -> impl Fn(git2::Error) -> RemoteError {
    move |e| {
        let text = format!("Could not {what}: {}", describe(&e));
        if is_transient(&e) {
            RemoteError::Busy(text)
        } else {
            RemoteError::Other(text)
        }
    }
}

pub(crate) struct Shadow<'a> {
    repo: Repository,
    _dir: TempDir,
    branch: String,
    url: String,
    token: &'a Token,
    endpoints: &'a Endpoints,
}

impl<'a> Shadow<'a> {
    pub fn new(
        scratch: &Path,
        project: &Repository,
        branch: &str,
        local: Option<Oid>,
        url: String,
        token: &'a Token,
        endpoints: &'a Endpoints,
    ) -> Result<Self, RemoteError> {
        let dir = tempfile::Builder::new()
            .prefix("transport-")
            .tempdir_in(scratch)
            .map_err(|e| RemoteError::Other(e.to_string()))?;
        let mut options = RepositoryInitOptions::new();
        options.bare(true).external_template(false);
        let repo = Repository::init_opts(dir.path(), &options)
            .map_err(step("prepare the transfer folder"))?;
        let objects = project.path().join("objects");
        let objects = objects
            .to_str()
            .ok_or_else(|| RemoteError::Other("The project path is not UTF-8".into()))?;
        repo.odb()
            .and_then(|odb| odb.add_disk_alternate(objects))
            .map_err(step("read the project's Git objects"))?;
        // The user's global `insteadOf` rules (often https to ssh) must not
        // rewrite this address. The longest match wins, so map it to itself.
        let mut config = repo.config().map_err(step("configure the transfer"))?;
        for key in ["insteadOf", "pushInsteadOf"] {
            config
                .set_str(&format!("url.{url}.{key}"), &url)
                .map_err(step("configure the transfer"))?;
        }
        let shadow = Self {
            repo,
            _dir: dir,
            branch: branch.to_owned(),
            url,
            token,
            endpoints,
        };
        if let Some(id) = local {
            shadow.set_branch(id)?;
        }
        Ok(shadow)
    }

    pub fn set_branch(&self, id: Oid) -> Result<(), RemoteError> {
        let name = format!("refs/heads/{}", self.branch);
        self.repo
            .reference(&name, id, true, "litcius")
            .map_err(step("prepare the branch to upload"))?;
        Ok(())
    }

    fn callbacks<'c>(&'c self, asked: &'c Cell<u32>) -> RemoteCallbacks<'c> {
        let mut callbacks = RemoteCallbacks::new();
        callbacks.credentials(move |url, _user, allowed: CredentialType| {
            asked.set(asked.get() + 1);
            if asked.get() > 1
                || !allowed.contains(CredentialType::USER_PASS_PLAINTEXT)
                || !self.endpoints.may_authenticate(url, &self.url)
            {
                return Err(git2::Error::from_str("authentication failed"));
            }
            Cred::userpass_plaintext("x-access-token", self.token.expose())
        });
        callbacks
    }

    fn classify(&self, what: &str, e: &git2::Error, asked: u32) -> RemoteError {
        let text = scrub(
            &format!("Could not {what}: {}", describe(e)),
            Some(self.token),
        );
        let status = |code: &str| text.contains(&format!("status code: {code}"));
        if asked > 1 || e.code() == ErrorCode::Auth || status("401") || status("403") {
            RemoteError::Auth
        } else if e.code() == ErrorCode::NotFastForward {
            RemoteError::Rejected(text)
        } else if status("404") {
            RemoteError::Other("The GitHub repository was not found".into())
        } else if e.code() == ErrorCode::Locked {
            RemoteError::Busy(text)
        } else if matches!(
            e.class(),
            // No class: a transport failure libgit2 did not describe.
            ErrorClass::Net
                | ErrorClass::Os
                | ErrorClass::Http
                | ErrorClass::Ssl
                | ErrorClass::None
        ) {
            RemoteError::Offline(text)
        } else {
            RemoteError::Other(text)
        }
    }

    /// The remote head of the branch, or `None` when the remote has no such branch.
    pub fn fetch(&self) -> Result<Option<Oid>, RemoteError> {
        let asked = Cell::new(0);
        let tracking = "refs/remotes/litcius/head";
        let refspec = format!("+refs/heads/{}:{tracking}", self.branch);
        let mut remote = self
            .repo
            .remote_anonymous(&self.url)
            .map_err(step("set up the connection"))?;
        let mut proxy = ProxyOptions::new();
        proxy.auto();
        let mut options = FetchOptions::new();
        options
            .remote_callbacks(self.callbacks(&asked))
            .proxy_options(proxy)
            .download_tags(AutotagOption::None)
            .follow_redirects(RemoteRedirect::None);
        let result = remote.fetch(&[refspec.as_str()], Some(&mut options), None);
        drop(options);
        result.map_err(|e| self.classify("download from GitHub", &e, asked.get()))?;
        Ok(self.repo.refname_to_id(tracking).ok())
    }

    /// Whether the remote has no refs at all.
    pub fn is_empty(&self) -> Result<bool, RemoteError> {
        let asked = Cell::new(0);
        let mut remote = self
            .repo
            .remote_anonymous(&self.url)
            .map_err(step("set up the connection"))?;
        let mut proxy = ProxyOptions::new();
        proxy.auto();
        let connection = remote
            .connect_auth(Direction::Fetch, Some(self.callbacks(&asked)), Some(proxy))
            .map_err(|e| self.classify("connect to GitHub", &e, asked.get()))?;
        let empty = connection
            .list()
            .map_err(|e| self.classify("list the repository", &e, asked.get()))?
            .is_empty();
        Ok(empty)
    }

    /// Copies the commits fetched up to `remote` into the project repository.
    pub fn import(
        &self,
        git_dir: &Path,
        remote: Oid,
        local: Option<Oid>,
    ) -> Result<(), RemoteError> {
        let project = Repository::open(git_dir).map_err(step("open the project repository"))?;
        // Writing the same pack again replaces a file that is in use, which
        // Windows refuses (and libgit2 then reports as "no error").
        if project.find_commit(remote).is_ok() {
            return Ok(());
        }
        let collect = step("collect the downloaded changes");
        let mut walk = self.repo.revwalk().map_err(&collect)?;
        walk.push(remote).map_err(&collect)?;
        if let Some(local) = local {
            walk.hide(local).map_err(&collect)?;
        }
        let mut pack = self.repo.packbuilder().map_err(&collect)?;
        pack.insert_walk(&mut walk).map_err(&collect)?;
        if pack.object_count() == 0 {
            return Ok(());
        }
        let mut buffer = git2::Buf::new();
        pack.write_buf(&mut buffer).map_err(&collect)?;
        let store = step("store the downloaded changes");
        let odb = project.odb().map_err(&store)?;
        let mut writer = odb.packwriter().map_err(&store)?;
        writer.write_all(&buffer).map_err(|e| {
            RemoteError::Busy(format!("Could not store the downloaded changes: {e}"))
        })?;
        writer.commit().map_err(&store)?;
        Ok(())
    }

    /// Pushes the branch. Never forces.
    pub fn push(&self) -> Result<(), RemoteError> {
        let asked = Cell::new(0);
        let refused = RefCell::new(None);
        let refspec = format!("refs/heads/{0}:refs/heads/{0}", self.branch);
        let mut remote = self
            .repo
            .remote_anonymous(&self.url)
            .map_err(step("set up the connection"))?;
        let mut callbacks = self.callbacks(&asked);
        callbacks.push_update_reference(|_, status| {
            if let Some(status) = status {
                *refused.borrow_mut() = Some(scrub(status, Some(self.token)));
            }
            Ok(())
        });
        let mut proxy = ProxyOptions::new();
        proxy.auto();
        let mut options = PushOptions::new();
        options
            .remote_callbacks(callbacks)
            .proxy_options(proxy)
            .follow_redirects(RemoteRedirect::None);
        let result = remote.push(&[refspec.as_str()], Some(&mut options));
        drop(options);
        result.map_err(|e| self.classify("upload to GitHub", &e, asked.get()))?;
        match refused.into_inner() {
            Some(status) => Err(RemoteError::Rejected(status)),
            None => Ok(()),
        }
    }
}
