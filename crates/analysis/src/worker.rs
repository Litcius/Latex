//! Starts and supervises the Python computation worker
//! (docs/architecture/worker-protocol.md).

use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::sync::{Arc, Mutex, MutexGuard, TryLockError};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use crate::error::{cancelled, invalid, Code, Error, Result};

const TICK: Duration = Duration::from_millis(50);
const MAX_REQUEST: usize = 4 << 20;
const MAX_LINE: u64 = 64 << 20;
const STDERR_KEPT: usize = 8 << 10;

/// Where the worker and its interpreter are. `PATH` is never searched.
#[derive(Debug, Clone)]
pub struct Runtime {
    /// The Python interpreter. Wins over `runtime_dir`.
    pub python: Option<PathBuf>,
    /// A virtual environment or private Python installation to take the
    /// interpreter from.
    pub runtime_dir: Option<PathBuf>,
    /// The folder that contains the `litcius_worker` package.
    pub worker_dir: PathBuf,
    pub handshake_timeout: Duration,
    pub request_timeout: Duration,
    /// How long a cancelled request may take to answer before the worker is
    /// killed.
    pub cancel_grace: Duration,
}

impl Runtime {
    pub fn new(worker_dir: impl Into<PathBuf>) -> Self {
        Self {
            python: None,
            runtime_dir: None,
            worker_dir: worker_dir.into(),
            handshake_timeout: Duration::from_secs(60),
            request_timeout: Duration::from_secs(600),
            cancel_grace: Duration::from_secs(5),
        }
    }

    pub(crate) fn interpreter(&self) -> Result<PathBuf> {
        let in_dir = |dir: &Path| {
            ["bin/python3", "Scripts/python.exe", "python.exe"]
                .iter()
                .map(|p| dir.join(p))
                .find(|p| p.is_file())
        };
        self.python
            .clone()
            .or_else(|| self.runtime_dir.as_deref().and_then(in_dir))
            .filter(|p| p.is_absolute() && p.is_file())
            .ok_or_else(|| {
                Error::new(
                    Code::ToolMissing,
                    "no Python runtime is configured for the computation worker",
                )
            })
    }
}

struct Process {
    child: Child,
    stdin: ChildStdin,
    lines: Receiver<Vec<u8>>,
    stderr: Arc<Mutex<Vec<u8>>>,
    drain: Option<JoinHandle<()>>,
    info: Value,
    serial: u64,
    requests: u64,
}

impl Drop for Process {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

/// Why a request got no result.
enum Lost {
    Exited,
    /// Cancelled or out of time; `answered` if the worker replied, and so can
    /// be used again.
    Stopped {
        late: bool,
        answered: bool,
    },
}

impl Process {
    fn send(&mut self, id: &str, method: &str, params: &Value) -> Result<bool> {
        let mut line = serde_json::to_vec(&json!({ "id": id, "method": method, "params": params }))
            .map_err(|e| invalid(e.to_string()))?;
        if line.len() >= MAX_REQUEST {
            return Err(invalid("the request is too large for the worker"));
        }
        line.push(b'\n');
        Ok(self
            .stdin
            .write_all(&line)
            .and_then(|()| self.stdin.flush())
            .is_ok())
    }

    fn exchange(
        &mut self,
        method: &str,
        params: &Value,
        timeout: Duration,
        grace: Duration,
        cancel: &AtomicBool,
        progress: &dyn Fn(&Value),
    ) -> Result<std::result::Result<Value, Lost>> {
        self.requests += 1;
        let id = self.requests.to_string();
        if !self.send(&id, method, params)? {
            return Ok(Err(Lost::Exited));
        }
        let deadline = Instant::now() + timeout;
        // Set once cancelling: when to give up, and whether it was the deadline.
        let mut stopping: Option<(Instant, bool)> = None;
        loop {
            if stopping.is_none() {
                let late = Instant::now() >= deadline;
                if late || cancel.load(Ordering::SeqCst) {
                    self.requests += 1;
                    let other = self.requests.to_string();
                    self.send(&other, "cancel", &json!({ "requestId": id }))?;
                    stopping = Some((Instant::now() + grace, late));
                }
            }
            if let Some((until, late)) = stopping {
                if Instant::now() >= until {
                    let answered = false;
                    return Ok(Err(Lost::Stopped { late, answered }));
                }
            }
            let line = match self.lines.recv_timeout(TICK) {
                Ok(line) => line,
                Err(RecvTimeoutError::Timeout) => continue,
                Err(RecvTimeoutError::Disconnected) => return Ok(Err(Lost::Exited)),
            };
            let Ok(mut message) = serde_json::from_slice::<Value>(&line) else {
                continue;
            };
            if message["event"] == "fatal" {
                return Err(worker_error(&message["error"]));
            }
            if message["id"] != id.as_str() {
                continue;
            }
            if message["event"] == "progress" {
                progress(&message);
                continue;
            }
            if let Some((_, late)) = stopping {
                let answered = true;
                return Ok(Err(Lost::Stopped { late, answered }));
            }
            if message.get("error").is_some() {
                return Err(worker_error(&message["error"]));
            }
            return Ok(Ok(message["result"].take()));
        }
    }

