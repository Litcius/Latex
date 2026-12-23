//! The service: sign-in, connecting, the sync cycle, conflicts and history.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use git2::{MergeOptions, ObjectType, Oid, Repository};

use crate::api::{sanitize_repo_name, Api, CreatedRepo, DevicePoll, Endpoints};
use crate::error::{ErrorCode, Result, SyncError};
use crate::lock;
use crate::repo::{self, Applied, Entry, Files};
use crate::scheduler::{Problem, Project, Timing};
use crate::state::{self, Account, ConflictState, Creating, Merging, ProjectState, RemoteRepo};
use crate::token::{scrub, KeyringStore, Token, TokenStore, Tokens};
use crate::transport::{RemoteError, Shadow};
use crate::types::*;

const MARKER: &str = "litcius-sync";
/// The OAuth app of Litcius TeX (public, no secret).
const CLIENT_ID: &str = "Ov23litDRavwXJ8hEAxM";
fn move_branch(repository: &Repository, branch: &str, from: Oid, to: Oid) -> Result<()> {
    repository.reference_matching(
        &format!("refs/heads/{branch}"),
        to,
        true,
        from,
        "litcius: merge from GitHub",
    )?;
    repo::refresh_index(repository, &repository.find_commit(to)?.tree()?);
    Ok(())
}

/// Tries of a cycle that hits a lock or a busy file.
const ATTEMPTS: u64 = 4;
const ROUNDS: u32 = 4;

/// What the application provides.
pub struct Options {
    /// A private folder in the application data directory.
    pub state_dir: PathBuf,
    pub projects: Arc<dyn ProjectRoots>,
    pub guard: Arc<dyn MergeGuard>,
    pub events: Arc<dyn SyncEvents>,
    pub tokens: Box<dyn TokenStore>,
    /// OAuth client id for the device flow (public, not a secret); `None`
    /// disables it.
    pub client_id: Option<String>,
}

impl Options {
    /// Uses the OS credential store and the client id set at build time.
    pub fn new(
        state_dir: PathBuf,
        projects: Arc<dyn ProjectRoots>,
        guard: Arc<dyn MergeGuard>,
        events: Arc<dyn SyncEvents>,
    ) -> Self {
        Self {
            state_dir,
            projects,
            guard,
            events,
            tokens: Box::new(KeyringStore::default()),
            client_id: client_id(option_env!("LITCIUS_GITHUB_CLIENT_ID")),
        }
    }
}

/// The build-time override wins; an empty one disables the device flow.
pub(crate) fn client_id(build_override: Option<&str>) -> Option<String> {
    Some(build_override.unwrap_or(CLIENT_ID))
        .filter(|id| !id.is_empty())
        .map(str::to_owned)
}

struct Device {
    code: String,
    interval: Duration,
    next: Instant,
    expires: Instant,
}

struct Inner {
    state_dir: PathBuf,
    projects: Arc<dyn ProjectRoots>,
    guard: Arc<dyn MergeGuard>,
    events: Arc<dyn SyncEvents>,
    client_id: Option<String>,
    tokens: Tokens,
    api: Api,
    timing: Timing,
    device: Mutex<Option<Device>>,
    open: Mutex<HashMap<PathBuf, Arc<Project>>>,
    /// Serialises reading and writing of the state files.
    files: Mutex<()>,
    stop: AtomicBool,
    #[cfg(test)]
    before_push: Mutex<Option<Box<dyn FnMut() + Send>>>,
}

/// GitHub sync for all open projects. Cloning is cheap and shares the service.
#[derive(Clone)]
pub struct GithubSync(Arc<Inner>);

impl GithubSync {
    pub fn new(options: Options) -> Self {
        if let Err(e) = configure_git() {
            // Only tuning; sync works with the library defaults.
            debug_assert!(false, "{e}");
        }
        Self::build(options, Endpoints::github(), Timing::default())
    }

    fn build(options: Options, endpoints: Endpoints, timing: Timing) -> Self {
        remove_stale_transports(&options.state_dir);
        Self(Arc::new(Inner {
            state_dir: options.state_dir,
            projects: options.projects,
            guard: options.guard,
            events: options.events,
            client_id: options.client_id,
            tokens: Tokens::new(options.tokens),
            api: Api::new(endpoints),
            timing,
            device: Mutex::default(),
            open: Mutex::default(),
            files: Mutex::default(),
            stop: AtomicBool::new(false),
            #[cfg(test)]
            before_push: Mutex::default(),
        }))
    }

    /// Points the service at a fake GitHub on this computer. Anything that is
    /// not loopback (or a local folder for Git) is refused, so a real token
    /// cannot be diverted this way. Development and tests only.
    #[cfg(feature = "test-endpoints")]
    pub fn with_local_endpoints(options: Options, api: &str, git: &str) -> Result<Self> {
        let local = |url: &str| {
            ["http://127.0.0.1:", "http://localhost:"].iter().any(|p| {
                url.strip_prefix(p).is_some_and(|rest| {
                    let port = rest.split('/').next().unwrap_or("");
                    !port.is_empty() && port.bytes().all(|b| b.is_ascii_digit())
                })
            })
        };
        if !local(api) || !(local(git) || git.starts_with("file:///")) {
            return Err(SyncError::invalid("Only local test servers are allowed"));
        }
        let endpoints = Endpoints {
            api: api.trim_end_matches('/').to_owned(),
            web: api.trim_end_matches('/').to_owned(),
            git: git.trim_end_matches('/').to_owned(),
        };
        Ok(Self::build(options, endpoints, Timing::default()))
    }

    /// Points the service at local fake servers.
    #[cfg(test)]
    pub(crate) fn for_testing(options: Options, endpoints: Endpoints, timing: Timing) -> Self {
        Self::build(options, endpoints, timing)
    }

