//! Development and end-to-end test server.
//!
//! GitHub flags (this binary only, never the desktop application):
//!
//! * `--mock-github`: a built-in fake GitHub. Repositories are local bare
//!   repositories in `<data-dir>/mock-github`, tokens stay in memory and no
//!   request leaves the computer. The device flow is authorized on the first
//!   poll, and the personal token `ghp_mock_token_for_tests` is accepted.
//! * `--github-api URL --github-remote-base URL`: another loopback fake (Git
//!   base: `http://127.0.0.1:PORT/...` or `file:///...`). Implies memory tokens.
//! * `--github-memory-tokens`: do not use the OS credential store.
//!
//! Litcius Data Analysis:
//!
//! * `--analysis`: also serve the `analysis*` operations and `analysisProgress`
//!   events. The interpreter is `LITCIUS_PYTHON`; without it the operations say
//!   that Python is missing. `--worker DIR` is the folder holding
//!   `litcius_worker` (default `LITCIUS_WORKER_DIR`, else `worker`).
//!
//! DOI lookups:
//!
//! * `--mock-doi`: `referenceLookupDoi` is answered by a fake on loopback,
//!   never by doi.org. Known: `10.5555/12345678` (article), `10.5555/book`
//!   (book), `10.5555/malformed` (unclosed BibTeX); anything else is
//!   `notFound`. `mockDoiSetOnline {"online": false}` gives `io` with
//!   `detail.reason` "offline".
//!
//! Zotero: `--mock-zotero` answers `zotero*` from a fake with three items (one
//! Korean, one in a group); `mockZoteroSet {"mode": "ready"|"off"|"denied",
//! "betterBibtex": bool, "title": {"itemKey", "title"}}` changes it.
//!
//! Update checks are off unless `--update-api http://127.0.0.1:PORT` names a
//! fake release list; GitHub is never asked.
//!
//! With `--mock-github`, `POST /rpc/{name}` (same token header) also accepts:
//!
//! * `mockGithubSetOnline {"online": false}`: API and repositories unreachable.
//!   After going online again call `syncNow` rather than waiting for the retry.
//! * `mockGithubDevice {"outcome": "pending"|"authorized"|"denied"|"expired"}`.
//! * `mockGithubPush {"repo": "name", "files": [{"path": "main.tex",
//!   "text": "..."}], "message": "..."}`: a commit from "another device"
//!   (`"text": null` deletes). Returns `{"commit"}`. Then call `syncNow`.
//! * `mockGithubRead {"repo": "name"}` returns `{"private", "commits":
//!   [messages, newest first], "files": {path: text or null}}`.

use litcius_devserver::{serve_all, Config, Github, Target};

const USAGE: &str = "usage: litcius-devserver [--port N] [--token T] [--origin URL] \
[--static DIR] [--data-dir DIR] [--mock-github | --github-api URL --github-remote-base URL] \
[--github-memory-tokens] [--mock-doi] [--mock-zotero] [--update-api URL] [--analysis [--worker DIR]]\nThe token may also come from LITCIUS_TOKEN.";

type Parsed = (
    Config,
    litcius_core::CoreOptions,
    Github,
    Option<litcius_analysis::Runtime>,
);

fn parse() -> Result<Parsed, String> {
    let mut config = Config {
        token: std::env::var("LITCIUS_TOKEN").unwrap_or_default(),
        origin: None,
        static_dir: None,
        port: 0,
    };
    let mut options = litcius_core::CoreOptions::default();
    let mut github = Github::default();
    let (mut api, mut git, mut mock) = (None, None, false);
    let (mut analysis, mut worker) = (false, std::env::var_os("LITCIUS_WORKER_DIR"));
    let mut args = std::env::args().skip(1);
    while let Some(flag) = args.next() {
        let mut value = || args.next().ok_or(format!("{flag} needs a value"));
        match flag.as_str() {
            "--port" => config.port = value()?.parse().map_err(|_| "invalid port")?,
            "--token" => config.token = value()?,
            "--origin" => config.origin = Some(value()?.trim_end_matches('/').to_string()),
            "--static" => config.static_dir = Some(value()?.into()),
            "--data-dir" => options.data_dir = value()?.into(),
            "--mock-github" => mock = true,
            "--github-api" => api = Some(value()?),
            "--github-remote-base" => git = Some(value()?),
            "--github-memory-tokens" => github.memory_tokens = true,
            "--mock-doi" => github.mock_doi = true,
            "--mock-zotero" => github.mock_zotero = true,
            "--update-api" => github.update_api = Some(value()?),
            "--analysis" => analysis = true,
            "--worker" => worker = Some(value()?.into()),
            _ => return Err(format!("unknown argument {flag}")),
        }
    }
    if config.token.is_empty() {
        return Err("a token is required".into());
    }
    github.target = match (mock, api, git) {
        (false, None, None) => Target::Real,
        (true, None, None) => Target::Mock,
        (false, Some(api), Some(git)) => Target::Local { api, git },
        _ => return Err("use --mock-github, or --github-api with --github-remote-base".into()),
    };
    let analysis = analysis.then(|| {
        let dir = std::path::PathBuf::from(worker.unwrap_or_else(|| "worker".into()));
        let dir = dunce::canonicalize(&dir).unwrap_or(dir);
        let mut runtime = litcius_analysis::Runtime::new(dir);
        runtime.python = std::env::var_os("LITCIUS_PYTHON").map(Into::into);
        runtime
    });
    // Analysis needs no real credentials.
    github.memory_tokens |= analysis.is_some();
    Ok((config, options, github, analysis))
}

#[tokio::main]
async fn main() {
    let (config, options, github, analysis) = parse().unwrap_or_else(|e| {
        eprintln!("{e}\n{USAGE}");
        std::process::exit(2);
    });
    match serve_all(config, options, github, analysis).await {
        Ok((port, server)) => {
            println!("litcius-devserver ready on http://127.0.0.1:{port}");
            if let Err(e) = server.await {
                eprintln!("server error: {e}");
                std::process::exit(1);
            }
        }
        Err(e) => {
            eprintln!("cannot listen: {e}");
            std::process::exit(1);
        }
    }
}