    /// What a dead worker left behind.
    fn autopsy(mut self) -> Value {
        let _ = self.child.kill();
        let status = self.child.wait().ok().and_then(|s| s.code());
        // A child of the worker could keep the pipe open, so do not wait for long.
        if let Some(drain) = self.drain.take() {
            let until = Instant::now() + Duration::from_secs(1);
            while !drain.is_finished() && Instant::now() < until {
                std::thread::sleep(TICK);
            }
        }
        let stderr = String::from_utf8_lossy(&lock(&self.stderr)).into_owned();
        json!({ "exitStatus": status, "stderr": stderr })
    }
}

fn worker_error(error: &Value) -> Error {
    let worker = error["code"].as_str().unwrap_or("internal");
    let code = match worker {
        "cancelled" => Code::Cancelled,
        "file.exists" => Code::Exists,
        "runtime.missing_dependency" => Code::ToolMissing,
        "dataset.not_found" => Code::NotFound,
        w if w == "internal" || w.starts_with("file.") => Code::Io,
        _ => Code::InvalidInput,
    };
    let mut detail = json!({ "workerCode": worker });
    if let Some(details) = error["details"].as_object() {
        for (key, value) in details {
            detail[key.as_str()] = value.clone();
        }
    }
    let message = error["message"].as_str().unwrap_or("the worker failed");
    Error::new(code, message).with(detail)
}

fn start(runtime: &Runtime, serial: u64, cancel: &AtomicBool) -> Result<Process> {
    let python = runtime.interpreter()?;
    if !runtime.worker_dir.join("litcius_worker").is_dir() {
        return Err(Error::new(
            Code::ToolMissing,
            "the computation worker is not installed",
        ));
    }
    let mut command = Command::new(python);
    // -P keeps the current folder off the import path.
    command
        .args(["-P", "-m", "litcius_worker"])
        .current_dir(&runtime.worker_dir)
        .env_remove("PYTHONHOME")
        .env_remove("PYTHONSTARTUP")
        .env("PYTHONPATH", &runtime.worker_dir)
        .env("PYTHONDONTWRITEBYTECODE", "1")
        .env("PYTHONUTF8", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = command.spawn().map_err(|e| {
        Error::new(
            Code::ToolMissing,
            format!("Python could not be started: {e}"),
        )
    })?;
    let (Some(stdin), Some(stdout), Some(mut errors)) =
        (child.stdin.take(), child.stdout.take(), child.stderr.take())
    else {
        return Err(Error::new(Code::Io, "the worker has no pipes"));
    };
    let (tx, lines) = mpsc::channel();
    std::thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        loop {
            let mut line = Vec::new();
            match (&mut reader).take(MAX_LINE).read_until(b'\n', &mut line) {
                Ok(n) if n > 0 && line.ends_with(b"\n") => {
                    if tx.send(line).is_err() {
                        return;
                    }
                }
                _ => return,
            }
        }
    });
    let stderr: Arc<Mutex<Vec<u8>>> = Arc::default();
    let kept = stderr.clone();
    let drain = std::thread::spawn(move || {
        let mut chunk = [0; 4096];
        while let Ok(n) = errors.read(&mut chunk) {
            if n == 0 {
                return;
            }
            let mut kept = lock(&kept);
            kept.extend_from_slice(&chunk[..n]);
            let extra = kept.len().saturating_sub(STDERR_KEPT);
            kept.drain(..extra);
        }
    });
    let mut process = Process {
        child,
        stdin,
        lines,
        stderr,
        drain: Some(drain),
        info: Value::Null,
        serial,
        requests: 0,
    };
    let hello = json!({ "protocol": { "major": 1, "minor": 0 } });
    let reply = process.exchange(
        "handshake",
        &hello,
        runtime.handshake_timeout,
        Duration::ZERO,
        cancel,
        &|_| {},
    )?;
    match reply {
        Ok(info) => {
            process.info = info;
            Ok(process)
        }
        Err(Lost::Stopped { late: false, .. }) => Err(cancelled()),
        Err(_) => Err(
            Error::new(Code::ToolMissing, "the computation worker did not start")
                .with(process.autopsy()),
        ),
    }
}