    #[cfg(test)]
    pub(crate) fn before_push(&self, hook: impl FnMut() + Send + 'static) {
        *lock(&self.0.before_push) = Some(Box::new(hook));
    }

    // ----- account -----

    fn account_path(&self) -> PathBuf {
        self.0.state_dir.join("account.json")
    }

    fn account(&self) -> Option<Account> {
        state::load(&self.account_path())
    }

    pub fn auth_status(&self) -> GithubAuth {
        let account = self.0.tokens.get().and_then(|token| {
            self.account()
                .or_else(|| self.fetch_account(&token).ok())
                .map(|a| GithubAccount {
                    login: a.login,
                    avatar_url: a.avatar_url,
                    persistent: self.0.tokens.persistent(),
                })
        });
        GithubAuth {
            account,
            device_flow_available: self.0.client_id.is_some(),
        }
    }

    fn fetch_account(&self, token: &Token) -> Result<Account> {
        let user = self.0.api.user(token)?;
        let account = Account {
            login: user.login,
            id: user.id,
            avatar_url: user.avatar_url,
        };
        state::save(&self.account_path(), &account)?;
        Ok(account)
    }

    fn sign_in(&self, token: Token) -> Result<GithubAuth> {
        self.fetch_account(&token)?;
        self.0.tokens.set(token);
        // Resume whatever was waiting for a sign-in.
        let open: Vec<_> = lock(&self.0.open).values().cloned().collect();
        for project in open {
            if lock(&project.schedule).problem == Some(Problem::Auth) {
                self.wake(&project, |s| {
                    s.problem = None;
                    s.now = true;
                });
            }
        }
        Ok(self.auth_status())
    }

    pub fn set_token(&self, token: &str) -> Result<GithubAuth> {
        self.sign_in(Token::new(token)?)
    }

    /// Forgets the token. The account name stays on disk so that saves keep
    /// being committed under it until the next sign-in.
    pub fn sign_out(&self) -> Result<()> {
        *lock(&self.0.device) = None;
        self.0.tokens.clear()
    }

    fn client_id(&self) -> Result<&str> {
        self.0
            .client_id
            .as_deref()
            .ok_or_else(|| SyncError::invalid("Device sign-in is not available; use a token"))
    }

    pub fn device_start(&self) -> Result<DeviceCode> {
        let start = self.0.api.device_start(self.client_id()?)?;
        // The application opens this address, so it must be GitHub's.
        if !start
            .verification_uri
            .starts_with(&format!("{}/", self.0.api.endpoints.web))
        {
            return Err(SyncError::io("Unexpected reply from GitHub"));
        }
        let interval = start.interval.unwrap_or(5).clamp(1, 60);
        let now = Instant::now();
        let second = self.0.timing.second;
        *lock(&self.0.device) = Some(Device {
            code: start.device_code,
            interval: second * interval as u32,
            next: now,
            expires: now + second * start.expires_in.min(3600) as u32,
        });
        Ok(DeviceCode {
            user_code: start.user_code,
            verification_uri: start.verification_uri,
            expires_in_secs: start.expires_in,
            interval_secs: interval,
        })
    }

    pub fn device_poll(&self) -> Result<DevicePollResult> {
        let done = |state| Ok(DevicePollResult { state });
        let client_id = self.client_id()?;
        let code = {
            let mut guard = lock(&self.0.device);
            let Some(device) = guard.as_mut() else {
                return Err(SyncError::invalid("No sign-in is in progress"));
            };
            let now = Instant::now();
            if now >= device.expires {
                *guard = None;
                return done(PollState::Expired);
            }
            // Asking too often makes GitHub slow the client down.
            if now < device.next {
                return done(PollState::Pending);
            }
            device.next = now + device.interval;
            device.code.clone()
        };
        let state = match self.0.api.device_poll(client_id, &code)? {
            DevicePoll::Pending => return done(PollState::Pending),
            DevicePoll::SlowDown => {
                if let Some(device) = lock(&self.0.device).as_mut() {
                    device.interval += self.0.timing.second * 5;
                    device.next = Instant::now() + device.interval;
                }
                return done(PollState::Pending);
            }
            DevicePoll::Expired => PollState::Expired,
            DevicePoll::Denied => PollState::Denied,
            DevicePoll::Authorized(token) => {
                self.sign_in(token)?;
                PollState::Authorized
            }
        };
        *lock(&self.0.device) = None;
        done(state)
    }

    // ----- projects -----

    fn project(&self, project_id: &str) -> Result<Arc<Project>> {
        let root = self
            .0
            .projects
            .project_root(project_id)
            .ok_or_else(|| SyncError::not_found("The project is not open"))?;
        let root = repo::canonical(&root)?;
        let project = lock(&self.0.open)
            .entry(root.clone())
            .or_insert_with(|| Project::new(root, project_id.to_owned()))
            .clone();
        project_id.clone_into(&mut lock(&project.id));
        Ok(project)
    }

    fn state_path(&self, root: &Path) -> PathBuf {
        let key = Oid::hash_object(ObjectType::Blob, root.as_os_str().as_encoded_bytes())
            .map_or_else(|_| "unknown".to_owned(), |id| id.to_string());
        self.0
            .state_dir
            .join("projects")
            .join(format!("{key}.json"))
    }

    fn load(&self, project: &Project) -> ProjectState {
        let _files = lock(&self.0.files);
        state::load(&self.state_path(&project.root)).unwrap_or_default()
    }

    fn update(&self, project: &Project, change: impl FnOnce(&mut ProjectState)) -> Result<()> {
        let _files = lock(&self.0.files);
        let path = self.state_path(&project.root);
        let mut value: ProjectState = state::load(&path).unwrap_or_default();
        change(&mut value);
        state::save(&path, &value)
    }

    /// The GitHub repository, if this very project folder is connected to one.
    fn connected<'s>(&self, project: &Project, state: &'s ProjectState) -> Option<&'s RemoteRepo> {
        let marker = std::fs::read_to_string(project.root.join(".git").join(MARKER)).ok()?;
        state.remote.as_ref().filter(|_| marker == state.marker)
    }

    fn web_url(&self, remote: &RemoteRepo) -> String {
        format!(
            "{}/{}/{}",
            self.0.api.endpoints.web, remote.owner, remote.name
        )
    }

    fn snapshot_status(&self, project: &Project) -> SyncStatus {
        let data = self.load(project);
        let remote = self.connected(project, &data);
        let repository = repo::open(&project.root).ok().flatten();
        let branch = repository.as_ref().and_then(|r| repo::branch(r).ok());
        let mut status = SyncStatus {
            project_id: project.id(),
            state: SyncState::Disconnected,
            repo_url: remote.map(|r| self.web_url(r)),
            branch,
            ahead: 0,
            last_synced_at: None,
            message: None,
            conflicts: Vec::new(),
            skipped: Vec::new(),
        };
        if remote.is_none() {
            return status;
        }
        status.ahead = repository
            .as_ref()
            .map_or(0, |r| ahead(r, data.synced.as_deref()));
        status.last_synced_at = data.last_synced_at.map(|s| state::rfc3339(s as i64));
        status.skipped = data.skipped;
        status.conflicts = data
            .conflict
            .as_ref()
            .map_or_else(Vec::new, |c| c.paths.clone());
        let signed_in = self.0.tokens.get().is_some();
        let schedule = lock(&project.schedule);
        status.state = if data.conflict.is_some() {
            SyncState::Conflict
        } else if schedule.running {
            SyncState::Syncing
        } else if !signed_in || schedule.problem == Some(Problem::Auth) {
            SyncState::AuthRequired
        } else if !data.config.auto {
            SyncState::Paused
        } else if schedule.now || schedule.saves.is_some() {
            SyncState::Pending
        } else {
            match &schedule.problem {
                Some(Problem::Offline(_)) => SyncState::Offline,
                Some(Problem::Error(_)) => SyncState::Error,
                _ if status.ahead > 0 => SyncState::Pending,
                _ => SyncState::Idle,
            }
        };
        status.message = match &schedule.problem {
            Some(Problem::Offline(m) | Problem::Error(m)) => Some(m.clone()),
            _ => None,
        };
        status
    }

    fn emit(&self, project: &Project) {
        let status = self.snapshot_status(project);
        self.0.events.sync_changed(&status);
    }

    pub fn status(&self, project_id: &str) -> Result<SyncStatus> {
        let project = self.project(project_id)?;
        let status = self.snapshot_status(&project);
        // First look after a restart: send what is still waiting.
        if status.ahead > 0 && !lock(&project.schedule).worker {
            self.wake(&project, |s| s.now = true);
        }
        Ok(status)
    }

    /// Call when a project is opened: commits and pushes what is left over and
    /// picks up remote changes, in the background.
    pub fn resume(&self, project_id: &str) -> Result<()> {
        let project = self.project(project_id)?;
        let data = self.load(&project);
        if data.config.auto && self.connected(&project, &data).is_some() {
            self.wake(&project, |s| s.now = true);
        }
        Ok(())
    }

    /// Never blocks on Git or the network.
    pub fn notify_saved(&self, project_id: &str, manual: bool) -> Result<()> {
        let project = self.project(project_id)?;
        let data = self.load(&project);
        if !data.config.auto || self.connected(&project, &data).is_none() {
            return Ok(());
        }
        self.wake(&project, |s| {
            s.saved();
            s.now |= manual;
        });
        // Only the pending state is announced here; `emit` would read Git.
        Ok(())
    }

    fn wake(&self, project: &Arc<Project>, change: impl FnOnce(&mut crate::scheduler::Schedule)) {
        let mut schedule = lock(&project.schedule);
        change(&mut schedule);
        if !schedule.worker && !self.0.stop.load(Ordering::SeqCst) {
            schedule.worker = true;
            let (service, project) = (self.clone(), project.clone());
            std::thread::spawn(move || service.work(&project));
        }
        project.changed.notify_all();
    }

    /// The worker thread of one project.
    fn work(&self, project: &Arc<Project>) {
        let mut announced = false;
        loop {
            let config = self.load(project).config;
            let mut schedule = lock(&project.schedule);
            if self.0.stop.load(Ordering::SeqCst) {
                schedule.worker = false;
                return;
            }
            match schedule.due(&config, &self.0.timing) {
                Some(due) if due <= Instant::now() => {
                    drop(schedule);
                    announced = false;
                    let _work = lock(&project.work);
                    self.run(project);
                }
                due => {
                    if schedule.saves.is_some() && !announced {
                        announced = true;
                        drop(schedule);
                        self.emit(project);
                        continue;
                    }
                    let timeout = due.map(|d| d.saturating_duration_since(Instant::now()));
                    drop(project.wait(schedule, timeout));
                }
            }
        }
    }

    /// One sync with bookkeeping. The caller holds `project.work`.
    fn run(&self, project: &Project) {
        {
            let mut schedule = lock(&project.schedule);
            schedule.saves = None;
            schedule.now = false;
            schedule.running = true;
        }
        self.emit(project);
        // Every step of a cycle may be repeated: commits of an unchanged tree
        // are skipped, merges check the files first and pushes never force.
        let mut tries = 0;
        let problem = loop {
            match self.cycle(project).err() {
                Some(Problem::Transient(why)) => {
                    tries += 1;
                    if tries == ATTEMPTS {
                        break Some(Problem::Error(why));
                    }
                    std::thread::sleep(Duration::from_millis(100 * tries));
                }
                other => break other,
            }
        };
        {
            let mut schedule = lock(&project.schedule);
            schedule.running = false;
            schedule.finished(problem, &self.0.timing);
        }
        project.changed.notify_all();
        self.emit(project);
    }

    pub fn sync_now(&self, project_id: &str) -> Result<SyncStatus> {
        let project = self.project(project_id)?;
        {
            let _work = lock(&project.work);
            if self.connected(&project, &self.load(&project)).is_some() {
                self.run(&project);
            }
        }
        // Lets the worker pick up a retry.
        if lock(&project.schedule).retry_at.is_some() {
            self.wake(&project, |_| {});
        }
        Ok(self.snapshot_status(&project))
    }

    /// Commits and pushes what is pending, waiting at most `timeout`. Call before
    /// closing a project. `false` when the time ran out.
    pub fn flush(&self, project_id: &str, timeout: Duration) -> Result<bool> {
        let project = self.project(project_id)?;
        Ok(self.flush_project(&project, Instant::now() + timeout))
    }

    /// Flushes every project and stops the workers.
    pub fn shutdown(&self, timeout: Duration) -> bool {
        let deadline = Instant::now() + timeout;
        let projects: Vec<_> = lock(&self.0.open).values().cloned().collect();
        for project in &projects {
            self.start_flush(project);
        }
        let mut all = true;
        for project in &projects {
            all &= self.flush_project(project, deadline);
        }
        self.0.stop.store(true, Ordering::SeqCst);
        for project in &projects {
            // Taking the lock means the worker is either waiting or will see `stop`.
            drop(lock(&project.schedule));
            project.changed.notify_all();
        }
        all
    }

    fn start_flush(&self, project: &Arc<Project>) {
        let pending = lock(&project.schedule).saves.is_some();
        if pending {
            self.wake(project, |s| s.now = true);
        }
    }

    fn flush_project(&self, project: &Arc<Project>, deadline: Instant) -> bool {
        self.start_flush(project);
        let mut schedule = lock(&project.schedule);
        while schedule.running || schedule.now || schedule.saves.is_some() {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return false;
            }
            schedule = project.wait(schedule, Some(left));
        }
        true
    }

    pub fn get_config(&self, project_id: &str) -> Result<SyncConfig> {
        Ok(self.load(&*self.project(project_id)?).config)
    }

    pub fn set_config(&self, project_id: &str, config: SyncConfig) -> Result<SyncConfig> {
        if !(1..=3600).contains(&config.quiet_secs)
            || !(config.quiet_secs..=86_400).contains(&config.max_wait_secs)
        {
            return Err(SyncError::invalid("Invalid sync intervals"));
        }
        let project = self.project(project_id)?;
        let resumed = config.auto && !self.load(&project).config.auto;
        self.update(&project, |s| s.config = config)?;
        if !config.auto {
            let mut schedule = lock(&project.schedule);
            schedule.saves = None;
            schedule.now = false;
            schedule.retry_at = None;
        }
        project.changed.notify_all();
        if resumed && self.connected(&project, &self.load(&project)).is_some() {
            self.wake(&project, |s| s.now = true);
        }
        self.emit(&project);
        Ok(config)
    }

    // ----- connecting -----

    pub fn connect(&self, project_id: &str, repo_name: &str, private: bool) -> Result<SyncStatus> {
        let name = sanitize_repo_name(repo_name)
            .ok_or_else(|| SyncError::invalid("Enter a repository name"))?;
        let project = self.project(project_id)?;
        let work = lock(&project.work);
        let data = self.load(&project);
        if let Some(remote) = self.connected(&project, &data) {
            if !remote.name.eq_ignore_ascii_case(&name) {
                return Err(SyncError::new(
                    ErrorCode::Exists,
                    format!("This project is already connected to {}", remote.name),
                ));
            }
        } else {
            self.create(&project, &name, private)?;
        }
        self.run(&project);
        drop(work);
        if lock(&project.schedule).retry_at.is_some() {
            self.wake(&project, |_| {});
        }
        Ok(self.snapshot_status(&project))
    }

    /// Local repository and first commit, then the GitHub repository.
    fn create(&self, project: &Project, name: &str, private: bool) -> Result<()> {
        let token = self
            .0
            .tokens
            .get()
            .ok_or_else(|| SyncError::auth_required("Sign in to GitHub first"))?;
        let repository = repo::open_or_init(&project.root)?;
        repo::branch(&repository)?;
        if !repo::origin_urls(&repository)?.is_empty() {
            return Err(SyncError::new(
                ErrorCode::Exists,
                "This project already has a Git remote named origin; Litcius leaves it unchanged",
            ));
        }
        repo::ensure_gitignore(&project.root)?;
        let account = match self.account() {
            Some(a) => a,
            None => self.fetch_account(&token)?,
        };
        let committed = repo::commit_worktree(
            &repository,
            &project.root,
            (&account.login, &account.noreply()),
            self.0.timing.max_file,
        )?;
        self.update(project, |s| s.skipped = committed.skipped)?;

        let created = self.create_remote(project, &repository, &token, &account, name, private)?;
        if !created.owner.login.eq_ignore_ascii_case(&account.login) {
            return Err(SyncError::io("Unexpected reply from GitHub"));
        }
        let url = self
            .0
            .api
            .endpoints
            .repo_url(&created.owner.login, &created.name)?;
        let marker = format!("{:032x}", fastrand::u128(..));
        std::fs::write(project.root.join(".git").join(MARKER), &marker)?;
        self.update(project, |s| {
            s.remote = Some(RemoteRepo {
                owner: created.owner.login,
                name: created.name,
            });
            s.marker = marker;
            s.synced = None;
            s.last_synced_at = None;
            s.conflict = None;
            s.creating = None;
        })?;
        // For the user's own Git tools; Litcius does not read it to connect.
        repository.remote("origin", &url)?;
        Ok(())
    }

    /// Creates the repository, or takes over the one an earlier attempt made
    /// without us hearing about it.
    fn create_remote(
        &self,
        project: &Project,
        repository: &Repository,
        token: &Token,
        account: &Account,
        name: &str,
        private: bool,
    ) -> Result<CreatedRepo> {
        let earlier = self
            .load(project)
            .creating
            .filter(|c| c.name.eq_ignore_ascii_case(name));
        // Written before the request, in case the program dies during it.
        let attempt = earlier.clone().unwrap_or_else(|| Creating {
            name: name.to_owned(),
            at: unix_now() as i64,
        });
        self.update(project, |s| s.creating = Some(attempt))?;
        let failed = match self.0.api.create_repo(token, name, private) {
            Ok(created) => return Ok(created),
            Err(failed) => failed,
        };
        if failed.error.code == ErrorCode::Exists {
            if let Some(earlier) = earlier {
                if let Some(ours) = self.lost_repo(repository, token, account, &earlier, private)? {
                    return Ok(ours);
                }
            }
        }
        if !failed.unknown {
            self.update(project, |s| s.creating = None)?;
        }
        Err(failed.error)
    }

    /// An existing repository is taken over only if it is the user's, has the
    /// wanted visibility, is completely empty and appeared after our attempt.
    fn lost_repo(
        &self,
        repository: &Repository,
        token: &Token,
        account: &Account,
        attempt: &Creating,
        private: bool,
    ) -> Result<Option<CreatedRepo>> {
        let found = self.0.api.repo(token, &account.login, &attempt.name)?;
        // GitHub's timestamps sort as text. A minute allows for clock skew.
        let ours = found.owner.login.eq_ignore_ascii_case(&account.login)
            && found.private == private
            && found.created_at.len() == 20
            && found.created_at >= state::rfc3339(attempt.at - 60);
        if !ours {
            return Ok(None);
        }
        let url = self
            .0
            .api
            .endpoints
            .repo_url(&found.owner.login, &found.name)?;
        std::fs::create_dir_all(&self.0.state_dir)?;
        let branch = repo::branch(repository)?;
        let empty = Shadow::new(
            &self.0.state_dir,
            repository,
            &branch,
            None,
            url,
            token,
            &self.0.api.endpoints,
        )
        .and_then(|shadow| shadow.is_empty())
        .map_err(|_| SyncError::io("Could not check the existing repository"))?;
        Ok(empty.then_some(CreatedRepo {
            name: found.name,
            owner: found.owner,
        }))
    }

    // ----- the sync cycle -----

    /// Opens a connected project and checks nobody re-pointed its remote.
    fn open_connected(&self, project: &Project) -> Result<(Repository, ProjectState, String)> {
        let data = self.load(project);
        let remote = self
            .connected(project, &data)
            .ok_or_else(|| SyncError::not_found("This project is not connected to GitHub"))?;
        let url = self.0.api.endpoints.repo_url(&remote.owner, &remote.name)?;
        let repository = repo::open(&project.root)?
            .ok_or_else(|| SyncError::not_found("This project has no Git repository"))?;
        if repo::origin_urls(&repository)?.iter().any(|u| *u != url) {
            return Err(SyncError::invalid(
                "The Git remote of this project was changed; sync is stopped",
            ));
        }
        Ok((repository, data, url))
    }

    fn commit(&self, project: &Project, repository: &Repository) -> Result<Option<Oid>> {
        let account = self
            .account()
            .ok_or_else(|| SyncError::auth_required("Sign in to GitHub first"))?;
        // First, or what a merge left in the files would be committed as ours.
        self.recover(project, repository)?;
        let commit = || {
            repo::commit_worktree(
                repository,
                &project.root,
                (&account.login, &account.noreply()),
                self.0.timing.max_file,
            )
        };
        // Saves wait, so that none is half done while the files are read.
        let mut committed = None;
        let guarded = self
            .0
            .guard
            .guard_merge(&project.id(), &project.root, &mut |_| {
                committed = Some(commit());
            });
        let committed = match committed {
            Some(committed) => committed,
            // No longer open here, so nothing of ours is writing to it.
            None => {
                guarded.ok();
                commit()
            }
        }?;
        self.update(project, |s| s.skipped = committed.skipped)?;
        Ok(committed.head)
    }

    fn cycle(&self, project: &Project) -> std::result::Result<(), Problem> {
        let fail = |what: &'static str| {
            move |e: SyncError| {
                let token = self.0.tokens.get();
                let text = scrub(&format!("Could not {what}: {}", e.full()), token.as_ref());
                if e.transient() {
                    Problem::Transient(text)
                } else {
                    Problem::Error(text)
                }
            }
        };
        let (repository, data, url) = self
            .open_connected(project)
            .map_err(fail("open the project repository"))?;
        let branch = repo::branch(&repository).map_err(fail("read the branch"))?;
        if let Some(conflict) = &data.conflict {
            // Resolved outside Litcius when their commit is already merged in.
            let theirs = Oid::from_str(&conflict.theirs)
                .map_err(|e| fail("read the conflict state")(e.into()))?;
            if !repo::head(&repository).is_some_and(|h| contains(&repository, h, theirs)) {
                return Err(Problem::Conflict);
            }
            self.update(project, |s| s.conflict = None)
                .map_err(fail("save the sync state"))?;
        }
        let mut blocked = None;
        let mut refused: Option<(Option<Oid>, String)> = None;
        for _ in 0..ROUNDS {
            // Saves are committed even when the push cannot happen.
            let local = self
                .commit(project, &repository)
                .map_err(fail("commit the local changes"))?;
            let Some(token) = self.0.tokens.get() else {
                return Err(Problem::Auth);
            };
            let remote_problem = |e| match e {
                RemoteError::Auth => Problem::Auth,
                RemoteError::Offline(m) => Problem::Offline(m),
                RemoteError::Busy(m) => Problem::Transient(m),
                RemoteError::Rejected(m) | RemoteError::Other(m) => Problem::Error(m),
            };
            std::fs::create_dir_all(&self.0.state_dir)
                .map_err(|e| fail("create the transfer folder")(e.into()))?;
            let shadow = Shadow::new(
                &self.0.state_dir,
                &repository,
                &branch,
                local,
                url.clone(),
                &token,
                &self.0.api.endpoints,
            )
            .map_err(remote_problem)?;
            let theirs = shadow.fetch().map_err(remote_problem)?;
            // Refused although the remote did not move: retrying will not help.
            if let Some((_, why)) = refused.as_ref().filter(|r| r.0 == theirs) {
                return Err(Problem::Error(format!("GitHub refused the push: {why}")));
            }
            let mut tip = local;
            if let Some(theirs) = theirs.filter(|t| Some(*t) != local) {
                shadow
                    .import(repository.path(), theirs, local)
                    .map_err(remote_problem)?;
                let Some(ours) = local else {
                    return Err(Problem::Error("The local branch has no commits".into()));
                };
                if !contains(&repository, ours, theirs) {
                    match self.integrate(project, &repository, &branch, ours, theirs)? {
                        Ok(merged) => {
                            tip = Some(merged);
                            shadow.set_branch(merged).map_err(remote_problem)?;
                        }
                        Err(path) => {
                            blocked = Some(path);
                            continue;
                        }
                    }
                }
            }
            let Some(tip) = tip else { return Ok(()) };
            if theirs != Some(tip) {
                #[cfg(test)]
                if let Some(hook) = lock(&self.0.before_push).as_mut() {
                    hook();
                }
                match shadow.push() {
                    Ok(()) => {}
                    Err(RemoteError::Rejected(why)) => {
                        refused = Some((theirs, why));
                        continue;
                    }
                    Err(e) => return Err(remote_problem(e)),
                }
            }
            let now = unix_now();
            self.update(project, |s| {
                s.synced = Some(tip.to_string());
                s.last_synced_at = Some(now);
            })
            .map_err(fail("save the sync state"))?;
            return Ok(());
        }
        Err(match blocked {
            Some(path) => Problem::Error(format!(
                "Cannot merge: {path} is in the way or keeps changing"
            )),
            None => Problem::Offline("The remote keeps changing; trying again later".into()),
        })
    }

    /// Fast-forwards or merges `theirs` into the working files. The inner error
    /// is a file that changed meanwhile.
    fn integrate(
        &self,
        project: &Project,
        repository: &Repository,
        branch: &str,
        ours: Oid,
        theirs: Oid,
    ) -> std::result::Result<std::result::Result<Oid, String>, Problem> {
        let fail = |what: &'static str| {
            move |e: SyncError| {
                let text = format!("Could not {what}: {}", e.full());
                if e.transient() {
                    Problem::Transient(text)
                } else {
                    Problem::Error(text)
                }
            }
        };
        let git = |what: &'static str| move |e: git2::Error| fail(what)(e.into());
        let target = if contains(repository, theirs, ours) {
            theirs
        } else {
            repository
                .merge_base(ours, theirs)
                .map_err(|_| Problem::Error("The remote history is unrelated".into()))?;
            let mut index = merge(repository, ours, theirs).map_err(git("merge the changes"))?;
            if index.has_conflicts() {
                let paths = conflict_paths(&index).map_err(git("list the conflicts"))?;
                repository
                    .reference("refs/litcius/theirs", theirs, true, "litcius")
                    .map_err(git("record the conflict"))?;
                self.update(project, |s| {
                    s.conflict = Some(ConflictState {
                        theirs: theirs.to_string(),
                        paths,
                    });
                })
                .map_err(fail("save the sync state"))?;
                return Err(Problem::Conflict);
            }
            let tree = index
                .write_tree_to(repository)
                .map_err(git("write the merged files"))?;
            self.merge_commit(repository, tree, ours, theirs)
                .map_err(fail("create the merge commit"))?
        };
        match self
            .check_out(project, repository, branch, ours, target)
            .map_err(fail("update the working files"))?
        {
            Applied::Done => Ok(Ok(target)),
            Applied::Changed(path) => Ok(Err(path)),
        }
    }

    /// A commit with two parents that no branch points at yet.
    fn merge_commit(
        &self,
        repository: &Repository,
        tree: Oid,
        ours: Oid,
        theirs: Oid,
    ) -> Result<Oid> {
        let account = self
            .account()
            .ok_or_else(|| SyncError::auth_required("Sign in to GitHub first"))?;
        let signature = repo::signature(repository, (&account.login, &account.noreply()))?;
        Ok(repository.commit(
            None,
            &signature,
            &signature,
            "Merge changes from GitHub",
            &repository.find_tree(tree)?,
            &[
                &repository.find_commit(ours)?,
                &repository.find_commit(theirs)?,
            ],
        )?)
    }

    /// Moves the working files and then the branch from `from` to `to`.
    fn check_out(
        &self,
        project: &Project,
        repository: &Repository,
        branch: &str,
        from: Oid,
        to: Oid,
    ) -> Result<Applied> {
        let old = repo::files_at(repository, Some(from))?;
        let new = repo::files_at(repository, Some(to))?;
        let mut merging = Merging {
            from: from.to_string(),
            to: to.to_string(),
            applied: false,
        };
        self.update(project, |s| s.merging = Some(merging.clone()))?;
        self.with_files_locked(project, |snapshot, written| {
            let applied = repo::apply(repository, &project.root, &old, &new, snapshot, written)?;
            if matches!(applied, Applied::Done) {
                merging.applied = true;
                self.update(project, |s| s.merging = Some(merging.clone()))?;
                move_branch(repository, branch, from, to)?;
            }
            if matches!(applied, Applied::Done) || written.is_empty() {
                self.update(project, |s| s.merging = None)?;
            }
            Ok(applied)
        })
    }

    /// Settles a merge that wrote files but never reached the branch, because
    /// moving it failed, a file changed or the program stopped. Committing
    /// those files as they are would make the remote's changes look like ours,
    /// and the next merge would report conflicts that nobody made.
    fn recover(&self, project: &Project, repository: &Repository) -> Result<()> {
        let Some(merging) = self.load(project).merging else {
            return Ok(());
        };
        let (from, to) = (Oid::from_str(&merging.from)?, Oid::from_str(&merging.to)?);
        // Otherwise it did arrive, or the user's own Git has moved on.
        if repo::head(repository) == Some(from) {
            let branch = repo::branch(repository)?;
            let old = repo::files_at(repository, Some(from))?;
            let new = repo::files_at(repository, Some(to))?;
            self.with_files_locked(project, |snapshot, written| {
                if merging.applied {
                    move_branch(repository, &branch, from, to)
                } else {
                    repo::roll_back(repository, &project.root, &old, &new, snapshot, written)
                }
            })?;
        }
        self.update(project, |s| s.merging = None)
    }

    /// Runs `body` while nothing else writes to the project, and reports the
    /// files it wrote.
    fn with_files_locked<T>(
        &self,
        project: &Project,
        mut body: impl FnMut(&mut dyn FnMut() -> Result<()>, &mut Vec<String>) -> Result<T>,
    ) -> Result<T> {
        let id = project.id();
        let mut written = Vec::new();
        let mut outcome = None;
        let guarded = self.0.guard.guard_merge(&id, &project.root, &mut |take| {
            let mut snapshot =
                || take().map_err(|e| SyncError::io(format!("Could not take a snapshot: {e}")));
            outcome = Some(body(&mut snapshot, &mut written));
        });
        // Also after a partial write, so that open editors reload.
        if !written.is_empty() {
            self.0.guard.files_changed(&id, &written);
        }
        guarded.map_err(SyncError::io)?;
        outcome.unwrap_or_else(|| Err(SyncError::io("The merge did not run")))
    }

    // ----- conflicts -----

    fn conflict_of(data: &ProjectState) -> Result<(&ConflictState, Oid)> {
        let conflict = data
            .conflict
            .as_ref()
            .ok_or_else(|| SyncError::not_found("There is no conflict"))?;
        let theirs = Oid::from_str(&conflict.theirs)?;
        Ok((conflict, theirs))
    }

    pub fn conflict_read(&self, project_id: &str, path: &str) -> Result<ConflictContent> {
        let project = self.project(project_id)?;
        let (repository, data, _) = self.open_connected(&project)?;
        let (conflict, theirs) = Self::conflict_of(&data)?;
        if !conflict.paths.iter().any(|p| p == path) {
            return Err(SyncError::not_found("That file is not in conflict"));
        }
        let ours = repo::head(&repository)
            .ok_or_else(|| SyncError::not_found("The local branch has no commits"))?;
        let base = repository.merge_base(ours, theirs)?;
        let at = |commit| -> Result<Option<String>> {
            let files = repo::files_at(&repository, Some(commit))?;
            Ok(match files.get(path.as_bytes()) {
                Some(e) => text(repository.find_blob(e.id)?.content().to_vec()),
                None => None,
            })
        };
        Ok(ConflictContent {
            base: at(base)?,
            ours: repo::read_working(&project.root, path)?.and_then(text),
            theirs: at(theirs)?,
        })
    }

    pub fn conflict_resolve(
        &self,
        project_id: &str,
        resolutions: &[Resolution],
    ) -> Result<SyncStatus> {
        let project = self.project(project_id)?;
        let work = lock(&project.work);
        let (repository, data, _) = self.open_connected(&project)?;
        let (conflict, theirs) = Self::conflict_of(&data)?;
        let branch = repo::branch(&repository)?;
        // "Ours" is what is in the folder now, including edits made since.
        let ours = self
            .commit(&project, &repository)?
            .ok_or_else(|| SyncError::not_found("The local branch has no commits"))?;
        let mut index = merge(&repository, ours, theirs)?;
        let current = if index.has_conflicts() {
            conflict_paths(&index)?
        } else {
            Vec::new()
        };
        if let Some(missing) = current
            .iter()
            .find(|p| !resolutions.iter().any(|r| r.path == **p))
        {
            return Err(SyncError::invalid(format!("Choose a version of {missing}")));
        }
        let mine = repo::files_at(&repository, Some(ours))?;
        let other = repo::files_at(&repository, Some(theirs))?;
        for resolution in resolutions {
            let path = &resolution.path;
            if !current.contains(path) && !conflict.paths.contains(path) {
                return Err(SyncError::invalid(format!("{path} is not in conflict")));
            }
            let entry = chosen(&repository, resolution, &mine, &other)?;
            repo::resolve_in(&mut index, path, entry)?;
        }
        let tree = index.write_tree_to(&repository).map_err(|_| {
            SyncError::new(
                ErrorCode::Conflict,
                "A file and a folder have the same name",
            )
        })?;
        let merged = self.merge_commit(&repository, tree, ours, theirs)?;
        match self.check_out(&project, &repository, &branch, ours, merged)? {
            Applied::Done => {}
            Applied::Changed(path) => {
                return Err(SyncError::new(
                    ErrorCode::Conflict,
                    format!("{path} changed while merging; try again"),
                ))
            }
        }
        self.update(&project, |s| s.conflict = None)?;
        self.run(&project);
        drop(work);
        if lock(&project.schedule).retry_at.is_some() {
            self.wake(&project, |_| {});
        }
        Ok(self.snapshot_status(&project))
    }

    // ----- history -----

    pub fn log(&self, project_id: &str, path: Option<&str>, limit: usize) -> Result<Vec<Commit>> {
        let project = self.project(project_id)?;
        let Some(repository) = repo::open(&project.root)? else {
            return Ok(Vec::new());
        };
        let path = path.map(repo::safe_path).transpose()?;
        let limit = limit.min(500);
        let mut commits = Vec::new();
        if limit == 0 || repo::head(&repository).is_none() {
            return Ok(commits);
        }
        let mut walk = repository.revwalk()?;
        walk.push_head()?;
        walk.set_sorting(git2::Sort::TOPOLOGICAL | git2::Sort::TIME)?;
        for id in walk {
            let commit = repository.find_commit(id?)?;
            if let Some(path) = &path {
                let at = |c: &git2::Commit<'_>| {
                    c.tree()
                        .ok()
                        .and_then(|t| t.get_path(path).ok())
                        .map(|e| e.id())
                };
                let here = at(&commit);
                let changed = if commit.parent_count() == 0 {
                    here.is_some()
                } else {
                    // A merge counts only when it differs from every parent.
                    commit.parents().all(|p| at(&p) != here)
                };
                if !changed {
                    continue;
                }
            }
            let id = commit.id().to_string();
            commits.push(Commit {
                short_id: id[..7].to_owned(),
                id,
                message: String::from_utf8_lossy(commit.message_bytes())
                    .trim_end()
                    .to_owned(),
                author: String::from_utf8_lossy(commit.author().name_bytes()).into_owned(),
                time: state::rfc3339(commit.time().seconds()),
            });
            if commits.len() == limit {
                break;
            }
        }
        Ok(commits)
    }

    pub fn read_file(&self, project_id: &str, commit: &str, path: &str) -> Result<FileText> {
        let project = self.project(project_id)?;
        let missing = || SyncError::not_found("No such file in that version");
        let repository = repo::open(&project.root)?.ok_or_else(missing)?;
        let id = Oid::from_str(commit).map_err(|_| SyncError::invalid("Invalid commit id"))?;
        let tree = repository.find_commit(id).map_err(|_| missing())?.tree()?;
        let entry = tree
            .get_path(&repo::safe_path(path)?)
            .map_err(|_| missing())?;
        let blob = repository.find_blob(entry.id()).map_err(|_| missing())?;
        text(blob.content().to_vec())
            .map(|text| FileText { text })
            .ok_or_else(|| SyncError::invalid("That file is not text"))
    }
}