#[derive(Default)]
struct State {
    process: Option<Process>,
    started: u64,
}

pub(crate) struct Supervisor {
    pub(crate) runtime: Runtime,
    state: Mutex<State>,
}

/// Exclusive use of the running worker. Datasets opened in it stay valid for as
/// long as `serial` stays the same.
pub(crate) struct Session<'a> {
    runtime: &'a Runtime,
    state: MutexGuard<'a, State>,
    cancel: &'a AtomicBool,
    progress: &'a dyn Fn(&Value),
}

impl Supervisor {
    pub(crate) fn new(runtime: Runtime) -> Self {
        Self {
            runtime,
            state: Mutex::default(),
        }
    }

    /// Waits for the worker (one request runs at a time) and starts it if it
    /// is not running.
    pub(crate) fn session<'a>(
        &'a self,
        cancel: &'a AtomicBool,
        progress: &'a dyn Fn(&Value),
    ) -> Result<Session<'a>> {
        let mut state = loop {
            match self.state.try_lock() {
                Ok(state) => break state,
                Err(TryLockError::Poisoned(e)) => break e.into_inner(),
                Err(TryLockError::WouldBlock) => {
                    if cancel.load(Ordering::SeqCst) {
                        return Err(cancelled());
                    }
                    std::thread::sleep(TICK);
                }
            }
        };
        if let Some(process) = &mut state.process {
            if !matches!(process.child.try_wait(), Ok(None)) {
                state.process = None;
            }
        }
        if state.process.is_none() {
            state.started += 1;
            state.process = Some(start(&self.runtime, state.started, cancel)?);
        }
        Ok(Session {
            runtime: &self.runtime,
            state,
            cancel,
            progress,
        })
    }
}

impl Session<'_> {
    pub(crate) fn serial(&self) -> u64 {
        self.state.process.as_ref().map_or(0, |p| p.serial)
    }

    pub(crate) fn info(&self) -> Value {
        self.state
            .process
            .as_ref()
            .map_or(Value::Null, |p| p.info.clone())
    }

    /// Sends one request. A worker that crashed, hung or ignored a cancel is
    /// gone afterwards; the next session starts a new one.
    pub(crate) fn call(&mut self, method: &str, params: Value) -> Result<Value> {
        if self.cancel.load(Ordering::SeqCst) {
            return Err(cancelled());
        }
        let Some(process) = self.state.process.as_mut() else {
            return Err(Error::new(Code::Io, "the computation worker stopped"));
        };
        let reply = process.exchange(
            method,
            &params,
            self.runtime.request_timeout,
            self.runtime.cancel_grace,
            self.cancel,
            self.progress,
        )?;
        let lost = match reply {
            Ok(result) => return Ok(result),
            Err(lost) => lost,
        };
        let reusable = matches!(lost, Lost::Stopped { answered: true, .. });
        let worker = match reusable {
            true => Value::Null,
            false => self
                .state
                .process
                .take()
                .map_or(Value::Null, Process::autopsy),
        };
        Err(match lost {
            Lost::Stopped { late: false, .. } => cancelled(),
            Lost::Stopped { .. } => Error::new(Code::Io, "the computation took too long and was stopped")
                .with(json!({ "reason": "workerTimeout", "worker": worker })),
            Lost::Exited => Error::new(
                Code::Io,
                "the computation worker stopped unexpectedly; it is started again for the next request",
            )
            .with(json!({ "reason": "workerCrashed", "worker": worker })),
        })
    }
}