fn unix_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

/// Throw-away repositories left behind by a crash.
fn remove_stale_transports(state_dir: &Path) {
    let day = Duration::from_secs(24 * 60 * 60);
    for entry in std::fs::read_dir(state_dir).into_iter().flatten().flatten() {
        let old = entry
            .metadata()
            .and_then(|m| m.modified())
            .is_ok_and(|t| t.elapsed().is_ok_and(|age| age > day));
        if old
            && entry
                .file_name()
                .to_string_lossy()
                .starts_with("transport-")
        {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

/// Network timeouts for libgit2, set once for the process.
fn configure_git() -> std::result::Result<(), git2::Error> {
    static ONCE: std::sync::Once = std::sync::Once::new();
    let mut result = Ok(());
    ONCE.call_once(|| {
        // SAFETY: these set process globals; `Once` keeps our writes single and
        // they happen when the service is created, before any network use.
        #[allow(unsafe_code)]
        unsafe {
            result = git2::opts::set_server_connect_timeout_in_milliseconds(15_000)
                .and_then(|()| git2::opts::set_server_timeout_in_milliseconds(60_000));
        }
    });
    result
}

/// Whether `ancestor` is already part of `tip`.
fn contains(repository: &Repository, tip: Oid, ancestor: Oid) -> bool {
    tip == ancestor
        || repository
            .graph_descendant_of(tip, ancestor)
            .unwrap_or(false)
}

fn ahead(repository: &Repository, synced: Option<&str>) -> u32 {
    let count = || -> std::result::Result<usize, git2::Error> {
        let mut walk = repository.revwalk()?;
        walk.push_head()?;
        if let Some(id) = synced.and_then(|s| Oid::from_str(s).ok()) {
            if repository.find_commit(id).is_ok() {
                walk.hide(id)?;
            }
        }
        Ok(walk.count())
    };
    count().map_or(0, |n| u32::try_from(n).unwrap_or(u32::MAX))
}

fn merge(
    repository: &Repository,
    ours: Oid,
    theirs: Oid,
) -> std::result::Result<git2::Index, git2::Error> {
    let mut options = MergeOptions::new();
    // Per-path conflicts are what the user can be asked about.
    options.find_renames(false);
    repository.merge_commits(
        &repository.find_commit(ours)?,
        &repository.find_commit(theirs)?,
        Some(&options),
    )
}

fn conflict_paths(index: &git2::Index) -> std::result::Result<Vec<String>, git2::Error> {
    let mut paths = Vec::new();
    for conflict in index.conflicts()? {
        let conflict = conflict?;
        if let Some(e) = conflict.our.or(conflict.their).or(conflict.ancestor) {
            paths.push(String::from_utf8_lossy(&e.path).into_owned());
        }
    }
    paths.sort();
    paths.dedup();
    Ok(paths)
}

fn chosen(
    repository: &Repository,
    resolution: &Resolution,
    ours: &Files,
    theirs: &Files,
) -> Result<Option<Entry>> {
    let path = resolution.path.as_bytes();
    repo::safe_path(&resolution.path)?;
    Ok(match resolution.choice {
        Choice::Ours => ours.get(path).copied(),
        Choice::Theirs => theirs.get(path).copied(),
        Choice::Merged => {
            let text = resolution
                .text
                .as_ref()
                .ok_or_else(|| SyncError::invalid("The merged text is missing"))?;
            let mode = ours
                .get(path)
                .or(theirs.get(path))
                .map_or(0o100_644, |e| e.mode);
            Some(Entry {
                id: repository.blob(text.as_bytes())?,
                mode,
            })
        }
    })
}

/// `None` for binary content.
fn text(bytes: Vec<u8>) -> Option<String> {
    String::from_utf8(bytes).ok().filter(|s| !s.contains('\0'))
}
